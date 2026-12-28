import { composeAnalyticsResponse } from '../src/domain/analytics/composeResponse.js';
import type { ToolOutputRecord } from '../src/domain/analytics/deterministicVisuals.js';
import type { ExecutionTraceStep } from '../src/domain/analytics/analytics.schemas.js';
import { LlmTimeoutError, LlmUpstreamError, McpTimeoutError, SemanticValidationError } from '../src/domain/errors/AppError.js';
import type { ILLMService, LlmMessage, LlmStepRequest } from '../src/domain/interfaces/ILLMService.js';
import type { McpToolDescriptor } from '../src/domain/interfaces/IMcpClient.js';
import { allowedToolsFor, type McpToolName } from '../src/domain/policies/rbac.policy.js';
import {
  BaselineKeywordRouter,
  extractCustomerFilters,
  extractEntityIds,
} from '../src/infrastructure/llm/BaselineKeywordRouter.js';
import { LLMProviderFactory } from '../src/infrastructure/llm/LLMProviderFactory.js';
import { LocalRuleLLMAdapter } from '../src/infrastructure/llm/LocalRuleLLMAdapter.js';
import { OpenAICompatibleLLMAdapter } from '../src/infrastructure/llm/OpenAICompatibleLLMAdapter.js';
import { MockMcpClient } from '../src/infrastructure/mcp/MockMcpClient.js';
import { validateToolArguments } from '../src/infrastructure/security/injection-guard.js';
import { testConfig } from './helpers.js';

const SECRET = 'sk-live-SECRET-0123456789abcdef';
const mcp = new MockMcpClient({ latencyMs: 0 });
const ctx = () => ({ traceId: 'trace-1', signal: new AbortController().signal });

let TOOLS: readonly McpToolDescriptor[] = [];
beforeAll(async () => {
  TOOLS = await mcp.discoverTools(ctx());
});

const toolsFor = (names: readonly McpToolName[]) => TOOLS.filter((tool) => names.includes(tool.name));

const stepRequest = (messages: readonly LlmMessage[], overrides: Partial<LlmStepRequest> = {}): LlmStepRequest => ({
  messages,
  tools: TOOLS,
  traceId: 'trace-1',
  signal: new AbortController().signal,
  ...overrides,
});

const userAsks = (prompt: string): LlmMessage[] => [
  { role: 'system', content: 'You are DataMind.' },
  { role: 'user', content: prompt },
];

// ---------------------------------------------------------------------------
// Fake fetch
// ---------------------------------------------------------------------------

interface SentRequest {
  readonly url: string;
  readonly headers: Record<string, string>;
  readonly body: Record<string, unknown>;
  readonly signal: AbortSignal;
}

type Reply = (request: SentRequest) => Response | Promise<Response>;

function fakeFetch(...replies: Reply[]) {
  const sent: SentRequest[] = [];
  const fn = jest.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const request: SentRequest = {
      url: String(url),
      headers: { ...(init?.headers as Record<string, string>) },
      body: JSON.parse(String(init?.body)) as Record<string, unknown>,
      signal: init?.signal as AbortSignal,
    };
    sent.push(request);
    const reply = replies.shift();
    if (!reply) throw new Error('unexpected extra request');
    return reply(request);
  });
  return { fetch: fn as unknown as typeof fetch, sent, fn };
}

const reply =
  (status: number, body: unknown, headers: Record<string, string> = {}): Reply =>
  () =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

const completion = (message: Record<string, unknown>, usage = { prompt_tokens: 120, completion_tokens: 30 }) =>
  reply(200, { id: 'cmpl-1', choices: [{ index: 0, message: { role: 'assistant', ...message }, finish_reason: 'stop' }], usage });

const adapter = (fetchImpl: typeof fetch, overrides: Partial<ConstructorParameters<typeof OpenAICompatibleLLMAdapter>[0]> = {}) =>
  new OpenAICompatibleLLMAdapter({
    provider: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-6-luna',
    apiKey: SECRET,
    timeoutMs: 5_000,
    retryBackoffMs: 1,
    random: () => 0,
    fetch: fetchImpl,
    ...overrides,
  });

const failure = async (promise: Promise<unknown>): Promise<unknown> => promise.then(() => 'resolved', (error: unknown) => error);

