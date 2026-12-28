/**
 * admin.dataSources.* (REST 1.2.0, External Data Sources Extension stage 2):
 * one-time credential relay, ciphertext-only storage, rotation, lifecycle,
 * grants, AI-processing permission, fail-closed guard check, audit rows, roles,
 * strict validation and secret non-disclosure. In-memory registry and a fake
 * Python gateway: no database or network.
 */
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { ZodType } from 'zod';
import { DataSourceAdminService } from '../src/application/services/dataSourceAdmin.service.js';
import type { Role } from '../src/domain/policies/rbac.policy.js';
import {
  dataSourceDetailSchema,
  dataSourceListDataSchema,
  inspectionSchema,
  sourceGrantsSchema,
  type ValidationReport,
} from '../src/domain/rest/dataSources.schemas.js';
import { ADMIN } from './fakes/aiProviderHarness.js';
import { FakeSourceGateway, InMemoryDataSourceRepository } from './fakes/inMemoryDataSourceStores.js';
import { InMemoryAdminAuditRepository } from './fakes/inMemoryLlmProviderStores.js';
import { buildTestApp, captureLogger, signAccessToken } from './helpers.js';

jest.setTimeout(30_000);

const BASE = '/api/v1/admin/data-sources';
const PASSWORD = 'Ext-S3cret-pw-only-for-tests!';
const SETTINGS = {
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
} as const;
const HEALTH = { status: 'up', latencyMs: 3, checkedAt: '2026-12-27T10:00:00.000Z', lastUpAt: '2026-12-27T10:00:00.000Z' } as const;

type App = Parameters<typeof request>[0];
const tokenFor = (role: Role) => signAccessToken(role === 'ADMIN' ? ADMIN.userId : `user-${role.toLowerCase()}`, role);

function setup() {
  const repository = new InMemoryDataSourceRepository();
  const gateway = new FakeSourceGateway();
  const audit = new InMemoryAdminAuditRepository();
  const { logger, lines } = captureLogger();
  const changed: string[] = [];
  const service = new DataSourceAdminService({
    repository,
    gateway,
    audit,
    logger,
    internalStatus: async () => ({ hostDatabase: HEALTH, businessPostgres: HEALTH, mongodb: HEALTH }),
    onSourceChanged: (id) => changed.push(id),
    protectionCacheMs: 0,
  });
  const { app } = buildTestApp({ dataSources: service, logger });
  return { app, repository, gateway, audit, lines, changed, service };
}

function send(app: App, method: 'get' | 'post' | 'put' | 'delete', path: string, body?: object, role: Role | null = 'ADMIN') {
  let req = request(app)[method](`${BASE}${path}`);
  if (role) req = req.auth(tokenFor(role), { type: 'bearer' });
  return body === undefined ? req : req.send(body);
}

const expectShape = (schema: ZodType, data: unknown) => {
  const result = schema.safeParse(data);
  expect(result.success ? [] : result.error.issues).toEqual([]);
};

async function created(app: App, name = 'Acme billing') {
  const res = await send(app, 'post', '', { name, settings: SETTINGS, password: PASSWORD });
  expect(res.status).toBe(201);
  return res.body.data as { id: string };
}

