/**
 * BYOK persistence against a real PostgreSQL with every migration applied
 * (migration 20261227100000_p6_llm_provider_configs,
 * docs/architecture/AI_PROVIDER_MANAGEMENT.md sections 4-6).
 * Wipes the three provider tables, so it refuses any database whose name does
 * not end in "_test". Keys are random per run; nothing real.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import pg from 'pg';
import type { ManagedLlmProviderName } from '../src/domain/analytics/llmProviders.js';
import { CredentialCipher } from '../src/infrastructure/security/credentialCipher.js';
import { keyringFromEnvValue } from '../src/infrastructure/security/credentialKeyring.js';
import { rekeyCredentials } from '../src/infrastructure/security/credentialRekey.js';
import { PrismaAdminAuditRepository } from '../src/repository/adminAudit.repository.js';
import { PrismaClient } from '../src/repository/generated/prisma/client.js';
import { PrismaLlmProviderConfigRepository } from '../src/repository/llmProviderConfig.repository.js';

const url = process.env['DATABASE_URL'];
if (!url) throw new Error('DATABASE_URL is required for npm run test:db');
const dbName = new URL(url).pathname.slice(1);
if (!dbName.endsWith('_test')) throw new Error(`Refusing to run destructive tests on database "${dbName}" (name must end in _test)`);

const pool = new pg.Pool({ connectionString: url, max: 6 });
const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });
const configs = new PrismaLlmProviderConfigRepository(prisma);
const adminAudit = new PrismaAdminAuditRepository(prisma);

const b64 = () => randomBytes(32).toString('base64');
const OLD_KEY = b64();
const cipher = new CredentialCipher(keyringFromEnvValue(`v1:${OLD_KEY}`));
const API_KEY = 'sk-db-test-not-a-real-key-7f3a';

/** Empty provider tables and the seeded singleton (other test files may TRUNCATE users CASCADE). */
async function reset(): Promise<void> {
  await prisma.$executeRawUnsafe('TRUNCATE admin_audit_events, llm_provider_state, llm_provider_configs');
  await prisma.$executeRawUnsafe('INSERT INTO llm_provider_state (id) VALUES (1)');
}

let actorId: string;

beforeAll(async () => {
  const actor = await prisma.user.create({ data: { email: `llm-admin-${Date.now()}@ci.test`, passwordHash: 'x', role: 'ADMIN' } });
  actorId = actor.id;
});

beforeEach(reset);

afterAll(async () => {
  await reset();
  await prisma.$disconnect();
  if (!pool.ended) await pool.end();
});

/** Creates a configuration with a key sealed for its own id (as the service will). */
async function createConfig(provider: ManagedLlmProviderName, modelId = 'model-1', useCipher = cipher) {
  const id = randomUUID();
  const sealedKey = provider === 'local-rule' ? null : useCipher.encrypt(`${API_KEY}-${provider}`, { configId: id, provider });
  const result = await configs.create({ id, provider, modelId, sealedKey, actorId });
  if (result.outcome !== 'created') throw new Error(`create ${provider}: ${result.outcome}`);
  return result.config;
}

const sqlState = (error: unknown): string | undefined => {
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current && typeof current === 'object'; depth += 1) {
    const record = current as Record<string, unknown>;
    if (typeof record['code'] === 'string' && /^[0-9A-Z]{5}$/.test(record['code'])) return record['code'];
    const text = String(record['message'] ?? '');
    const match = /\b(23514|23505|23503|23001)\b/.exec(text);
    if (match) return match[1];
    current = record['cause'] ?? record['meta'];
  }
  return undefined;
};

