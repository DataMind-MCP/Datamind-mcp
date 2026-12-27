/**
 * AiProviderAdminService behaviour per endpoint, as its header documents
 * (REST 1.1.0 admin.aiProviders.*, AI_PROVIDER_MANAGEMENT.md sections 3.2, 5-7).
 * Fake adapters only: no provider network calls.
 */
import { randomUUID } from 'node:crypto';
import type { Principal } from '../src/domain/entities/principal.js';
import { AppError } from '../src/domain/errors/AppError.js';
import { ADMIN_AUDIT_CODE_PATTERN } from '../src/domain/interfaces/IAdminAuditRepository.js';
import { CredentialUnavailableError } from '../src/domain/interfaces/ICredentialSealer.js';
import {
  aiProvidersDataSchema,
  inferenceTestDataSchema,
  providerConfigSummarySchema,
  providerModelsDataSchema,
} from '../src/domain/rest/restContract.schemas.js';
import type { FakeLlmService } from './fakes/fakeProviderAdapters.js';
import {
  ADMIN,
  ANALYST,
  Clock,
  harness,
  LOCAL_RULE_MODEL_ID,
  OTHER_KEY,
  TEST_KEY,
  VIEWER,
  type Harness,
  type HarnessOptions,
} from './fakes/aiProviderHarness.js';
import { captureLogger } from './helpers.js';

const SUMMARY_KEYS = [
  'active',
  'createdAt',
  'enabled',
  'id',
  'keyConfigured',
  'label',
  'lastInferenceStatus',
  'lastInferenceTestAt',
  'lastValidatedAt',
  'lastValidationStatus',
  'modelId',
  'provider',
  'updatedAt',
];
const AUDIT_KEYS = ['action', 'actorId', 'code', 'outcome', 'provider', 'targetId', 'targetType', 'traceId'];

function setup(options: HarnessOptions = {}): Harness {
  const h = harness(options);
  for (const fake of Object.values(h.fakes)) {
    fake.validKeys.add(TEST_KEY);
    fake.validKeys.add(OTHER_KEY);
  }
  return h;
}

/** Every error thrown in a test, to check none carries a key. */
const thrown: unknown[] = [];

async function failure(promise: Promise<unknown>): Promise<AppError> {
  try {
    await promise;
  } catch (error) {
    thrown.push(error);
    if (error instanceof AppError) return error;
    throw error;
  }
  throw new Error('expected the call to fail');
}

const issueCodes = (error: AppError) =>
  ((error.details as { issues?: { code: string }[] } | undefined)?.issues ?? []).map((issue) => issue.code);

const parsed = <T>(schema: { safeParse: (value: unknown) => { success: boolean; error?: { issues: unknown[] } } }, value: T): T => {
  const result = schema.safeParse(value);
  expect(result.success ? [] : result.error?.issues).toEqual([]);
  return value;
};

async function createKeyed(h: Harness, provider: 'openai' | 'anthropic' | 'xai' | 'gemini' | 'groq' = 'openai', modelId = `${provider}-model-1`, apiKey = TEST_KEY) {
  return h.service.create(ADMIN, { provider, apiKey, modelId }, h.ctx);
}

afterAll(() => {
  for (const error of thrown) {
    const text = `${String(error)} ${JSON.stringify(error, Object.getOwnPropertyNames(error ?? {}))}`;
    expect(text).not.toContain(TEST_KEY);
    expect(text).not.toContain(OTHER_KEY);
  }
});

// ---------------------------------------------------------------------------

describe('roles', () => {
  it.each([ANALYST, VIEWER])('every operation refuses $role with 403 FORBIDDEN_ROLE before touching the store', async (actor: Principal) => {
    const h = setup();
    const id = randomUUID();
    const listSpy = jest.spyOn(h.repository, 'listSummaries');
    const findSpy = jest.spyOn(h.repository, 'findById');
    const calls: Promise<unknown>[] = [
      h.service.list(actor),
      h.service.test(actor, { provider: 'openai', apiKey: TEST_KEY }, h.ctx),
      h.service.create(actor, { provider: 'openai', apiKey: TEST_KEY, modelId: 'openai-model-1' }, h.ctx),
      h.service.update(actor, id, { modelId: 'openai-model-2' }, h.ctx),
      h.service.refreshModels(actor, id, h.ctx),
      h.service.inferenceTest(actor, id, h.ctx),
      h.service.activate(actor, id, h.ctx),
      h.service.disable(actor, id, h.ctx),
      h.service.enable(actor, id, h.ctx),
      h.service.remove(actor, id, h.ctx),
    ];
    for (const call of calls) {
      const error = await failure(call);
      expect([error.statusCode, error.code]).toEqual([403, 'FORBIDDEN_ROLE']);
    }
    expect(listSpy).not.toHaveBeenCalled();
    expect(findSpy).not.toHaveBeenCalled();
    expect(h.fakes.openai.listModelsKeys).toEqual([]);
    expect(h.audit.rows).toEqual([]);
  });
});

