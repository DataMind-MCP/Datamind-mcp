/**
 * Per-session data source routing (External Data Sources Extension stage 5,
 * P9-14/P9-16): analytics.dataSources, grant/status checks, loading before the
 * run, the dms claim on per-call MCP requests only, SOURCE_NOT_LOADED re-push
 * and retry, session provenance, answer provenance, AI-processing permission
 * and isolation of interleaved sessions bound to different sources. Live MCP
 * client against the in-repo fake server; in-memory registry and gateway.
 */
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { AnalyticsAgentOrchestrator } from '../src/application/orchestrator/AnalyticsAgentOrchestrator.js';
import { DataSourceRoutingService } from '../src/application/services/dataSourceRouting.service.js';
import { SourceUnavailableError } from '../src/domain/errors/AppError.js';
import type { ILLMService, LlmStepRequest, LlmStepResult } from '../src/domain/interfaces/ILLMService.js';
import { sessionListDataSchema } from '../src/domain/rest/restContract.schemas.js';
import { selectableSourcesDataSchema, type MappingDocument } from '../src/domain/rest/dataSources.schemas.js';
import { LocalRuleLLMAdapter } from '../src/infrastructure/llm/LocalRuleLLMAdapter.js';
import { HOST_SERVICE_SUBJECT, StreamableHttpMcpClient } from '../src/infrastructure/mcp/StreamableHttpMcpClient.js';
import { validateToolArguments } from '../src/infrastructure/security/injection-guard.js';
import { InternalTokenService } from '../src/infrastructure/security/internal-token.service.js';
import { hostPrivacyFilter } from '../src/infrastructure/security/security.utils.js';
import { FakeMcpServer } from '../tools/fake-mcp-server/FakeMcpServer.js';
import { InMemoryAuditRepository, InMemoryQuerySessionRepository } from './fakes/inMemoryAgentStores.js';
import { FakeSourceGateway, InMemoryDataSourceRepository, OK_INSPECTION, fakeSealed } from './fakes/inMemoryDataSourceStores.js';
import { buildTestApp, signAccessToken, silentLogger } from './helpers.js';

jest.setTimeout(30_000);

const SECRET = 'test-internal-service-secret-0123456789ab';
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
const MAPPING = {
  mappingSchema: 1,
  asOf: { policy: 'request_time', field: null, timeZone: 'UTC', timestampFields: ['transaction.occurred_at'], history: { earliest: null, latest: null, maxRangeDays: 365 } },
  currency: 'USD',
  concepts: {
    customer: { relation: { schema: 'crm', name: 'accounts' }, primaryKey: 'ref', fields: { plan_tier: { path: 'tier', type: 'enum' } } },
  },
} as unknown as MappingDocument;

/** Calls analyze_metric once, then answers with a fixed summary. */
class ScriptedLlm implements ILLMService {
  readonly model = 'scripted';
  constructor(readonly provider: 'openai' | 'local-rule' = 'openai') {}
  readonly seen: LlmStepRequest[] = [];
  async nextStep(req: LlmStepRequest): Promise<{ result: LlmStepResult; usage: { promptTokens: number; completionTokens: number } }> {
    this.seen.push(req);
    const usage = { promptTokens: 0, completionTokens: 0 };
    if (!req.messages.some((m) => m.role === 'tool')) {
      return { result: { type: 'tool_calls', calls: [{ id: 'c1', name: 'analyze_metric', arguments: { metric: 'customer_count', group_by: 'plan_tier' } }] }, usage };
    }
    return { result: { type: 'final', summary: 'Customers per tier are shown in the table.' }, usage };
  }
}

let fake: FakeMcpServer;
let mcp: StreamableHttpMcpClient;

beforeEach(async () => {
  fake = new FakeMcpServer({ secret: SECRET });
  await fake.start();
  const tokens = new InternalTokenService(SECRET);
  mcp = new StreamableHttpMcpClient({
    url: fake.url,
    issueToken: (subject, role, dms) => tokens.generateInternalMcpToken(subject, role, dms),
    timeoutMs: 3_000,
    logger: silentLogger(),
    maxRetries: 0,
    healthCacheMs: 0,
    discoveryCacheMs: 0,
  });
});

afterEach(async () => {
  await mcp.close();
  await fake.stop();
});

