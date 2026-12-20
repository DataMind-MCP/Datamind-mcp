import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { AnalyticsAgentOrchestrator } from '../src/application/orchestrator/AnalyticsAgentOrchestrator.js';
import type { AgentRunResult, AnalyticsAgent } from '../src/application/ports/agent.port.js';
import type { ILLMService, LlmStepRequest, LlmStepResult } from '../src/domain/interfaces/ILLMService.js';
import { StreamableHttpMcpClient } from '../src/infrastructure/mcp/StreamableHttpMcpClient.js';
import { validateToolArguments } from '../src/infrastructure/security/injection-guard.js';
import { InternalTokenService } from '../src/infrastructure/security/internal-token.service.js';
import { hostPrivacyFilter } from '../src/infrastructure/security/security.utils.js';
import { FakeMcpServer } from '../tools/fake-mcp-server/FakeMcpServer.js';
import { InMemoryAuditRepository } from './fakes/inMemoryAgentStores.js';
import { agentResult, buildTestApp, captureLogger, signAccessToken, silentLogger } from './helpers.js';

jest.setTimeout(30_000);

const SSE = 'text/event-stream';

/** Agent that holds each run until released (or aborted). */
function gatedAgent() {
  const gates: (() => void)[] = [];
  const agent: AnalyticsAgent & { run: jest.Mock } = {
    run: jest.fn(
      (req: { signal: AbortSignal }) =>
        new Promise<AgentRunResult>((resolve, reject) => {
          gates.push(() => resolve(agentResult('done')));
          req.signal.addEventListener('abort', () => reject(req.signal.reason), { once: true });
        }),
    ),
  };
  return { agent, releaseAll: () => gates.splice(0).forEach((open) => open()), started: () => gates.length };
}

const waitFor = async (predicate: () => boolean, timeoutMs = 3_000): Promise<void> => {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error('timed out waiting for condition');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
};

const raw = (req: request.Test) =>
  req.buffer(true).parse((res, callback) => {
    let text = '';
    res.on('data', (chunk: Buffer) => (text += chunk.toString()));
    res.on('end', () => callback(null, text));
  });

