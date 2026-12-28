/**
 * External Data Sources Extension persistence against a real PostgreSQL with
 * every migration applied (20261228100000_eds_external_data_sources): the
 * registry repository, the CHECKs, and the append-only guard triggers (refused
 * and allowed changes). Truncates the data-source tables, so it refuses any
 * database whose name does not end in "_test". No real credential: the sealed
 * parts are random bytes.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import pg from 'pg';
import type { ConnectionSettings, DiscoveryItem, Inspection, MappingDocument, SealedSecret } from '../src/domain/rest/dataSources.schemas.js';
import { PrismaAdminAuditRepository } from '../src/repository/adminAudit.repository.js';
import { DATA_SOURCE_GUARD_TRIGGERS, PrismaDataSourceRepository } from '../src/repository/dataSource.repository.js';
import { PrismaClient } from '../src/repository/generated/prisma/client.js';
import { PrismaQuerySessionRepository } from '../src/repository/querySession.repository.js';

const url = process.env['DATABASE_URL'];
if (!url) throw new Error('DATABASE_URL is required for npm run test:db');
const dbName = new URL(url).pathname.slice(1);
if (!dbName.endsWith('_test')) throw new Error(`Refusing to run destructive tests on database "${dbName}" (name must end in _test)`);

const pool = new pg.Pool({ connectionString: url, max: 6 });
const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });
const repo = new PrismaDataSourceRepository(prisma);
const audit = new PrismaAdminAuditRepository(prisma);

const SETTINGS: ConnectionSettings = {
  engine: 'postgresql',
  host: 'db.example.com',
  port: 5432,
  database: 'billing',
  username: 'datamind_reader',
  tlsMode: 'verify-full',
  caBundleId: null,
  connectTimeoutMs: 5000,
  queryTimeoutMs: 5000,
  poolMaxSize: 2,
};
const INSPECTION: Inspection = {
  status: 'ok',
  reachable: true,
  readOnly: true,
  violations: [],
  tls: 'verify-full',
  latencyMs: 9,
  checkedAt: '2026-12-27T10:00:00.000Z',
};
const sealed = (keyVersion = 'v1'): SealedSecret => ({
  ciphertext: randomBytes(40).toString('base64'),
  nonce: randomBytes(12).toString('base64'),
  tag: randomBytes(16).toString('base64'),
  keyVersion,
});
const ITEMS: DiscoveryItem[] = [
  {
    relation: { schema: 'public', name: 'accounts' },
    kind: 'table',
    estimatedRows: 10,
    fields: [
      { path: 'id', type: 'text', nullable: false, primaryKey: true, presence: null },
      { path: 'name', type: 'text', nullable: true, primaryKey: false, presence: null },
    ],
    foreignKeys: [],
    indexes: [{ fields: ['id'], unique: true }],
  },
];
const MAPPING: MappingDocument = {
  mappingSchema: 1,
  asOf: { policy: 'request_time', field: null, timeZone: 'UTC', timestampFields: ['customer.signup_at'], history: { earliest: null, latest: null, maxRangeDays: 365 } },
  currency: 'USD',
  concepts: { customer: { relation: { schema: 'public', name: 'accounts' }, primaryKey: 'id', fields: { company_name: { path: 'name', type: 'text' } } } },
};

let actorId: string;

async function reset() {
  await prisma.$executeRawUnsafe(
    'TRUNCATE query_session_events, query_sessions, data_source_grants, data_source_mapping_versions, data_source_discoveries, data_source_connection_versions, data_sources, admin_audit_events CASCADE',
  );
}

async function refused(promise: Promise<unknown>, pattern: RegExp) {
  let error: unknown;
  try {
    await promise;
  } catch (caught) {
    error = caught;
  }
  expect(error).toBeDefined();
  expect(String((error as Error).message ?? error)).toMatch(pattern);
}

async function newSource(name = `src-${randomUUID().slice(0, 8)}`) {
  const id = randomUUID();
  const result = await repo.create({ id, name, settings: SETTINGS, sealed: sealed(), inspection: INSPECTION, actorId, grants: { roles: ['ADMIN'], userIds: [] } });
  if (result === 'already_exists') throw new Error('duplicate');
  return id;
}

beforeAll(async () => {
  const actor = await prisma.user.create({ data: { email: `ds-admin-${Date.now()}@ci.test`, passwordHash: 'x', role: 'ADMIN' } });
  actorId = actor.id;
});
beforeEach(reset);
afterAll(async () => {
  await reset();
  await prisma.$disconnect();
  if (!pool.ended) await pool.end();
});

describe('migration 20261228100000_eds_external_data_sources', () => {
  it('created the five tables, the session columns and every guard trigger (enabled)', async () => {
    const tables = await prisma.$queryRawUnsafe<{ table_name: string }[]>(
      `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_name LIKE 'data_source%' ORDER BY 1`,
    );
    expect(tables.map((t) => t.table_name)).toEqual([
      'data_source_connection_versions',
      'data_source_discoveries',
      'data_source_grants',
      'data_source_mapping_versions',
      'data_sources',
    ]);
    const cols = await prisma.$queryRawUnsafe<{ column_name: string }[]>(
      `SELECT column_name FROM information_schema.columns WHERE table_name = 'query_sessions' AND column_name IN ('data_source_id','connection_version','mapping_version','data_source_as_of') ORDER BY 1`,
    );
    expect(cols).toHaveLength(4);
    expect(await repo.protectionIntact()).toBe(true);
    expect(DATA_SOURCE_GUARD_TRIGGERS).toHaveLength(11);
  });

  it('refuses incomplete or malformed sealed parts (CHECK)', async () => {
    const id = await newSource();
    const bad = [
      `UPDATE data_source_connection_versions SET secret_tag = NULL WHERE source_id = '${id}'`,
      `UPDATE data_source_connection_versions SET secret_nonce = '\\x0102'::bytea WHERE source_id = '${id}'`,
      `UPDATE data_source_connection_versions SET key_version = 'not a version' WHERE source_id = '${id}'`,
    ];
    for (const sql of bad) await refused(prisma.$executeRawUnsafe(sql), /dscv_secret_parts_ck|violates check/);
  });

  it('a disabled guard trigger is detected (readiness fails closed)', async () => {
    await prisma.$executeRawUnsafe('ALTER TABLE data_sources DISABLE TRIGGER data_sources_guard');
    try {
      expect(await repo.protectionIntact()).toBe(false);
    } finally {
      await prisma.$executeRawUnsafe('ALTER TABLE data_sources ENABLE TRIGGER data_sources_guard');
    }
    expect(await repo.protectionIntact()).toBe(true);
  });
});

describe('append-only guard triggers', () => {
  it('connection versions: settings immutable, no delete, purge and reseal allowed, no restore', async () => {
    const id = await newSource();
    await refused(prisma.$executeRawUnsafe(`UPDATE data_source_connection_versions SET settings = '{}'::jsonb WHERE source_id = '${id}'`), /immutable/);
    await refused(prisma.$executeRawUnsafe(`DELETE FROM data_source_connection_versions WHERE source_id = '${id}'`), /cannot be deleted/);
    await repo.recordInspection(id, 1, { ...INSPECTION, latencyMs: 20 });
    expect(await repo.reseal([{ sourceId: id, connectionVersion: 1, sealed: sealed('v2') }])).toBe(1);
    expect((await repo.connectionVersion(id, 1))?.sealed?.keyVersion).toBe('v2');
    await prisma.$executeRawUnsafe(
      `UPDATE data_source_connection_versions SET sealed_secret = NULL, secret_nonce = NULL, secret_tag = NULL, key_version = NULL WHERE source_id = '${id}'`,
    );
    const s = sealed();
    await refused(
      prisma.$executeRawUnsafe(
        `UPDATE data_source_connection_versions SET sealed_secret = decode('${Buffer.from(s.ciphertext, 'base64').toString('hex')}','hex'), secret_nonce = decode('${Buffer.from(s.nonce, 'base64').toString('hex')}','hex'), secret_tag = decode('${Buffer.from(s.tag, 'base64').toString('hex')}','hex'), key_version = 'v1' WHERE source_id = '${id}'`,
      ),
      /purged secret cannot be restored/,
    );
  });

  it('rotation purges the replaced credential and keeps the version history', async () => {
    const id = await newSource();
    expect(await repo.addConnectionVersion(id, { settings: SETTINGS, sealed: sealed(), inspection: INSPECTION, actorId })).toBe(2);
    expect((await repo.connectionVersion(id, 1))?.sealed).toBeNull();
    expect((await repo.connectionVersion(id, 2))?.sealed).not.toBeNull();
    expect((await repo.find(id))?.currentConnectionVersion).toBe(2);
  });

  it('sources: no delete, soft delete is final; mappings: only results change, never on the current version', async () => {
    const id = await newSource();
    await refused(prisma.$executeRawUnsafe(`DELETE FROM data_sources WHERE id = '${id}'`), /soft-deleted only/);
    await refused(prisma.$executeRawUnsafe(`UPDATE data_sources SET engine = 'mongodb' WHERE id = '${id}'`), /immutable/);
    const discovery = await repo.addDiscovery({ id: randomUUID(), sourceId: id, connectionVersion: 1, partial: false, items: ITEMS, actorId });
    await refused(prisma.$executeRawUnsafe(`UPDATE data_source_discoveries SET partial = true WHERE id = '${discovery.id}'`), /append-only/);
    const mapping = await repo.addMappingVersion({ sourceId: id, connectionVersion: 1, discoveryId: discovery.id, mapping: MAPPING, actorId });
    await refused(prisma.$executeRawUnsafe(`UPDATE data_source_mapping_versions SET mapping = '{}'::jsonb WHERE source_id = '${id}'`), /immutable/);
    await repo.recordValidation(id, mapping.version, {
      validation: { blocking: [], warnings: [], unverified: [], capabilities: [], legacyProfile: false },
      capabilities: ['customer.list'],
      tested: true,
    });
    expect((await repo.mappingVersion(id, mapping.version))?.capabilities).toEqual(['customer.list']);
    await repo.activate(id, 1, mapping.version);
    await refused(repo.recordValidation(id, mapping.version, { tested: true }), /current mapping version cannot change|Foreign key constraint violated/);
    await refused(prisma.$executeRawUnsafe(`DELETE FROM data_source_mapping_versions WHERE source_id = '${id}'`), /cannot be deleted/);
    expect(await repo.remove(id)).toBe('active');
    await repo.setStatus(id, 'disabled');
    expect(await repo.remove(id)).toBe('removed');
    expect(await repo.find(id)).toBeNull();
    expect((await repo.connectionVersion(id, 1))?.sealed).toBeNull();
    await refused(prisma.$executeRawUnsafe(`UPDATE data_sources SET name = 'x' WHERE id = '${id}'`), /deleted data source cannot change/);
  });

  it('audit rows: no update or delete, except ON DELETE SET NULL of the actor', async () => {
    const temp = await prisma.user.create({ data: { email: `ds-temp-${Date.now()}@ci.test`, passwordHash: 'x', role: 'ADMIN' } });
    await audit.record({ actorId: temp.id, action: 'data_source.created', targetType: 'data_source', targetId: randomUUID(), outcome: 'success', code: 'ok', traceId: 'trace-ds-1' });
    await refused(prisma.$executeRawUnsafe(`UPDATE admin_audit_events SET outcome = 'failed' WHERE trace_id = 'trace-ds-1'`), /append-only/);
    await refused(prisma.$executeRawUnsafe(`DELETE FROM admin_audit_events WHERE trace_id = 'trace-ds-1'`), /append-only/);
    await prisma.user.delete({ where: { id: temp.id } });
    expect(await prisma.adminAuditEvent.findFirstOrThrow({ where: { traceId: 'trace-ds-1' } })).toMatchObject({ actorId: null, outcome: 'success' });
    await refused(
      prisma.$executeRawUnsafe(`INSERT INTO admin_audit_events (id, action, target_type, outcome, trace_id) VALUES ('${randomUUID()}', 'x', 'other', 'success', 't')`),
      /target_type_ck|violates check/,
    );
  });

  it('session provenance is set at insert and never changed', async () => {
    const id = await newSource();
    const discovery = await repo.addDiscovery({ id: randomUUID(), sourceId: id, connectionVersion: 1, partial: false, items: ITEMS, actorId });
    const mapping = await repo.addMappingVersion({ sourceId: id, connectionVersion: 1, discoveryId: discovery.id, mapping: MAPPING, actorId });
    const session = await prisma.querySession.create({
      data: { userId: actorId, title: 'q', dataSourceId: id, connectionVersion: 1, mappingVersion: mapping.version, dataSourceAsOf: new Date() },
    });
    await prisma.querySession.update({ where: { id: session.id }, data: { status: 'COMPLETED' } });
    await refused(prisma.querySession.update({ where: { id: session.id }, data: { mappingVersion: null } }), /immutable|query_sessions_source_ck|Foreign key constraint violated/);
    await refused(
      prisma.querySession.create({ data: { userId: actorId, title: 'q', dataSourceId: id, connectionVersion: 1, mappingVersion: mapping.version } }),
      /query_sessions_source_ck|violates check/,
    );
  });

  it('the session repository writes provenance once and finish never changes it', async () => {
    const id = await newSource();
    const discovery = await repo.addDiscovery({ id: randomUUID(), sourceId: id, connectionVersion: 1, partial: false, items: ITEMS, actorId });
    const mapping = await repo.addMappingVersion({ sourceId: id, connectionVersion: 1, discoveryId: discovery.id, mapping: MAPPING, actorId });
    const sessions = new PrismaQuerySessionRepository(prisma);
    const asOf = new Date('2026-12-28T10:00:00.000Z');
    const started = await sessions.start({
      userId: actorId,
      title: 'revenue by month',
      dataSource: { id, connectionVersion: 1, mappingVersion: mapping.version, asOf },
    });
    await sessions.finish(started.id, { status: 'completed' });
    const found = await sessions.findForUser(started.id, actorId);
    expect(found?.status).toBe('completed');
    expect(found?.dataSource).toEqual({ id, connectionVersion: 1, mappingVersion: mapping.version, asOf });
    const internal = await sessions.start({ userId: actorId, title: 'internal question' });
    expect(internal.dataSource).toBeNull();
  });

  it('TRUNCATE is allowed in a *_test database (the DB tests rely on it)', async () => {
    await newSource();
    await prisma.$executeRawUnsafe('TRUNCATE data_source_grants, data_source_mapping_versions, data_source_discoveries, data_source_connection_versions, data_sources CASCADE');
    expect(await repo.list()).toEqual([]);
  });
});

describe('repository', () => {
  it('create, duplicate name, detail, grants and selection', async () => {
    const id = await newSource('Acme billing');
    expect(await repo.create({ id: randomUUID(), name: 'Acme billing', settings: SETTINGS, sealed: sealed(), inspection: INSPECTION, actorId, grants: { roles: [], userIds: [] } })).toBe(
      'already_exists',
    );
    const detail = await repo.detail(id);
    expect(detail).toMatchObject({ source: { name: 'Acme billing', status: 'draft', currentConnectionVersion: 1, allowAiProcessing: false }, grants: { roles: ['ADMIN'], userIds: [] } });
    expect(detail?.current?.settings).toEqual(SETTINGS);
    const analyst = await prisma.user.create({ data: { email: `ds-analyst-${Date.now()}@ci.test`, passwordHash: 'x', role: 'DATA_ANALYST' } });
    expect(await repo.isGranted(id, { userId: analyst.id, role: 'DATA_ANALYST' })).toBe(false);
    expect(await repo.setGrants(id, { roles: ['ADMIN'], userIds: [analyst.id] }, actorId)).toEqual({ roles: ['ADMIN'], userIds: [analyst.id] });
    expect(await repo.isGranted(id, { userId: analyst.id, role: 'DATA_ANALYST' })).toBe(true);
    expect((await repo.selectableFor({ userId: randomUUID(), role: 'VIEWER' })).map((s) => s.id)).toEqual([]);
    expect(await repo.setGrants(id, { roles: [], userIds: [randomUUID()] }, actorId)).toBe('unknown_user');
    expect((await repo.setAiProcessing(id, true)) as { allowAiProcessing: boolean }).toMatchObject({ allowAiProcessing: true });
    expect((await repo.sealedItems()).map((i) => i.sourceId)).toEqual([id]);
  });
});
