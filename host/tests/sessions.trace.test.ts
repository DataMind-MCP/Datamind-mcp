/**
 * P6-06: stored observable trace, session detail and trace routes.
 *
 * The trace records exactly the progress and tool events the SSE stream
 * sends (in both response modes), then one terminal marker; at most 100
 * events; never the question, the result, model text, tool arguments or an
 * error message. Detail and trace are owner only (404 otherwise, whatever the
 * role). A trace store failure never fails the question.
 */
import request from 'supertest';
import type { AgentRunRequest, AnalyticsAgent } from '../src/application/ports/agent.port.js';
import { SessionTraceRecorder } from '../src/application/services/sessionTrace.js';
import { failureHttpStatus } from '../src/application/services/analyticsQuery.service.js';
import { sessionDetailDataSchema, sessionTraceDataSchema } from '../src/domain/rest/restContract.schemas.js';
import {
  AgentDeadlineExceededError,
  McpUpstreamUnavailableError,
  McpTimeoutError,
} from '../src/domain/errors/AppError.js';
import { InMemoryTraceRepository } from './fakes/inMemoryAgentStores.js';
import { agentResult, buildTestApp, captureLogger, signAccessToken } from './helpers.js';

jest.setTimeout(20_000);

const SSE = 'text/event-stream';
const analyst = () => signAccessToken('analyst-a', 'DATA_ANALYST');
type App = Parameters<typeof request>[0];

const ask = (app: App, bearer: string, prompt: string) =>
  request(app).post('/api/v1/analytics/query').auth(bearer, { type: 'bearer' }).send({ prompt });

const get = (app: App, path: string, bearer = analyst()) =>
  request(app).get(`/api/v1/analytics/sessions${path}`).auth(bearer, { type: 'bearer' });

function parseFrames(body: string): { event: string; data: unknown }[] {
  return body
    .split('\n\n')
    .map((block) => block.split('\n').filter((line) => line !== '' && !line.startsWith(':')))
    .filter((lines) => lines.length > 0)
    .map((lines) => ({
      event: lines.find((line) => line.startsWith('event: '))?.slice(7) ?? 'message',
      data: JSON.parse(lines.filter((line) => line.startsWith('data: ')).map((line) => line.slice(6)).join('\n')),
    }));
}

const stream = (app: App, prompt: string) =>
  request(app)
    .post('/api/v1/analytics/query')
    .set('Accept', SSE)
    .auth(analyst(), { type: 'bearer' })
    .send({ prompt })
    .buffer(true)
    .parse((res, callback) => {
      let text = '';
      res.on('data', (chunk: Buffer) => (text += chunk.toString()));
      res.on('end', () => callback(null, text));
    });

/** An agent that emits `events` progress events, then answers or throws. */
const scripted = (events: number, failure?: Error): AnalyticsAgent => ({
  async run(req: AgentRunRequest) {
    req.onEvent?.({ type: 'progress', data: { stage: 'started' } });
    for (let step = 1; step < events; step += 1) req.onEvent?.({ type: 'progress', data: { stage: 'thinking', step } });
    if (failure) throw failure;
    return agentResult('done');
  },
});

const latestSession = async (app: App): Promise<string> =>
  (await get(app, '')).body.data.items[0].id as string;