describe('registration and the one-time credential relay', () => {
  it('relays the password once to Python, stores only the sealed form and returns no secret', async () => {
    const { app, repository, gateway, audit, lines } = setup();
    const res = await send(app, 'post', '', { name: 'Acme billing', settings: SETTINGS, password: PASSWORD });
    expect(res.status).toBe(201);
    expectShape(dataSourceDetailSchema, res.body.data);
    expect(res.body.data).toMatchObject({ name: 'Acme billing', engine: 'postgresql', status: 'draft', currentConnectionVersion: 1, aiProcessing: false });
    expect(res.body.data.grants).toEqual({ roles: ['ADMIN'], userIds: [] });
    const seals = gateway.calls.filter((c) => c.op === 'seal');
    expect(seals).toHaveLength(1);
    expect(seals[0]?.body).toMatchObject({ connectionVersion: 1, password: PASSWORD });
    const id = res.body.data.id as string;
    const stored = repository.versions.get(id)?.[0];
    expect(stored?.sealed?.ciphertext).toBeDefined();
    const everything = JSON.stringify({ body: res.body, stored: [...repository.versions.values()], audit: audit.rows, lines });
    expect(everything).not.toContain(PASSWORD);
    expect(audit.rows.map((r) => [r.action, r.outcome, r.targetType])).toEqual([['data_source.created', 'success', 'data_source']]);
  });

  it('stores nothing when the inspection fails and answers 422 with the fixed reason', async () => {
    const { app, repository, gateway, audit } = setup();
    gateway.inspection = { ...gateway.inspection, status: 'not_read_only', readOnly: false, violations: ['role:superuser'] };
    const res = await send(app, 'post', '', { name: 'Acme billing', settings: SETTINGS, password: PASSWORD });
    expect(res.status).toBe(422);
    expect(res.body.error).toMatchObject({ code: 'SOURCE_CHECK_FAILED', details: { reason: 'not_read_only' } });
    expect(repository.sources.size).toBe(0);
    expect(audit.rows[0]).toMatchObject({ action: 'data_source.created', outcome: 'refused', code: 'not_read_only' });
  });

  it('fails closed without master keys in Python (503 SOURCE_STORAGE_UNAVAILABLE)', async () => {
    const { app, gateway, repository } = setup();
    gateway.storage = false;
    const res = await send(app, 'post', '', { name: 'Acme billing', settings: SETTINGS, password: PASSWORD });
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('SOURCE_STORAGE_UNAVAILABLE');
    expect(repository.sources.size).toBe(0);
  });

  it('fails closed when a guard trigger is missing or disabled', async () => {
    const { app, gateway, repository } = setup();
    repository.intact = false;
    const res = await send(app, 'post', '', { name: 'Acme billing', settings: SETTINGS, password: PASSWORD });
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('SOURCE_STORAGE_UNAVAILABLE');
    expect(gateway.calls).toHaveLength(0);
  });

  it('refuses a duplicate name with 409 and a connection URL or weak TLS with 400', async () => {
    const { app } = setup();
    await created(app);
    expect((await send(app, 'post', '', { name: 'Acme billing', settings: SETTINGS, password: PASSWORD })).status).toBe(409);
    for (const body of [
      { name: 'x', settings: { ...SETTINGS, url: 'postgresql://u:p@h/db' }, password: PASSWORD },
      { name: 'x', settings: { ...SETTINGS, tlsMode: 'require' }, password: PASSWORD },
      { name: 'x', settings: { ...SETTINGS, tlsMode: 'disable' }, password: PASSWORD },
      { name: 'x', settings: SETTINGS },
      { name: 'x', settings: { ...SETTINGS, engine: 'mongodb', hosts: ['c.mongodb+srv.net'] }, password: PASSWORD },
    ]) {
      const res = await send(app, 'post', '', body);
      expect(res.status).toBe(400);
      expect(JSON.stringify(res.body)).not.toContain(PASSWORD);
    }
  });
});

describe('Supabase presets (P9-20)', () => {
  const REF = 'abcdefghijklmnopqrst';
  const supabase = (over: Record<string, unknown>) => ({
    engine: 'supabase',
    host: `db.${REF}.supabase.co`,
    port: 5432,
    database: 'postgres',
    username: 'dm_ro',
    tlsMode: 'verify-full',
    caBundleId: 'supabase-root',
    connectionMode: 'direct',
    projectRef: REF,
    connectTimeoutMs: 5000,
    queryTimeoutMs: 5000,
    poolMaxSize: 2,
    ...over,
  });

  it('accepts the direct, session-pooler, transaction-pooler and dedicated-pooler presets', async () => {
    const { app } = setup();
    const presets = [
      {},
      { connectionMode: 'session_pooler', host: 'aws-1-eu-central-1.pooler.supabase.com', username: `dm_ro.${REF}` },
      { connectionMode: 'transaction_pooler', host: 'aws-0-us-east-1.pooler.supabase.com', port: 6543, username: `dm_ro.${REF}` },
      { connectionMode: 'transaction_pooler', port: 6543 },
    ];
    for (const [index, over] of presets.entries()) {
      const res = await send(app, 'post', '', { name: `Supabase ${index}`, settings: supabase(over), password: PASSWORD });
      expect([index, res.status]).toEqual([index, 201]);
    }
  });

  it('refuses combinations that fit no preset and the built-in Supabase roles', async () => {
    const { app, gateway } = setup();
    for (const over of [
      { username: `dm_ro.${REF}` },
      { host: 'aws-0-eu-west-2.pooler.supabase.com' },
      { connectionMode: 'session_pooler', host: 'aws-0-eu-west-2.pooler.supabase.com', username: 'dm_ro' },
      { connectionMode: 'transaction_pooler', host: 'aws-0-eu-west-2.pooler.supabase.com', port: 5432, username: `dm_ro.${REF}` },
      { username: 'postgres' },
      { connectionMode: 'session_pooler', host: 'aws-0-eu-west-2.pooler.supabase.com', username: `service_role.${REF}` },
    ]) {
      const res = await send(app, 'post', '', { name: 'Supabase bad', settings: supabase(over), password: PASSWORD });
      expect(res.status).toBe(400);
    }
    expect(gateway.calls).toHaveLength(0);
  });
});

