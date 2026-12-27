/**
 * ActiveLlmResolver (docs/architecture/AI_PROVIDER_MANAGEMENT.md section 6):
 * environment snapshot, admin snapshot with the right AAD, every
 * LLM_NOT_AVAILABLE reason without fallback, the state cache, single flight,
 * swap ordering, failed loads, state-read failures, restart and key rotation.
 */
import { randomUUID } from 'node:crypto';
import type { LlmSnapshot } from '../src/application/services/activeLlmResolver.js';
import { ActiveLlmResolver } from '../src/application/services/activeLlmResolver.js';
import { LlmNotAvailableError, type LlmUnavailableReason } from '../src/domain/errors/AppError.js';
import { CredentialCipher } from '../src/infrastructure/security/credentialCipher.js';
import { rekeyCredentials } from '../src/infrastructure/security/credentialRekey.js';
import { createCredentialSealer } from '../src/infrastructure/security/credentialSealer.js';
import { LocalRuleLLMAdapter } from '../src/infrastructure/llm/LocalRuleLLMAdapter.js';
import type { FakeLlmService } from './fakes/fakeProviderAdapters.js';
import { b64Key, Clock, harness, keyringOf, newKeyring, recordingSealer, TEST_KEY } from './fakes/aiProviderHarness.js';
import { captureLogger, silentLogger } from './helpers.js';

const reasonOf = async (promise: Promise<unknown>): Promise<LlmUnavailableReason | string> => {
  try {
    await promise;
  } catch (error) {
    if (error instanceof LlmNotAvailableError) {
      expect(error.statusCode).toBe(503);
      expect(error.code).toBe('LLM_NOT_AVAILABLE');
      expect(error.details).toEqual({ reason: error.reason });
      return error.reason;
    }
    return `other: ${String(error)}`;
  }
  return 'resolved';
};

describe('ActiveLlmResolver: snapshots', () => {
  it('no active configuration: the LLM_PROVIDER environment service, source environment', async () => {
    const h = harness();
    const snapshot = await h.resolver.current();
    expect(snapshot).toMatchObject({ provider: 'local-rule', modelId: 'baseline-keyword-router-v1', source: 'environment', configId: null, revision: 0, activatedAt: null });
    expect(snapshot.service).toBe(h.environment);
    expect(await h.resolver.status()).toEqual({ provider: 'local-rule', model: 'baseline-keyword-router-v1', configured: true });
    expect(h.sealer?.opened).toEqual([]);
  });

  it('an active admin configuration: key opened with AAD { configId, provider }, service built with that key and model', async () => {
    const h = harness();
    const id = await h.seed('openai', 'openai-model-2', TEST_KEY, { activate: true });
    const snapshot = await h.resolver.current();
    expect(snapshot).toMatchObject({ provider: 'openai', modelId: 'openai-model-2', source: 'admin', configId: id, revision: 1 });
    expect(snapshot.activatedAt).toBeInstanceOf(Date);
    expect(h.sealer?.opened).toEqual([{ configId: id, provider: 'openai' }]);
    const service = snapshot.service as FakeLlmService;
    expect([service.provider, service.model, service.apiKey]).toEqual(['openai', 'openai-model-2', TEST_KEY]);
    expect(await h.resolver.status()).toEqual({ provider: 'openai', model: 'openai-model-2', configured: true });
  });

  it('a keyless local-rule configuration needs no sealer', async () => {
    const h = harness({ keyring: null });
    const id = await h.seed('local-rule', 'baseline-keyword-router-v1', undefined, { activate: true });
    const snapshot = await h.resolver.current();
    expect(snapshot).toMatchObject({ provider: 'local-rule', source: 'admin', configId: id });
    expect(snapshot.service).not.toBe(h.environment);
  });
});