async function registry() {
  const repository = new InMemoryDataSourceRepository();
  const gateway = new FakeSourceGateway();
  const add = async (name: string, opts: { status?: 'active' | 'disabled' | 'draft'; roles?: ('ADMIN' | 'DATA_ANALYST' | 'VIEWER')[]; ai?: boolean } = {}) => {
    const id = randomUUID();
    await repository.create({ id, name, settings: SETTINGS, sealed: fakeSealed(1), inspection: OK_INSPECTION, grants: { roles: opts.roles ?? ['ADMIN', 'DATA_ANALYST'], userIds: [] }, actorId: 'admin-1' } as never);
    const discovery = await repository.addDiscovery({ id: randomUUID(), sourceId: id, connectionVersion: 1, partial: false, items: [] });
    const mapping = await repository.addMappingVersion({ sourceId: id, connectionVersion: 1, discoveryId: discovery.id, mapping: MAPPING });
    await repository.recordValidation(id, mapping.version, { capabilities: ['customer.list', 'customer.segment_compare', 'churn.prediction'] });
    if ((opts.status ?? 'active') === 'active') await repository.activate(id, 1, mapping.version);
    if (opts.status === 'disabled') {
      await repository.activate(id, 1, mapping.version);
      await repository.setStatus(id, 'disabled');
    }
    if (opts.ai) await repository.setAiProcessing(id, true);
    return id;
  };
  const routing = new DataSourceRoutingService({ repository, gateway, logger: silentLogger() });
  return { repository, gateway, routing, add };
}

function liveApp(routing: DataSourceRoutingService, repository: InMemoryDataSourceRepository, llm: ILLMService, audit = new InMemoryAuditRepository()) {
  const sessions = new InMemoryQuerySessionRepository();
  const agent = new AnalyticsAgentOrchestrator({
    llm,
    localLlm: new LocalRuleLLMAdapter(),
    mcp,
    audit,
    guard: validateToolArguments,
    privacy: hostPrivacyFilter,
    logger: silentLogger(),
    maxSteps: 4,
    mcpTimeoutMs: 3_000,
  });
  const built = buildTestApp({ agent, sessions, routing, sourceName: async (id) => (await repository.find(id))?.name ?? null });
  return { ...built, sessions };
}

const ask = (app: Parameters<typeof request>[0], token: string, body: object) =>
  request(app).post('/api/v1/analytics/query').auth(token, { type: 'bearer' }).send(body);

describe('GET /analytics/data-sources', () => {
  it('lists the internal source first, then the active sources the caller is granted', async () => {
    const { routing, repository, add } = await registry();
    const billing = await add('Acme billing', { ai: true });
    await add('Viewer-less CRM', { roles: ['ADMIN'] });
    await add('Paused shop', { status: 'disabled' });
    await add('Draft only', { status: 'draft' });
    const { app } = liveApp(routing, repository, new ScriptedLlm());
    const analyst = await request(app).get('/api/v1/analytics/data-sources').auth(signAccessToken('a-1', 'DATA_ANALYST'), { type: 'bearer' });
    expect(analyst.status).toBe(200);
    expect(selectableSourcesDataSchema.safeParse(analyst.body.data).success).toBe(true);
    expect(analyst.body.data.items.map((i: { label: string }) => i.label)).toEqual(['DataMind internal dataset', 'Acme billing']);
    expect(analyst.body.data.items[1]).toEqual({ id: billing, label: 'Acme billing', kind: 'external', capabilities: ['customer.list', 'customer.segment_compare'], aiProcessing: true });
    const admin = await request(app).get('/api/v1/analytics/data-sources').auth(signAccessToken('admin-1', 'ADMIN'), { type: 'bearer' });
    expect(admin.body.data.items).toHaveLength(3);
    const viewer = await request(app).get('/api/v1/analytics/data-sources').auth(signAccessToken('v-1', 'VIEWER'), { type: 'bearer' });
    expect(viewer.body.data.items.map((i: { id: string }) => i.id)).toEqual(['internal']);
    expect(JSON.stringify(admin.body)).not.toMatch(/db\.example\.com|datamind_reader|ciphertext/);
    expect((await request(app).get('/api/v1/analytics/data-sources')).status).toBe(401);
  });
});

