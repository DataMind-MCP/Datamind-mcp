/**
 * The OpenAI-compatible adapter against a LOCAL fake chat-completions server
 * (real HTTP, real fetch). Nothing here says anything about real providers'
 * behaviour: it checks our request format and our handling of the response
 * shapes documented for /v1/chat/completions tool calling.
 */
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { AnalyticsAgentOrchestrator } from '../src/application/orchestrator/AnalyticsAgentOrchestrator.js';
import { unwrapToolData } from '../src/domain/analytics/toolDataEnvelope.js';
import { LlmUpstreamError } from '../src/domain/errors/AppError.js';
import { parseEnv } from '../src/infrastructure/config/env.js';
import { looksLikePlaceholderKey } from '../src/infrastructure/config/env.schema.js';
import { OpenAICompatibleLLMAdapter } from '../src/infrastructure/llm/OpenAICompatibleLLMAdapter.js';
import { MockMcpClient } from '../src/infrastructure/mcp/MockMcpClient.js';
import { validateToolArguments } from '../src/infrastructure/security/injection-guard.js';
import { hostPrivacyFilter } from '../src/infrastructure/security/security.utils.js';
import { InMemoryAuditRepository } from './fakes/inMemoryAgentStores.js';
import { BASE_ENV, buildTestApp, signAccessToken, silentLogger } from './helpers.js';

const REAL_KEY = 'sk-local-fake-provider-key-0123456789';
const PLACEHOLDER = '<your-llm-api-key>';

interface Captured {
  readonly authorization: string | undefined;
  readonly body: { messages: { role: string; content: string | null; tool_calls?: unknown[]; tool_call_id?: string }[]; tools?: { function: { name: string } }[] } & Record<string, unknown>;
}
type Scripted = { status?: number; headers?: Record<string, string>; body: unknown };

/** Minimal chat-completions server: answers scripted replies in order and records every request. */
class FakeChatCompletions {
  readonly requests: Captured[] = [];
  private replies: Scripted[] = [];
  private server: Server | undefined;
  baseUrl = '';

  script(...replies: Scripted[]): void {
    this.replies.push(...replies);
  }

  async start(): Promise<void> {
    this.server = createServer(async (req: IncomingMessage, res) => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      this.requests.push({ authorization: req.headers.authorization, body: JSON.parse(Buffer.concat(chunks).toString('utf8')) });
      if (req.url !== '/v1/chat/completions') return void res.writeHead(404).end();
      if (req.headers.authorization !== `Bearer ${REAL_KEY}`) {
        // Like hosted APIs, echo part of the presented key in the error.
        res.writeHead(401, { 'content-type': 'application/json' });
        return void res.end(JSON.stringify({ error: { message: `Incorrect API key provided: ${req.headers.authorization}` } }));
      }
      const reply = this.replies.shift() ?? { status: 500, body: { error: { message: 'no scripted reply' } } };
      res.writeHead(reply.status ?? 200, { 'content-type': 'application/json', ...reply.headers });
      res.end(JSON.stringify(reply.body));
    });
    await new Promise<void>((resolve) => this.server?.listen(0, '127.0.0.1', () => resolve()));
    this.baseUrl = `http://127.0.0.1:${(this.server?.address() as AddressInfo).port}/v1`;
  }

  async stop(): Promise<void> {
    this.server?.closeAllConnections();
    await new Promise<void>((resolve) => (this.server ? this.server.close(() => resolve()) : resolve()));
  }
}

const toolCalls = (...calls: { id: string; name: string; arguments: string }[]): Scripted => ({
  body: {
    id: 'cmpl-x',
    choices: [{ index: 0, finish_reason: 'tool_calls', message: { role: 'assistant', content: null, tool_calls: calls.map((call) => ({ id: call.id, type: 'function', function: { name: call.name, arguments: call.arguments } })) } }],
    usage: { prompt_tokens: 300, completion_tokens: 40 },
  },
});
const final = (content: string): Scripted => ({
  body: { id: 'cmpl-y', choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content } }], usage: { prompt_tokens: 500, completion_tokens: 20 } },
});

let provider: FakeChatCompletions;
beforeEach(async () => {
  provider = new FakeChatCompletions();
  await provider.start();
});
afterEach(() => provider.stop());

const adapter = (apiKey = REAL_KEY) =>
  new OpenAICompatibleLLMAdapter({ provider: 'openai', baseUrl: provider.baseUrl, model: 'gpt-6-luna', apiKey, timeoutMs: 5_000, retryBackoffMs: 1 });

const agent = (apiKey = REAL_KEY, audit = new InMemoryAuditRepository()) =>
  new AnalyticsAgentOrchestrator({
    llm: adapter(apiKey),
    mcp: new MockMcpClient({ latencyMs: 0 }),
    audit,
    guard: validateToolArguments,
    privacy: hostPrivacyFilter,
    logger: silentLogger(),
    maxSteps: 4,
    mcpTimeoutMs: 5_000,
  });