describe('list', () => {
  it('reads the Host database only: no adapter call; storage ready; environment active', async () => {
    const h = setup();
    await createKeyed(h, 'openai');
    const before = Object.values(h.fakes).map((fake) => fake.listModelsKeys.length + fake.inferenceKeys.length + fake.services.length);
    const data = parsed(aiProvidersDataSchema, await h.service.list(ADMIN));
    const after = Object.values(h.fakes).map((fake) => fake.listModelsKeys.length + fake.inferenceKeys.length + fake.services.length);
    expect(after).toEqual(before);
    expect(data.storage).toBe('ready');
    expect(data.active).toEqual({ provider: 'local-rule', modelId: LOCAL_RULE_MODEL_ID, source: 'environment', configId: null, activatedAt: null });
    expect(data.registry.map((entry) => entry.provider).sort()).toEqual(['anthropic', 'gemini', 'groq', 'local-rule', 'openai', 'xai']);
    expect(data.configs).toHaveLength(1);
    expect(Object.keys(data.configs[0]!).sort()).toEqual(SUMMARY_KEYS);
  });

  it('storage not_configured without a master key', async () => {
    const h = setup({ keyring: null });
    expect((await h.service.list(ADMIN)).storage).toBe('not_configured');
  });

  it('an active configuration that cannot be loaded is still named (source admin)', async () => {
    const h = setup();
    const created = await createKeyed(h, 'anthropic');
    await h.service.activate(ADMIN, created.id, h.ctx);
    const restarted = setup({ keyring: null, repository: h.repository, audit: h.audit });
    const data = parsed(aiProvidersDataSchema, await restarted.service.list(ADMIN));
    expect(data.storage).toBe('not_configured');
    expect(data.active).toMatchObject({ provider: 'anthropic', modelId: 'anthropic-model-1', source: 'admin', configId: created.id });
  });
});

describe('test (candidate key)', () => {
  it('calls only listModels, stores nothing, audits llm_provider.tested', async () => {
    const h = setup();
    const data = parsed(providerModelsDataSchema, await h.service.test(ADMIN, { provider: 'xai', apiKey: TEST_KEY }, h.ctx));
    expect(data.status).toBe('ok');
    expect(data.models.map((model) => model.id)).toEqual(['xai-model-1', 'xai-model-2']);
    expect(h.fakes.xai.listModelsKeys).toEqual([TEST_KEY]);
    expect(h.fakes.xai.inferenceKeys).toEqual([]);
    expect(h.fakes.xai.services).toEqual([]);
    expect(h.repository.rows.size).toBe(0);
    expect(h.audit.rows).toEqual([
      { actorId: ADMIN.userId, action: 'llm_provider.tested', targetType: 'llm_provider', targetId: null, provider: 'xai', outcome: 'success', code: 'ok', traceId: 'trace-ai-test' },
    ]);
  });

  it('a failed check is still a result (status, empty models), audited failed', async () => {
    const h = setup();
    const data = parsed(providerModelsDataSchema, await h.service.test(ADMIN, { provider: 'groq', apiKey: 'sk-wrong' }, h.ctx));
    expect(data).toMatchObject({ status: 'auth_failed', models: [] });
    h.fakes.groq.forceStatus = 'rate_limited';
    expect((await h.service.test(ADMIN, { provider: 'groq', apiKey: TEST_KEY }, h.ctx)).status).toBe('rate_limited');
    expect(h.audit.rows.map((row) => [row.outcome, row.code])).toEqual([
      ['failed', 'auth_failed'],
      ['failed', 'rate_limited'],
    ]);
  });

  it('local-rule has no key to check (422 KEYLESS_PROVIDER, nothing audited)', async () => {
    const h = setup();
    const error = await failure(h.service.test(ADMIN, { provider: 'local-rule', apiKey: TEST_KEY }, h.ctx));
    expect([error.statusCode, issueCodes(error)]).toEqual([422, ['KEYLESS_PROVIDER']]);
    expect(h.audit.rows).toEqual([]);
  });
});