describe('ActiveLlmResolver: LLM_NOT_AVAILABLE, never a fallback', () => {
  const expectUnavailable = async (h: ReturnType<typeof harness>, reason: LlmUnavailableReason, provider: string | null) => {
    expect(await reasonOf(h.resolver.current())).toBe(reason);
    const state = await h.resolver.state();
    expect(state.ok).toBe(false);
    if (!state.ok) expect(state.unavailable).toMatchObject({ reason, provider });
    expect(await h.resolver.status()).toEqual({ provider: provider ?? 'local-rule', model: null, configured: false });
  };

  it('no sealer (LLM_CREDENTIALS_KEYS unset) -> storage_not_configured', async () => {
    const h = harness({ keyring: null });
    await h.seed('anthropic', 'anthropic-model-1', TEST_KEY, { sealWith: createCredentialSealer(newKeyring()), activate: true });
    await expectUnavailable(h, 'storage_not_configured', 'anthropic');
  });

  it('a key version the keyring does not hold -> key_unknown', async () => {
    const h = harness({ keyring: newKeyring('v1') });
    await h.seed('openai', 'openai-model-1', TEST_KEY, { sealWith: createCredentialSealer(newKeyring('v9')), activate: true });
    await expectUnavailable(h, 'key_unknown', 'openai');
  });

  it('a tampered ciphertext -> decrypt_failed', async () => {
    const h = harness();
    const id = await h.seed('groq', 'groq-model-1', TEST_KEY, { activate: true });
    const row = h.repository.rows.get(id);
    if (!row?.sealed) throw new Error('row not sealed');
    row.sealed.ciphertext[0] = (row.sealed.ciphertext[0] ?? 0) ^ 0xff;
    await expectUnavailable(h, 'decrypt_failed', 'groq');
  });

  it('a key sealed for another configuration (wrong AAD) -> decrypt_failed', async () => {
    const h = harness();
    await h.seed('xai', 'xai-model-1', TEST_KEY, { bindAs: { configId: randomUUID(), provider: 'xai' }, activate: true });
    await expectUnavailable(h, 'decrypt_failed', 'xai');
  });

  it('a key sealed for another provider (wrong AAD) -> decrypt_failed', async () => {
    const h = harness();
    const id = randomUUID();
    const sealedKey = h.sealer!.seal(TEST_KEY, { configId: id, provider: 'openai' });
    await h.repository.create({ id, provider: 'gemini', modelId: 'gemini-model-1', sealedKey, actorId: null });
    await h.repository.activate({ configId: id, actorId: null, traceId: 't' });
    await expectUnavailable(h, 'decrypt_failed', 'gemini');
  });

  it('the active row is missing -> config_missing (provider unknown)', async () => {
    const h = harness();
    h.repository.state = { activeConfigId: randomUUID(), revision: 3, activatedById: null, activatedAt: new Date() };
    await expectUnavailable(h, 'config_missing', null);
  });

  it('the sealed key is missing -> config_missing', async () => {
    const h = harness();
    const id = await h.seed('openai', 'openai-model-1', TEST_KEY, { activate: true });
    h.repository.rows.get(id)!.sealed = null;
    await expectUnavailable(h, 'config_missing', 'openai');
  });

  it('createService throwing -> config_missing, and the thrown text is not propagated', async () => {
    const h = harness();
    await h.seed('openai', 'openai-model-1', TEST_KEY, { activate: true });
    jest.spyOn(h.fakes.openai, 'createService').mockImplementation(() => {
      throw new Error(`cannot use ${TEST_KEY}`);
    });
    let caught: unknown;
    await h.resolver.current().catch((error: unknown) => (caught = error));
    expect(caught).toBeInstanceOf(LlmNotAvailableError);
    expect(String((caught as Error).message)).not.toContain(TEST_KEY);
    expect(JSON.stringify(caught)).not.toContain(TEST_KEY);
    await expectUnavailable(h, 'config_missing', 'openai');
  });

  it('the failure is cached for its revision and logged once with its reason code', async () => {
    const { logger, lines } = captureLogger();
    const clock = new Clock();
    const h = harness({ keyring: null, logger, clock });
    await h.seed('anthropic', 'anthropic-model-1', TEST_KEY, { sealWith: createCredentialSealer(newKeyring()), activate: true });
    for (let i = 0; i < 3; i += 1) {
      expect(await reasonOf(h.resolver.current())).toBe('storage_not_configured');
      clock.advance(5_000);
    }
    const logged = lines.filter((line) => line['reason'] === 'storage_not_configured');
    expect(logged).toHaveLength(1);
    expect(logged[0]).toMatchObject({ level: 'error', provider: 'anthropic', revision: 1 });
    expect(JSON.stringify(lines)).not.toContain(TEST_KEY);
  });
});