// ---------------------------------------------------------------------------

describe('LLMProviderFactory', () => {
  it('selects LocalRuleLLMAdapter for local-rule (no key, no URL needed)', () => {
    const service = LLMProviderFactory.create({ provider: 'local-rule', model: 'ignored', timeoutMs: 1_000 });
    expect(service).toBeInstanceOf(LocalRuleLLMAdapter);
    expect(service.provider).toBe('local-rule');
    expect(service.model).toBe('baseline-keyword-router-v1');
  });

  it.each([
    ['openai', 'https://api.openai.com/v1/chat/completions', 'gpt-6-luna'],
    ['groq', 'https://api.groq.com/openai/v1/chat/completions', 'openai/gpt-oss-120b'],
    ['openrouter', 'https://openrouter.ai/api/v1/chat/completions', 'openai/gpt-oss-120b'],
    ['gemini', 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions', 'gemini-4-hydrogen'],
    ['ollama', 'http://localhost:11434/v1/chat/completions', 'llama3.1'],
  ])('selects the OpenAI-compatible adapter for %s with its preset URL and model', async (provider, url, model) => {
    const { fetch, sent } = fakeFetch(completion({ content: 'ok' }));
    const service = LLMProviderFactory.create(testConfig({ LLM_PROVIDER: provider }).llm, { fetch });
    expect(service).toBeInstanceOf(OpenAICompatibleLLMAdapter);
    expect([service.provider, service.model]).toEqual([provider, model]);
    await service.nextStep(stepRequest(userAsks('hello')));
    expect(sent[0]?.url).toBe(url);
    expect(sent[0]?.body['model']).toBe(model);
  });

  it('honours LLM_MODEL and LLM_BASE_URL overrides', async () => {
    const { fetch, sent } = fakeFetch(completion({ content: 'ok' }));
    const config = testConfig({ LLM_PROVIDER: 'groq', LLM_MODEL: 'openai/gpt-oss-20b', LLM_BASE_URL: 'https://proxy.example.com/v1/' });
    await LLMProviderFactory.create(config.llm, { fetch }).nextStep(stepRequest(userAsks('hello')));
    expect(sent[0]?.url).toBe('https://proxy.example.com/v1/chat/completions');
    expect(sent[0]?.body['model']).toBe('openai/gpt-oss-20b');
  });

  it('refuses a hosted provider without a key, but allows ollama without one', () => {
    const hosted = { provider: 'gemini', model: 'm', baseUrl: 'https://g.example.com/v1', timeoutMs: 1_000 } as const;
    expect(() => LLMProviderFactory.create(hosted)).toThrow("LLM provider 'gemini' needs LLM_API_KEY");
    expect(() => LLMProviderFactory.create({ ...hosted, provider: 'ollama' })).not.toThrow();
  });
});

describe('OpenAICompatibleLLMAdapter: request and parsing', () => {
  it('sends tools, auth and provider-specific fields; parses tool calls without trusting them', async () => {
    const { fetch, sent } = fakeFetch(
      completion({
        content: null,
        tool_calls: [
          { id: 'call_1', type: 'function', function: { name: 'predict_churn', arguments: '{"customer_ids":["CUST-0002"]}' } },
          { id: 'call_2', type: 'function', function: { name: 'drop_tables', arguments: 'not json' } },
          { type: 'function', function: { name: 'get_customer_metrics', arguments: '' } },
        ],
      }),
    );
    const { result, usage } = await adapter(fetch).nextStep(stepRequest(userAsks('Who will churn?')));

    expect(result).toEqual({
      type: 'tool_calls',
      calls: [
        { id: 'call_1', name: 'predict_churn', arguments: { customer_ids: ['CUST-0002'] } },
        // Hallucinated tool and malformed JSON are passed through for the guard to reject (and count).
        { id: 'call_2', name: 'drop_tables', arguments: 'not json' },
        { id: 'call_3', name: 'get_customer_metrics', arguments: {} },
      ],
    });
    expect(usage).toEqual({ promptTokens: 120, completionTokens: 30 });

    const request = sent[0];
    expect(request?.headers['authorization']).toBe(`Bearer ${SECRET}`);
    expect(request?.body).toMatchObject({
      model: 'gpt-6-luna',
      tool_choice: 'auto',
      reasoning_effort: 'none',
      max_completion_tokens: 1_024,
    });
    expect(request?.body).not.toHaveProperty('temperature');
    const tools = request?.body['tools'] as { function: { name: string; parameters: Record<string, unknown> } }[];
    expect(tools.map((tool) => tool.function.name)).toEqual(TOOLS.map((tool) => tool.name));
    expect(tools[0]?.function.parameters).not.toHaveProperty('$schema');
  });

  it('returns the final summary when the model answers without tool calls', async () => {
    const { fetch } = fakeFetch(completion({ content: '  Five enterprise customers.  ' }));
    const { result } = await adapter(fetch).nextStep(stepRequest(userAsks('How many?')));
    expect(result).toEqual({ type: 'final', summary: 'Five enterprise customers.' });
  });

  it('ollama: no Authorization header without a key, max_tokens and temperature 0', async () => {
    const { fetch, sent } = fakeFetch(completion({ content: 'ok' }));
    await adapter(fetch, { provider: 'ollama', baseUrl: 'http://localhost:11434/v1', model: 'llama3.1', apiKey: undefined }).nextStep(
      stepRequest(userAsks('hi')),
    );
    expect(sent[0]?.headers).not.toHaveProperty('authorization');
    expect(sent[0]?.body).toMatchObject({ max_tokens: 1_024, temperature: 0 });
    expect(sent[0]?.body).not.toHaveProperty('reasoning_effort');
  });

  it('round-trips assistant tool calls and caps + masks tool outputs before they leave', async () => {
    const { fetch, sent } = fakeFetch(completion({ content: 'done' }));
    const bigOutput = `contact jane.doe@example.org ${'x'.repeat(20_000)}`;
    await adapter(fetch, { limits: { maxToolOutputChars: 1_000 } }).nextStep(
      stepRequest([
        ...userAsks('metrics'),
        { role: 'assistant', content: '', toolCalls: [{ id: 'c1', name: 'get_customer_metrics', arguments: { limit: 5 } }] },
        { role: 'tool', toolCallId: 'c1', content: bigOutput },
      ]),
    );
    const messages = sent[0]?.body['messages'] as Record<string, unknown>[];
    expect(messages[2]).toEqual({
      role: 'assistant',
      content: null,
      tool_calls: [{ id: 'c1', type: 'function', function: { name: 'get_customer_metrics', arguments: '{"limit":5}' } }],
    });
    const toolContent = String(messages[3]?.['content']);
    expect(toolContent.length).toBeLessThan(1_100);
    expect(toolContent).toContain('[truncated');
    expect(toolContent).toContain('j***@example.org');
    expect(toolContent).not.toContain('jane.doe');
  });

  it('refuses requests over the size budget before calling the provider (422)', async () => {
    const { fetch, fn } = fakeFetch();
    const error = await failure(
      adapter(fetch, { limits: { maxRequestChars: 2_000 } }).nextStep(stepRequest(userAsks('y'.repeat(5_000)), { tools: [] })),
    );
    expect(error).toBeInstanceOf(SemanticValidationError);
    expect(fn).not.toHaveBeenCalled();
  });

  it.each([
    ['unexpected_response_shape', reply(200, { choices: [] })],
    ['empty_completion', completion({ content: '   ' })],
    ['invalid_json', () => new Response('<html>gateway</html>', { status: 200 })],
  ])('maps an unusable response to LlmUpstreamError (%s)', async (reason, bad) => {
    const { fetch } = fakeFetch(bad);
    const error = await failure(adapter(fetch).nextStep(stepRequest(userAsks('q'))));
    expect(error).toBeInstanceOf(LlmUpstreamError);
    expect((error as LlmUpstreamError).meta).toMatchObject({ reason });
  });
});

describe('OpenAICompatibleLLMAdapter: bounded retries and time budget', () => {
  it('retries 503 at most twice (3 attempts), then rethrows', async () => {
    const down = reply(503, { error: { message: 'overloaded' } });
    const { fetch, fn } = fakeFetch(down, down, down);
    const error = await failure(adapter(fetch).nextStep(stepRequest(userAsks('q'))));
    expect(error).toBeInstanceOf(LlmUpstreamError);
    expect(error).toMatchObject({ statusCode: 502, code: 'LLM_UPSTREAM_ERROR', upstreamStatus: 503 });
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it('retries 429 and 502, honouring Retry-After, then succeeds', async () => {
    const { fetch, fn } = fakeFetch(
      reply(429, { error: { message: 'rate limited' } }, { 'retry-after': '0' }),
      reply(502, { error: 'bad gateway' }),
      completion({ content: 'recovered' }),
    );
    const { result } = await adapter(fetch).nextStep(stepRequest(userAsks('q')));
    expect(result).toEqual({ type: 'final', summary: 'recovered' });
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it.each([400, 401, 404, 500])('does not retry HTTP %d', async (status) => {
    const { fetch, fn } = fakeFetch(reply(status, { error: { message: 'no' } }));
    expect(await failure(adapter(fetch).nextStep(stepRequest(userAsks('q'))))).toBeInstanceOf(LlmUpstreamError);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('does not retry when Retry-After exceeds the remaining budget', async () => {
    const { fetch, fn } = fakeFetch(reply(429, { error: { message: 'slow down' } }, { 'retry-after': '30' }));
    const error = await failure(adapter(fetch, { timeoutMs: 2_000 }).nextStep(stepRequest(userAsks('q'))));
    expect(error).toMatchObject({ upstreamStatus: 429, upstreamRetryAfterMs: 30_000 });
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('counts retries inside the same budget: a slow retry ends in LlmTimeoutError, not a 4th attempt', async () => {
    const hang: Reply = (request) =>
      new Promise<Response>((_resolve, reject) =>
        request.signal.addEventListener('abort', () => reject(request.signal.reason), { once: true }),
      );
    const { fetch, fn } = fakeFetch(reply(503, { error: 'busy' }, { 'retry-after': '0' }), hang);
    const error = await failure(adapter(fetch, { timeoutMs: 1_200 }).nextStep(stepRequest(userAsks('q'))));
    expect(error).toMatchObject({ code: 'LLM_UPSTREAM_TIMEOUT' });
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('caps its budget at the overall deadline (deadlineAt) when that comes first', async () => {
    const hang: Reply = (request) =>
      new Promise<Response>((_resolve, reject) =>
        request.signal.addEventListener('abort', () => reject(request.signal.reason), { once: true }),
      );
    const { fetch } = fakeFetch(hang);
    const started = Date.now();
    const error = await failure(
      adapter(fetch, { timeoutMs: 60_000 }).nextStep(stepRequest(userAsks('q'), { deadlineAt: started + 60 })),
    );
    expect(error).toMatchObject({ code: 'LLM_UPSTREAM_TIMEOUT' });
    expect(Date.now() - started).toBeLessThan(1_000);
  });

  it('does not attempt a retry that would cross the overall deadline', async () => {
    const { fetch, fn } = fakeFetch(reply(503, { error: 'busy' }, { 'retry-after': '0' }), completion({ content: 'too late' }));
    const error = await failure(
      adapter(fetch, { timeoutMs: 60_000 }).nextStep(stepRequest(userAsks('q'), { deadlineAt: Date.now() + 500 })),
    );
    expect(error).toMatchObject({ upstreamStatus: 503 });
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('enforces LLM_TIMEOUT_MS over the whole call and aborts the in-flight request', async () => {
    let seen: AbortSignal | undefined;
    const hang: Reply = (request) => {
      seen = request.signal;
      return new Promise<Response>((_resolve, reject) =>
        request.signal.addEventListener('abort', () => reject(request.signal.reason), { once: true }),
      );
    };
    const { fetch } = fakeFetch(hang);
    const error = await failure(adapter(fetch, { timeoutMs: 50 }).nextStep(stepRequest(userAsks('q'))));
    expect(error).toBeInstanceOf(LlmTimeoutError);
    expect(error).not.toBeInstanceOf(McpTimeoutError);
    expect(error).toMatchObject({ statusCode: 504, code: 'LLM_UPSTREAM_TIMEOUT', details: { provider: 'openai', timeoutMs: 50 } });
    expect(seen?.aborted).toBe(true);
    expect(seen?.reason).toBe(error);
  });

  it('stops immediately (no retry) when the client disconnects', async () => {
    const controller = new AbortController();
    const hang: Reply = (request) =>
      new Promise<Response>((_resolve, reject) => {
        request.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), { once: true });
        setTimeout(() => controller.abort(new Error('client disconnected')), 5);
      });
    const { fetch, fn } = fakeFetch(hang);
    const error = await failure(adapter(fetch).nextStep(stepRequest(userAsks('q'), { signal: controller.signal })));
    expect((error as Error).message).toBe('client disconnected');
    expect(fn).toHaveBeenCalledTimes(1);
  });
});

describe('OpenAICompatibleLLMAdapter: secrets never leak through errors', () => {
  const expectNoSecret = (error: unknown, secret: string) => {
    const text = `${(error as Error).message} ${JSON.stringify(error)} ${String((error as Error).stack)}`;
    expect(text).not.toContain(secret);
  };

  it('redacts the key from a provider error body that echoes it', async () => {
    const body = { error: { message: `Incorrect API key provided: ${SECRET}. Sent header Authorization: Bearer ${SECRET}` } };
    const { fetch } = fakeFetch(reply(401, body));
    const error = await failure(adapter(fetch).nextStep(stepRequest(userAsks('q'))));
    expect(error).toBeInstanceOf(LlmUpstreamError);
    expectNoSecret(error, SECRET);
    expect((error as LlmUpstreamError).meta).toMatchObject({ status: 401, upstreamMessage: expect.stringContaining('[REDACTED]') });
    // Client-safe part: generic message + provider name only.
    // details.reason is a fixed word (401 -> auth), never upstream text.
    expect((error as LlmUpstreamError).details).toEqual({ provider: 'openai', reason: 'auth' });
  });

  it('redacts credential-shaped strings from network errors (unknown keys too)', async () => {
    const googleKey = 'AIzaSyA-0123456789abcdefghijklmnop';
    const groqKey = 'gsk_0123456789abcdefghij';
    const { fetch } = fakeFetch(() => {
      throw new TypeError(`fetch failed for https://llm.example.com/v1?key=${googleKey} using ${groqKey}`);
    });
    const error = await failure(adapter(fetch, { apiKey: 'unrelated-key-material' }).nextStep(stepRequest(userAsks('q'))));
    expect((error as LlmUpstreamError).meta).toMatchObject({ reason: 'network' });
    expectNoSecret(error, googleKey);
    expectNoSecret(error, groqKey);
  });
});

describe('LocalRuleLLMAdapter (offline baseline)', () => {
  /** Minimal agent loop: LLM step -> guard -> mock MCP -> tool message, until final. */
  async function runLoop(llm: ILLMService, prompt: string, allowed: readonly McpToolName[] = allowedToolsFor('DATA_ANALYST')) {
    const messages = userAsks(prompt);
    const outputs: ToolOutputRecord[] = [];
    const trace: ExecutionTraceStep[] = [];
    for (let step = 1; step <= 4; step += 1) {
      const { result, usage } = await llm.nextStep(stepRequest(messages, { tools: toolsFor(allowed) }));
      expect(usage).toEqual({ promptTokens: 0, completionTokens: 0 });
      if (result.type === 'final') {
        return {
          ...composeAnalyticsResponse({
            summary: result.summary,
            toolOutputs: outputs,
            executionTrace: trace,
            meta: { demoFallbackMode: mcp.demoFallbackMode, llmProvider: llm.provider },
          }),
          raw: result.summary,
        };
      }
      messages.push({ role: 'assistant', content: '', toolCalls: result.calls });
      for (const call of result.calls) {
        const execution = await mcp.executeTool(call.name as McpToolName, validateToolArguments(call.name, call.arguments) as never, ctx());
        outputs.push({ tool: call.name, output: execution.result });
        trace.push({ step, tool: call.name, status: 'success', durationMs: execution.durationMs, summary: call.name });
        messages.push({ role: 'tool', toolCallId: call.id, content: JSON.stringify(execution.result) });
      }
    }
    throw new Error('loop did not finish');
  }

  it('runs offline: never touches the network', async () => {
    const spy = jest.spyOn(globalThis, 'fetch');
    try {
      await runLoop(new LocalRuleLLMAdapter(), 'Which enterprise customers are likely to churn?');
      expect(spy).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });

  it('chains metrics -> churn and produces a data-grounded, honestly labelled answer', async () => {
    const { response, unsupportedFigures } = await runLoop(new LocalRuleLLMAdapter(), 'Which enterprise customers are likely to churn?');
    expect(response.executionTrace.map((step) => [step.step, step.tool])).toEqual([
      [1, 'get_customer_metrics'],
      [2, 'predict_churn'],
    ]);
    expect(response.meta).toEqual({ demoFallbackMode: true, llmProvider: 'local-rule' });
    expect(response.summary).toContain('CUST-0002 (0.948, high)');
    expect(unsupportedFigures).toEqual([]);
    expect(response.chartConfig?.title).toBe('Churn probability by customer');
  });

  it('only calls tools the role was offered and says what was withheld', async () => {
    const { response } = await runLoop(new LocalRuleLLMAdapter(), 'Which customers will churn?', allowedToolsFor('VIEWER'));
    expect(response.executionTrace.map((step) => step.tool)).toEqual(['get_customer_metrics']);
    expect(response.summary).toContain('Not available for your role: predict churn.');
  });

  it('is deterministic', async () => {
    const llm = new LocalRuleLLMAdapter();
    const a = await runLoop(llm, 'Show login activity for CUST-0003');
    const b = await runLoop(llm, 'Show login activity for CUST-0003');
    expect(a.raw).toBe(b.raw);
    expect(a.response.executionTrace.map((step) => step.tool)).toEqual(['search_activity_logs']);
  });

  it('rejects when the request is already aborted', async () => {
    const controller = new AbortController();
    controller.abort(new Error('client disconnected'));
    await expect(new LocalRuleLLMAdapter().nextStep(stepRequest(userAsks('q'), { signal: controller.signal }))).rejects.toThrow(
      'client disconnected',
    );
  });
});

describe('BaselineKeywordRouter (standalone, for Phase D comparisons)', () => {
  const router = new BaselineKeywordRouter();

  it.each([
    ['Which enterprise customers are likely to churn?', ['get_customer_metrics', 'predict_churn']],
    ['Predict churn for CUST-0001 and CUST-0002', ['predict_churn']],
    ['Show login activity for CUST-0003', ['search_activity_logs']],
    ['Which accounts have been inactive lately?', ['get_customer_metrics', 'search_activity_logs']],
    ['What does high churn risk mean?', ['retrieve_domain_context']],
    ['Total monthly spend by region', ['get_customer_metrics']],
  ])('%s -> %j', (prompt, tools) => {
    expect(router.route(prompt).tools).toEqual(tools);
  });

  it('falls back to domain context when nothing matches', () => {
    expect(router.route('hello there')).toEqual({
      tools: ['retrieve_domain_context'],
      matches: { retrieve_domain_context: [] },
      excluded: [],
      fallback: true,
    });
  });

  it('never returns tools outside the allowed set and reports them as excluded', () => {
    const decision = router.route('Which customers will churn?', allowedToolsFor('VIEWER'));
    expect(decision.tools).toEqual(['get_customer_metrics']);
    expect(decision.excluded).toEqual(['predict_churn']);
  });

  it('accepts custom keyword rules', () => {
    const custom = new BaselineKeywordRouter({
      get_customer_metrics: [],
      search_activity_logs: [],
      predict_churn: ['flight risk'],
      retrieve_domain_context: [],
      describe_data_source: [],
      analyze_metric: [],
    });
    expect(custom.route('flight risk for CUST-0004').tools).toEqual(['predict_churn']);
  });

  it('extracts ids and only unambiguous whitelisted filters', () => {
    expect(extractEntityIds('cust-0003, CUST-0003 and USR_12')).toEqual(['CUST-0003', 'USR_12']);
    expect(extractCustomerFilters('high risk fintech accounts in Europe and APAC')).toEqual({ industry: 'fintech', churn_risk: 'high' });
    expect(extractCustomerFilters('highest spend')).toEqual({});
  });
});