const expectRefused = async (promise: Promise<unknown>, pattern: RegExp) => {
  let caught: unknown;
  try {
    await promise;
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeDefined();
  const text = `${String(caught)} ${JSON.stringify(caught, Object.getOwnPropertyNames(caught ?? {}))} ${sqlState(caught) ?? ''}`;
  expect(text).toMatch(pattern);
};

describe('migration 20261227100000_p6_llm_provider_configs', () => {
  it('created the three tables with their keys, checks, indexes and the seeded state row', async () => {
    const constraints = await prisma.$queryRawUnsafe<{ rel: string; conname: string; def: string }[]>(
      `SELECT conrelid::regclass::text AS rel, conname, pg_get_constraintdef(oid) AS def FROM pg_constraint
        WHERE conrelid IN ('llm_provider_configs'::regclass, 'llm_provider_state'::regclass, 'admin_audit_events'::regclass)
        ORDER BY 1, 2`,
    );
    expect(constraints.map((c) => `${c.rel}.${c.conname}`).sort()).toEqual([
      'admin_audit_events.admin_audit_events_actor_id_fkey',
      'admin_audit_events.admin_audit_events_outcome_ck',
      'admin_audit_events.admin_audit_events_pkey',
      // Added by 20261228100000_eds_external_data_sources (External Data Sources Extension).
      'admin_audit_events.admin_audit_events_target_type_ck',
      'llm_provider_configs.llm_endpoint_parts',
      'llm_provider_configs.llm_key_parts',
      'llm_provider_configs.llm_provider_configs_created_by_fkey',
      'llm_provider_configs.llm_provider_configs_pkey',
      'llm_provider_configs.llm_provider_configs_provider_ck',
      'llm_provider_configs.llm_provider_configs_updated_by_fkey',
      'llm_provider_state.llm_provider_state_activated_by_fkey',
      'llm_provider_state.llm_provider_state_active_config_id_fkey',
      'llm_provider_state.llm_provider_state_pkey',
      'llm_provider_state.llm_provider_state_singleton_ck',
    ]);
    const byName = Object.fromEntries(constraints.map((c) => [c.conname, c.def]));
    expect(byName['llm_provider_state_active_config_id_fkey']).toContain('ON DELETE RESTRICT');
    for (const fk of ['llm_provider_configs_created_by_fkey', 'llm_provider_configs_updated_by_fkey', 'llm_provider_state_activated_by_fkey', 'admin_audit_events_actor_id_fkey']) {
      expect(byName[fk]).toContain('ON DELETE SET NULL');
    }

    const indexes = await prisma.$queryRawUnsafe<{ indexname: string; indexdef: string }[]>(
      `SELECT indexname, indexdef FROM pg_indexes WHERE tablename IN ('llm_provider_configs', 'admin_audit_events') ORDER BY 1`,
    );
    expect(indexes.map((i) => i.indexname).sort()).toEqual([
      'admin_audit_events_created',
      'admin_audit_events_pkey',
      'admin_audit_events_target',
      'llm_provider_configs_pkey',
      'llm_provider_configs_provider_key',
    ]);
    expect(indexes.find((i) => i.indexname === 'admin_audit_events_created')?.indexdef).toContain('created_at DESC');

    // The migration's own seed (re-created by reset() here, checked as the migration wrote it in a fresh DB too).
    expect(await configs.getActiveState()).toEqual({ activeConfigId: null, revision: 0, activatedById: null, activatedAt: null });
  });

  it('llm_key_parts: a keyed row needs all four parts with a 12-byte nonce and 16-byte tag; local-rule stores none', async () => {
    const insert = (provider: string, columns: string) =>
      prisma.$executeRawUnsafe(
        `INSERT INTO llm_provider_configs (id, provider, model_id, key_ciphertext, key_nonce, key_tag, key_version, updated_at)
         VALUES ('${randomUUID()}', '${provider}', 'm', ${columns}, now())`,
      );
    const n12 = `'\\x${'00'.repeat(12)}'::bytea`;
    const t16 = `'\\x${'00'.repeat(16)}'::bytea`;
    await expectRefused(insert('openai', `'\\x01'::bytea, NULL, ${t16}, 'v1'`), /llm_key_parts|23514/);
    await expectRefused(insert('openai', `'\\x01'::bytea, '\\x0102'::bytea, ${t16}, 'v1'`), /llm_key_parts|23514/);
    await expectRefused(insert('openai', `'\\x01'::bytea, ${n12}, ${t16}, NULL`), /llm_key_parts|23514/);
    await expectRefused(insert('openai', `NULL, NULL, NULL, NULL`), /llm_key_parts|23514/);
    await expectRefused(insert('local-rule', `'\\x01'::bytea, ${n12}, ${t16}, 'v1'`), /llm_key_parts|23514/);
    await expectRefused(insert('openrouter', `'\\x01'::bytea, ${n12}, ${t16}, 'v1'`), /llm_provider_configs_provider_ck|23514/);
    await insert('openai', `'\\x01'::bytea, ${n12}, ${t16}, 'v1'`);
    await insert('local-rule', `NULL, NULL, NULL, NULL`);
    await expectRefused(insert('openai', `'\\x01'::bytea, ${n12}, ${t16}, 'v1'`), /provider_key|23505/);
  });

  it('llm_provider_state holds exactly one row; admin_audit_events refuses an unknown outcome', async () => {
    await expectRefused(prisma.$executeRawUnsafe('INSERT INTO llm_provider_state (id) VALUES (2)'), /singleton_ck|23514/);
    await expectRefused(prisma.$executeRawUnsafe('INSERT INTO llm_provider_state (id) VALUES (1)'), /pkey|23505/);
    await expectRefused(
      prisma.adminAuditEvent.create({ data: { action: 'llm_provider.tested', targetType: 'llm_provider', outcome: 'maybe', traceId: 't' } }),
      /outcome_ck|23514/,
    );
    expect(await prisma.llmProviderState.count()).toBe(1);
  });
});

describe('PrismaLlmProviderConfigRepository CRUD (real database)', () => {
  it('create, one per provider, summaries without key material, update model, replace key, record checks', async () => {
    const openai = await createConfig('openai', 'gpt-test');
    const local = await createConfig('local-rule', 'baseline-keyword-router-v1');
    expect(openai).toMatchObject({ provider: 'openai', modelId: 'gpt-test', keyConfigured: true, enabled: true, active: false });
    expect(local).toMatchObject({ provider: 'local-rule', keyConfigured: false });
    expect(await configs.create({ id: randomUUID(), provider: 'openai', modelId: 'x', sealedKey: cipher.encrypt('k', { configId: randomUUID(), provider: 'openai' }), actorId })).toEqual({
      outcome: 'already_configured',
    });

    const summaries = await configs.listSummaries();
    expect(summaries.map((s) => s.provider)).toEqual(['openai', 'local-rule']);
    const text = JSON.stringify(summaries);
    for (const forbidden of ['key', 'Ciphertext', 'Nonce', 'Tag', 'Version', API_KEY]) {
      expect(Object.keys(summaries[0]!).some((k) => k !== 'keyConfigured' && k.toLowerCase().includes(forbidden.toLowerCase()))).toBe(false);
      if (forbidden === API_KEY) expect(text).not.toContain(API_KEY);
    }
    expect(Object.keys(summaries[0]!).sort()).toEqual(
      ['active', 'createdAt', 'enabled', 'endpoint', 'id', 'keyConfigured', 'lastInferenceStatus', 'lastInferenceTestAt', 'lastValidatedAt', 'lastValidationStatus', 'modelId', 'provider', 'updatedAt'].sort(),
    );
    expect(await configs.findByProvider('openai')).toMatchObject({ id: openai.id });
    expect(await configs.findById(randomUUID())).toBeUndefined();
    expect(await configs.findById('not-a-uuid')).toBeUndefined();

    expect(await configs.updateModel(openai.id, 'gpt-test-2', actorId)).toMatchObject({ modelId: 'gpt-test-2' });
    const sealed = await configs.getSealedKey(openai.id);
    expect(sealed?.sealed.keyVersion).toBe('v1');
    expect(cipher.decrypt(sealed!.sealed, { configId: openai.id, provider: 'openai' })).toBe(`${API_KEY}-openai`);
    expect(await configs.getSealedKey(local.id)).toBeUndefined();

    const replaced = cipher.encrypt('sk-replaced-key', { configId: openai.id, provider: 'openai' });
    await configs.replaceSealedKey(openai.id, replaced, actorId);
    const reread = await configs.getSealedKey(openai.id);
    expect(cipher.decrypt(reread!.sealed, { configId: openai.id, provider: 'openai' })).toBe('sk-replaced-key');

    const at = new Date('2026-12-27T10:00:00.000Z');
    await configs.recordValidation(openai.id, 'auth_failed', at);
    await configs.recordInferenceTest(openai.id, 'ok', at);
    expect(await configs.findById(openai.id)).toMatchObject({
      lastValidatedAt: at,
      lastValidationStatus: 'auth_failed',
      lastInferenceTestAt: at,
      lastInferenceStatus: 'ok',
    });

    expect(await configs.setEnabled(local.id, false, actorId)).toMatchObject({ outcome: 'updated', config: { enabled: false } });
    expect(await configs.delete(local.id)).toBe('deleted');
    expect(await configs.delete(local.id)).toBe('not_found');
    expect(await configs.setEnabled(randomUUID(), true, actorId)).toEqual({ outcome: 'not_found' });
  });

  it('AdminAuditRepository.record writes ids and fixed values only', async () => {
    const config = await createConfig('groq');
    await adminAudit.record({ actorId, action: 'llm_provider.tested', targetType: 'llm_provider', targetId: config.id, provider: 'groq', outcome: 'failed', code: 'auth_failed', traceId: 'trace-audit-1' });
    const row = await prisma.adminAuditEvent.findFirstOrThrow({ where: { traceId: 'trace-audit-1' } });
    expect(row).toMatchObject({ actorId, action: 'llm_provider.tested', targetId: config.id, provider: 'groq', outcome: 'failed', code: 'auth_failed' });
    await expect(adminAudit.record({ actorId, action: 'llm_provider.tested', targetType: 'llm_provider', outcome: 'failed', code: 'free text here', traceId: 't-1' })).rejects.toThrow(
      'Invalid admin audit event field: code',
    );
  });
});

describe('activation (real database)', () => {
  it('activate: one transaction bumps the revision, sets the actor and time, writes the audit row', async () => {
    const a = await createConfig('anthropic');
    const b = await createConfig('xai');
    const first = await configs.activate({ configId: a.id, actorId, traceId: 'trace-activate-1' });
    expect(first).toEqual({ outcome: 'activated', revision: 1 });
    const second = await configs.activate({ configId: b.id, actorId, traceId: 'trace-activate-2' });
    expect(second).toEqual({ outcome: 'activated', revision: 2 });

    const state = await configs.getActiveState();
    expect(state).toMatchObject({ activeConfigId: b.id, revision: 2, activatedById: actorId });
    expect(state.activatedAt).toBeInstanceOf(Date);
    expect((await configs.findById(b.id))?.active).toBe(true);
    expect((await configs.findById(a.id))?.active).toBe(false);

    const audit = await prisma.adminAuditEvent.findMany({ where: { action: 'llm_provider.activated' }, orderBy: { createdAt: 'asc' } });
    expect(audit.map((r) => [r.targetId, r.provider, r.outcome, r.traceId, r.actorId])).toEqual([
      [a.id, 'anthropic', 'success', 'trace-activate-1', actorId],
      [b.id, 'xai', 'success', 'trace-activate-2', actorId],
    ]);
  });

  it('refuses a disabled or unknown configuration and leaves the state unchanged', async () => {
    const a = await createConfig('gemini');
    expect((await configs.setEnabled(a.id, false, actorId)).outcome).toBe('updated');
    expect(await configs.activate({ configId: a.id, actorId, traceId: 'trace-x' })).toEqual({ outcome: 'disabled' });
    expect(await configs.activate({ configId: randomUUID(), actorId, traceId: 'trace-x' })).toEqual({ outcome: 'not_found' });
    expect(await configs.activate({ configId: 'nope', actorId, traceId: 'trace-x' })).toEqual({ outcome: 'not_found' });
    expect(await configs.getActiveState()).toMatchObject({ activeConfigId: null, revision: 0 });
    expect(await prisma.adminAuditEvent.count()).toBe(0);
  });

  it('the active configuration cannot be disabled or deleted (repository rule and FK RESTRICT)', async () => {
    const a = await createConfig('openai');
    await configs.activate({ configId: a.id, actorId, traceId: 'trace-active' });
    expect(await configs.setEnabled(a.id, false, actorId)).toEqual({ outcome: 'active' });
    expect(await configs.delete(a.id)).toBe('active');
    await expectRefused(prisma.llmProviderConfig.delete({ where: { id: a.id } }), /fkey|23001|23503|foreign key|Foreign key/i);
    expect(await configs.findById(a.id)).toMatchObject({ enabled: true, active: true });
  });

  it('two concurrent activations serialize: the final state is one of them and the revision rises by 2', async () => {
    const a = await createConfig('openai');
    const b = await createConfig('groq');
    const before = (await configs.getActiveState()).revision;
    const results = await Promise.all([
      configs.activate({ configId: a.id, actorId, traceId: 'trace-race-a' }),
      configs.activate({ configId: b.id, actorId, traceId: 'trace-race-b' }),
    ]);
    const revisions = results.map((r) => (r.outcome === 'activated' ? r.revision : -1)).sort();
    expect(revisions).toEqual([before + 1, before + 2]);
    const state = await configs.getActiveState();
    expect(state.revision).toBe(before + 2);
    // The later revision's configuration is the active one.
    const winner = results[0]!.outcome === 'activated' && results[0]!.revision === before + 2 ? a.id : b.id;
    expect(state.activeConfigId).toBe(winner);
    expect(await prisma.adminAuditEvent.count({ where: { action: 'llm_provider.activated' } })).toBe(2);
  });

  it('a user deleted later leaves the configuration, state and audit rows in place (SET NULL)', async () => {
    const temp = await prisma.user.create({ data: { email: `llm-temp-${Date.now()}@ci.test`, passwordHash: 'x', role: 'ADMIN' } });
    const id = randomUUID();
    await configs.create({ id, provider: 'xai', modelId: 'grok-test', sealedKey: cipher.encrypt('k', { configId: id, provider: 'xai' }), actorId: temp.id });
    await configs.activate({ configId: id, actorId: temp.id, traceId: 'trace-setnull' });
    await prisma.user.delete({ where: { id: temp.id } });
    expect(await prisma.llmProviderConfig.findUniqueOrThrow({ where: { id } })).toMatchObject({ createdById: null, updatedById: null });
    expect(await configs.getActiveState()).toMatchObject({ activeConfigId: id, activatedById: null });
    expect(await prisma.adminAuditEvent.findFirstOrThrow({ where: { traceId: 'trace-setnull' } })).toMatchObject({ actorId: null });
  });
});

describe('key rotation (real database)', () => {
  it('re-encrypts every keyed row with the current key; unknown key versions are reported and left untouched', async () => {
    const openai = await createConfig('openai');
    const groq = await createConfig('groq');
    await createConfig('local-rule');
    // A row sealed with a key version the new keyring does not hold.
    const orphanCipher = new CredentialCipher(keyringFromEnvValue(`gone:${b64()}`));
    const orphan = await createConfig('anthropic', 'claude-test', orphanCipher);
    const orphanBefore = await configs.getSealedKey(orphan.id);

    const NEW_KEY = b64();
    const rotating = new CredentialCipher(keyringFromEnvValue(`v2:${NEW_KEY},v1:${OLD_KEY}`));
    const report = await rekeyCredentials(configs, rotating);
    expect(report).toEqual({ total: 3, resealed: 2, unknownKeyVersionIds: [orphan.id], undecryptableIds: [] });

    const newOnly = new CredentialCipher(keyringFromEnvValue(`v2:${NEW_KEY}`));
    for (const config of [openai, groq]) {
      const stored = await configs.getSealedKey(config.id);
      expect(stored?.sealed.keyVersion).toBe('v2');
      expect(newOnly.decrypt(stored!.sealed, { configId: config.id, provider: config.provider })).toBe(`${API_KEY}-${config.provider}`);
    }
    const orphanAfter = await configs.getSealedKey(orphan.id);
    expect(orphanAfter?.sealed.keyVersion).toBe('gone');
    expect(Buffer.from(orphanAfter!.sealed.ciphertext).equals(Buffer.from(orphanBefore!.sealed.ciphertext))).toBe(true);
    expect(orphanCipher.decrypt(orphanAfter!.sealed, { configId: orphan.id, provider: 'anthropic' })).toBe(`${API_KEY}-anthropic`);
    expect(await prisma.llmProviderConfig.count()).toBe(4);
  });
});

describe('custom endpoint (migration 20261229100000_llm_provider_endpoint)', () => {
  const FABLE = { baseUrl: 'https://api.fableaiapi.com', authScheme: 'bearer' } as const;

  it('round-trips with the sealed key; rotation keeps the endpoint in the AAD', async () => {
    const id = randomUUID();
    const binding = { configId: id, provider: 'anthropic', endpoint: `${FABLE.baseUrl}|${FABLE.authScheme}` };
    const sealedKey = cipher.encrypt(API_KEY, binding);
    const created = await configs.create({ id, provider: 'anthropic', modelId: 'claude-test', endpoint: FABLE, sealedKey, actorId });
    expect(created.outcome).toBe('created');
    expect((await configs.findById(id))?.endpoint).toEqual(FABLE);
    const stored = await configs.getSealedKey(id);
    expect(stored?.endpoint).toEqual(FABLE);
    expect(cipher.decrypt(stored!.sealed, binding)).toBe(API_KEY);
    // The AAD without the endpoint does not open it.
    expect(() => cipher.decrypt(stored!.sealed, { configId: id, provider: 'anthropic' })).toThrow();
    const NEW_KEY = b64();
    const rotating = new CredentialCipher(keyringFromEnvValue(`v2:${NEW_KEY},v1:${OLD_KEY}`));
    expect(await rekeyCredentials(configs, rotating)).toMatchObject({ resealed: 1, undecryptableIds: [] });
    const after = await configs.getSealedKey(id);
    expect(new CredentialCipher(keyringFromEnvValue(`v2:${NEW_KEY}`)).decrypt(after!.sealed, binding)).toBe(API_KEY);
  });

  it('existing rows have no endpoint; replaceSealedKey changes key and endpoint in one write', async () => {
    const config = await createConfig('anthropic', 'claude-test');
    expect(config.endpoint).toBeNull();
    const next = cipher.encrypt(API_KEY, { configId: config.id, provider: 'anthropic', endpoint: `${FABLE.baseUrl}|${FABLE.authScheme}` });
    const updated = await configs.replaceSealedKey(config.id, next, actorId, FABLE);
    expect(updated?.endpoint).toEqual(FABLE);
    const reverted = await configs.replaceSealedKey(config.id, cipher.encrypt(API_KEY, { configId: config.id, provider: 'anthropic' }), actorId, null);
    expect(reverted?.endpoint).toBeNull();
  });

  it('the check constraint refuses an endpoint on another provider, a path, http, or half an endpoint', async () => {
    const groq = await createConfig('groq');
    const anthropic = await createConfig('anthropic', 'claude-test');
    const set = (id: string, base: string | null, scheme: string | null) =>
      prisma.$executeRawUnsafe('UPDATE llm_provider_configs SET base_url = $1, auth_scheme = $2 WHERE id = $3::uuid', base, scheme, id);
    await expectRefused(set(groq.id, FABLE.baseUrl, 'bearer'), /llm_endpoint_parts|23514/);
    await expectRefused(set(anthropic.id, 'https://api.fableaiapi.com/v1', 'bearer'), /llm_endpoint_parts|23514/);
    await expectRefused(set(anthropic.id, 'http://api.fableaiapi.com', 'bearer'), /llm_endpoint_parts|23514/);
    await expectRefused(set(anthropic.id, FABLE.baseUrl, null), /llm_endpoint_parts|23514/);
    await expectRefused(set(anthropic.id, FABLE.baseUrl, 'basic'), /llm_endpoint_parts|23514/);
    await expect(set(anthropic.id, FABLE.baseUrl, 'x-api-key')).resolves.toBe(1);
  });
});