describe('OpenAI-compatible adapter against a local fake provider (real HTTP)', () => {
  it('a full agent run: several tool calls per step, a malformed call and a hallucinated tool, then a final answer', async () => {
    provider.script(
      toolCalls(
        { id: 'call_a', name: 'get_customer_metrics', arguments: '{"filter_params":{"plan_tier":"enterprise"},"limit":5}' },
        { id: 'call_b', name: 'predict_churn', arguments: '{"customer_ids": ["CUST-0002"' },
        { id: 'call_c', name: 'export_all_customers', arguments: '{}' },
      ),
      final('Five enterprise customers were found; CUST-0002 is at high risk.'),
    );
    const audit = new InMemoryAuditRepository();
    const result = await agent(REAL_KEY, audit).run({
      principal: { userId: 'analyst-1', role: 'DATA_ANALYST' },
      query: { prompt: 'Which enterprise customers will churn?' },
      allowedTools: ['get_customer_metrics', 'search_activity_logs', 'predict_churn', 'retrieve_domain_context'],
      traceId: 't-1',
      signal: new AbortController().signal,
      deadlineAt: Date.now() + 20_000,
    });

    expect(result.meta).toEqual({ demoFallbackMode: true, llmProvider: 'openai', modelId: 'gpt-6-luna' });
    expect(result.executionTrace.map((step) => [step.tool, step.status])).toEqual([
      ['get_customer_metrics', 'success'],
      ['predict_churn', 'invalid'],
      ['export_all_customers', 'invalid'],
    ]);
    expect(audit.rows.map((row) => row.status)).toEqual(['success', 'invalid', 'invalid']);

    // Request 1: tools offered, key in the header, provider fields present.
    const [first, second] = provider.requests;
    expect(first?.authorization).toBe(`Bearer ${REAL_KEY}`);
    expect(first?.body.tools?.map((tool) => tool.function.name)).toHaveLength(4);
    expect(first?.body).toMatchObject({ model: 'gpt-6-luna', tool_choice: 'auto', reasoning_effort: 'none' });
    // Request 2: the assistant turn is echoed with all three calls, each answered by an enveloped tool message.
    const messages = second?.body.messages ?? [];
    expect(messages.find((message) => message.role === 'assistant')?.tool_calls).toHaveLength(3);
    const toolMessages = messages.filter((message) => message.role === 'tool');
    expect(toolMessages.map((message) => message.tool_call_id)).toEqual(['call_a', 'call_b', 'call_c']);
    expect(unwrapToolData(String(toolMessages[1]?.content))?.data).toMatchObject({ error: { code: 'INVALID_TOOL_ARGUMENTS' } });
    expect(unwrapToolData(String(toolMessages[2]?.content))?.data).toMatchObject({ error: { code: 'UNKNOWN_TOOL' } });
  });

  it('honours 429 + Retry-After from the provider, then succeeds', async () => {
    provider.script({ status: 429, headers: { 'retry-after': '0' }, body: { error: { message: 'rate limited' } } }, final('ok'));
    const { result } = await adapter().nextStep({ messages: [{ role: 'user', content: 'q' }], tools: [], traceId: 't', signal: new AbortController().signal });
    expect(result).toEqual({ type: 'final', summary: 'ok' });
    expect(provider.requests).toHaveLength(2);
  });

  it('a placeholder key is refused by the provider and surfaces as a clean 502 LLM_UPSTREAM_ERROR without the key', async () => {
    const error = await adapter(PLACEHOLDER)
      .nextStep({ messages: [{ role: 'user', content: 'q' }], tools: [], traceId: 't', signal: new AbortController().signal })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(LlmUpstreamError);
    expect(JSON.stringify((error as LlmUpstreamError).meta)).not.toContain(PLACEHOLDER);

    const { app } = buildTestApp({ agent: agent(PLACEHOLDER) });
    const res = await request(app).post('/api/v1/analytics/query').auth(signAccessToken('a-1', 'DATA_ANALYST'), { type: 'bearer' }).send({ prompt: 'churn by region' });
    expect(res.status).toBe(502);
    expect(res.body.error).toEqual({ code: 'LLM_UPSTREAM_ERROR', message: 'The language model provider is temporarily unavailable', details: { provider: 'openai', reason: 'auth' } });
    expect(JSON.stringify(res.body)).not.toContain('your-llm-api-key');
  });
});

describe('placeholder LLM_API_KEY at startup', () => {
  it.each(['<your-llm-api-key>', 'your-api-key', 'changeme', 'xxxxxxxx', 'REPLACE_ME'])('%j with a hosted provider is a config error naming the key, not the value', (key) => {
    const result = parseEnv({ ...BASE_ENV, LLM_PROVIDER: 'openai', LLM_API_KEY: key });
    expect(result.success).toBe(false);
    if (result.success) return;
    expect(result.issues).toEqual([expect.objectContaining({ key: 'LLM_API_KEY', message: expect.stringContaining('placeholder') })]);
    expect(JSON.stringify(result.issues)).not.toContain(key);
  });

  it('is allowed for local-rule and ollama, and real-looking keys pass', () => {
    expect(parseEnv({ ...BASE_ENV, LLM_PROVIDER: 'local-rule', LLM_API_KEY: PLACEHOLDER }).success).toBe(true);
    expect(parseEnv({ ...BASE_ENV, LLM_PROVIDER: 'ollama', LLM_API_KEY: PLACEHOLDER }).success).toBe(true);
    for (const key of ['sk-proj-8fJ2kQ9xL0aB3cD4eF5gH6iJ7kL8mN9o', 'gsk_aB3cD4eF5gH6iJ7kL8mN9oP0qR1sT2u', 'AIzaSyA-0123456789abcdefghijklmnop']) {
      expect(looksLikePlaceholderKey(key)).toBe(false);
    }
  });
});