describe('create', () => {
  it('local-rule: no key, the fixed model id, works without key storage', async () => {
    const h = setup({ keyring: null });
    const summary = parsed(providerConfigSummarySchema, await h.service.create(ADMIN, { provider: 'local-rule', modelId: LOCAL_RULE_MODEL_ID }, h.ctx));
    expect(summary).toMatchObject({ provider: 'local-rule', modelId: LOCAL_RULE_MODEL_ID, keyConfigured: false, enabled: true, active: false, lastValidationStatus: 'ok' });
    expect(h.repository.rows.get(summary.id)?.sealed).toBeNull();

    const other = setup({ keyring: null });
    const wrongModel = await failure(other.service.create(ADMIN, { provider: 'local-rule', modelId: 'gpt-4o' }, other.ctx));
    expect([wrongModel.statusCode, issueCodes(wrongModel)]).toEqual([422, ['UNSUPPORTED_MODEL']]);
    const withKey = await failure(other.service.create(ADMIN, { provider: 'local-rule', apiKey: TEST_KEY, modelId: LOCAL_RULE_MODEL_ID }, other.ctx));
    expect([withKey.statusCode, issueCodes(withKey)]).toEqual([422, ['API_KEY_NOT_ALLOWED']]);
    expect(other.repository.rows.size).toBe(0);
  });

  it('keyed without key storage: 503 PROVIDER_STORAGE_UNAVAILABLE before any provider call', async () => {
    const h = setup({ keyring: null });
    const error = await failure(createKeyed(h, 'openai'));
    expect([error.statusCode, error.code, error.details]).toEqual([503, 'PROVIDER_STORAGE_UNAVAILABLE', { reason: 'storage_not_configured' }]);
    expect(h.fakes.openai.listModelsKeys).toEqual([]);
    expect(h.repository.rows.size).toBe(0);
  });

  it('keyed without apiKey: 422 API_KEY_REQUIRED', async () => {
    const h = setup();
    const error = await failure(h.service.create(ADMIN, { provider: 'openai', modelId: 'openai-model-1' }, h.ctx));
    expect([error.statusCode, issueCodes(error)]).toEqual([422, ['API_KEY_REQUIRED']]);
  });

  it('a rejected key: 422 PROVIDER_CHECK_FAILED details.reason, nothing stored, audited failed', async () => {
    const h = setup();
    const error = await failure(createKeyed(h, 'anthropic', 'anthropic-model-1', 'sk-not-accepted'));
    expect([error.statusCode, error.code, error.details]).toEqual([422, 'PROVIDER_CHECK_FAILED', { reason: 'auth_failed' }]);
    expect(h.repository.rows.size).toBe(0);
    expect(h.audit.rows.map((row) => [row.action, row.outcome, row.code, row.targetId])).toEqual([['llm_provider.configured', 'failed', 'auth_failed', null]]);
  });

  it('a model the provider does not list: 422 PROVIDER_CHECK_FAILED model_unavailable', async () => {
    const h = setup();
    const error = await failure(createKeyed(h, 'gemini', 'gemini-ultra-unlisted'));
    expect([error.statusCode, error.details]).toEqual([422, { reason: 'model_unavailable' }]);
    expect(h.repository.rows.size).toBe(0);
  });

  it('one configuration per provider: 409 PROVIDER_ALREADY_CONFIGURED without calling the provider again', async () => {
    const h = setup();
    await createKeyed(h, 'groq');
    const calls = h.fakes.groq.listModelsKeys.length;
    const error = await failure(createKeyed(h, 'groq', 'groq-model-2', OTHER_KEY));
    expect([error.statusCode, error.code]).toEqual([409, 'PROVIDER_ALREADY_CONFIGURED']);
    expect(h.fakes.groq.listModelsKeys).toHaveLength(calls);
    expect(h.audit.rows.at(-1)).toMatchObject({ action: 'llm_provider.configured', outcome: 'refused', code: 'PROVIDER_ALREADY_CONFIGURED' });
  });

  it('success: a summary without key fields; the sealed key is bound to the new id and provider', async () => {
    const h = setup();
    const summary = parsed(providerConfigSummarySchema, await createKeyed(h, 'xai', 'xai-model-2'));
    expect(Object.keys(summary).sort()).toEqual(SUMMARY_KEYS);
    expect(summary).toMatchObject({ provider: 'xai', label: expect.any(String), modelId: 'xai-model-2', keyConfigured: true, active: false, lastValidationStatus: 'ok' });
    expect(JSON.stringify(summary)).not.toContain(TEST_KEY);

    const stored = await h.repository.getSealedKey(summary.id);
    if (!stored) throw new Error('no sealed key');
    expect(h.sealer!.open(stored.sealed, { configId: summary.id, provider: 'xai' })).toBe(TEST_KEY);
    expect(() => h.sealer!.open(stored.sealed, { configId: randomUUID(), provider: 'xai' })).toThrow(CredentialUnavailableError);
    expect(() => h.sealer!.open(stored.sealed, { configId: summary.id, provider: 'openai' })).toThrow(CredentialUnavailableError);
    expect(h.audit.rows.at(-1)).toMatchObject({ action: 'llm_provider.configured', outcome: 'success', code: 'ok', targetId: summary.id, provider: 'xai' });
  });
});