describe('stored trace', () => {
  it('JSON mode: records progress and tool events, then completed; detail lists the audited calls', async () => {
    const { app, audit } = buildTestApp();
    const res = await ask(app, analyst(), 'Which enterprise customers are likely to churn?');
    expect(res.status).toBe(200);
    const id = await latestSession(app);

    const trace = await get(app, `/${id}/trace`);
    expect(trace.status).toBe(200);
    expect(sessionTraceDataSchema.safeParse(trace.body.data).success).toBe(true);
    const events = trace.body.data.events as { seq: number; type: string; tool?: string }[];
    expect(trace.body.data).toMatchObject({ sessionId: id, status: 'completed', available: true, truncated: false });
    expect(events.map((e) => e.seq)).toEqual(events.map((_, i) => i + 1));
    expect(events.map((e) => e.type)).toEqual([
      'progress', 'progress', 'progress', 'tool', 'progress', 'tool', 'progress', 'progress', 'completed',
    ]);
    expect(events.filter((e) => e.type === 'tool').map((e) => e.tool)).toEqual(['get_customer_metrics', 'predict_churn']);

    const detail = await get(app, `/${id}`);
    expect(detail.status).toBe(200);
    expect(sessionDetailDataSchema.safeParse(detail.body.data).success).toBe(true);
    expect(detail.body.data).toMatchObject({ id, status: 'completed', errorCode: null });
    expect(detail.body.data.durationMs).toEqual(expect.any(Number));
    expect(detail.body.data.toolCalls.map((c: { tool: string }) => c.tool)).toEqual(
      audit.rows.filter((r) => r.sessionId === id).map((r) => r.toolName),
    );
    expect(Object.keys(detail.body.data.toolCalls[0]).sort()).toEqual(['at', 'durationMs', 'status', 'tool']);
  });

  it('SSE mode: the stored events are exactly the streamed progress and tool frames', async () => {
    const { app } = buildTestApp();
    const res = await stream(app, 'Which enterprise customers are likely to churn?');
    const frames = parseFrames(String(res.body)).filter((f) => f.event === 'progress' || f.event === 'tool');
    const id = await latestSession(app);
    const events = (await get(app, `/${id}/trace`)).body.data.events as Record<string, unknown>[];
    const observed = events.slice(0, -1).map(({ seq: _seq, at: _at, type, ...rest }) => ({ event: type, data: rest }));
    expect(observed).toEqual(frames);
    expect(events.at(-1)).toMatchObject({ type: 'completed' });
  });

  it('a failed run ends with an error marker holding status and code only', async () => {
    const { app } = buildTestApp({ agent: scripted(2, new McpUpstreamUnavailableError(new Error('pg at 10.0.0.5 said no'))) });
    const res = await ask(app, analyst(), 'churn please');
    expect(res.status).toBe(503);
    const id = await latestSession(app);
    const trace = (await get(app, `/${id}/trace`)).body.data;
    expect(trace.status).toBe('failed');
    expect(trace.events.at(-1)).toEqual({ seq: 3, at: expect.any(String), type: 'error', status: 503, code: 'MCP_UNAVAILABLE' });
    expect(JSON.stringify(trace)).not.toMatch(/10\.0\.0\.5|temporarily unavailable/);
  });

  it('keeps at most 100 events and marks the trace truncated', async () => {
    const { app } = buildTestApp({ agent: scripted(150) });
    await ask(app, analyst(), 'a long run');
    const id = await latestSession(app);
    const trace = (await get(app, `/${id}/trace`)).body.data;
    expect(trace.events).toHaveLength(100);
    expect(trace.truncated).toBe(true);
    expect(trace.events.at(-1)).toMatchObject({ seq: 100, type: 'completed' });
    expect(sessionTraceDataSchema.safeParse(trace).success).toBe(true);
  });

  it('never stores the question, tool arguments, the result or model text', async () => {
    const { app, traces } = buildTestApp();
    await ask(app, analyst(), 'Churn for jane.doe@example.com and card 4111 1111 1111 1111');
    const stored = JSON.stringify([...traces.rows.values()]);
    expect(stored).not.toMatch(/jane\.doe|4111|Churn for/);
    expect(stored).not.toMatch(/"arguments"|"summary":"done"|filter_params/);
  });

  it('a trace store failure never fails the question; it is logged without details', async () => {
    const failing = new InMemoryTraceRepository();
    failing.failWith = new Error('relation "query_session_events" does not exist');
    const { logger, lines } = captureLogger();
    const { app, sessions } = buildTestApp({ traces: failing, logger });
    const res = await ask(app, analyst(), 'What does churn risk mean?');
    expect(res.status).toBe(200);
    expect(sessions.all()[0]?.status).toBe('completed');
    const warnings = lines.filter((l) => l['msg'] === 'session trace write failed');
    expect(warnings.length).toBeGreaterThan(0);
    expect(warnings[0]).toHaveProperty('traceId');
    const trace = (await get(app, `/${sessions.all()[0]?.id}/trace`)).body.data;
    expect(trace).toMatchObject({ available: false, events: [] });
  });
});

