/** Registry, status classification, the offline provider and log redaction. No network. */
import { Writable } from 'node:stream';
import { MANAGED_LLM_PROVIDERS, PROVIDER_CHECK_STATUSES } from '../src/domain/analytics/llmProviders.js';
import { LlmTimeoutError, LlmUpstreamError } from '../src/domain/errors/AppError.js';
import { LocalRuleLLMAdapter } from '../src/infrastructure/llm/LocalRuleLLMAdapter.js';
import { LocalRuleProvider } from '../src/infrastructure/llm/providers/LocalRuleProvider.js';
import {
  checkStatusOfError,
  classifyStatus,
  statusForReason,
} from '../src/infrastructure/llm/providers/providerAdapter.js';
import { createProviderAdapters, PROVIDER_ADAPTERS, REGISTRY_ENTRIES } from '../src/infrastructure/llm/providers/providerRegistry.js';
import { createLogger } from '../src/infrastructure/logging/logger.js';
import { GROQ_KEY, json, scriptedFetch } from './fakes/providerFetch.js';

const opts = () => ({ signal: new AbortController().signal, timeoutMs: 1_000 });

describe('classifyStatus (section 7.2)', () => {
  it.each([
    [401, '', 'auth_failed'],
    [403, '', 'auth_failed'],
    [400, 'Incorrect API key provided', 'auth_failed'],
    [404, '', 'model_unavailable'],
    [400, 'The model `x` does not exist', 'model_unavailable'],
    [400, 'messages: field required', 'error'],
    [408, '', 'timeout'],
    [429, '', 'rate_limited'],
    [500, '', 'unavailable'],
    [503, '', 'unavailable'],
    [529, '', 'unavailable'],
    [409, '', 'error'],
    [422, '', 'error'],
  ] as const)('HTTP %d %j -> %s', (status, hint, expected) => {
    expect(classifyStatus(status, hint)).toBe(expected);
  });

  it('maps transport reasons and errors to fixed statuses only', () => {
    expect(statusForReason('network')).toBe('unavailable');
    for (const reason of ['invalid_json', 'unexpected_response_shape', 'response_too_large', 'empty_completion', 'blocked']) {
      expect(statusForReason(reason)).toBe('bad_response');
    }
    expect(statusForReason('something_new')).toBe('error');
    expect(checkStatusOfError(new LlmTimeoutError('xai', 10))).toBe('timeout');
    expect(checkStatusOfError(new LlmUpstreamError('xai', { reason: 'network' }))).toBe('unavailable');
    expect(checkStatusOfError(new LlmUpstreamError('xai', { reason: 'http_error', status: 429, checkStatus: 'rate_limited' }))).toBe('rate_limited');
    expect(checkStatusOfError(new Error('bug'))).toBe('error');
    for (const status of ['auth_failed', 'timeout', 'error'] as const) expect(PROVIDER_CHECK_STATUSES).toContain(status);
  });
});

describe('provider registry', () => {
  it('has one adapter per managed provider, ids matching their keys', () => {
    expect(Object.keys(PROVIDER_ADAPTERS).sort()).toEqual([...MANAGED_LLM_PROVIDERS].sort());
    for (const [id, adapter] of Object.entries(PROVIDER_ADAPTERS)) expect(adapter.id).toBe(id);
    expect(Object.isFrozen(PROVIDER_ADAPTERS)).toBe(true);
  });

  it('REGISTRY_ENTRIES follow MANAGED_LLM_PROVIDERS order with labels, key needs and cost notes', () => {
    expect(REGISTRY_ENTRIES).toEqual([
      { provider: 'xai', label: 'xAI (Grok)', requiresKey: true, inferenceTestCostNote: 'Sends one short prompt to xAI (Grok). The provider may charge for it.' },
      { provider: 'anthropic', label: 'Anthropic (Claude)', requiresKey: true, inferenceTestCostNote: 'Sends one short prompt to Anthropic (Claude). The provider may charge for it.' },
      { provider: 'openai', label: 'OpenAI', requiresKey: true, inferenceTestCostNote: 'Sends one short prompt to OpenAI. The provider may charge for it.' },
      { provider: 'gemini', label: 'Google Gemini', requiresKey: true, inferenceTestCostNote: 'Sends one short prompt to Google Gemini. The provider may charge for it.' },
      { provider: 'groq', label: 'Groq', requiresKey: true, inferenceTestCostNote: 'Sends one short prompt to Groq. The provider may charge for it.' },
      { provider: 'local-rule', label: 'Offline rule engine (not a language model)', requiresKey: false, inferenceTestCostNote: null },
    ]);
  });

  it('production adapters resolve the global fetch per call (here a spy; nothing leaves the process)', async () => {
    const spy = jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ data: [{ id: 'llama-test' }] }), { status: 200 }));
    try {
      const result = await PROVIDER_ADAPTERS.groq.listModels(GROQ_KEY, opts());
      expect(result).toEqual({ status: 'ok', models: [{ id: 'llama-test' }] });
      expect(spy).toHaveBeenCalledWith('https://api.groq.com/openai/v1/models', expect.objectContaining({ method: 'GET' }));
    } finally {
      spy.mockRestore();
    }
  });

  it('createProviderAdapters injects test dependencies into every keyed adapter', async () => {
    const fake = scriptedFetch(json(200, { data: [{ id: 'grok-x' }] }));
    const adapters = createProviderAdapters({ fetch: fake.fetch });
    expect((await adapters.xai.listModels('xai-key-0123456789', opts())).models).toEqual([{ id: 'grok-x' }]);
    expect(fake.sent[0]?.url).toBe('https://api.x.ai/v1/models');
  });
});