describe('roles', () => {
  it('every route needs a token and the ADMIN role', async () => {
    const { app } = setup();
    const id = randomUUID();
    const routes: [('get' | 'post' | 'put' | 'delete'), string, object?][] = [
      ['get', ''],
      ['post', '', { name: 'x', settings: SETTINGS, password: PASSWORD }],
      ['get', `/${id}`],
      ['post', `/${id}/connection-versions`, { password: PASSWORD }],
      ['post', `/${id}/test`, {}],
      ['post', `/${id}/disable`, {}],
      ['post', `/${id}/enable`, {}],
      ['delete', `/${id}`],
      ['put', `/${id}/grants`, { roles: [], userIds: [] }],
      ['put', `/${id}/ai-processing`, { allow: true }],
    ];
    for (const [method, path, body] of routes) {
      expect((await send(app, method, path, body, null)).status).toBe(401);
      for (const role of ['DATA_ANALYST', 'VIEWER'] as const) {
        expect((await send(app, method, path, body, role)).status).toBe(403);
      }
    }
  });
});

describe('lifecycle', () => {
  it('lists sources with internal databases and the read-only egress policy', async () => {
    const { app } = setup();
    await created(app);
    const res = await send(app, 'get', '');
    expect(res.status).toBe(200);
    expectShape(dataSourceListDataSchema, res.body.data);
    expect(res.body.data.internal.databases.map((d: { database: string }) => d.database)).toEqual([
      'datamind_host',
      'datamind_business',
      'datamind_activity',
    ]);
    expect(res.body.data.egress).toEqual({ allowedCidrs: ['10.20.0.0/16'], loopbackForTests: false, mongodbHostnames: false });
    expect(res.body.data.sources[0]).toMatchObject({ name: 'Acme billing', health: { status: 'up' } });
  });

  it('rotation adds a connection version, purges the old credential and needs the password again', async () => {
    const { app, repository, gateway } = setup();
    const { id } = await created(app);
    const missing = await send(app, 'post', `/${id}/connection-versions`, { settings: { ...SETTINGS, queryTimeoutMs: 8000 } });
    expect(missing.status).toBe(422);
    const res = await send(app, 'post', `/${id}/connection-versions`, { password: `${PASSWORD}-2` });
    expect(res.status).toBe(201);
    expect(res.body.data.currentConnectionVersion).toBe(2);
    const versions = repository.versions.get(id) ?? [];
    expect(versions.map((v) => [v.version, v.sealed === null])).toEqual([
      [1, true],
      [2, false],
    ]);
    expect(gateway.calls.filter((c) => c.op === 'seal').map((c) => (c.body as { connectionVersion: number }).connectionVersion)).toEqual([1, 2]);
    expect(gateway.calls.some((c) => c.op === 'retire')).toBe(true);
  });

  it('test re-inspects with the sealed credential and records the result', async () => {
    const { app, gateway, audit } = setup();
    const { id } = await created(app);
    const res = await send(app, 'post', `/${id}/test`, {});
    expect(res.status).toBe(200);
    expectShape(inspectionSchema, res.body.data);
    const inspect = gateway.calls.find((c) => c.op === 'inspect');
    expect(JSON.stringify(inspect?.body)).not.toContain(PASSWORD);
    expect(inspect?.body).toMatchObject({ sealed: { keyVersion: 'v1' } });
    expect(audit.rows.at(-1)).toMatchObject({ action: 'data_source.tested', outcome: 'success', code: 'ok' });
  });

  it('disable retires the source in Python; enable re-checks it; remove refuses an active source', async () => {
    const { app, repository, gateway, changed } = setup();
    const { id } = await created(app);
    const disabled = await send(app, 'post', `/${id}/disable`, {});
    expect(disabled.body.data).toMatchObject({ status: 'disabled' });
    expect(disabled.body.data.disabledAt).not.toBeNull();
    expect(gateway.calls.some((c) => c.op === 'retire')).toBe(true);
    expect(changed).toContain(id);
    gateway.inspection = { ...gateway.inspection, status: 'unreachable', reachable: false };
    expect((await send(app, 'post', `/${id}/enable`, {})).status).toBe(422);
    gateway.inspection = { ...gateway.inspection, status: 'ok', reachable: true };
    expect((await send(app, 'post', `/${id}/enable`, {})).body.data.status).toBe('draft');
    repository.sources.get(id)!.status = 'active';
    const refused = await send(app, 'delete', `/${id}`);
    expect(refused.status).toBe(409);
    expect(refused.body.error.code).toBe('SOURCE_ACTIVE');
    repository.sources.get(id)!.status = 'disabled';
    const removed = await send(app, 'delete', `/${id}`);
    expect(removed.status).toBe(204);
    expect(removed.headers['cache-control']).toBe('no-store');
    expect(repository.versions.get(id)?.every((v) => v.sealed === null)).toBe(true);
    expect((await send(app, 'get', `/${id}`)).status).toBe(404);
  });

  it('grants and the AI-processing permission are ADMIN settings with audit rows', async () => {
    const { app, audit } = setup();
    const { id } = await created(app);
    const grants = await send(app, 'put', `/${id}/grants`, { roles: ['ADMIN', 'DATA_ANALYST'], userIds: [] });
    expect(grants.status).toBe(200);
    expectShape(sourceGrantsSchema, grants.body.data);
    const unknown = await send(app, 'put', `/${id}/grants`, { roles: [], userIds: ['ffffffff-0000-4000-8000-000000000000'] });
    expect(unknown.status).toBe(422);
    const ai = await send(app, 'put', `/${id}/ai-processing`, { allow: true });
    expect(ai.body.data.aiProcessing).toBe(true);
    expect(audit.rows.map((r) => r.action)).toEqual(
      expect.arrayContaining(['data_source.grants_changed', 'data_source.ai_processing_changed']),
    );
    expect(audit.rows.find((r) => r.action === 'data_source.ai_processing_changed')?.code).toBe('allowed');
  });

  it('master-key rotation reseals every stored credential through Python', async () => {
    const { app, service, repository } = setup();
    const { id } = await created(app);
    const result = await service.resealAll({ userId: ADMIN.userId, role: 'ADMIN' }, { traceId: 'trace-reseal' });
    expect(result).toEqual({ resealed: 1, unknown: 0 });
    expect(repository.versions.get(id)?.[0]?.sealed?.keyVersion).toBe('v2');
  });
});

