/**
 * Wire format of the OpenAI-compatible managed providers (xai, openai, groq).
 * Mocked fetch only.
 */
import type { LlmMessage, LlmStepRequest } from '../src/domain/interfaces/ILLMService.js';
import type { McpToolDescriptor } from '../src/domain/interfaces/IMcpClient.js';
import { OpenAICompatibleLLMAdapter } from '../src/infrastructure/llm/OpenAICompatibleLLMAdapter.js';
import { GroqProvider } from '../src/infrastructure/llm/providers/GroqProvider.js';
import { OpenAIProvider } from '../src/infrastructure/llm/providers/OpenAIProvider.js';
import { XAIProvider } from '../src/infrastructure/llm/providers/XAIProvider.js';
import { MockMcpClient } from '../src/infrastructure/mcp/MockMcpClient.js';
import { failure, GROQ_KEY, json, OPENAI_KEY, scriptedFetch, XAI_KEY } from './fakes/providerFetch.js';

let TOOLS: readonly McpToolDescriptor[] = [];
beforeAll(async () => {
  TOOLS = await new MockMcpClient({ latencyMs: 0 }).discoverTools({ traceId: 't', signal: new AbortController().signal });
});

const step = (messages: readonly LlmMessage[], tools: readonly McpToolDescriptor[] = TOOLS): LlmStepRequest => ({
  messages,
  tools,
  traceId: 't',
  signal: new AbortController().signal,
});

