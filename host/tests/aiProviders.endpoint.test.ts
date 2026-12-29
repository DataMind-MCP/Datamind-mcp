/**
 * Custom endpoint of an admin-managed configuration (anthropic gateways such as
 * FableAI): accepted for anthropic only, canonicalised, used for every check and
 * for the service the resolver builds, bound into the sealed key's AAD (a changed
 * stored endpoint cannot open the key), and the key is required to change it.
 */
import { endpointBinding } from '../src/domain/analytics/llmProviders.js';
import { ADMIN, TEST_KEY, OTHER_KEY, harness } from './fakes/aiProviderHarness.js';

const FABLE = { baseUrl: 'https://api.fableaiapi.com', authScheme: 'bearer' } as const;

describe('AI provider endpoint (anthropic gateways)', () => {
  it('create: the endpoint is canonicalised, used for the check, stored and returned (not secret)', async () => {
    const h = harness();
    h.fakes.anthropic.validKeys.add(TEST_KEY);
    const summary = await h.service.create(
      ADMIN,
      { provider: 'anthropic', apiKey: TEST_KEY, modelId: 'anthropic-model-1', endpoint: { baseUrl: 'https://api.fableaiapi.com/', authScheme: 'bearer' } },
      h.ctx,
    );
    expect(summary.endpoint).toEqual(FABLE);
    expect(h.fakes.anthropic.endpoints).toEqual([{ op: 'listModels', endpoint: FABLE }]);
    expect(JSON.stringify(summary)).not.toContain(TEST_KEY);
    const stored = await h.repository.getSealedKey(summary.id);
    expect(stored?.endpoint).toEqual(FABLE);
  });

  it('activation and the resolver build the service with the stored endpoint; the key opens with it in the AAD', async () => {
    const h = harness();
    h.fakes.anthropic.validKeys.add(TEST_KEY);
    const { id } = await h.service.create(ADMIN, { provider: 'anthropic', apiKey: TEST_KEY, modelId: 'anthropic-model-1', endpoint: FABLE }, h.ctx);
    await h.service.activate(ADMIN, id, h.ctx);
    expect(h.fakes.anthropic.endpoints.filter((e) => e.op === 'createService')).toEqual([{ op: 'createService', endpoint: FABLE }]);
    // A cold resolver (another instance, or after a restart) builds the same service.
    const service = await h.resolver.buildService({ id, provider: 'anthropic', modelId: 'anthropic-model-1' });
    expect(service.provider).toBe('anthropic');
    expect(h.fakes.anthropic.endpoints.at(-1)).toEqual({ op: 'createService', endpoint: FABLE });
    expect(h.sealer?.opened.at(-1)).toEqual({ configId: id, provider: 'anthropic', endpoint: endpointBinding(FABLE) });
  });

  it('a tampered stored endpoint cannot open the key (fails closed, the key is never sent elsewhere)', async () => {
    const h = harness();
    h.fakes.anthropic.validKeys.add(TEST_KEY);
    const { id } = await h.service.create(ADMIN, { provider: 'anthropic', apiKey: TEST_KEY, modelId: 'anthropic-model-1', endpoint: FABLE }, h.ctx);
    const row = h.repository.rows.get(id);
    if (!row) throw new Error('missing row');
    row.endpoint = { baseUrl: 'https://attacker.example', authScheme: 'bearer' };
    await expect(h.resolver.buildService({ id, provider: 'anthropic', modelId: 'anthropic-model-1' })).rejects.toMatchObject({
      code: 'LLM_NOT_AVAILABLE',
    });
    expect(h.fakes.anthropic.endpoints.some((e) => e.endpoint?.baseUrl === 'https://attacker.example')).toBe(false);
  });

  it('existing configurations without an endpoint keep working (same AAD as before)', async () => {
    const h = harness();
    const id = await h.seed('groq', 'groq-model-1', TEST_KEY);
    const service = await h.resolver.buildService({ id, provider: 'groq', modelId: 'groq-model-1' });
    expect(service.provider).toBe('groq');
    expect(h.fakes.groq.endpoints.at(-1)).toEqual({ op: 'createService', endpoint: undefined });
  });

  it('is refused for every provider except anthropic', async () => {
    const h = harness();
    h.fakes.groq.validKeys.add(TEST_KEY);
    await expect(
      h.service.create(ADMIN, { provider: 'groq', apiKey: TEST_KEY, modelId: 'groq-model-1', endpoint: FABLE }, h.ctx),
    ).rejects.toMatchObject({ code: 'SEMANTIC_VALIDATION_ERROR', details: { issues: [expect.objectContaining({ code: 'ENDPOINT_NOT_ALLOWED' })] } });
    await expect(h.service.test(ADMIN, { provider: 'openai', apiKey: TEST_KEY, endpoint: FABLE }, h.ctx)).rejects.toMatchObject({
      details: { issues: [expect.objectContaining({ code: 'ENDPOINT_NOT_ALLOWED' })] },
    });
    expect(h.fakes.groq.listModelsKeys).toEqual([]);
  });

  it.each(['http://api.fableaiapi.com', 'https://api.fableaiapi.com/v1', 'https://x.example/v1/messages'])(
    'a base URL that is not a bare https origin is refused: %s',
    async (baseUrl) => {
      const h = harness();
      await expect(
        h.service.create(ADMIN, { provider: 'anthropic', apiKey: TEST_KEY, modelId: 'anthropic-model-1', endpoint: { baseUrl, authScheme: 'bearer' } }, h.ctx),
      ).rejects.toMatchObject({ details: { issues: [expect.objectContaining({ code: 'INVALID_BASE_URL' })] } });
      expect(h.fakes.anthropic.listModelsKeys).toEqual([]);
    },
  );

  it.each(['https://gw.example.com', 'https://127.0.0.1', 'https://169.254.169.254', 'https://localhost', 'https://api.fableaiapi.com:8443'])(
    'a gateway outside the operator allowlist, an IP literal or a port is refused before any provider call: %s',
    async (baseUrl) => {
      const h = harness();
      h.fakes.anthropic.validKeys.add(TEST_KEY);
      for (const call of [
        () => h.service.create(ADMIN, { provider: 'anthropic', apiKey: TEST_KEY, modelId: 'anthropic-model-1', endpoint: { baseUrl, authScheme: 'bearer' } }, h.ctx),
        () => h.service.test(ADMIN, { provider: 'anthropic', apiKey: TEST_KEY, endpoint: { baseUrl, authScheme: 'bearer' } }, h.ctx),
      ]) {
        await expect(call()).rejects.toMatchObject({ details: { issues: [expect.objectContaining({ code: 'INVALID_BASE_URL' })] } });
      }
      expect(h.fakes.anthropic.listModelsKeys).toEqual([]);
    },
  );

  it('a host the operator added to LLM_GATEWAY_ALLOWED_HOSTS is accepted (exact match only)', async () => {
    const h = harness({ gatewayAllowedHosts: ['api.anthropic.com', 'api.fableaiapi.com', 'gw.example.com'] });
    h.fakes.anthropic.validKeys.add(TEST_KEY);
    const summary = await h.service.create(
      ADMIN,
      { provider: 'anthropic', apiKey: TEST_KEY, modelId: 'anthropic-model-1', endpoint: { baseUrl: 'https://gw.example.com', authScheme: 'x-api-key' } },
      h.ctx,
    );
    expect(summary.endpoint).toEqual({ baseUrl: 'https://gw.example.com', authScheme: 'x-api-key' });
    await expect(
      h.service.test(ADMIN, { provider: 'anthropic', apiKey: TEST_KEY, endpoint: { baseUrl: 'https://sub.gw.example.com', authScheme: 'bearer' } }, h.ctx),
    ).rejects.toMatchObject({ details: { issues: [expect.objectContaining({ code: 'INVALID_BASE_URL' })] } });
  });

  it('changing the endpoint needs the key again; with it, key and endpoint change together', async () => {
    const h = harness();
    h.fakes.anthropic.validKeys.add(TEST_KEY);
    h.fakes.anthropic.validKeys.add(OTHER_KEY);
    const { id } = await h.service.create(ADMIN, { provider: 'anthropic', apiKey: TEST_KEY, modelId: 'anthropic-model-1' }, h.ctx);
    await expect(h.service.update(ADMIN, id, { endpoint: FABLE }, h.ctx)).rejects.toMatchObject({
      details: { issues: [expect.objectContaining({ code: 'API_KEY_REQUIRED' })] },
    });
    const updated = await h.service.update(ADMIN, id, { endpoint: FABLE, apiKey: OTHER_KEY }, h.ctx);
    expect(updated.endpoint).toEqual(FABLE);
    expect(h.fakes.anthropic.endpoints.at(-1)).toEqual({ op: 'listModels', endpoint: FABLE });
    // Back to Anthropic's own API.
    const reverted = await h.service.update(ADMIN, id, { endpoint: null, apiKey: OTHER_KEY }, h.ctx);
    expect(reverted.endpoint).toBeUndefined();
    const service = await h.resolver.buildService({ id, provider: 'anthropic', modelId: 'anthropic-model-1' });
    expect(service.provider).toBe('anthropic');
  });

  it('model refresh and the inference test use the stored endpoint', async () => {
    const h = harness();
    h.fakes.anthropic.validKeys.add(TEST_KEY);
    const { id } = await h.service.create(ADMIN, { provider: 'anthropic', apiKey: TEST_KEY, modelId: 'anthropic-model-1', endpoint: FABLE }, h.ctx);
    await h.service.refreshModels(ADMIN, id, h.ctx);
    await h.service.inferenceTest(ADMIN, id, h.ctx);
    expect(h.fakes.anthropic.endpoints.slice(-2)).toEqual([
      { op: 'listModels', endpoint: FABLE },
      { op: 'testInference', endpoint: FABLE },
    ]);
  });
});
