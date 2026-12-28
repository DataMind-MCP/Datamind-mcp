/**
 * Behaviour every keyed managed provider (xai, anthropic, openai, gemini,
 * groq) must share, run against each provider's own wire format. Mocked
 * fetch only: nothing here reaches a real provider.
 */
import { LlmTimeoutError, LlmUpstreamError } from '../src/domain/errors/AppError.js';
import type { LlmMessage, LlmStepRequest } from '../src/domain/interfaces/ILLMService.js';
import type { McpToolDescriptor } from '../src/domain/interfaces/IMcpClient.js';
import { INFERENCE_PROBE_PROMPT, INFERENCE_PROBE_TOOL } from '../src/infrastructure/llm/providers/providerAdapter.js';
import { MockMcpClient } from '../src/infrastructure/mcp/MockMcpClient.js';
import {
  everything,
  failure,
  FIXTURES,
  hang,
  json,
  networkFailure,
  raw,
  scriptedFetch,
  type ProviderFixture,
  type Reply,
  type WireCall,
} from './fakes/providerFetch.js';

let TOOLS: readonly McpToolDescriptor[] = [];
beforeAll(async () => {
  TOOLS = await new MockMcpClient({ latencyMs: 0 }).discoverTools({ traceId: 't', signal: new AbortController().signal });
});

const opts = (timeoutMs = 5_000, signal = new AbortController().signal) => ({ signal, timeoutMs });
const deps = (fetchImpl: typeof fetch) => ({ fetch: fetchImpl, retryBackoffMs: 1, random: () => 0 });

const messages = (prompt = 'Which customers will churn?'): LlmMessage[] => [
  { role: 'system', content: 'You are DataMind.' },
  { role: 'user', content: prompt },
];

const step = (overrides: Partial<LlmStepRequest> = {}): LlmStepRequest => ({
  messages: messages(),
  tools: TOOLS,
  traceId: 't-1',
  signal: new AbortController().signal,
  ...overrides,
});

const expectedId = (fixture: ProviderFixture, call: WireCall, index: number): string =>
  fixture.id === 'gemini' ? `gemini_${index + 1}` : call.id;

