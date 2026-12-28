import { toolArgumentsJsonSchema, type McpToolName } from '../src/domain/analytics/analytics.schemas.js';
import {
  InvalidToolResultError,
  McpTimeoutError,
  McpToolExecutionError,
  McpUpstreamUnavailableError,
} from '../src/domain/errors/AppError.js';
import { HOST_SERVICE_SUBJECT, StreamableHttpMcpClient, type StreamableHttpMcpClientOptions } from '../src/infrastructure/mcp/StreamableHttpMcpClient.js';
import { InternalTokenService } from '../src/infrastructure/security/internal-token.service.js';
import { compareInputSchema, formatReport, verifyMcpContract } from '../tools/contract/verifyContract.js';
import { FakeMcpServer } from '../tools/fake-mcp-server/FakeMcpServer.js';
import { silentLogger } from './helpers.js';

jest.setTimeout(30_000);

const SECRET = 'test-internal-service-secret-0123456789ab';
const tokens = new InternalTokenService(SECRET);
const analyst = { userId: 'analyst-1', role: 'DATA_ANALYST' as const };
const viewer = { userId: 'viewer-1', role: 'VIEWER' as const };

let fake: FakeMcpServer;
const clients: StreamableHttpMcpClient[] = [];

beforeEach(async () => {
  fake = new FakeMcpServer({ secret: SECRET });
  await fake.start();
});

afterEach(async () => {
  await Promise.all(clients.splice(0).map((client) => client.close()));
  await fake.stop();
});

const makeClient = (overrides: Partial<StreamableHttpMcpClientOptions> = {}): StreamableHttpMcpClient => {
  const client = new StreamableHttpMcpClient({
    url: fake.url,
    issueToken: (subject, role) => tokens.generateInternalMcpToken(subject, role),
    timeoutMs: 3_000,
    logger: silentLogger(),
    retryBackoffMs: 10,
    healthCacheMs: 0,
    discoveryCacheMs: 0,
    ...overrides,
  });
  clients.push(client);
  return client;
};

const ctx = (principal: { userId: string; role: 'VIEWER' | 'DATA_ANALYST' | 'ADMIN' } = analyst, extra: { timeoutMs?: number; signal?: AbortSignal } = {}) => ({
  traceId: 'trace-live-1',
  signal: extra.signal ?? new AbortController().signal,
  principal,
  ...(extra.timeoutMs === undefined ? {} : { timeoutMs: extra.timeoutMs }),
});

const failure = (promise: Promise<unknown>): Promise<unknown> => promise.then(() => 'resolved', (error: unknown) => error);