describe('schema discovery and preview (stage 3)', () => {
  const ITEM = {
    relation: { schema: 'public', name: 'accounts' },
    kind: 'table' as const,
    estimatedRows: 120,
    fields: [
      { path: 'id', type: 'text', nullable: false, primaryKey: true, presence: null },
      { path: 'email', type: 'text', nullable: true, primaryKey: false, presence: null },
    ],
    foreignKeys: [],
    indexes: [],
  };

  it('stores a metadata-only snapshot and serves it back', async () => {
    const { app, gateway, audit, repository } = setup();
    gateway.discovery = { partial: false, items: [ITEM] };
    const { id } = await created(app);
    const res = await send(app, 'post', `/${id}/discover`, {});
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ connectionVersion: 1, partial: false, relations: 1, fields: 2 });
    const snapshot = await send(app, 'get', `/${id}/discoveries/${res.body.data.id as string}`);
    expect(snapshot.body.data.items).toEqual([ITEM]);
    expect([...repository.discoveries.values()]).toHaveLength(1);
    expect(audit.rows.at(-1)).toMatchObject({ action: 'data_source.discovered', outcome: 'success' });
    expect((await send(app, 'get', `/${id}/discoveries/${randomUUID()}`)).status).toBe(404);
  });

  it('previews at most ten rows of a discovered relation only and never audits row values', async () => {
    const { app, gateway, audit } = setup();
    gateway.discovery = { partial: false, items: [ITEM] };
    gateway.previewData = { columns: ['id', 'email'], rows: [{ id: 'a-1', email: 'a***@example.com' }], masked: ['email'], hidden: [] };
    const { id } = await created(app);
    const discovered = await send(app, 'post', `/${id}/discover`, {});
    const discoveryId = discovered.body.data.id as string;
    const unknown = await send(app, 'post', `/${id}/preview`, { discoveryId, relation: { schema: 'public', name: 'secrets' }, limit: 10 });
    expect(unknown.status).toBe(404);
    expect((await send(app, 'post', `/${id}/preview`, { discoveryId, relation: ITEM.relation, limit: 11 })).status).toBe(400);
    const res = await send(app, 'post', `/${id}/preview`, { discoveryId, relation: ITEM.relation, limit: 10 });
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    const call = gateway.calls.find((c) => c.op === 'preview')?.body as { fields: string[]; limit: number };
    expect(call).toMatchObject({ fields: ['id', 'email'], limit: 10 });
    expect(JSON.stringify(audit.rows)).not.toContain('example.com');
  });
});