describe('update', () => {
  it('key replacement re-checks the new key, stores it sealed and audits key_replaced', async () => {
    const h = setup();
    const created = await createKeyed(h, 'openai');
    const summary = await h.service.update(ADMIN, created.id, { apiKey: OTHER_KEY }, h.ctx);
    expect(h.fakes.openai.listModelsKeys.at(-1)).toBe(OTHER_KEY);
    const stored = await h.repository.getSealedKey(created.id);
    expect(h.sealer!.open(stored!.sealed, { configId: created.id, provider: 'openai' })).toBe(OTHER_KEY);
    expect(summary.modelId).toBe('openai-model-1');
    expect(h.audit.rows.at(-1)).toMatchObject({ action: 'llm_provider.key_replaced', outcome: 'success', code: 'ok', targetId: created.id });
  });

  it('key and model together: both audited', async () => {
    const h = setup();
    const created = await createKeyed(h, 'openai');
    const summary = await h.service.update(ADMIN, created.id, { apiKey: OTHER_KEY, modelId: 'openai-model-2' }, h.ctx);
    expect(summary.modelId).toBe('openai-model-2');
    expect(h.audit.rows.slice(-2).map((row) => row.action)).toEqual(['llm_provider.key_replaced', 'llm_provider.model_changed']);
  });

  it('model change re-checks with the stored key and audits model_changed', async () => {
    const h = setup();
    const created = await createKeyed(h, 'anthropic');
    const summary = parsed(providerConfigSummarySchema, await h.service.update(ADMIN, created.id, { modelId: 'anthropic-model-2' }, h.ctx));
    expect(summary.modelId).toBe('anthropic-model-2');
    expect(h.fakes.anthropic.listModelsKeys.at(-1)).toBe(TEST_KEY);
    expect(h.audit.rows.at(-1)).toMatchObject({ action: 'llm_provider.model_changed', outcome: 'success' });
  });

  it('a failed check leaves the stored row unchanged (key bytes and model)', async () => {
    const h = setup();
    const created = await createKeyed(h, 'groq');
    const row = h.repository.rows.get(created.id)!;
    const before = { ciphertext: Buffer.from(row.sealed!.ciphertext).toString('hex'), modelId: row.modelId, updatedAt: row.updatedAt };

    const badKey = await failure(h.service.update(ADMIN, created.id, { apiKey: 'sk-rejected', modelId: 'groq-model-2' }, h.ctx));
    expect([badKey.statusCode, badKey.details]).toEqual([422, { reason: 'auth_failed' }]);
    const badModel = await failure(h.service.update(ADMIN, created.id, { modelId: 'groq-unlisted' }, h.ctx));
    expect([badModel.statusCode, badModel.details]).toEqual([422, { reason: 'model_unavailable' }]);

    const after = h.repository.rows.get(created.id)!;
    expect({ ciphertext: Buffer.from(after.sealed!.ciphertext).toString('hex'), modelId: after.modelId, updatedAt: after.updatedAt }).toEqual(before);
    expect(h.audit.rows.slice(-2).map((r) => [r.action, r.outcome, r.code])).toEqual([
      ['llm_provider.key_replaced', 'failed', 'auth_failed'],
      ['llm_provider.model_changed', 'failed', 'model_unavailable'],
    ]);
  });

  it('refuses an apiKey for local-rule, an empty update and an unknown id', async () => {
    const h = setup();
    const local = await h.service.create(ADMIN, { provider: 'local-rule', modelId: LOCAL_RULE_MODEL_ID }, h.ctx);
    expect(issueCodes(await failure(h.service.update(ADMIN, local.id, { apiKey: TEST_KEY }, h.ctx)))).toEqual(['API_KEY_NOT_ALLOWED']);
    expect(issueCodes(await failure(h.service.update(ADMIN, local.id, {}, h.ctx)))).toEqual(['EMPTY_UPDATE']);
    expect((await failure(h.service.update(ADMIN, randomUUID(), { modelId: 'x' }, h.ctx))).statusCode).toBe(404);
  });

  it('updating the ACTIVE configuration does not change the running snapshot until it is activated again', async () => {
    const clock = new Clock();
    const h = setup({ clock });
    const created = await createKeyed(h, 'openai');
    await h.service.activate(ADMIN, created.id, h.ctx);
    const before = await h.resolver.current();
    expect((before.service as FakeLlmService).apiKey).toBe(TEST_KEY);

    await h.service.update(ADMIN, created.id, { apiKey: OTHER_KEY, modelId: 'openai-model-2' }, h.ctx);
    expect(await h.resolver.current()).toBe(before);
    clock.advance(10_000);
    expect(await h.resolver.current()).toBe(before);
    expect(before.modelId).toBe('openai-model-1');

    const data = await h.service.activate(ADMIN, created.id, h.ctx);
    const after = await h.resolver.current();
    expect(after.revision).toBe(before.revision + 1);
    expect([after.modelId, (after.service as FakeLlmService).apiKey, (after.service as FakeLlmService).model]).toEqual(['openai-model-2', OTHER_KEY, 'openai-model-2']);
    expect(data.active).toMatchObject({ provider: 'openai', modelId: 'openai-model-2', configId: created.id });
  });
});