describe('StreamableHttpMcpClient against the fake MCP server', () => {
  it('discovers the 6 contract tools and gives the LLM the canonical schemas', async () => {
    const tools = await makeClient().discoverTools(ctx());
    expect(tools.map((tool) => tool.name)).toEqual([
      'get_customer_metrics',
      'search_activity_logs',
      'predict_churn',
      'retrieve_domain_context',
      'describe_data_source',
      'analyze_metric',
    ]);
    for (const tool of tools) expect(tool.inputSchema).toEqual(toolArgumentsJsonSchema(tool.name));
  });

  it('sends a fresh, verifiable token on every HTTP request: the user for tool calls, the Host for the connection', async () => {
    const client = makeClient();
    await client.discoverTools(ctx());
    await client.executeTool('get_customer_metrics', { limit: 2 }, ctx());
    await client.executeTool('retrieve_domain_context', { query: 'churn' }, ctx(viewer));

    expect(fake.requests.length).toBeGreaterThanOrEqual(4);
    expect(fake.requests.every((request) => request.authorized)).toBe(true);
    const jtis = fake.requests.map((request) => request.jti);
    expect(new Set(jtis).size).toBe(jtis.length);
    expect(fake.requests).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ sub: HOST_SERVICE_SUBJECT, role: 'VIEWER' }),
        expect.objectContaining({ sub: 'analyst-1', role: 'DATA_ANALYST', correlationId: 'trace-live-1' }),
        expect.objectContaining({ sub: 'viewer-1', role: 'VIEWER' }),
      ]),
    );
    expect(fake.calls.map((call) => [call.tool, call.sub, call.outcome])).toEqual([
      ['get_customer_metrics', 'analyst-1', 'ok'],
      ['retrieve_domain_context', 'viewer-1', 'ok'],
    ]);
  });

  it('returns validated live results labelled demoFallbackMode: false', async () => {
    const execution = await makeClient().executeTool('predict_churn', { customer_ids: ['CUST-0002', 'NOPE-1'] }, ctx());
    expect(execution.demoFallbackMode).toBe(false);
    expect(execution.result.not_found).toEqual(['NOPE-1']);
    expect(execution.result.predictions[0]).toMatchObject({ customer_id: 'CUST-0002', churn_risk: 'high' });
  });

  it.each([true, false])('a malformed result is INVALID_TOOL_RESULT and its data is dropped (outputSchema advertised: %s)', async (advertise) => {
    fake.configure({ malformedTools: ['get_customer_metrics'], advertiseOutputSchema: advertise });
    const error = await failure(makeClient().executeTool('get_customer_metrics', { limit: 3 }, ctx()));
    expect(error).toBeInstanceOf(InvalidToolResultError);
    expect(error).toMatchObject({ statusCode: 502, code: 'INVALID_TOOL_RESULT', details: { tool: 'get_customer_metrics' } });
    expect(JSON.stringify((error as InvalidToolResultError).details)).not.toMatch(/priya|internal_debug|SELECT/);
  });

  it('tool-reported errors, and server-side RBAC refusals, are MCP_TOOL_EXECUTION_FAILED (not retried)', async () => {
    fake.configure({ failTools: ['search_activity_logs'] });
    const client = makeClient();
    const failed = await failure(client.executeTool('search_activity_logs', { user_id: 'CUST-0001' }, ctx()));
    expect(failed).toBeInstanceOf(McpToolExecutionError);
    const denied = await failure(client.executeTool('predict_churn', { customer_ids: ['CUST-0001'] }, ctx(viewer)));
    expect(denied).toBeInstanceOf(McpToolExecutionError);
    expect(JSON.stringify((denied as McpToolExecutionError).meta)).toContain('FORBIDDEN_ROLE');
    expect(fake.calls.filter((call) => call.tool === 'search_activity_logs')).toHaveLength(1);
  });

  it('hides contract tools the server does not offer and ignores tools outside the contract', async () => {
    fake.configure({ missingTools: ['predict_churn'], extraTools: ['drop_everything'] });
    const client = makeClient();
    const tools = await client.discoverTools(ctx());
    const offered = ['get_customer_metrics', 'search_activity_logs', 'retrieve_domain_context', 'describe_data_source', 'analyze_metric'];
    expect(tools.map((tool) => tool.name)).toEqual(offered);
    expect(client.toolAvailability).toEqual({ available: offered, unavailable: ['predict_churn'], ignored: ['drop_everything'] });
  });

  it('a rejected Host token is 503 MCP_UNAVAILABLE (auth_rejected) and is not retried', async () => {
    fake.configure({ rejectAuth: true });
    const error = await failure(makeClient().executeTool('get_customer_metrics', {}, ctx()));
    expect(error).toBeInstanceOf(McpUpstreamUnavailableError);
    expect(error).toMatchObject({ statusCode: 503, code: 'MCP_UNAVAILABLE', meta: { reason: 'auth_rejected', status: 401 } });
    expect(fake.requests).toHaveLength(1);
  });

  it('a transient outage is retried once inside the budget, then 503 MCP_UNAVAILABLE', async () => {
    fake.configure({ httpStatus: 503 });
    const error = await failure(makeClient({ maxRetries: 1 }).executeTool('get_customer_metrics', {}, ctx()));
    expect(error).toMatchObject({ code: 'MCP_UNAVAILABLE', meta: { reason: 'http_error', status: 503 } });
    expect(fake.requests).toHaveLength(2);
  });

  it('a slow tool times out inside the per-call budget (MCP_UPSTREAM_TIMEOUT)', async () => {
    fake.configure({ delayMs: 2_000 });
    const client = makeClient();
    await client.discoverTools(ctx());
    const started = Date.now();
    const error = await failure(client.executeTool('get_customer_metrics', {}, ctx(analyst, { timeoutMs: 200 })));
    expect(error).toBeInstanceOf(McpTimeoutError);
    expect(Date.now() - started).toBeLessThan(1_500);
  });

  it('the caller abort (client disconnect, shutdown, overall deadline) stops the call with its own reason', async () => {
    fake.configure({ delayMs: 2_000 });
    const controller = new AbortController();
    const pending = failure(makeClient().executeTool('get_customer_metrics', {}, ctx(analyst, { signal: controller.signal })));
    setTimeout(() => controller.abort(new Error('client disconnected')), 100);
    expect(((await pending) as Error).message).toBe('client disconnected');
  });

  it('reconnects with a new session when the server forgets the old one', async () => {
    const client = makeClient();
    await client.executeTool('get_customer_metrics', { limit: 1 }, ctx());
    fake.dropSessions();
    const again = await client.executeTool('get_customer_metrics', { limit: 1 }, ctx());
    expect(again.result.customers).toHaveLength(1);
    expect(fake.sessionCount).toBe(1);
  });

  it('health: true while the server answers ping, false when it is down; calls then fail with MCP_UNAVAILABLE', async () => {
    const client = makeClient({ maxRetries: 0 });
    expect(await client.isHealthy()).toBe(true);
    await fake.stop();
    expect(await client.isHealthy()).toBe(false);
    const error = await failure(client.executeTool('get_customer_metrics', {}, ctx()));
    expect(error).toMatchObject({ code: 'MCP_UNAVAILABLE', meta: { reason: 'network' } });
  });

  it('close() ends the MCP session on the server and refuses further calls', async () => {
    const client = makeClient();
    await client.discoverTools(ctx());
    expect(fake.sessionCount).toBe(1);
    await client.close();
    expect(fake.sessionCount).toBe(0);
    expect(await client.isHealthy()).toBe(false);
    await expect(client.executeTool('get_customer_metrics', {}, ctx())).rejects.toMatchObject({ code: 'MCP_UNAVAILABLE' });
  });
});