describe('mapping, validation, capability probes and activation (stage 4)', () => {
  const ACCOUNTS = {
    relation: { schema: 'crm', name: 'accounts' },
    kind: 'table' as const,
    estimatedRows: 50,
    fields: [
      { path: 'ref', type: 'text', nullable: false, primaryKey: true, presence: null },
      { path: 'tier', type: 'text', nullable: false, primaryKey: false, presence: null },
    ],
    foreignKeys: [],
    indexes: [],
  };
  const INVOICES = {
    relation: { schema: 'crm', name: 'invoices' },
    kind: 'table' as const,
    estimatedRows: 500,
    fields: [
      { path: 'no', type: 'text', nullable: false, primaryKey: true, presence: null },
      { path: 'ref', type: 'text', nullable: false, primaryKey: false, presence: null },
      { path: 'cents', type: 'bigint', nullable: false, primaryKey: false, presence: null },
      { path: 'paid_on', type: 'timestamp with time zone', nullable: false, primaryKey: false, presence: null },
    ],
    foreignKeys: [],
    indexes: [],
  };
  const MAPPING = {
    mappingSchema: 1,
    asOf: {
      policy: 'request_time',
      field: null,
      timeZone: 'UTC',
      timestampFields: ['transaction.occurred_at'],
      history: { earliest: '2025-01-01', latest: null, maxRangeDays: 365 },
    },
    currency: 'USD',
    concepts: {
      customer: {
        relation: { schema: 'crm', name: 'accounts' },
        primaryKey: 'ref',
        fields: { plan_tier: { path: 'tier', type: 'enum', valueMap: { Basic: 'starter', Pro: 'growth', Ent: 'enterprise' } } },
      },
      transaction: {
        relation: { schema: 'crm', name: 'invoices' },
        primaryKey: 'no',
        relationships: { customer: { path: 'ref' } },
        fields: { amount: { path: 'cents', type: 'money', scale: 100 }, occurred_at: { path: 'paid_on', type: 'timestamp' } },
      },
    },
  };
  const CAPS: ValidationReport['capabilities'] = [
    { id: 'customer.list', available: true, missing: [] },
    { id: 'revenue.by_period', available: true, missing: [] },
    { id: 'subscription.mrr', available: false, missing: ['subscription.monthly_price'] },
    { id: 'churn.prediction', available: false, missing: [] },
  ];

  async function mapped(app: App, gateway: FakeSourceGateway) {
    gateway.discovery = { partial: false, items: [ACCOUNTS, INVOICES] };
    const { id } = await created(app);
    const discovery = await send(app, 'post', `/${id}/discover`, {});
    const discoveryId = discovery.body.data.id as string;
    const res = await send(app, 'post', `/${id}/mapping-versions`, { discoveryId, mapping: MAPPING });
    expect(res.status).toBe(201);
    return { id, discoveryId, version: res.body.data.version as number };
  }

  it('stores a mapping version only when it matches the discovery', async () => {
    const { app, gateway, audit } = setup();
    const { id, discoveryId, version } = await mapped(app, gateway);
    expect(version).toBe(1);
    const unknown = structuredClone(MAPPING);
    unknown.concepts.transaction.fields.amount.path = 'no_such_column';
    const refused = await send(app, 'post', `/${id}/mapping-versions`, { discoveryId, mapping: unknown });
    expect(refused.status).toBe(422);
    expect(refused.body.error).toMatchObject({ code: 'MAPPING_INVALID', details: { codes: ['unknown_field'] } });
    const sql = { ...MAPPING, sql: 'SELECT * FROM crm.accounts' };
    expect((await send(app, 'post', `/${id}/mapping-versions`, { discoveryId, mapping: sql })).status).toBe(400);
    expect(audit.rows.filter((r) => r.action === 'data_source.mapping_version_created').map((r) => r.outcome)).toEqual(['success', 'refused']);
  });

  it('activation needs a passing validation, a capability test and a fresh read-only check', async () => {
    const { app, gateway, repository, changed } = setup();
    const { id, version } = await mapped(app, gateway);
    const activate = () => send(app, 'post', `/${id}/activate`, { connectionVersion: 1, mappingVersion: version });
    const early = await activate();
    expect(early.status).toBe(422);
    expect(early.body.error.code).toBe('SEMANTIC_VALIDATION_ERROR');

    gateway.report = { blocking: [{ code: 'duplicate_keys', concept: 'customer', field: null, count: 3 }], warnings: [], unverified: [], capabilities: CAPS, legacyProfile: false };
    const failed = await send(app, 'post', `/${id}/mapping-versions/${version}/validate`, {});
    expect(failed.status).toBe(200);
    expect(failed.body.data.blocking).toHaveLength(1);
    gateway.probes = [{ capability: 'customer.list', status: 'ok', count: 50, latencyMs: 4, code: null }];
    await send(app, 'post', `/${id}/mapping-versions/${version}/test`, {});
    expect((await activate()).status).toBe(422);

    gateway.report = { blocking: [], warnings: [{ code: 'unmapped_values', concept: 'customer', field: 'plan_tier', count: 1 }], unverified: [], capabilities: CAPS, legacyProfile: false };
    const validated = await send(app, 'post', `/${id}/mapping-versions/${version}/validate`, {});
    expect(validated.body.data.blocking).toEqual([]);
    const call = gateway.calls.filter((c) => c.op === 'validate').at(-1)?.body as { mapping: unknown; discovery: unknown[]; sealed: unknown };
    expect(call.mapping).toEqual(MAPPING);
    expect(call.discovery).toHaveLength(2);
    expect(JSON.stringify(call)).not.toContain(PASSWORD);
    expect(repository.mappings.get(id)?.[0]?.capabilities).toEqual(['customer.list', 'revenue.by_period']);

    gateway.inspection = { ...gateway.inspection, status: 'not_read_only', readOnly: false };
    const unsafe = await activate();
    expect(unsafe.status).toBe(422);
    expect(unsafe.body.error).toMatchObject({ code: 'SOURCE_CHECK_FAILED', details: { reason: 'not_read_only' } });
    gateway.inspection = { ...gateway.inspection, status: 'ok', readOnly: true };

    const done = await activate();
    expect(done.status).toBe(200);
    expect(done.body.data).toMatchObject({ status: 'active', currentConnectionVersion: 1, currentMappingVersion: version });
    expect(changed).toContain(id);
  });

  it('a failed capability probe leaves the mapping untested', async () => {
    const { app, gateway, repository, audit } = setup();
    const { id, version } = await mapped(app, gateway);
    gateway.probes = [{ capability: 'revenue.by_period', status: 'failed', count: null, latencyMs: null, code: 'timeout' }];
    const res = await send(app, 'post', `/${id}/mapping-versions/${version}/test`, {});
    expect(res.status).toBe(200);
    expect(res.body.data.probes[0]).toMatchObject({ status: 'failed', code: 'timeout' });
    expect(repository.mappings.get(id)?.[0]?.testedAt).toBeNull();
    expect(audit.rows.at(-1)).toMatchObject({ action: 'data_source.mapping_tested', outcome: 'failed' });
  });

  it('mapping routes need the ADMIN role', async () => {
    const { app, gateway } = setup();
    const { id, discoveryId, version } = await mapped(app, gateway);
    for (const [method, path, body] of [
      ['post', `/${id}/mapping-versions`, { discoveryId, mapping: MAPPING }],
      ['post', `/${id}/mapping-versions/${version}/validate`, {}],
      ['post', `/${id}/mapping-versions/${version}/test`, {}],
      ['post', `/${id}/activate`, { connectionVersion: 1, mappingVersion: version }],
    ] as const) {
      expect((await send(app, method, path, body, null)).status).toBe(401);
      expect((await send(app, method, path, body, 'DATA_ANALYST')).status).toBe(403);
    }
  });
});