describe.each(FIXTURES.map((fixture) => [fixture.id, fixture] as const))('%s adapter (mocked fetch)', (_name, fixture) => {
  const adapterWith = (...replies: Reply[]) => {
    const fake = scriptedFetch(...replies);
    return { ...fake, adapter: fixture.make(deps(fake.fetch)) };
  };
  const serviceWith = (...replies: Reply[]) => {
    const fake = scriptedFetch(...replies);
    const service = fixture.make(deps(fake.fetch)).createService(fixture.key, fixture.model, { timeoutMs: 5_000 });
    return { ...fake, service };
  };
  const expectKeyHidden = (value: unknown) => expect(everything(value)).not.toContain(fixture.key);

  // ---- credential check ----

  it('identifies itself and needs a key', () => {
    const adapter = fixture.make({});
    expect([adapter.id, adapter.requiresKey]).toEqual([fixture.id, true]);
  });

  it('listModels ok: GET to the constant base URL, key in the provider header only, models parsed and filtered', async () => {
    const { adapter, sent } = adapterWith(json(200, fixture.modelsOk));
    const result = await adapter.listModels(fixture.key, opts());
    expect(result.status).toBe('ok');
    expect(result.models.map((model) => model.id)).toEqual(fixture.expectedModelIds);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.method).toBe('GET');
    expect(sent[0]?.url).toBe(fixture.modelsUrl);
    expect(sent[0]?.url).not.toContain(fixture.key);
    const [header, value] = fixture.authHeader;
    expect(sent[0]?.headers[header]).toBe(value);
    // The key is in exactly one header.
    expect(Object.values(sent[0]?.headers ?? {}).filter((v) => v.includes(fixture.key))).toHaveLength(1);
  });

  it('listModels without a key: auth_failed and no network call', async () => {
    const { adapter, fn } = adapterWith();
    expect(await adapter.listModels(undefined, opts())).toMatchObject({ status: 'auth_failed', models: [] });
    expect(await adapter.listModels('', opts())).toMatchObject({ status: 'auth_failed' });
    expect(fn).not.toHaveBeenCalled();
  });

  it.each([
    [401, 'auth_failed'],
    [403, 'auth_failed'],
    [404, 'model_unavailable'],
  ] as const)('listModels HTTP %d -> %s, no retry, key redacted from the diagnostic', async (status, expected) => {
    const echo = `Invalid credentials ${fixture.key}`;
    const { adapter, fn } = adapterWith(json(status, fixture.errorBody(status, echo)));
    const result = await adapter.listModels(fixture.key, opts());
    expect(result).toMatchObject({ status: expected, models: [] });
    expect(fn).toHaveBeenCalledTimes(1);
    expect(result.diagnostic).toMatchObject({ status, checkStatus: expected });
    expectKeyHidden(result);
  });

  it('listModels 429 with Retry-After within the budget: one retry, then ok', async () => {
    const { adapter, fn } = adapterWith(json(429, fixture.errorBody(429, 'slow down'), { 'retry-after': '0' }), json(200, fixture.modelsOk));
    expect((await adapter.listModels(fixture.key, opts())).status).toBe('ok');
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('listModels 429 without Retry-After: at most one retry, then rate_limited', async () => {
    const limited = json(429, fixture.errorBody(429, 'slow down'));
    const { adapter, fn } = adapterWith(limited, limited);
    expect((await adapter.listModels(fixture.key, opts())).status).toBe('rate_limited');
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('listModels 429 with a Retry-After longer than the budget: no retry', async () => {
    const { adapter, fn } = adapterWith(json(429, fixture.errorBody(429, 'slow down'), { 'retry-after': '30' }));
    expect((await adapter.listModels(fixture.key, opts(2_000))).status).toBe('rate_limited');
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('listModels 5xx then ok on the retry', async () => {
    const { adapter, fn } = adapterWith(json(503, fixture.errorBody(503, 'busy')), json(200, fixture.modelsOk));
    expect((await adapter.listModels(fixture.key, opts())).status).toBe('ok');
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('listModels 5xx twice -> unavailable', async () => {
    const down = json(500, fixture.errorBody(500, 'boom'));
    const { adapter, fn } = adapterWith(down, down);
    expect((await adapter.listModels(fixture.key, opts())).status).toBe('unavailable');
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('listModels network error -> unavailable, credentials in the error text redacted', async () => {
    const fail = networkFailure(`connect ECONNREFUSED while sending ${fixture.key}`);
    const { adapter, fn } = adapterWith(fail, fail);
    const result = await adapter.listModels(fixture.key, opts());
    expect(result.status).toBe('unavailable');
    expect(result.diagnostic).toMatchObject({ reason: 'network' });
    expect(fn).toHaveBeenCalledTimes(2);
    expectKeyHidden(result);
  });

  it('listModels timeout (the budget runs out) -> timeout, in-flight request aborted', async () => {
    const { adapter, sent } = adapterWith(hang);
    const result = await adapter.listModels(fixture.key, opts(50));
    expect(result.status).toBe('timeout');
    expect(result.diagnostic).toMatchObject({ code: 'LLM_UPSTREAM_TIMEOUT' });
    expect(sent[0]?.signal.aborted).toBe(true);
  });

  it('listModels malformed JSON -> bad_response; unexpected shape -> bad_response', async () => {
    const first = adapterWith(raw(200, '<html>gateway</html>'));
    expect(await first.adapter.listModels(fixture.key, opts())).toMatchObject({ status: 'bad_response', diagnostic: { reason: 'invalid_json' } });
    const second = adapterWith(json(200, fixture.wrongShape));
    expect(await second.adapter.listModels(fixture.key, opts())).toMatchObject({
      status: 'bad_response',
      diagnostic: { reason: 'unexpected_response_shape' },
    });
  });

  it('listModels: an aborted caller rejects with its reason and is not retried', async () => {
    const controller = new AbortController();
    const { adapter, fn } = adapterWith((request) => {
      setTimeout(() => controller.abort(new Error('client disconnected')), 5);
      return hang(request);
    });
    const error = await failure(adapter.listModels(fixture.key, opts(5_000, controller.signal)));
    expect((error as Error).message).toBe('client disconnected');
    expect(fn).toHaveBeenCalledTimes(1);
  });

  // ---- inference test ----

  it('testInference: one tiny prompt, the probe tool, 16 output tokens; reports model, latency and usage, never the text', async () => {
    const { adapter, sent } = adapterWith(json(200, fixture.textReply('OK')));
    const result = await adapter.testInference(fixture.key, fixture.model, opts());
    expect(result).toEqual({
      status: 'ok',
      modelId: fixture.reportedModel,
      latencyMs: expect.any(Number),
      usage: { inputTokens: 120, outputTokens: 30 },
    });
    expect(JSON.stringify(result)).not.toContain('"OK"');
    expect(sent).toHaveLength(1);
    expect(sent[0]?.method).toBe('POST');
    expect(sent[0]?.url).toBe(fixture.chatUrl);
    expect(fixture.maxTokens(sent[0]?.body ?? {})).toBe(16);
    expect(JSON.stringify(sent[0]?.body)).toContain(INFERENCE_PROBE_PROMPT);
    // A question always offers the MCP tools, so the test offers one too (P6 Groq regression).
    expect(sent[0]?.body).toHaveProperty('tools');
    expect(JSON.stringify((sent[0]?.body as Record<string, unknown>)['tools'])).toContain(INFERENCE_PROBE_TOOL.name);
    expect(sent[0]?.headers[fixture.authHeader[0]]).toBe(fixture.authHeader[1]);
  });
  it('testInference: a model that rejects tool definitions fails as model_unavailable (not ok)', async () => {
    const { adapter } = adapterWith(json(400, fixture.errorBody(400, '`tool calling` is not supported with this model')));
    const result = await adapter.testInference(fixture.key, fixture.model, opts());
    expect(result).toMatchObject({ status: 'model_unavailable', modelId: fixture.model });
    expectKeyHidden(result);
  });

  it('testInference failures map to fixed statuses with the requested model id', async () => {
    const { adapter } = adapterWith(json(401, fixture.errorBody(401, `bad key ${fixture.key}`)));
    const result = await adapter.testInference(fixture.key, fixture.model, opts());
    expect(result).toMatchObject({ status: 'auth_failed', modelId: fixture.model });
    expectKeyHidden(result);
  });

  it('testInference refuses a malformed model id without a network call', async () => {
    const { adapter, fn } = adapterWith();
    expect((await adapter.testInference(fixture.key, 'bad model id!', opts())).status).toBe('model_unavailable');
    expect(fn).not.toHaveBeenCalled();
  });

  // ---- chat service ----

  it('createService: provider = the managed id, model = the configured id; refuses a missing key', () => {
    const service = fixture.make({}).createService(fixture.key, fixture.model, { timeoutMs: 1_000 });
    expect([service.provider, service.model]).toEqual([fixture.id, fixture.model]);
    expect(() => fixture.make({}).createService(undefined, fixture.model, { timeoutMs: 1_000 })).toThrow('needs an API key');
  });

  it('text final answer, usage and reported model mapped', async () => {
    const { service, sent } = serviceWith(json(200, fixture.textReply('  Five enterprise customers.  ')));
    const output = await service.nextStep(step());
    expect(output).toEqual({
      result: { type: 'final', summary: 'Five enterprise customers.' },
      usage: { promptTokens: 120, completionTokens: 30 },
      reportedModel: fixture.reportedModel,
    });
    expect(sent[0]?.url).toBe(fixture.chatUrl);
    expect(sent[0]?.url).not.toContain(fixture.key);
    expect(fixture.maxTokens(sent[0]?.body ?? {})).toBe(1_024);
  });

  it('single and parallel tool calls are parsed with ids and arguments', async () => {
    const calls: WireCall[] = [
      { id: 'call_a', name: 'get_customer_metrics', args: { filter_params: { plan_tier: 'enterprise' }, limit: 5 } },
      { id: 'call_b', name: 'predict_churn', args: { customer_ids: ['CUST-0002'] } },
    ];
    const { service } = serviceWith(json(200, fixture.toolReply(calls.slice(0, 1))), json(200, fixture.toolReply(calls)));
    const single = await service.nextStep(step());
    expect(single.result).toEqual({
      type: 'tool_calls',
      calls: [{ id: expectedId(fixture, calls[0]!, 0), name: 'get_customer_metrics', arguments: calls[0]?.args }],
    });
    const parallel = await service.nextStep(step());
    expect(parallel.result.type).toBe('tool_calls');
    if (parallel.result.type !== 'tool_calls') return;
    expect(parallel.result.calls.map((call) => [call.name, call.arguments])).toEqual(calls.map((call) => [call.name, call.args]));
    expect(new Set(parallel.result.calls.map((call) => call.id)).size).toBe(2);
  });

  it('a provider error during a question is a 502 LLM_UPSTREAM_ERROR with a fixed status and no key anywhere', async () => {
    const { service, fn } = serviceWith(json(401, fixture.errorBody(401, `Incorrect API key provided: ${fixture.key}`)));
    const error = await failure(service.nextStep(step()));
    expect(error).toBeInstanceOf(LlmUpstreamError);
    expect(error).toMatchObject({ statusCode: 502, code: 'LLM_UPSTREAM_ERROR', checkStatus: 'auth_failed', details: { provider: fixture.id } });
    expect(fn).toHaveBeenCalledTimes(1);
    expectKeyHidden(error);
  });

  it('5xx then ok on the single retry; a second 5xx is not retried again', async () => {
    const ok = serviceWith(json(503, fixture.errorBody(503, 'busy')), json(200, fixture.textReply('recovered')));
    expect((await ok.service.nextStep(step())).result).toEqual({ type: 'final', summary: 'recovered' });
    expect(ok.fn).toHaveBeenCalledTimes(2);

    const down = json(503, fixture.errorBody(503, 'busy'));
    const bad = serviceWith(down, down, down);
    expect(await failure(bad.service.nextStep(step()))).toMatchObject({ upstreamStatus: 503, checkStatus: 'unavailable' });
    expect(bad.fn).toHaveBeenCalledTimes(2);
  });

  it('the time budget ends in 504 LLM_UPSTREAM_TIMEOUT', async () => {
    const fake = scriptedFetch(hang);
    const service = fixture.make(deps(fake.fetch)).createService(fixture.key, fixture.model, { timeoutMs: 50 });
    const error = await failure(service.nextStep(step()));
    expect(error).toBeInstanceOf(LlmTimeoutError);
    expect(error).toMatchObject({ statusCode: 504, details: { provider: fixture.id, timeoutMs: 50 } });
  });

  it('abort mid-request rejects with the abort reason and is not retried', async () => {
    const controller = new AbortController();
    const { service, fn } = serviceWith((request) => {
      setTimeout(() => controller.abort(new Error('client disconnected')), 5);
      return hang(request);
    });
    const error = await failure(service.nextStep(step({ signal: controller.signal })));
    expect((error as Error).message).toBe('client disconnected');
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('malformed JSON and unexpected shapes are bad_response (not retried)', async () => {
    const first = serviceWith(raw(200, 'not json'));
    expect(await failure(first.service.nextStep(step()))).toMatchObject({ checkStatus: 'bad_response', meta: { reason: 'invalid_json' } });
    expect(first.fn).toHaveBeenCalledTimes(1);
    const second = serviceWith(json(200, fixture.wrongShape));
    expect(await failure(second.service.nextStep(step()))).toMatchObject({
      checkStatus: 'bad_response',
      meta: { reason: 'unexpected_response_shape' },
    });
  });

  it('an empty answer is bad_response (empty_completion)', async () => {
    const { service } = serviceWith(json(200, fixture.textReply('   ')));
    expect(await failure(service.nextStep(step()))).toMatchObject({ checkStatus: 'bad_response', meta: { reason: 'empty_completion' } });
  });

  it('PII in tool output is masked and long output truncated before it leaves', async () => {
    const { service, sent } = serviceWith(json(200, fixture.textReply('done')));
    await service.nextStep(
      step({
        messages: [
          ...messages(),
          { role: 'assistant', content: '', toolCalls: [{ id: 'c1', name: 'get_customer_metrics', arguments: { limit: 5 } }] },
          { role: 'tool', toolCallId: 'c1', content: `contact jane.doe@example.org ${'x'.repeat(20_000)}` },
        ],
      }),
    );
    const text = JSON.stringify(sent[0]?.body);
    expect(text).toContain('j***@example.org');
    expect(text).not.toContain('jane.doe');
    expect(text).toContain('[truncated');
  });
});
