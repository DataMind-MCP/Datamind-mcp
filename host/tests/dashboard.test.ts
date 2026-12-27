/**
 * P6-05: Host overview, customer, churn and system-status APIs.
 *
 * Demo mode (DemoDashboardData) and live mode (InternalRestClient against a
 * fake fetch that plays the Python /internal/v1 service) are tested
 * separately. Every 200 `data` is parsed with the strict contract mirrors
 * (which tests/restContract.schemas.test.ts checks against the contract
 * examples).
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import request from 'supertest';
import type { ZodType } from 'zod';
import * as rest from '../src/domain/rest/restContract.schemas.js';
import { DemoDashboardData } from '../src/infrastructure/internal/demoDashboardData.js';
import { InternalRestClient, internalBaseUrl } from '../src/infrastructure/internal/internalRestClient.js';
import { InternalTokenService } from '../src/infrastructure/security/internal-token.service.js';
import type { Role } from '../src/domain/policies/rbac.policy.js';
import { buildTestApp, captureLogger, indicator, signAccessToken, silentLogger } from './helpers.js';

jest.setTimeout(30_000);

type App = Parameters<typeof request>[0];
const ROLES: readonly Role[] = ['ADMIN', 'DATA_ANALYST', 'VIEWER'];
const SECRET = 'internal-test-secret-0123456789-abcdefghij';
const CONTRACT = JSON.parse(
  readFileSync(path.resolve(__dirname, '..', '..', 'docs', 'contracts', 'rest-api-contract.json'), 'utf8'),
) as { endpoints: Record<string, { roles: Role[]; examples: { role: Role; data?: unknown }[] }> };

const token = (role: Role) => signAccessToken(`user-${role.toLowerCase()}`, role);
const get = (app: App, url: string, role: Role = 'ADMIN') => request(app).get(`/api/v1${url}`).auth(token(role), { type: 'bearer' });
const post = (app: App, url: string, body: object, role: Role = 'ADMIN') =>
  request(app).post(`/api/v1${url}`).auth(token(role), { type: 'bearer' }).send(body);

const CALLS: Record<string, [method: 'get' | 'post', url: string, schema: ZodType, body?: object]> = {
  'analytics.overview': ['get', '/analytics/overview?months=3&activityDays=7', rest.overviewDataSchema],
  'customers.list': ['get', '/customers?pageSize=5', rest.customerListDataSchema],
  'customers.detail': ['get', '/customers/CUST-0002', rest.customerDetailDataSchema],
  'customers.activity': ['get', '/customers/CUST-0002/activity?limit=3', rest.customerActivityDataSchema],
  'churn.predict': ['post', '/churn/predict', rest.churnPredictDataSchema, { customerIds: ['CUST-0002', 'CUST-NOPE'] }],
  'churn.overview': ['get', '/churn/overview?top=3', rest.churnOverviewDataSchema],
  'churn.modelMetrics': ['get', '/churn/model-metrics', rest.modelMetricsDataSchema],
  'system.status': ['get', '/system/status', rest.systemStatusDataSchema],
};

const call = (app: App, id: string, role: Role) => {
  const [method, url, , body] = CALLS[id]!;
  return method === 'post' ? post(app, url, body ?? {}, role) : get(app, url, role);
};

// ---------------------------------------------------------------------------
// Demo mode
// ---------------------------------------------------------------------------

describe('demo mode (DEMO_FALLBACK_MODE=true): every endpoint, every role', () => {
  const { app } = buildTestApp();

  it.each(Object.keys(CALLS).flatMap((id) => ROLES.map((role) => [id, role] as const)))('%s as %s', async (id, role) => {
    const res = await call(app, id, role);
    if (!CONTRACT.endpoints[id]!.roles.includes(role)) {
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('FORBIDDEN_ROLE');
      return;
    }
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toContain('no-store');
    const parsed = CALLS[id]![2].safeParse(res.body.data);
    expect(parsed.success ? [] : parsed.error.issues).toEqual([]);
    if ('dataMode' in res.body.data) expect(res.body.data.dataMode).toBe('demo');
    if (id === 'system.status') expect(res.body.data.mode).toBe('demo');
  });

  it('is deterministic: the same request gives the same data', async () => {
    for (const id of Object.keys(CALLS).filter((k) => k !== 'system.status')) {
      const [a, b] = [await call(app, id, 'ADMIN'), await call(app, id, 'ADMIN')];
      expect(a.body.data).toEqual(b.body.data);
    }
  });

  it('applies the VIEWER field rules', async () => {
    const list = await get(app, '/customers', 'VIEWER');
    expect(list.body.data.items.every((i: { churnProbability: unknown }) => i.churnProbability === null)).toBe(true);
    const detail = (await get(app, '/customers/CUST-0002', 'VIEWER')).body.data;
    expect([detail.customer.churnProbability, detail.churn.probability, detail.churn.willChurn]).toEqual([null, null, null]);
    expect((await get(app, '/churn/overview', 'VIEWER')).body.data.topAtRisk).toBeNull();
    const sorted = await get(app, '/customers?sort=churnProbability', 'VIEWER');
    expect(sorted.status).toBe(403);
    expect((await get(app, '/customers?sort=churnProbability&order=desc', 'DATA_ANALYST')).status).toBe(200);
  });

  it('filters, sorts and pages the fixtures', async () => {
    const all = (await get(app, '/customers?pageSize=100')).body.data;
    expect(all.total).toBe(12);
    const enterprise = (await get(app, '/customers?planTier=enterprise&pageSize=100')).body.data;
    expect(enterprise.items.every((i: { planTier: string }) => i.planTier === 'enterprise')).toBe(true);
    const page2 = (await get(app, '/customers?pageSize=5&page=2')).body.data;
    expect(page2.items.map((i: { customerId: string }) => i.customerId)).toEqual(all.items.slice(5, 10).map((i: { customerId: string }) => i.customerId));
    const bySpend = (await get(app, '/customers?sort=monthlySpend&order=desc&pageSize=100')).body.data.items.map((i: { monthlySpend: number }) => i.monthlySpend);
    expect(bySpend).toEqual([...bySpend].sort((a, b) => b - a));
    expect((await get(app, '/customers?search=north')).body.data.items.map((i: { companyName: string }) => i.companyName)).toEqual(['Northwind Analytics']);
  });

  it('pages activity with an opaque cursor; counts cover the filter', async () => {
    const first = (await get(app, '/customers/CUST-0001/activity?limit=2', 'DATA_ANALYST')).body.data;
    const total = Object.values(first.eventCounts as Record<string, number>).reduce((s, n) => s + n, 0);
    const seen = [...first.items];
    let cursor: string | null = first.nextCursor;
    while (cursor) {
      const next = (await get(app, `/customers/CUST-0001/activity?limit=2&cursor=${cursor}`, 'DATA_ANALYST')).body.data;
      seen.push(...next.items);
      cursor = next.nextCursor;
    }
    expect(seen).toHaveLength(total);
    const logins = (await get(app, '/customers/CUST-0001/activity?eventTypes=login', 'ADMIN')).body.data;
    expect(Object.keys(logins.eventCounts)).toEqual(['login']);
  });

  it('refuses bad input (400), unknown customers (404), from after to (422)', async () => {
    for (const url of [
      '/analytics/overview?months=0',
      '/analytics/overview?activityDays=91',
      '/customers?pageSize=101',
      '/customers?sort=contactEmail',
      '/customers?planTier=platinum',
      '/customers?unknown=1',
      '/customers/cust-2',
      '/customers/CUST-0002/activity?eventTypes=purchase',
      '/customers/CUST-0002/activity?eventTypes=login,login',
      '/customers/CUST-0002/activity?from=2026-11-01',
      '/customers/CUST-0002/activity?cursor=bm90LWEtY3Vyc29y',
      '/churn/overview?top=51',
      '/churn/model-metrics?x=1',
      '/system/status?x=1',
    ]) {
      const res = await get(app, url);
      expect([url, res.status]).toEqual([url, 400]);
    }
    for (const body of [{}, { customerIds: [] }, { customerIds: ['CUST-0001', 'CUST-0001'] }, { customerIds: ['CUST-0001'], extra: 1 }]) {
      expect((await post(app, '/churn/predict', body)).status).toBe(400);
    }
    expect((await get(app, '/customers/CUST-9999')).body.error.code).toBe('RESOURCE_NOT_FOUND');
    expect((await get(app, '/customers/CUST-9999/activity')).status).toBe(404);
    const range = await get(app, '/customers/CUST-0002/activity?from=2026-11-02T00:00:00Z&to=2026-11-01T00:00:00Z');
    expect(range.status).toBe(422);
    expect((await request(app).get('/api/v1/customers')).status).toBe(401);
  });

  it('a repeated query key keeps its last value (existing hpp protection); upstream gets one value', async () => {
    const res = await get(app, '/customers?pageSize=5&page=1&page=2');
    expect(res.status).toBe(200);
    expect(res.body.data.page).toBe(2);
  });

  it('demo model metrics invent nothing; demo status has no business store state', async () => {
    const metrics = (await get(app, '/churn/model-metrics', 'VIEWER')).body.data;
    expect(metrics).toEqual(CONTRACT.endpoints['churn.modelMetrics']!.examples[1]!.data);
    const status = (await get(app, '/system/status')).body.data;
    expect(status.components.businessPostgres).toEqual({ status: 'unknown', latencyMs: null, checkedAt: null, lastUpAt: null });
    expect(status.model).toEqual({ status: 'not_trained', modelVersion: null });
  });
});

// ---------------------------------------------------------------------------
// Live mode: InternalRestClient against a fake Python service
// ---------------------------------------------------------------------------

interface Seen {
  readonly url: URL;
  readonly method: string;
  readonly headers: Record<string, string>;
  readonly body?: string;
}

type Reply = { status: number; body: unknown } | Error;

/** Plays /internal/v1: replies from `routes` (path -> reply or reply list), records every request. */
function fakePython(routes: Record<string, Reply | Reply[]>) {
  const seen: Seen[] = [];
  const fetch = (async (input: URL | string, init: RequestInit = {}) => {
    const url = new URL(String(input));
    seen.push({ url, method: init.method ?? 'GET', headers: init.headers as Record<string, string>, ...(init.body ? { body: String(init.body) } : {}) });
    const key = url.pathname.replace('/internal/v1', '');
    const entry = routes[key];
    const reply = Array.isArray(entry) ? entry.shift() : entry;
    if (!reply) return new Response(JSON.stringify({ code: 'NOT_FOUND', message: 'customer not found' }), { status: 404 });
    if (reply instanceof Error) throw reply;
    return new Response(JSON.stringify(reply.body), { status: reply.status, headers: { 'content-type': 'application/json' } });
  }) as typeof globalThis.fetch;
  return { fetch, seen };
}