describe('GET /analytics/sessions/:id and /:id/trace', () => {
  it("are owner only: another user's session is 404 for every role, including ADMIN", async () => {
    const { app } = buildTestApp();
    await ask(app, analyst(), 'churn by region');
    const id = await latestSession(app);
    for (const bearer of [signAccessToken('admin-1', 'ADMIN'), signAccessToken('analyst-b', 'DATA_ANALYST'), signAccessToken('v', 'VIEWER')]) {
      for (const path of [`/${id}`, `/${id}/trace`]) {
        const res = await get(app, path, bearer);
        expect(res.status).toBe(404);
        expect(res.body.error.code).toBe('RESOURCE_NOT_FOUND');
        expect(res.body.meta.traceId).toEqual(expect.any(String));
        expect(JSON.stringify(res.body)).not.toContain('churn by region');
      }
    }
  });

  it('a VIEWER reads their own session and trace', async () => {
    const { app } = buildTestApp();
    const viewer = signAccessToken('viewer-1', 'VIEWER');
    await ask(app, viewer, 'What does churn risk mean?');
    const id = (await get(app, '', viewer)).body.data.items[0].id;
    expect((await get(app, `/${id}`, viewer)).status).toBe(200);
    expect((await get(app, `/${id}/trace`, viewer)).body.data.available).toBe(true);
  });

  it('unknown ids are 404, malformed ids and extra query keys are 400, no token is 401', async () => {
    const { app } = buildTestApp();
    expect((await get(app, '/6f0f8a0e-0000-4000-8000-000000000101')).status).toBe(404);
    expect((await get(app, '/6f0f8a0e-0000-4000-8000-000000000101/trace')).status).toBe(404);
    for (const path of ['/not-a-uuid', '/not-a-uuid/trace']) {
      const res = await get(app, path);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('SYNTACTIC_VALIDATION_FAILED');
    }
    await ask(app, analyst(), 'q');
    const id = await latestSession(app);
    expect((await get(app, `/${id}?verbose=1`)).status).toBe(400);
    expect((await request(app).get(`/api/v1/analytics/sessions/${id}`)).status).toBe(401);
  });

  it('a session without stored events (recorded before the migration) is available: false', async () => {
    const { app, sessions } = buildTestApp();
    const old = await sessions.start({ userId: 'analyst-a', title: 'older question' });
    await sessions.finish(old.id, { status: 'failed', errorCode: 'INTERNAL_SERVER_ERROR' });
    const trace = await get(app, `/${old.id}/trace`);
    expect(trace.body.data).toEqual({ sessionId: old.id, status: 'failed', available: false, truncated: false, events: [] });
    const detail = await get(app, `/${old.id}`);
    expect(detail.body.data).toMatchObject({ status: 'failed', errorCode: 'INTERNAL_SERVER_ERROR', toolCalls: [] });
    expect(detail.body.data.durationMs).toBeGreaterThanOrEqual(0);
  });

  it('a running session has durationMs null', async () => {
    const { app, sessions } = buildTestApp();
    const running = await sessions.start({ userId: 'analyst-a', title: 'still running' });
    expect((await get(app, `/${running.id}`)).body.data).toMatchObject({ status: 'running', finishedAt: null, durationMs: null });
  });
});

describe('trace recorder units', () => {
  it('serialises writes in seq order and ignores events after the end', async () => {
    const repo = new InMemoryTraceRepository();
    let tick = 0;
    const trace = new SessionTraceRecorder(repo, undefined, () => new Date(1_000 + tick++)).open('s-1', 't-1');
    trace.record({ type: 'progress', data: { stage: 'started' } });
    trace.record({ type: 'tool', data: { step: 1, tool: 'get_customer_metrics', status: 'success', durationMs: 12.6, summary: 'ok' } });
    await trace.end({ type: 'completed' });
    trace.record({ type: 'progress', data: { stage: 'answering' } });
    await trace.end({ type: 'error', status: 500, code: 'X' });
    const stored = await repo.listForSession('s-1');
    expect(stored.events.map((e) => [e.seq, e.type])).toEqual([[1, 'progress'], [2, 'tool'], [3, 'completed']]);
  });

  it('maps failures to the HTTP status recorded on the error marker', () => {
    const live = new AbortController().signal;
    expect(failureHttpStatus(new AgentDeadlineExceededError(1000), live)).toBe(504);
    expect(failureHttpStatus(new McpTimeoutError('x', 5), live)).toBe(504);
    expect(failureHttpStatus(new Error('boom'), live)).toBe(500);
    const gone = new AbortController();
    gone.abort();
    expect(failureHttpStatus(new Error('aborted'), gone.signal)).toBe(499);
  });
});