describe('ActiveLlmResolver: cache, single flight, swap', () => {
  it('reads llm_provider_state at most once per cacheMs and follows a revision bumped by another instance', async () => {
    const clock = new Clock();
    const h = harness({ clock, cacheMs: 1_000 });
    const a = await h.seed('openai', 'openai-model-1', TEST_KEY, { activate: true });
    const b = await h.seed('anthropic', 'anthropic-model-1', TEST_KEY);

    expect((await h.resolver.current()).configId).toBe(a);
    expect(h.repository.stateReads).toBe(1);
    clock.advance(500);
    await h.resolver.current();
    clock.advance(499);
    await h.resolver.current();
    expect(h.repository.stateReads).toBe(1);

    // Another Host instance activates B (only the database changes).
    await h.repository.activate({ configId: b, actorId: null, traceId: 'other-instance' });
    expect((await h.resolver.current()).configId).toBe(a);
    clock.advance(1);
    const next = await h.resolver.current();
    expect(h.repository.stateReads).toBe(2);
    expect(next).toMatchObject({ configId: b, provider: 'anthropic', revision: 2 });

    // Same revision after expiry: one state read, no reload, no new service.
    const built = h.fakes.anthropic.services.length;
    clock.advance(1_000);
    expect(await h.resolver.current()).toBe(next);
    expect(h.repository.stateReads).toBe(3);
    expect(h.fakes.anthropic.services).toHaveLength(built);
  });

  it('concurrent current() calls share one reload (one state read, one decrypt, one service)', async () => {
    const h = harness();
    await h.seed('openai', 'openai-model-1', TEST_KEY, { activate: true });
    const snapshots = await Promise.all(Array.from({ length: 8 }, () => h.resolver.current()));
    expect(new Set(snapshots).size).toBe(1);
    expect(h.repository.stateReads).toBe(1);
    expect(h.sealer?.opened).toHaveLength(1);
    expect(h.fakes.openai.services).toHaveLength(1);
  });

  it('swap() ignores a snapshot with an older revision', async () => {
    const h = harness();
    await h.seed('openai', 'openai-model-1', TEST_KEY, { activate: true });
    const b = await h.seed('anthropic', 'anthropic-model-1', TEST_KEY, { activate: true });
    const current = await h.resolver.current();
    expect(current).toMatchObject({ configId: b, revision: 2 });
    const older: LlmSnapshot = { ...current, provider: 'openai', configId: 'older', revision: 1 };
    h.resolver.swap(older);
    expect(await h.resolver.current()).toBe(current);
    const newer: LlmSnapshot = { ...current, configId: 'newer', revision: 3 };
    h.resolver.swap(newer);
    expect(await h.resolver.current()).toBe(newer);
  });

  it('a reload that read an older revision never overwrites a newer swapped snapshot', async () => {
    const h = harness();
    await h.seed('openai', 'openai-model-1', TEST_KEY, { activate: true });
    const pending = h.resolver.current();
    const swapped: LlmSnapshot = {
      provider: 'anthropic',
      modelId: 'anthropic-model-1',
      service: h.environment,
      source: 'admin',
      configId: 'swapped',
      revision: 2,
      activatedAt: new Date(),
    };
    h.resolver.swap(swapped);
    expect(await pending).toBe(swapped);
    expect(await h.resolver.current()).toBe(swapped);
  });

  it('a load that throws keeps nothing stale: the next run reads the state again and loads', async () => {
    const clock = new Clock();
    const h = harness({ clock });
    const a = await h.seed('openai', 'openai-model-1', TEST_KEY, { activate: true });
    const b = await h.seed('anthropic', 'anthropic-model-1', TEST_KEY);
    expect((await h.resolver.current()).configId).toBe(a);
    await h.repository.activate({ configId: b, actorId: null, traceId: 'x' });
    clock.advance(2_000);
    jest.spyOn(h.repository, 'findById').mockRejectedValueOnce(new Error('database down'));
    await expect(h.resolver.current()).rejects.toThrow('database down');
    const reads = h.repository.stateReads;
    // No clock advance: a stale cache would answer A here without reading.
    const next = await h.resolver.current();
    expect(h.repository.stateReads).toBe(reads + 1);
    expect(next.configId).toBe(b);
  });

  it('a state-read error propagates when nothing is held; with a held snapshot it keeps serving (logged)', async () => {
    const { logger, lines } = captureLogger();
    const clock = new Clock();
    const h = harness({ clock, logger });
    const a = await h.seed('openai', 'openai-model-1', TEST_KEY, { activate: true });
    const spy = jest.spyOn(h.repository, 'getActiveState').mockRejectedValueOnce(new Error('database down'));
    await expect(h.resolver.current()).rejects.toThrow('database down');
    await expect(h.resolver.status()).resolves.toMatchObject({ provider: 'openai', configured: true });
    clock.advance(2_000);
    spy.mockRejectedValueOnce(new Error('database down again'));
    expect((await h.resolver.current()).configId).toBe(a);
    expect(lines.some((line) => String(line['msg']).includes('keeping the current snapshot'))).toBe(true);
  });

  it('initialize() always reads the state and reports a failure instead of throwing it', async () => {
    const h = harness({ keyring: null });
    await h.seed('openai', 'openai-model-1', TEST_KEY, { sealWith: createCredentialSealer(newKeyring()), activate: true });
    const state = await h.resolver.initialize();
    expect(state.ok).toBe(false);
    await h.resolver.initialize();
    expect(h.repository.stateReads).toBe(2);
  });
});