describe('refreshModels and inferenceTest', () => {
  it('refreshModels lists with the stored key, records the validation and audits it', async () => {
    const h = setup();
    const created = await createKeyed(h, 'gemini');
    const ok = parsed(providerModelsDataSchema, await h.service.refreshModels(ADMIN, created.id, h.ctx));
    expect(ok.models.map((m) => m.id)).toEqual(['gemini-model-1', 'gemini-model-2']);
    expect(h.fakes.gemini.listModelsKeys.at(-1)).toBe(TEST_KEY);
    h.fakes.gemini.forceStatus = 'rate_limited';
    expect(await h.service.refreshModels(ADMIN, created.id, h.ctx)).toMatchObject({ status: 'rate_limited', models: [] });
    expect((await h.repository.findById(created.id))?.lastValidationStatus).toBe('rate_limited');
    expect(h.audit.rows.slice(-2).map((r) => [r.action, r.outcome, r.code, r.targetId])).toEqual([
      ['llm_provider.tested', 'success', 'ok', created.id],
      ['llm_provider.tested', 'failed', 'rate_limited', created.id],
    ]);
    expect((await failure(h.service.refreshModels(ADMIN, randomUUID(), h.ctx))).statusCode).toBe(404);
  });

  it('inferenceTest records the status, returns no model text, audits it', async () => {
    const h = setup();
    const created = await createKeyed(h, 'anthropic');
    const data = parsed(inferenceTestDataSchema, await h.service.inferenceTest(ADMIN, created.id, h.ctx));
    expect(Object.keys(data).sort()).toEqual(['checkedAt', 'latencyMs', 'modelId', 'status', 'usage']);
    expect(data).toMatchObject({ status: 'ok', modelId: 'anthropic-model-1', latencyMs: 12, usage: { inputTokens: 9, outputTokens: 1 } });
    expect(h.fakes.anthropic.inferenceKeys).toEqual([TEST_KEY]);
    expect((await h.repository.findById(created.id))?.lastInferenceStatus).toBe('ok');

    h.fakes.anthropic.inferenceStatus = 'model_unavailable';
    const failed = await h.service.inferenceTest(ADMIN, created.id, h.ctx);
    expect(failed.status).toBe('model_unavailable');
    expect((await h.repository.findById(created.id))?.lastInferenceStatus).toBe('model_unavailable');

    // A reported model id outside the contract pattern falls back to the configured one.
    h.fakes.anthropic.inferenceStatus = 'ok';
    h.fakes.anthropic.reportedModel = 'not a model id <script>';
    expect((await h.service.inferenceTest(ADMIN, created.id, h.ctx)).modelId).toBe('anthropic-model-1');
    expect(h.audit.rows.filter((r) => r.action === 'llm_provider.inference_tested').map((r) => [r.outcome, r.code])).toEqual([
      ['success', 'ok'],
      ['failed', 'model_unavailable'],
      ['success', 'ok'],
    ]);
  });
});