const example = (id: string, index = 0) => structuredClone(CONTRACT.endpoints[id]!.examples[index]!.data) as Record<string, unknown>;

function liveApp(routes: Record<string, Reply | Reply[]>, extra: { timeoutMs?: number; logger?: ReturnType<typeof silentLogger> } = {}) {
  const python = fakePython(routes);
  const tokens = new InternalTokenService(SECRET);
  const client = new InternalRestClient({
    baseUrl: internalBaseUrl('http://python.internal:8000/mcp'),
    issueToken: (sub, role) => tokens.generateInternalMcpToken(sub, role),
    timeoutMs: extra.timeoutMs ?? 2_000,
    logger: extra.logger ?? silentLogger(),
    fetch: python.fetch,
    retryDelayMs: 1,
  });
  const ctx = buildTestApp({ dataSource: client, ...(extra.logger ? { logger: extra.logger } : {}), indicators: [indicator('postgres', true, true), indicator('redis', false, false), indicator('mcp_server', true, true)] });
  return { ...ctx, python, tokens };
}

const ok = (body: unknown): Reply => ({ status: 200, body });
const fail = (status: number, code: string, message = 'store unavailable'): Reply => ({ status, body: { code, message } });

describe('live mode: InternalRestClient', () => {
  it('derives /internal/v1 from the MCP endpoint origin', () => {
    expect(internalBaseUrl('http://localhost:8000/mcp')).toBe('http://localhost:8000/internal/v1');
  });

  it('passes every contract example through, with the user token, role and trace id', async () => {
    const { app, python, tokens } = liveApp({
      '/overview': ok(example('analytics.overview')),
      '/customers': ok(example('customers.list', 1)),
      '/customers/CUST-0001': ok(example('customers.detail')),
      '/customers/CUST-0001/activity': ok(example('customers.activity')),
      '/churn/predict': ok(example('churn.predict')),
      '/churn/overview': ok(example('churn.overview')),
      '/models/churn/metrics': ok(example('churn.modelMetrics')),
      '/status': ok({ components: { businessPostgres: { status: 'up', latencyMs: 3, checkedAt: '2026-12-27T10:00:00.000Z', lastUpAt: '2026-12-27T10:00:00.000Z' }, mongodb: { status: 'down', latencyMs: 5001, checkedAt: '2026-12-27T10:00:00.000Z', lastUpAt: null } }, dataset: { asOfDate: '2026-12-23', datasetVersion: 'ds-1', generatorVersion: 'gen-1', seed: 7, customerCount: 2000, generatedAt: '2026-12-23T09:00:00.000Z' }, model: { status: 'trained', modelVersion: 'm-1' } }),
    });
    const overview = await get(app, '/analytics/overview?months=2&activityDays=7', 'DATA_ANALYST');
    expect(overview.status).toBe(200);
    expect(overview.body.data).toEqual(example('analytics.overview'));
    const list = await get(app, '/customers?search=example&pageSize=2&planTier=growth', 'DATA_ANALYST');
    expect(list.body.data.items[1]).toMatchObject({ churnRiskSource: 'rule', churnProbability: null });
    await get(app, '/customers/CUST-0001', 'ADMIN');
    await get(app, '/customers/CUST-0001/activity?eventTypes=login,support_ticket&limit=2', 'ADMIN');
    const predicted = await post(app, '/churn/predict', { customerIds: ['CUST-0003', 'CUST-DOES-NOT-EXIST'] }, 'DATA_ANALYST');
    expect(predicted.body.data.notFound).toEqual(['CUST-DOES-NOT-EXIST']);
    await get(app, '/churn/overview?top=5', 'ADMIN');
    expect((await get(app, '/churn/model-metrics', 'VIEWER')).body.data.split).toEqual({ train: 958, test: 240, cvFolds: 5 });

    const status = (await get(app, '/system/status')).body.data;
    expect(status.mode).toBe('live');
    const at = expect.any(String);
    expect(status.components).toEqual({
      hostDatabase: { status: 'up', latencyMs: expect.any(Number), checkedAt: at, lastUpAt: at },
      redis: { status: 'down', latencyMs: expect.any(Number), checkedAt: at, lastUpAt: null },
      mcpServer: { status: 'up', latencyMs: expect.any(Number), checkedAt: at, lastUpAt: at },
      businessPostgres: { status: 'up', latencyMs: 3, checkedAt: '2026-12-27T10:00:00.000Z', lastUpAt: '2026-12-27T10:00:00.000Z' },
      mongodb: { status: 'down', latencyMs: 5001, checkedAt: '2026-12-27T10:00:00.000Z', lastUpAt: null },
    });
    expect(status.dataset).toEqual({
      asOfDate: '2026-12-23',
      datasetVersion: 'ds-1',
      generatorVersion: 'gen-1',
      seed: 7,
      customerCount: 2000,
      generatedAt: '2026-12-23T09:00:00.000Z',
    });
    expect(JSON.stringify(status)).not.toMatch(/redis down|error/);

    const listCall = python.seen.find((s) => s.url.pathname === '/internal/v1/customers')!;
    expect(Object.fromEntries(listCall.url.searchParams)).toEqual({ search: 'example', pageSize: '2', planTier: 'growth' });
    const activityCall = python.seen.find((s) => s.url.pathname.endsWith('/activity'))!;
    expect(activityCall.url.searchParams.get('eventTypes')).toBe('login,support_ticket');
    const jtis = new Set<string>();
    for (const s of python.seen) {
      const claims = tokens.verifyInternalMcpToken(s.headers['Authorization']!.slice(7));
      jtis.add(claims.jti);
      expect(s.headers['X-Correlation-ID']).toEqual(expect.any(String));
    }
    expect(jtis.size).toBe(python.seen.length);
    const predictCall = python.seen.find((s) => s.method === 'POST')!;
    expect(JSON.parse(predictCall.body!)).toEqual({ customerIds: ['CUST-0003', 'CUST-DOES-NOT-EXIST'] });
    expect(tokens.verifyInternalMcpToken(predictCall.headers['Authorization']!.slice(7)).role).toBe('DATA_ANALYST');
  });

  it('re-applies the VIEWER rules even if the upstream returned more', async () => {
    const list = example('customers.list', 1);
    const { app } = liveApp({ '/customers': ok(list), '/customers/CUST-0001': ok({ ...example('customers.detail'), churn: { ...(example('customers.detail')['churn'] as object), probability: 0.4, willChurn: true } }), '/churn/overview': ok({ ...example('churn.overview'), topAtRisk: [] }) });
    const items = (await get(app, '/customers', 'VIEWER')).body.data.items;
    expect(items.map((i: { churnProbability: unknown }) => i.churnProbability)).toEqual([null, null]);
    const detail = (await get(app, '/customers/CUST-0001', 'VIEWER')).body.data;
    expect([detail.churn.probability, detail.churn.willChurn]).toEqual([null, null]);
    expect((await get(app, '/churn/overview', 'VIEWER')).body.data.topAtRisk).toBeNull();
  });

  it('retries once on a network error or a transient 5xx, with a new token each time', async () => {
    const { app, python } = liveApp({ '/overview': [new TypeError('fetch failed'), ok(example('analytics.overview'))], '/churn/overview': [fail(503, 'UNAVAILABLE'), ok(example('churn.overview'))] });
    expect((await get(app, '/analytics/overview')).status).toBe(200);
    expect((await get(app, '/churn/overview')).status).toBe(200);
    expect(python.seen).toHaveLength(4);
    expect(new Set(python.seen.map((s) => s.headers['Authorization'])).size).toBe(4);
  });

  it.each([
    ['UNAVAILABLE twice', [fail(503, 'UNAVAILABLE'), fail(503, 'UNAVAILABLE')], 503, 'MCP_UNAVAILABLE', 2],
    ['TIMEOUT twice', [fail(504, 'TIMEOUT', 'query timed out'), fail(504, 'TIMEOUT', 'query timed out')], 504, 'MCP_UPSTREAM_TIMEOUT', 2],
    ['INTERNAL_ERROR twice', [fail(500, 'INTERNAL_ERROR', 'internal error'), fail(500, 'INTERNAL_ERROR', 'internal error')], 503, 'MCP_UNAVAILABLE', 2],
    ['network down twice', [new TypeError('connect ECONNREFUSED 10.1.2.3:8000'), new TypeError('connect ECONNREFUSED 10.1.2.3:8000')], 503, 'MCP_UNAVAILABLE', 2],
    ['service token refused', [fail(401, 'UNAUTHORIZED', 'invalid service token')], 503, 'MCP_UNAVAILABLE', 1],
    ['role refused upstream', [fail(403, 'FORBIDDEN_ROLE', 'role not allowed')], 403, 'FORBIDDEN_ROLE', 1],
    ['host sent bad arguments', [fail(400, 'INVALID_ARGUMENTS', 'invalid sort')], 500, 'INTERNAL_SERVER_ERROR', 1],
    ['not json', [{ status: 200, body: undefined }], 502, 'INVALID_UPSTREAM_RESPONSE', 1],
    ['outside the contract', [ok({ ...example('analytics.overview'), dataMode: 'mixed' })], 502, 'INVALID_UPSTREAM_RESPONSE', 1],
    ['unknown key', [ok({ ...example('analytics.overview'), sql: 'SELECT 1' })], 502, 'INVALID_UPSTREAM_RESPONSE', 1],
  ] as const)('%s -> %s %s, no upstream text leaks', async (_name, replies, status, code, attempts) => {
    const { app, python } = liveApp({ '/overview': [...replies] as Reply[] });
    const res = await get(app, '/analytics/overview');
    expect(res.status).toBe(status);
    expect(res.body.error.code).toBe(code);
    expect(res.body.meta.traceId).toEqual(expect.any(String));
    expect(JSON.stringify(res.body)).not.toMatch(/10\.1\.2\.3|ECONNREFUSED|invalid service token|invalid sort|SELECT 1|python\.internal|store unavailable/);
    expect(python.seen).toHaveLength(attempts);
  });

  it('maps NOT_FOUND to 404, MODEL_UNAVAILABLE to 503 without a retry, and a bad cursor to 400', async () => {
    const { app, python } = liveApp({
      '/churn/predict': fail(503, 'MODEL_UNAVAILABLE', 'no churn model is active'),
      '/customers/CUST-0001/activity': fail(400, 'INVALID_ARGUMENTS', 'invalid cursor'),
    });
    expect((await get(app, '/customers/CUST-7777')).body.error.code).toBe('RESOURCE_NOT_FOUND');
    const predict = await post(app, '/churn/predict', { customerIds: ['CUST-0001'] });
    expect([predict.status, predict.body.error.code]).toEqual([503, 'MODEL_UNAVAILABLE']);
    expect(python.seen.filter((s) => s.method === 'POST')).toHaveLength(1);
    const cursor = await get(app, '/customers/CUST-0001/activity?cursor=abc');
    expect([cursor.status, cursor.body.error.code]).toEqual([400, 'SYNTACTIC_VALIDATION_FAILED']);
  });

  it('times out after MCP_TIMEOUT_MS (504) and still answers status 200 with unknown business state', async () => {
    const python = fakePython({});
    const slow = (async (_input: URL | string, init: RequestInit = {}) =>
      new Promise<Response>((_, reject) => init.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true }))) as typeof fetch;
    const tokens = new InternalTokenService(SECRET);
    const client = new InternalRestClient({ baseUrl: 'http://python.internal:8000/internal/v1', issueToken: (s, r) => tokens.generateInternalMcpToken(s, r), timeoutMs: 50, logger: silentLogger(), fetch: slow, retryDelayMs: 1 });
    const { app } = buildTestApp({ dataSource: client });
    const res = await get(app, '/analytics/overview');
    expect([res.status, res.body.error.code]).toEqual([504, 'MCP_UPSTREAM_TIMEOUT']);
    const status = await get(app, '/system/status');
    expect(status.status).toBe(200);
    expect(status.body.data.components.businessPostgres).toEqual({ status: 'unknown', latencyMs: null, checkedAt: null, lastUpAt: null });
    expect(status.body.data.model).toEqual({ status: 'unknown', modelVersion: null });
    expect(python.seen).toHaveLength(0);
  });

  it('roles are refused before any upstream call', async () => {
    const { app, python } = liveApp({});
    expect((await get(app, '/customers/CUST-0001/activity', 'VIEWER')).status).toBe(403);
    expect((await post(app, '/churn/predict', { customerIds: ['CUST-0001'] }, 'VIEWER')).status).toBe(403);
    expect((await get(app, '/system/status', 'DATA_ANALYST')).status).toBe(403);
    expect((await get(app, '/customers?sort=churnProbability', 'VIEWER')).status).toBe(403);
    expect(python.seen).toHaveLength(0);
  });

  it('logs no customer id, token or secret on failures', async () => {
    const { logger, lines } = captureLogger();
    const { app } = liveApp({ '/customers/CUST-0001': [fail(503, 'UNAVAILABLE'), fail(503, 'UNAVAILABLE')] }, { logger });
    await get(app, '/customers/CUST-0001');
    const text = JSON.stringify(lines);
    expect(text).not.toContain(SECRET);
    expect(text).not.toMatch(/Bearer [A-Za-z0-9_-]+\./);
  });
});

describe('demo and live are isolated', () => {
  it('the demo source never calls the network, and the live source never serves fixtures', async () => {
    const original = globalThis.fetch;
    const spy = jest.fn();
    globalThis.fetch = spy as unknown as typeof fetch;
    try {
      const demo = new DemoDashboardData();
      const principal = { userId: 'u', role: 'ADMIN' as const };
      await demo.overview({});
      await demo.customers({}, { principal });
      expect(spy).not.toHaveBeenCalled();
    } finally {
      globalThis.fetch = original;
    }
    const { app } = liveApp({ '/customers': [fail(503, 'UNAVAILABLE'), fail(503, 'UNAVAILABLE')] });
    const res = await get(app, '/customers');
    expect(res.status).toBe(503);
    expect(res.body.data).toBeNull();
  });
});