describe('per-user concurrent query limit (MAX_CONCURRENT_QUERIES_PER_USER, default 2)', () => {
  it('a third simultaneous question is a JSON 429 before any stream opens; other users are unaffected; slots free up', async () => {
    const { agent, releaseAll, started } = gatedAgent();
    const { app, analyticsQueryService } = buildTestApp({ agent, env: { RATE_LIMIT_USER_ANALYST_MAX: '50' } });
    const alice = signAccessToken('alice', 'DATA_ANALYST');
    const server = app.listen(0);
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/analytics/query`;
    const open = (token: string) =>
      fetch(base, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: SSE }, body: JSON.stringify({ prompt: 'churn by region' }) });
    try {
      const first = open(alice);
      const second = open(alice);
      await waitFor(() => started() === 2);
      expect(analyticsQueryService.runningFor('alice')).toBe(2);

      const third = await open(alice);
      expect(third.status).toBe(429);
      expect(third.headers.get('content-type')).toContain('application/json');
      expect(await third.json()).toMatchObject({ error: { code: 'CONCURRENT_QUERY_LIMIT', details: { limit: 2 } } });

      const bob = open(signAccessToken('bob', 'DATA_ANALYST'));
      await waitFor(() => started() === 3);

      releaseAll();
      for (const response of await Promise.all([first, second, bob])) {
        expect(response.status).toBe(200);
        await response.text();
      }
      await waitFor(() => analyticsQueryService.runningFor('alice') === 0);
      const again = open(alice);
      await waitFor(() => started() === 1);
      releaseAll();
      expect((await again).status).toBe(200);
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('a request refused during prepare (e.g. 422) does not consume a slot', async () => {
    const { app, analyticsQueryService } = buildTestApp({ env: { MAX_CONCURRENT_QUERIES_PER_USER: '1' } });
    const token = signAccessToken('carol', 'DATA_ANALYST');
    for (let i = 0; i < 3; i += 1) {
      const res = await request(app).post('/api/v1/analytics/query').auth(token, { type: 'bearer' }).send({ prompt: 'churn', limit: 500 });
      expect(res.status).toBe(422);
    }
    expect(analyticsQueryService.runningFor('carol')).toBe(0);
    const ok = await request(app).post('/api/v1/analytics/query').auth(token, { type: 'bearer' }).send({ prompt: 'What does churn risk mean?' });
    expect(ok.status).toBe(200);
  });
});

describe('limits are enforced before the LLM is called', () => {
  it.each([
    ['question over 8000 characters', { prompt: 'a '.repeat(4_001) }, 400, 'SYNTACTIC_VALIDATION_FAILED'],
    // 6,300 characters (under the 8,000 cap) but ~1,575 estimated tokens (over the 1,000 budget).
    ['question over the token budget', { prompt: 'customer '.repeat(700) }, 422, 'SEMANTIC_VALIDATION_ERROR'],
    ['body over 15 kB', { prompt: 'x'.repeat(16 * 1024) }, 413, 'PAYLOAD_TOO_LARGE'],
  ])('%s -> %d %s, agent never runs', async (_label, body, status, code) => {
    const llm: ILLMService = { provider: 'openai', model: 'spy', nextStep: jest.fn() };
    const agent = new AnalyticsAgentOrchestrator({
      llm, mcp: { demoFallbackMode: true, discoverTools: jest.fn(), executeTool: jest.fn(), readResource: jest.fn(), isHealthy: async () => true },
      audit: new InMemoryAuditRepository(), guard: validateToolArguments, privacy: hostPrivacyFilter, logger: silentLogger(), maxSteps: 4, mcpTimeoutMs: 1_000,
    });
    const { app, sessions } = buildTestApp({ agent });
    const res = await request(app).post('/api/v1/analytics/query').set('Accept', SSE).auth(signAccessToken('a', 'DATA_ANALYST'), { type: 'bearer' }).send(body);
    expect(res.status).toBe(status);
    expect(res.body.error.code).toBe(code);
    expect(llm.nextStep).not.toHaveBeenCalled();
    expect(sessions.all()).toEqual([]);
  });
});

describe('simultaneous requests respect the per-user rate limit', () => {
  it('12 parallel requests with a budget of 5: exactly 5 pass, 7 get 429', async () => {
    const { app } = buildTestApp({ env: { RATE_LIMIT_USER_ANALYST_MAX: '5', MAX_CONCURRENT_QUERIES_PER_USER: '20' } });
    const token = signAccessToken('dave', 'DATA_ANALYST');
    const responses = await Promise.all(
      Array.from({ length: 12 }, () => request(app).post('/api/v1/analytics/query').auth(token, { type: 'bearer' }).send({ prompt: 'What does churn risk mean?' })),
    );
    const statuses = responses.map((res) => res.status).sort();
    expect(statuses.filter((status) => status === 200)).toHaveLength(5);
    expect(statuses.filter((status) => status === 429)).toHaveLength(7);
  });
});

describe('user-controlled text in logs', () => {
  it('the access log masks emails, card numbers and keys in the URL', async () => {
    const { logger, lines } = captureLogger();
    const { app } = buildTestApp({ logger });
    await request(app).get('/api/v1/analytics/sessions?who=jane.doe%40acme.com&card=4111111111111111&k=sk-live-abcdef123456').auth(signAccessToken('a', 'VIEWER'), { type: 'bearer' });
    const text = JSON.stringify(lines);
    expect(text).toContain('j***@acme.com');
    expect(text).not.toMatch(/jane\.doe|4111111111111111|sk-live-abcdef/);
  });
});

describe('graceful shutdown with the real MCP client connected', () => {
  const SECRET = 'test-internal-service-secret-0123456789ab';
  let fake: FakeMcpServer;
  beforeEach(async () => {
    fake = new FakeMcpServer({ secret: SECRET, behaviour: { delayMs: 3_000 } });
    await fake.start();
  });
  afterEach(() => fake.stop());

  it('open streams end with event:error 503, the agent run is aborted, and close() ends the MCP session', async () => {
    const tokens = new InternalTokenService(SECRET);
    const mcp = new StreamableHttpMcpClient({ url: fake.url, issueToken: (s, r) => tokens.generateInternalMcpToken(s, r), timeoutMs: 10_000, logger: silentLogger(), healthCacheMs: 0 });
    const oneCall: ILLMService = {
      provider: 'openai',
      model: 'scripted',
      async nextStep(_req: LlmStepRequest) {
        const result: LlmStepResult = { type: 'tool_calls', calls: [{ id: 'c', name: 'get_customer_metrics', arguments: { limit: 2 } }] };
        return { result, usage: { promptTokens: 0, completionTokens: 0 } };
      },
    };
    const agent = new AnalyticsAgentOrchestrator({
      llm: oneCall, mcp, audit: new InMemoryAuditRepository(), guard: validateToolArguments, privacy: hostPrivacyFilter, logger: silentLogger(), maxSteps: 4, mcpTimeoutMs: 10_000,
    });
    const { app, streams, sessions } = buildTestApp({ agent });
    const pending = raw(request(app).post('/api/v1/analytics/query').set('Accept', SSE).auth(signAccessToken('erin', 'DATA_ANALYST'), { type: 'bearer' }).send({ prompt: 'List customers' }));
    const settled = pending.then((res) => res);
    await waitFor(() => streams.size === 1 && fake.calls.length === 0 && fake.requests.some((r) => r.sub === 'erin'));

    expect(streams.closeAll()).toBe(1);
    const res = await settled;
    expect(String(res.body)).toMatch(/event: error\ndata: \{"status":503,"error":\{"code":"SERVICE_UNAVAILABLE"/);
    expect((await sessions.waitFor('aborted')).errorCode).toBe('SERVICE_UNAVAILABLE');

    expect(fake.sessionCount).toBe(1);
    await mcp.close();
    expect(fake.sessionCount).toBe(0);
  });
});