describe('activate', () => {
  it('404 for an unknown configuration', async () => {
    const h = setup();
    expect((await failure(h.service.activate(ADMIN, randomUUID(), h.ctx))).code).toBe('RESOURCE_NOT_FOUND');
  });

  it('a disabled configuration: 422 PROVIDER_DISABLED, audited refused, nothing switched', async () => {
    const h = setup();
    const created = await createKeyed(h, 'openai');
    await h.service.disable(ADMIN, created.id, h.ctx);
    const error = await failure(h.service.activate(ADMIN, created.id, h.ctx));
    expect([error.statusCode, issueCodes(error)]).toEqual([422, ['PROVIDER_DISABLED']]);
    expect(h.repository.state.revision).toBe(0);
    expect(h.audit.rows.at(-1)).toMatchObject({ action: 'llm_provider.activated', outcome: 'refused', code: 'PROVIDER_DISABLED' });
  });

  it('a failed re-check: 422, the previous provider stays active, audited failed, validation recorded', async () => {
    const h = setup();
    const a = await createKeyed(h, 'openai');
    const b = await createKeyed(h, 'anthropic');
    await h.service.activate(ADMIN, a.id, h.ctx);
    const before = await h.resolver.current();
    h.fakes.anthropic.validKeys.delete(TEST_KEY);

    const error = await failure(h.service.activate(ADMIN, b.id, h.ctx));
    expect([error.statusCode, error.code, error.details]).toEqual([422, 'PROVIDER_CHECK_FAILED', { reason: 'auth_failed' }]);
    expect(h.repository.state).toMatchObject({ activeConfigId: a.id, revision: 1 });
    expect(await h.resolver.current()).toBe(before);
    expect(h.fakes.anthropic.services).toEqual([]);
    expect((await h.repository.findById(b.id))?.lastValidationStatus).toBe('auth_failed');
    expect(h.audit.rows.at(-1)).toMatchObject({ action: 'llm_provider.activated', outcome: 'failed', code: 'auth_failed', targetId: b.id });
  });

  it('a model that disappeared: 422 model_unavailable', async () => {
    const h = setup();
    const created = await createKeyed(h, 'xai', 'xai-model-2');
    h.fakes.xai.models = ['xai-model-1'];
    expect((await failure(h.service.activate(ADMIN, created.id, h.ctx))).details).toEqual({ reason: 'model_unavailable' });
    expect(h.repository.state.activeConfigId).toBeNull();
  });

  it('createService failing commits nothing', async () => {
    const h = setup();
    const created = await createKeyed(h, 'groq');
    jest.spyOn(h.fakes.groq, 'createService').mockImplementation(() => {
      throw new Error(`refused ${TEST_KEY}`);
    });
    const error = await failure(h.service.activate(ADMIN, created.id, h.ctx));
    expect([error.statusCode, error.details]).toEqual([422, { reason: 'error' }]);
    expect(h.repository.state).toMatchObject({ activeConfigId: null, revision: 0 });
    expect((await h.resolver.current()).source).toBe('environment');
    expect(h.audit.rows.at(-1)).toMatchObject({ action: 'llm_provider.activated', outcome: 'failed', code: 'error' });
  });

  it('a stored key that cannot be opened: 503 PROVIDER_STORAGE_UNAVAILABLE, audited failed', async () => {
    const h = setup();
    const created = await createKeyed(h, 'openai');
    const row = h.repository.rows.get(created.id)!;
    row.sealed!.tag[0] = (row.sealed!.tag[0] ?? 0) ^ 1;
    const error = await failure(h.service.activate(ADMIN, created.id, h.ctx));
    expect([error.statusCode, error.code, error.details]).toEqual([503, 'PROVIDER_STORAGE_UNAVAILABLE', { reason: 'decrypt_failed' }]);
    expect(h.repository.state.revision).toBe(0);
    expect(h.audit.rows.at(-1)).toMatchObject({ action: 'llm_provider.activated', outcome: 'failed', code: 'PROVIDER_STORAGE_UNAVAILABLE' });
  });

  it('success: revision bumped, snapshot swapped without another state read, the list payload returned', async () => {
    const h = setup();
    const a = await createKeyed(h, 'openai');
    const b = await createKeyed(h, 'anthropic');
    await h.service.activate(ADMIN, a.id, h.ctx);
    const reads = h.repository.stateReads;
    const data = parsed(aiProvidersDataSchema, await h.service.activate(ADMIN, b.id, h.ctx));
    expect(h.repository.state).toMatchObject({ activeConfigId: b.id, revision: 2, activatedById: ADMIN.userId });
    expect(data.active).toMatchObject({ provider: 'anthropic', modelId: 'anthropic-model-1', source: 'admin', configId: b.id });
    expect(data.active.activatedAt).toBe(h.repository.state.activatedAt?.toISOString());
    expect(data.configs.map((c) => [c.provider, c.active])).toEqual([
      ['openai', false],
      ['anthropic', true],
    ]);
    const readsAfterActivate = h.repository.stateReads;
    const snapshot = await h.resolver.current();
    expect(h.repository.stateReads).toBe(readsAfterActivate);
    expect(readsAfterActivate).toBeGreaterThan(reads);
    expect(snapshot).toMatchObject({ provider: 'anthropic', configId: b.id, revision: 2 });
    expect(snapshot.service).toBe(h.fakes.anthropic.services.at(-1));
    // The success row is written by the activation transaction itself.
    expect(h.audit.rows.filter((r) => r.action === 'llm_provider.activated').map((r) => [r.targetId, r.outcome])).toEqual([
      [a.id, 'success'],
      [b.id, 'success'],
    ]);
  });

  it('local-rule can be activated without key storage', async () => {
    const h = setup({ keyring: null });
    const local = await h.service.create(ADMIN, { provider: 'local-rule', modelId: LOCAL_RULE_MODEL_ID }, h.ctx);
    const data = await h.service.activate(ADMIN, local.id, h.ctx);
    expect(data.active).toMatchObject({ provider: 'local-rule', source: 'admin', configId: local.id });
  });
});