describe('ActiveLlmResolver: restart and key rotation', () => {
  it('a new resolver over the same repository and keyring loads the same provider and model', async () => {
    const keyring = newKeyring();
    const h = harness({ keyring });
    const id = await h.seed('gemini', 'gemini-model-2', TEST_KEY, { activate: true });
    const before = await h.resolver.current();
    const restarted = harness({ keyring, repository: h.repository, audit: h.audit, adapters: { adapters: h.adapters, fakes: h.fakes } });
    const after = await restarted.resolver.current();
    expect([after.provider, after.modelId, after.configId, after.revision]).toEqual([before.provider, before.modelId, id, before.revision]);
    expect((after.service as FakeLlmService).apiKey).toBe(TEST_KEY);
  });

  it('sealed with v1; keyring [v2, v1] loads; after resealAll with [v2, v1], keyring [v2] alone loads', async () => {
    const v1 = b64Key();
    const v2 = b64Key();
    const old = harness({ keyring: keyringOf(`v1:${v1}`) });
    const id = await old.seed('anthropic', 'anthropic-model-1', TEST_KEY, { activate: true });
    expect(old.repository.rows.get(id)?.sealed?.keyVersion).toBe('v1');

    const resolverWith = (spec: string) =>
      new ActiveLlmResolver({
        repository: old.repository,
        sealer: recordingSealer(keyringOf(spec)),
        adapters: old.adapters,
        environment: new LocalRuleLLMAdapter(),
        timeoutMs: 5_000,
        logger: silentLogger(),
      });

    const rotating = await resolverWith(`v2:${v2},v1:${v1}`).current();
    expect([rotating.configId, (rotating.service as FakeLlmService).apiKey]).toEqual([id, TEST_KEY]);
    expect(await reasonOf(resolverWith(`v2:${v2}`).current())).toBe('key_unknown');

    const report = await rekeyCredentials(old.repository, new CredentialCipher(keyringOf(`v2:${v2},v1:${v1}`)));
    expect(report).toEqual({ total: 1, resealed: 1, unknownKeyVersionIds: [], undecryptableIds: [] });
    expect(old.repository.rows.get(id)?.sealed?.keyVersion).toBe('v2');

    const rotated = await resolverWith(`v2:${v2}`).current();
    expect([rotated.provider, rotated.modelId, (rotated.service as FakeLlmService).apiKey]).toEqual(['anthropic', 'anthropic-model-1', TEST_KEY]);
  });
});