describe('LocalRuleProvider', () => {
  const provider = new LocalRuleProvider();

  it('needs no key and lists its one fixed model', async () => {
    expect([provider.id, provider.requiresKey, provider.label]).toEqual(['local-rule', false, 'Offline rule engine (not a language model)']);
    expect(await provider.listModels(undefined, opts())).toEqual({
      status: 'ok',
      models: [{ id: 'baseline-keyword-router-v1', label: 'Keyword router (offline)' }],
    });
  });

  it('inference test: ok with latency and no usage; another model id is model_unavailable', async () => {
    const result = await provider.testInference(undefined, 'baseline-keyword-router-v1', opts());
    expect(result).toEqual({ status: 'ok', modelId: 'baseline-keyword-router-v1', latencyMs: expect.any(Number) });
    expect((await provider.testInference(undefined, 'gpt-x', opts())).status).toBe('model_unavailable');
  });

  it('createService returns the offline engine; a wrong model id is refused', () => {
    const service = provider.createService(undefined, 'baseline-keyword-router-v1', { timeoutMs: 1_000 });
    expect(service).toBeInstanceOf(LocalRuleLLMAdapter);
    expect([service.provider, service.model]).toEqual(['local-rule', 'baseline-keyword-router-v1']);
    expect(() => provider.createService(undefined, 'gpt-x', { timeoutMs: 1_000 })).toThrow(RangeError);
  });

  it('never touches the network and honours an aborted caller', async () => {
    const spy = jest.spyOn(globalThis, 'fetch');
    try {
      await provider.listModels(undefined, opts());
      await provider.testInference(undefined, 'baseline-keyword-router-v1', opts());
      expect(spy).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
    const controller = new AbortController();
    controller.abort(new Error('gone'));
    await expect(provider.listModels(undefined, { signal: controller.signal, timeoutMs: 1_000 })).rejects.toThrow('gone');
  });
});

describe('log redaction of provider credentials (section 5)', () => {
  it('censors authorization, x-api-key, x-goog-api-key and apiKey wherever they are logged', () => {
    const lines: string[] = [];
    const destination = new Writable({
      write(chunk, _encoding, callback) {
        lines.push(String(chunk));
        callback();
      },
    });
    const logger = createLogger({ level: 'info', service: 't', instanceId: 'i', nodeEnv: 'test', destination });
    logger.info(
      {
        headers: { authorization: 'Bearer S1-secret', 'x-api-key': 'S2-secret', 'x-goog-api-key': 'S3-secret' },
        req: { body: { provider: 'xai', apiKey: 'S4-secret' }, headers: { 'x-goog-api-key': 'S5-secret', 'x-api-key': 'S6-secret' } },
        upstream: { request: { headers: { 'x-api-key': 'S7-secret', 'x-goog-api-key': 'S8-secret' } } },
        apiKey: 'S9-secret',
      },
      'provider call',
    );
    const out = lines.join('');
    expect(out).toContain('"provider":"xai"');
    expect(out).not.toMatch(/S\d-secret/);
    expect(out.match(/\[REDACTED\]/g)?.length).toBe(9);
  });
});