describe('disable, enable, remove', () => {
  it('disable and enable are idempotent; the active configuration cannot be disabled (409 PROVIDER_ACTIVE)', async () => {
    const h = setup();
    const a = await createKeyed(h, 'openai');
    const b = await createKeyed(h, 'groq');
    expect((await h.service.disable(ADMIN, b.id, h.ctx)).enabled).toBe(false);
    expect((await h.service.disable(ADMIN, b.id, h.ctx)).enabled).toBe(false);
    expect((await h.service.enable(ADMIN, b.id, h.ctx)).enabled).toBe(true);
    expect(parsed(providerConfigSummarySchema, await h.service.enable(ADMIN, b.id, h.ctx)).enabled).toBe(true);

    await h.service.activate(ADMIN, a.id, h.ctx);
    const error = await failure(h.service.disable(ADMIN, a.id, h.ctx));
    expect([error.statusCode, error.code]).toEqual([409, 'PROVIDER_ACTIVE']);
    expect(h.repository.rows.get(a.id)?.enabled).toBe(true);
    expect((await h.service.enable(ADMIN, a.id, h.ctx)).active).toBe(true);
    expect((await failure(h.service.disable(ADMIN, randomUUID(), h.ctx))).statusCode).toBe(404);
    expect(h.audit.rows.filter((r) => r.action === 'llm_provider.disabled').map((r) => [r.outcome, r.code])).toEqual([
      ['success', 'ok'],
      ['success', 'ok'],
      ['refused', 'PROVIDER_ACTIVE'],
    ]);
  });

  it('remove: 404 unknown, 409 for the active configuration, otherwise deleted', async () => {
    const h = setup();
    const a = await createKeyed(h, 'openai');
    const b = await createKeyed(h, 'xai');
    await h.service.activate(ADMIN, a.id, h.ctx);
    expect((await failure(h.service.remove(ADMIN, randomUUID(), h.ctx))).statusCode).toBe(404);
    expect((await failure(h.service.remove(ADMIN, a.id, h.ctx))).code).toBe('PROVIDER_ACTIVE');
    await expect(h.service.remove(ADMIN, b.id, h.ctx)).resolves.toBeUndefined();
    expect(h.repository.rows.has(b.id)).toBe(false);
    expect(h.repository.rows.has(a.id)).toBe(true);
    expect(h.audit.rows.filter((r) => r.action === 'llm_provider.removed').map((r) => [r.targetId, r.outcome, r.code])).toEqual([
      [a.id, 'refused', 'PROVIDER_ACTIVE'],
      [b.id, 'success', 'ok'],
    ]);
  });
});

