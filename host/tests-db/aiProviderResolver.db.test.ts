/**
 * Activation through the real Prisma repositories and a resolver reload on a
 * second "instance" (AI_PROVIDER_MANAGEMENT.md section 6). Fake adapters, so
 * no provider network call; the key is random per run.
 * Wipes the provider tables, so it refuses any database whose name does not end in "_test".
 */
import { randomBytes } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import pg from 'pg';
import { ActiveLlmResolver } from '../src/application/services/activeLlmResolver.js';
import { AiProviderAdminService } from '../src/application/services/aiProviderAdmin.service.js';
import { LlmNotAvailableError } from '../src/domain/errors/AppError.js';
import { LocalRuleLLMAdapter } from '../src/infrastructure/llm/LocalRuleLLMAdapter.js';
import { REGISTRY_ENTRIES } from '../src/infrastructure/llm/providers/providerRegistry.js';
import { createLogger } from '../src/infrastructure/logging/logger.js';
import { keyringFromEnvValue } from '../src/infrastructure/security/credentialKeyring.js';
import { createCredentialSealer } from '../src/infrastructure/security/credentialSealer.js';
import type { ICredentialSealer } from '../src/domain/interfaces/ICredentialSealer.js';
import { PrismaAdminAuditRepository } from '../src/repository/adminAudit.repository.js';
import { PrismaClient } from '../src/repository/generated/prisma/client.js';
import { PrismaLlmProviderConfigRepository } from '../src/repository/llmProviderConfig.repository.js';
import { fakeAdapters, type FakeLlmService } from '../tests/fakes/fakeProviderAdapters.js';

const url = process.env['DATABASE_URL'];
if (!url) throw new Error('DATABASE_URL is required for npm run test:db');
const dbName = new URL(url).pathname.slice(1);
if (!dbName.endsWith('_test')) throw new Error(`Refusing to run destructive tests on database "${dbName}" (name must end in _test)`);

const pool = new pg.Pool({ connectionString: url, max: 4 });
const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });
const configs = new PrismaLlmProviderConfigRepository(prisma);
const audit = new PrismaAdminAuditRepository(prisma);
const logger = createLogger({ level: 'silent', service: 'test', instanceId: 'test', nodeEnv: 'test' });
const sealer = createCredentialSealer(keyringFromEnvValue(`v1:${randomBytes(32).toString('base64')}`));
const API_KEY = `sk-db-resolver-${randomBytes(6).toString('hex')}`;

async function reset(): Promise<void> {
  await prisma.$executeRawUnsafe('TRUNCATE admin_audit_events, llm_provider_state, llm_provider_configs');
  await prisma.$executeRawUnsafe('INSERT INTO llm_provider_state (id) VALUES (1)');
}

let actorId: string;

beforeAll(async () => {
  const actor = await prisma.user.create({ data: { email: `llm-resolver-${Date.now()}@ci.test`, passwordHash: 'x', role: 'ADMIN' } });
  actorId = actor.id;
});

beforeEach(reset);

afterAll(async () => {
  await reset();
  await prisma.$disconnect();
  if (!pool.ended) await pool.end();
});

function instance(withSealer: ICredentialSealer | undefined, fake = fakeAdapters()) {
  let t = 0;
  const resolver = new ActiveLlmResolver({
    repository: configs,
    ...(withSealer ? { sealer: withSealer } : {}),
    adapters: fake.adapters,
    environment: new LocalRuleLLMAdapter(),
    timeoutMs: 5_000,
    logger,
    cacheMs: 1_000,
    now: () => t,
  });
  const service = new AiProviderAdminService({
    repository: configs,
    audit,
    ...(withSealer ? { sealer: withSealer } : {}),
    adapters: fake.adapters,
    registry: REGISTRY_ENTRIES,
    resolver,
    logger,
    llmTimeoutMs: 5_000,
  });
  return { resolver, service, fake, advance: (ms: number) => (t += ms) };
}

describe('activation through PrismaLlmProviderConfigRepository, picked up by another instance', () => {
  it('instance 1 creates and activates; instance 2 reloads after its cache expires and opens the key from the database', async () => {
    const one = instance(sealer);
    const two = instance(sealer);
    for (const fake of [one.fake.fakes.anthropic, two.fake.fakes.anthropic]) fake.validKeys.add(API_KEY);
    const actor = { userId: actorId, role: 'ADMIN' as const };

    expect((await two.resolver.current()).source).toBe('environment');

    const created = await one.service.create(actor, { provider: 'anthropic', apiKey: API_KEY, modelId: 'anthropic-model-2' }, { traceId: 'trace-db-create' });
    const data = await one.service.activate(actor, created.id, { traceId: 'trace-db-activate' });
    expect(data.active).toMatchObject({ provider: 'anthropic', modelId: 'anthropic-model-2', source: 'admin', configId: created.id });
    expect((await one.resolver.current()).configId).toBe(created.id);

    // Instance 2 still serves its cached environment snapshot, then follows the revision.
    expect((await two.resolver.current()).source).toBe('environment');
    two.advance(1_000);
    const snapshot = await two.resolver.current();
    expect(snapshot).toMatchObject({ provider: 'anthropic', modelId: 'anthropic-model-2', source: 'admin', configId: created.id, revision: 1 });
    expect(snapshot.activatedAt).toBeInstanceOf(Date);
    expect((snapshot.service as FakeLlmService).apiKey).toBe(API_KEY);

    const rows = await prisma.adminAuditEvent.findMany({ orderBy: { createdAt: 'asc' } });
    expect(rows.map((row) => [row.action, row.outcome, row.traceId])).toEqual([
      ['llm_provider.configured', 'success', 'trace-db-create'],
      ['llm_provider.activated', 'success', 'trace-db-activate'],
    ]);
    expect(rows.every((row) => row.actorId === actorId && row.targetId === created.id)).toBe(true);
    expect(JSON.stringify(rows)).not.toContain(API_KEY);
    const stored = await prisma.llmProviderConfig.findUniqueOrThrow({ where: { id: created.id } });
    expect(Buffer.from(stored.keyCiphertext ?? new Uint8Array()).toString('utf8')).not.toContain(API_KEY);

    // A restart without LLM_CREDENTIALS_KEYS: no fallback, 503 storage_not_configured.
    const keyless = instance(undefined);
    await expect(keyless.resolver.current()).rejects.toBeInstanceOf(LlmNotAvailableError);
    expect(await keyless.resolver.status()).toEqual({ provider: 'anthropic', model: null, configured: false });
  });
});