describe('analytics.query with dataSourceId', () => {
  it('refuses unknown, ungranted, disabled and inactive sources before any LLM or tool call', async () => {
    const { routing, repository, gateway, add } = await registry();
    const ungranted = await add('Admin only', { roles: ['ADMIN'] });
    const disabled = await add('Paused', { status: 'disabled' });
    const draft = await add('Draft', { status: 'draft' });
    const llm = new ScriptedLlm();
    const { app, sessions } = liveApp(routing, repository, llm);
    const token = signAccessToken('a-1', 'DATA_ANALYST');
    for (const [id, status, code] of [
      [randomUUID(), 403, 'FORBIDDEN_SOURCE'],
      [ungranted, 403, 'FORBIDDEN_SOURCE'],
      [disabled, 403, 'SOURCE_DISABLED'],
      [draft, 503, 'SOURCE_UNAVAILABLE'],
    ] as const) {
      const res = await ask(app, token, { prompt: 'customers per tier', dataSourceId: id });
      expect([res.status, res.body.error.code]).toEqual([status, code]);
    }
    expect((await ask(app, token, { prompt: 'x', dataSourceId: 'not-a-uuid' })).status).toBe(400);
    // A missing guard trigger fails closed (provenance would not be immutable).
    const active = await add('Active');
    repository.intact = false;
    const unguarded = await ask(app, token, { prompt: 'customers per tier', dataSourceId: active });
    expect([unguarded.status, unguarded.body.error.code]).toEqual([503, 'SOURCE_STORAGE_UNAVAILABLE']);
    repository.intact = true;
    expect(llm.seen).toHaveLength(0);
    expect(fake.calls).toHaveLength(0);
    expect(gateway.calls.filter((c) => c.op === 'load')).toHaveLength(0);
    expect(sessions.sessions.size).toBe(0);
  });

  it('fails closed when Python cannot load the source (an older Python has no /sources/load)', async () => {
    const { routing, repository, gateway, add } = await registry();
    const id = await add('Acme billing');
    gateway.failWith = new SourceUnavailableError('error');
    const llm = new ScriptedLlm();
    const { app, sessions } = liveApp(routing, repository, llm);
    const res = await ask(app, signAccessToken('a-1', 'DATA_ANALYST'), { prompt: 'customers per tier', dataSourceId: id });
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('SOURCE_UNAVAILABLE');
    expect(llm.seen).toHaveLength(0);
    expect(sessions.sessions.size).toBe(0);
  });

  it('loads, binds the run, sends dms only on per-call requests, records and labels provenance', async () => {
    const { routing, repository, gateway, add } = await registry();
    const id = await add('Acme billing', { ai: true });
    fake.configure({ loadedSources: [`${id}:1:1`] });
    const llm = new ScriptedLlm();
    const { app, sessions } = liveApp(routing, repository, llm);
    const token = signAccessToken('a-1', 'DATA_ANALYST');
    const res = await ask(app, token, { prompt: 'customers per tier', dataSourceId: id });
    expect(res.status).toBe(200);
    expect(res.body.data.meta.dataSource).toEqual({ kind: 'external', id, label: 'Acme billing', mappingVersion: 1, asOf: expect.stringMatching(/^\d{4}-/) });
    expect(res.body.data.meta.llmProvider).toBe('openai');
    const loads = gateway.calls.filter((c) => c.op === 'load');
    expect(loads).toHaveLength(1);
    expect(loads[0]?.body).toMatchObject({ sourceId: id, connectionVersion: 1, mappingVersion: 1, sealed: { keyVersion: 'v1' } });
    // The LLM saw the semantic tools only, and never the source id or name.
    expect(llm.seen[0]?.tools.map((t) => t.name).sort()).toEqual(['analyze_metric', 'describe_data_source', 'retrieve_domain_context']);
    expect(JSON.stringify(llm.seen.map((r) => r.messages))).not.toMatch(new RegExp(`${id}|Acme billing`));
    // dms: on the user's per-call requests only, never with the Host identity.
    const host = fake.requests.filter((r) => r.sub === HOST_SERVICE_SUBJECT);
    const user = fake.requests.filter((r) => r.sub === 'a-1');
    expect(host.length).toBeGreaterThan(0);
    expect(host.every((r) => r.dms === undefined)).toBe(true);
    expect(user.length).toBeGreaterThan(0);
    expect(user.every((r) => r.dms?.id === id && r.dms.cv === 1 && r.dms.mv === 1)).toBe(true);
    expect(fake.calls.map((c) => [c.tool, c.source, c.outcome])).toEqual([['analyze_metric', `${id}:1:1`, 'ok']]);
    // Session provenance, immutable on the row, served by the sessions API.
    const [session] = [...sessions.sessions.values()];
    expect(session?.dataSource).toMatchObject({ id, connectionVersion: 1, mappingVersion: 1 });
    const list = await request(app).get('/api/v1/analytics/sessions').auth(token, { type: 'bearer' });
    expect(sessionListDataSchema.safeParse(list.body.data).success).toBe(true);
    expect(list.body.data.items[0].dataSource).toMatchObject({ id, label: 'Acme billing', kind: 'external', connectionVersion: 1, mappingVersion: 1 });
  });

  it('SOURCE_NOT_LOADED: re-pushes the same versions once and retries once', async () => {
    const { routing, repository, gateway, add } = await registry();
    const id = await add('Acme billing', { ai: true });
    const llm = new ScriptedLlm();
    const { app } = liveApp(routing, repository, llm);
    // Python "restarted": it does not hold the source until the second load.
    let loads = 0;
    const original = gateway.load.bind(gateway);
    gateway.load = async (ref, ctx) => {
      loads += 1;
      if (loads === 2) fake.configure({ loadedSources: [`${id}:1:1`] });
      return original(ref, ctx);
    };
    const res = await ask(app, signAccessToken('a-1', 'DATA_ANALYST'), { prompt: 'customers per tier', dataSourceId: id });
    expect(res.status).toBe(200);
    expect(loads).toBe(2);
    expect(fake.calls.map((c) => c.outcome)).toEqual(['not_loaded', 'ok']);
    expect(res.body.data.executionTrace.map((s: { status: string }) => s.status)).toEqual(['success']);
  });

  it('a second SOURCE_NOT_LOADED is reported, never answered from internal data', async () => {
    const { routing, repository, add } = await registry();
    const id = await add('Acme billing', { ai: true });
    const { app } = liveApp(routing, repository, new ScriptedLlm());
    const res = await ask(app, signAccessToken('a-1', 'DATA_ANALYST'), { prompt: 'customers per tier', dataSourceId: id });
    expect(res.status).toBe(200);
    expect(fake.calls.map((c) => c.outcome)).toEqual(['not_loaded', 'not_loaded']);
    expect(res.body.data.executionTrace.map((s: { status: string }) => s.status)).toEqual(['error']);
    expect(fake.calls.some((c) => c.source === undefined)).toBe(false);
  });

  it('without the AI-processing permission a hosted provider is replaced by local-rule for that run', async () => {
    const { routing, repository, add } = await registry();
    const id = await add('Acme billing', { ai: false });
    fake.configure({ loadedSources: [`${id}:1:1`] });
    const hosted = new ScriptedLlm('openai');
    const { app } = liveApp(routing, repository, hosted);
    const res = await ask(app, signAccessToken('a-1', 'DATA_ANALYST'), { prompt: 'Compare Starter and Enterprise customers', dataSourceId: id });
    expect(res.status).toBe(200);
    expect(hosted.seen).toHaveLength(0);
    expect(res.body.data.meta.llmProvider).toBe('local-rule');
    expect(res.body.data.meta.dataSource.id).toBe(id);
    // Local analytics stay available: analyze_metric by plan tier, a table and a chart, figures verified.
    expect(fake.calls.map((c) => [c.tool, c.outcome])).toEqual([['analyze_metric', 'ok']]);
    expect(res.body.data.summary).toMatch(/^Customer count by plan tier: /);
    expect(res.body.data.summary).not.toContain('[unverified]');
    expect(res.body.data.tableData.columns.map((c: { key: string }) => c.key)).toEqual(['group', 'value', 'records']);
    expect(res.body.data.chartConfig).toMatchObject({ type: 'bar', xKey: 'group', yKeys: ['value'] });
    // The internal source keeps the hosted provider.
    const internal = await ask(app, signAccessToken('a-1', 'DATA_ANALYST'), { prompt: 'customers per tier' });
    expect(internal.body.data.meta.llmProvider).toBe('openai');
    expect(internal.body.data.meta.dataSource).toBeUndefined();
  });

  describe('Legacy_Profile (P9-21)', () => {
    /** Calls get_customer_metrics when offered, else analyze_metric; then answers. */
    class LegacyLlm extends ScriptedLlm {
      override async nextStep(req: LlmStepRequest) {
        this.seen.push(req);
        const usage = { promptTokens: 0, completionTokens: 0 };
        if (!req.messages.some((m) => m.role === 'tool')) {
          const legacy = req.tools.some((t) => t.name === 'get_customer_metrics');
          const call = legacy
            ? { id: 'c1', name: 'get_customer_metrics' as const, arguments: { limit: 2 } }
            : { id: 'c1', name: 'analyze_metric' as const, arguments: { metric: 'customer_count' } };
          return { result: { type: 'tool_calls' as const, calls: [call] }, usage };
        }
        return { result: { type: 'final' as const, summary: 'Done.' }, usage };
      }
    }
    const legacyTools = ['analyze_metric', 'describe_data_source', 'get_customer_metrics', 'retrieve_domain_context', 'search_activity_logs'];
    const semanticTools = ['analyze_metric', 'describe_data_source', 'retrieve_domain_context'];

    async function legacySource(stored: boolean, loaded: boolean) {
      const reg = await registry();
      const id = await reg.add('Legacy CRM', { ai: true, roles: ['DATA_ANALYST', 'VIEWER'] });
      if (stored) {
        // The stored flag belongs to the mapping version; a current version cannot change, so set it directly.
        const record = await reg.repository.mappingVersion(id, 1);
        Object.assign(record as object, { legacyProfile: true });
      }
      reg.gateway.legacy = loaded;
      return { ...reg, id };
    }

    it('offers and serves the original data tools only when validation and load both report it', async () => {
      for (const [stored, loaded, expected] of [
        [true, true, legacyTools],
        [true, false, semanticTools],
        [false, true, semanticTools],
        [false, false, semanticTools],
      ] as const) {
        const { routing, repository, id } = await legacySource(stored, loaded);
        fake.configure({ loadedSources: [`${id}:1:1`], legacySources: [`${id}:1:1`] });
        fake.calls.length = 0;
        const llm = new LegacyLlm();
        const { app } = liveApp(routing, repository, llm);
        const res = await ask(app, signAccessToken('a-1', 'DATA_ANALYST'), { prompt: 'list customers', dataSourceId: id });
        expect(res.status).toBe(200);
        expect(llm.seen[0]?.tools.map((t) => t.name).sort()).toEqual([...expected]);
        const tool = expected === legacyTools ? 'get_customer_metrics' : 'analyze_metric';
        // The original tool runs bound to the external source, never on internal data.
        expect(fake.calls.map((c) => [c.tool, c.source, c.outcome])).toEqual([[tool, `${id}:1:1`, 'ok']]);
        expect(res.body.data.meta.dataSource).toMatchObject({ kind: 'external', id, mappingVersion: 1 });
      }
    });

    it('a viewer on a Legacy_Profile source still gets no activity logs and never predict_churn', async () => {
      const { routing, repository, id } = await legacySource(true, true);
      fake.configure({ loadedSources: [`${id}:1:1`], legacySources: [`${id}:1:1`] });
      const llm = new LegacyLlm();
      const { app } = liveApp(routing, repository, llm);
      const res = await ask(app, signAccessToken('v-1', 'VIEWER'), { prompt: 'list customers', dataSourceId: id });
      expect(res.status).toBe(200);
      expect(llm.seen[0]?.tools.map((t) => t.name).sort()).toEqual(['analyze_metric', 'describe_data_source', 'get_customer_metrics', 'retrieve_domain_context']);
      const analyst = await ask(app, signAccessToken('a-1', 'DATA_ANALYST'), { prompt: 'x', dataSourceId: id, tools: ['predict_churn'] });
      expect([analyst.status, analyst.body.error.code]).toEqual([403, 'FORBIDDEN_ROLE']);
    });

    it('the server decides too: a binding it did not check as Legacy_Profile never gets the tools', async () => {
      // The Host flag says yes; the (fake) Python list does not advertise the tools, so they are not offered.
      const { routing, repository, id } = await legacySource(true, true);
      fake.configure({ loadedSources: [`${id}:1:1`], legacySources: [] });
      const llm = new LegacyLlm();
      const { app } = liveApp(routing, repository, llm);
      const res = await ask(app, signAccessToken('a-1', 'DATA_ANALYST'), { prompt: 'list customers', dataSourceId: id });
      expect(res.status).toBe(200);
      expect(llm.seen[0]?.tools.map((t) => t.name).sort()).toEqual(semanticTools);
      expect(fake.calls.map((c) => [c.tool, c.outcome])).toEqual([['analyze_metric', 'ok']]);
      expect(fake.calls.some((c) => c.source === undefined)).toBe(false);
    });

    it('a legacy tool on an unloaded binding re-pushes the source and retries once', async () => {
      const { routing, repository, gateway, id } = await legacySource(true, true);
      fake.configure({ loadedSources: [`${id}:1:1`], legacySources: [`${id}:1:1`] });
      // Python "restarts" after the tools were listed and before the call.
      const llm = new LegacyLlm();
      const step = llm.nextStep.bind(llm);
      llm.nextStep = async (req) => {
        if (llm.seen.length === 0) fake.configure({ loadedSources: [] });
        return step(req);
      };
      let loads = 0;
      const original = gateway.load.bind(gateway);
      gateway.load = async (ref, ctx) => {
        loads += 1;
        if (loads === 2) fake.configure({ loadedSources: [`${id}:1:1`] });
        return original(ref, ctx);
      };
      const { app } = liveApp(routing, repository, llm);
      const res = await ask(app, signAccessToken('a-1', 'DATA_ANALYST'), { prompt: 'list customers', dataSourceId: id });
      expect(res.status).toBe(200);
      expect(loads).toBe(2);
      expect(fake.calls.map((c) => [c.tool, c.outcome])).toEqual([
        ['get_customer_metrics', 'not_loaded'],
        ['get_customer_metrics', 'ok'],
      ]);
    });

    it('a new mapping version without Legacy_Profile changes the tools of new runs only', async () => {
      const { routing, repository, id } = await legacySource(true, true);
      fake.configure({ loadedSources: [`${id}:1:1`, `${id}:1:2`], legacySources: [`${id}:1:1`] });
      const llm = new LegacyLlm();
      const { app } = liveApp(routing, repository, llm);
      const first = await ask(app, signAccessToken('a-1', 'DATA_ANALYST'), { prompt: 'list customers', dataSourceId: id });
      expect(first.status).toBe(200);
      const discovery = await repository.addDiscovery({ id: randomUUID(), sourceId: id, connectionVersion: 1, partial: false, items: [] });
      const v2 = await repository.addMappingVersion({ sourceId: id, connectionVersion: 1, discoveryId: discovery.id, mapping: MAPPING });
      await repository.recordValidation(id, v2.version, { capabilities: ['customer.list'], legacyProfile: false });
      await repository.activate(id, 1, v2.version);
      const second = await ask(app, signAccessToken('a-1', 'DATA_ANALYST'), { prompt: 'list customers', dataSourceId: id });
      expect(second.status).toBe(200);
      // Two steps per run (tool call, final): five tools on version 1, three on version 2.
      expect(llm.seen.map((r) => r.tools.length)).toEqual([5, 5, 3, 3]);
      expect(first.body.data.meta.dataSource.mappingVersion).toBe(1);
      expect(second.body.data.meta.dataSource.mappingVersion).toBe(2);
      expect(fake.calls.map((c) => [c.tool, c.source])).toEqual([
        ['get_customer_metrics', `${id}:1:1`],
        ['analyze_metric', `${id}:1:2`],
      ]);
    });
  });

  it('interleaved sessions of different users and sources never share a binding', async () => {
    const { routing, repository, add } = await registry();
    const a = await add('Source A', { ai: true, roles: ['DATA_ANALYST'] });
    const b = await add('Source B', { ai: true, roles: ['VIEWER', 'DATA_ANALYST'] });
    fake.configure({ loadedSources: [`${a}:1:1`, `${b}:1:1`] });
    const { app } = liveApp(routing, repository, new ScriptedLlm());
    const plan = [
      ['u-a', 'DATA_ANALYST', a],
      ['u-b', 'VIEWER', b],
      ['u-c', 'DATA_ANALYST', 'internal'],
    ] as const;
    const results = await Promise.all(
      [...plan, ...plan].map(([sub, role, source]) => ask(app, signAccessToken(sub, role), { prompt: 'customers per tier', dataSourceId: source })),
    );
    expect(results.every((r) => r.status === 200)).toBe(true);
    for (const call of fake.calls) {
      const expected = call.sub === 'u-a' ? `${a}:1:1` : call.sub === 'u-b' ? `${b}:1:1` : undefined;
      expect(call.source).toBe(expected);
    }
    expect(fake.calls.filter((c) => c.sub === 'u-c').every((c) => c.source === undefined)).toBe(true);
    expect(results.map((r) => r.body.data.meta.dataSource?.label ?? 'internal')).toEqual(['Source A', 'Source B', 'internal', 'Source A', 'Source B', 'internal']);
  });
});