describe('audit', () => {
  it('every row holds only actor, action, llm_provider + configId, provider, outcome, fixed code and traceId', async () => {
    const h = setup();
    const a = await createKeyed(h, 'openai');
    await h.service.test(ADMIN, { provider: 'openai', apiKey: OTHER_KEY }, h.ctx);
    await h.service.update(ADMIN, a.id, { apiKey: OTHER_KEY, modelId: 'openai-model-2' }, h.ctx);
    await h.service.refreshModels(ADMIN, a.id, h.ctx);
    await h.service.inferenceTest(ADMIN, a.id, h.ctx);
    await h.service.activate(ADMIN, a.id, h.ctx);
    await failure(h.service.disable(ADMIN, a.id, h.ctx));
    await failure(createKeyed(h, 'groq', 'groq-model-1', 'sk-rejected-key'));
    const local = await h.service.create(ADMIN, { provider: 'local-rule', modelId: LOCAL_RULE_MODEL_ID }, h.ctx);
    await h.service.disable(ADMIN, local.id, h.ctx);
    await h.service.enable(ADMIN, local.id, h.ctx);
    await h.service.remove(ADMIN, local.id, h.ctx);

    expect(h.audit.rows.length).toBeGreaterThanOrEqual(12);
    for (const row of h.audit.rows) {
      expect(Object.keys(row).sort()).toEqual(AUDIT_KEYS);
      expect(row).toMatchObject({ actorId: ADMIN.userId, targetType: 'llm_provider', traceId: 'trace-ai-test' });
      expect(['success', 'refused', 'failed']).toContain(row.outcome);
      if (row.code !== null && row.code !== undefined) expect(row.code).toMatch(ADMIN_AUDIT_CODE_PATTERN);
    }
    const text = JSON.stringify(h.audit.rows);
    for (const secret of [TEST_KEY, OTHER_KEY, 'sk-rejected-key', 'sk-']) expect(text).not.toContain(secret);
    expect(new Set(h.audit.rows.map((r) => r.action))).toEqual(
      new Set([
        'llm_provider.configured',
        'llm_provider.tested',
        'llm_provider.key_replaced',
        'llm_provider.model_changed',
        'llm_provider.inference_tested',
        'llm_provider.activated',
        'llm_provider.disabled',
        'llm_provider.enabled',
        'llm_provider.removed',
      ]),
    );
  });

  it('a non-UUID actor id is recorded as null', async () => {
    const h = setup();
    await h.service.test({ userId: 'admin-1', role: 'ADMIN' }, { provider: 'openai', apiKey: TEST_KEY }, h.ctx);
    expect(h.audit.rows[0]?.actorId).toBeNull();
  });

  it('AUDIT_STRICT: a failed audit write answers 503 AUDIT_UNAVAILABLE (the change is already committed)', async () => {
    const h = setup({ auditStrict: true });
    h.audit.fail = true;
    const tested = await failure(h.service.test(ADMIN, { provider: 'openai', apiKey: TEST_KEY }, h.ctx));
    expect([tested.statusCode, tested.code]).toEqual([503, 'AUDIT_UNAVAILABLE']);
    const created = await failure(createKeyed(h, 'openai'));
    expect(created.code).toBe('AUDIT_UNAVAILABLE');
    expect(h.repository.rows.size).toBe(1);
  });

  it('without AUDIT_STRICT a failed audit write is logged (no key) and the call succeeds', async () => {
    const { logger, lines } = captureLogger();
    const h = setup({ logger });
    h.audit.fail = true;
    await expect(h.service.test(ADMIN, { provider: 'openai', apiKey: TEST_KEY }, h.ctx)).resolves.toMatchObject({ status: 'ok' });
    expect(lines.some((line) => line['msg'] === 'admin audit write failed' && line['strict'] === false)).toBe(true);
    expect(JSON.stringify(lines)).not.toContain(TEST_KEY);
  });
});