describe('contract:verify', () => {
  it('passes against the conforming fake server, with no warnings', async () => {
    const report = await verifyMcpContract({ url: fake.url, secret: SECRET, timeoutMs: 5_000 });
    expect(report.checks.filter((check) => check.status !== 'pass')).toEqual([]);
    expect(report.passed).toBe(true);
    expect(formatReport(report)).toContain('-> CONFORMS');
  });

  it('pinpoints each defect of a non-conforming server', async () => {
    fake.configure({
      malformedTools: ['get_customer_metrics'],
      acceptInvalidArguments: true,
      enforceRoles: false,
      missingTools: ['retrieve_domain_context'],
      extraTools: ['debug_sql'],
      requireAuth: false,
    });
    const report = await verifyMcpContract({ url: fake.url, secret: SECRET, timeoutMs: 5_000 });
    const status = (id: string) => report.checks.find((check) => check.id === id);

    expect(report.passed).toBe(false);
    expect(status('auth.no_token')).toMatchObject({ status: 'fail', detail: expect.stringContaining('expected 401 or 403, got 200') });
    expect(status('get_customer_metrics.valid_call')).toMatchObject({ status: 'fail', detail: expect.stringContaining('customers.0.contact_email') });
    expect(status('predict_churn.reject.feature_payload_instead_of_ids')).toMatchObject({ status: 'fail', detail: 'accepted out-of-contract arguments' });
    expect(status('predict_churn.rbac')).toMatchObject({ status: 'fail' });
    expect(status('retrieve_domain_context.advertised')).toMatchObject({ status: 'fail' });
    expect(status('tools.extra')).toMatchObject({ status: 'warn', detail: expect.stringContaining('debug_sql') });
    expect(status('host_client')).toMatchObject({ status: 'fail', detail: expect.stringContaining('INVALID_TOOL_RESULT') });
  });

  it('compareInputSchema reports missing, extra and loosened fields', () => {
    const contract = toolArgumentsJsonSchema('predict_churn' as McpToolName) as { properties: Record<string, unknown> };
    const drifted = { type: 'object', properties: { ...contract.properties, feature_payload: {} }, required: [] };
    expect(compareInputSchema('predict_churn', drifted)).toEqual([
      "property 'feature_payload' is not in the contract",
      'required is [], contract says [customer_ids]',
      'additionalProperties must be false (unknown keys must be rejected)',
    ]);
  });
});