const completion = (message: Record<string, unknown>, model?: string) =>
  json(200, {
    ...(model === undefined ? {} : { model }),
    choices: [{ index: 0, message: { role: 'assistant', ...message }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 10, completion_tokens: 2 },
  });

const CASES = [
  {
    name: 'xai',
    make: (fetch: typeof globalThis.fetch) => new XAIProvider({ fetch, retryBackoffMs: 1 }),
    key: XAI_KEY,
    model: 'grok-test-1',
    url: 'https://api.x.ai/v1/chat/completions',
    expected: { max_tokens: 1_024, temperature: 0 },
    absent: ['max_completion_tokens', 'reasoning_effort'],
  },
  {
    name: 'openai',
    make: (fetch: typeof globalThis.fetch) => new OpenAIProvider({ fetch, retryBackoffMs: 1 }),
    key: OPENAI_KEY,
    model: 'gpt-test-mini',
    url: 'https://api.openai.com/v1/chat/completions',
    expected: { max_completion_tokens: 1_024 },
    absent: ['max_tokens', 'temperature', 'reasoning_effort'],
  },
  {
    name: 'groq',
    make: (fetch: typeof globalThis.fetch) => new GroqProvider({ fetch, retryBackoffMs: 1 }),
    key: GROQ_KEY,
    model: 'openai/gpt-oss-test',
    url: 'https://api.groq.com/openai/v1/chat/completions',
    expected: { max_completion_tokens: 1_024, temperature: 0 },
    absent: ['max_tokens', 'reasoning_effort'],
  },
] as const;

describe.each(CASES)('$name chat wire format', (c) => {
  it('request: constant URL, Bearer key, system message first, OpenAI tools with tool_choice auto, provider output-cap field', async () => {
    const fake = scriptedFetch(completion({ content: 'ok' }));
    const service = c.make(fake.fetch).createService(c.key, c.model, { timeoutMs: 5_000 });
    expect(service).toBeInstanceOf(OpenAICompatibleLLMAdapter);
    await service.nextStep(step([{ role: 'system', content: 'SYS' }, { role: 'user', content: 'Q' }]));
    const sent = fake.sent[0];
    expect(sent?.url).toBe(c.url);
    expect(sent?.headers['authorization']).toBe(`Bearer ${c.key}`);
    expect(sent?.body).toMatchObject({ model: c.model, tool_choice: 'auto', ...c.expected });
    for (const field of c.absent) expect(sent?.body).not.toHaveProperty(field);
    expect((sent?.body?.['messages'] as unknown[])[0]).toEqual({ role: 'system', content: 'SYS' });
    const tools = sent?.body?.['tools'] as { type: string; function: { name: string; parameters: Record<string, unknown> } }[];
    expect(tools.map((tool) => [tool.type, tool.function.name])).toEqual(TOOLS.map((tool) => ['function', tool.name]));
    expect(tools[0]?.function.parameters).not.toHaveProperty('$schema');
  });

  it('no tools offered -> no tools and no tool_choice', async () => {
    const fake = scriptedFetch(completion({ content: 'ok' }));
    await c.make(fake.fetch).createService(c.key, c.model, { timeoutMs: 5_000 }).nextStep(step([{ role: 'user', content: 'Q' }], []));
    expect(fake.sent[0]?.body).not.toHaveProperty('tools');
    expect(fake.sent[0]?.body).not.toHaveProperty('tool_choice');
  });

  it('continuation: assistant tool_calls echoed, one role=tool message per result, then the final answer', async () => {
    const fake = scriptedFetch(completion({ content: 'Two customers found.' }, `${c.model}-0001`));
    const output = await c
      .make(fake.fetch)
      .createService(c.key, c.model, { timeoutMs: 5_000 })
      .nextStep(
        step([
          { role: 'system', content: 'SYS' },
          { role: 'user', content: 'Q' },
          {
            role: 'assistant',
            content: '',
            toolCalls: [
              { id: 'call_1', name: 'get_customer_metrics', arguments: { limit: 2 } },
              { id: 'call_2', name: 'predict_churn', arguments: { customer_ids: ['CUST-0001'] } },
            ],
          },
          { role: 'tool', toolCallId: 'call_1', content: '{"customers":[]}' },
          { role: 'tool', toolCallId: 'call_2', content: '{"predictions":[]}' },
        ]),
      );
    expect(output).toEqual({
      result: { type: 'final', summary: 'Two customers found.' },
      usage: { promptTokens: 10, completionTokens: 2 },
      reportedModel: `${c.model}-0001`,
    });
    const wire = fake.sent[0]?.body?.['messages'] as Record<string, unknown>[];
    expect(wire.slice(2)).toEqual([
      {
        role: 'assistant',
        content: null,
        tool_calls: [
          { id: 'call_1', type: 'function', function: { name: 'get_customer_metrics', arguments: '{"limit":2}' } },
          { id: 'call_2', type: 'function', function: { name: 'predict_churn', arguments: '{"customer_ids":["CUST-0001"]}' } },
        ],
      },
      { role: 'tool', tool_call_id: 'call_1', content: '{"customers":[]}' },
      { role: 'tool', tool_call_id: 'call_2', content: '{"predictions":[]}' },
    ]);
  });

  it('invalid tool-argument JSON is passed through as the raw string for the guard to reject', async () => {
    const fake = scriptedFetch(
      completion({
        content: null,
        tool_calls: [{ id: 'call_x', type: 'function', function: { name: 'predict_churn', arguments: '{"customer_ids": [' } }],
      }),
    );
    const { result } = await c.make(fake.fetch).createService(c.key, c.model, { timeoutMs: 5_000 }).nextStep(step([{ role: 'user', content: 'Q' }]));
    expect(result).toEqual({ type: 'tool_calls', calls: [{ id: 'call_x', name: 'predict_churn', arguments: '{"customer_ids": [' }] });
  });

  it('a reported model id outside the contract pattern is dropped', async () => {
    const fake = scriptedFetch(completion({ content: 'ok' }, 'bad model <script>'));
    const output = await c.make(fake.fetch).createService(c.key, c.model, { timeoutMs: 5_000 }).nextStep(step([{ role: 'user', content: 'Q' }]));
    expect(output).not.toHaveProperty('reportedModel');
  });

  it('a 400 naming the model is model_unavailable', async () => {
    const fake = scriptedFetch(json(400, { error: { message: `The model '${c.model}' does not exist`, code: 'model_not_found' } }));
    const error = await failure(c.make(fake.fetch).createService(c.key, c.model, { timeoutMs: 5_000 }).nextStep(step([{ role: 'user', content: 'Q' }])));
    expect(error).toMatchObject({ checkStatus: 'model_unavailable', meta: { upstreamCode: 'model_not_found' } });
    expect(fake.fn).toHaveBeenCalledTimes(1);
  });

  it('createService refuses a malformed model id', () => {
    expect(() => c.make(scriptedFetch().fetch).createService(c.key, 'not a model', { timeoutMs: 1_000 })).toThrow(RangeError);
  });
});

describe('the environment path is unchanged', () => {
  it('a hosted env provider keeps its preset fields and two retries on 429/502/503 only', async () => {
    const down = json(503, { error: { message: 'busy' } });
    const fake = scriptedFetch(down, down, down);
    const adapter = new OpenAICompatibleLLMAdapter({
      provider: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-6-luna',
      apiKey: OPENAI_KEY,
      timeoutMs: 5_000,
      retryBackoffMs: 1,
      fetch: fake.fetch,
    });
    expect(await failure(adapter.nextStep(step([{ role: 'user', content: 'Q' }])))).toMatchObject({ checkStatus: 'unavailable' });
    expect(fake.fn).toHaveBeenCalledTimes(3);
    expect(fake.sent[0]?.body).toMatchObject({ reasoning_effort: 'none', max_completion_tokens: 1_024 });
  });

  it('the env adapter does not retry network errors or HTTP 500', async () => {
    const fake = scriptedFetch(() => {
      throw new TypeError('fetch failed');
    });
    const adapter = new OpenAICompatibleLLMAdapter({ provider: 'groq', baseUrl: 'https://api.groq.com/openai/v1', model: 'm', apiKey: GROQ_KEY, timeoutMs: 5_000, fetch: fake.fetch });
    expect(await failure(adapter.nextStep(step([{ role: 'user', content: 'Q' }])))).toMatchObject({ meta: { reason: 'network' }, checkStatus: 'unavailable' });
    expect(fake.fn).toHaveBeenCalledTimes(1);
  });

  it("'xai' without a request profile is refused (there is no environment preset for it)", () => {
    expect(
      () => new OpenAICompatibleLLMAdapter({ provider: 'xai', baseUrl: 'https://api.x.ai/v1', model: 'grok', apiKey: XAI_KEY, timeoutMs: 1_000 }),
    ).toThrow("No request profile for LLM provider 'xai'");
  });
});
