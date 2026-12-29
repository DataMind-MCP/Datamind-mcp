import request from 'supertest';
import { buildTestApp, signAccessToken } from './helpers.js';

const ORIGIN = 'http://localhost:5173';
const token = (id: string, role: 'VIEWER' | 'DATA_ANALYST' | 'ADMIN') => signAccessToken(id, role);

const ask = (app: Parameters<typeof request>[0], bearer: string, prompt: string) =>
  request(app).post('/api/v1/analytics/query').auth(bearer, { type: 'bearer' }).send({ prompt });

describe('GET /api/v1/auth/me', () => {
  it('returns id, email and role of the logged-in user, and 401 without a token', async () => {
    const { app, addUser } = buildTestApp();
    await addUser('analyst@datamind.com', 'correct horse battery', 'DATA_ANALYST');
    const login = await request(app).post('/api/v1/auth/login').send({ email: 'analyst@datamind.com', password: 'correct horse battery' });
    const me = await request(app).get('/api/v1/auth/me').auth(login.body.data.accessToken, { type: 'bearer' });
    expect(me.status).toBe(200);
    expect(me.body.data.user).toEqual({ id: expect.any(String), email: 'analyst@datamind.com', role: 'DATA_ANALYST' });
    expect((await request(app).get('/api/v1/auth/me')).status).toBe(401);
  });
});

describe('GET /api/v1/analytics/capabilities', () => {
  it('reports role, allowed tools, mode, provider, limits and contract version', async () => {
    const { app } = buildTestApp();
    const res = await request(app).get('/api/v1/analytics/capabilities').auth(token('viewer-1', 'VIEWER'), { type: 'bearer' });
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({
      role: 'VIEWER',
      allowedTools: ['get_customer_metrics', 'retrieve_domain_context', 'describe_data_source', 'analyze_metric'],
      mode: 'demo',
      demoFallbackMode: true,
      llmProvider: 'local-rule',
      // REST 1.1.0: the active model (here the environment local-rule engine).
      llmModel: 'baseline-keyword-router-v1',
      contractVersion: '1.3.0',
      limits: { maxQuestionChars: 8_000, maxQuestionTokens: 1_000, maxAgentSteps: 4, streamTimeoutMs: 90_000, maxRows: 50, maxDateRangeDays: 365 },
    });
  });

  it('gives analysts all six tools and refuses anonymous callers', async () => {
    const { app } = buildTestApp();
    const res = await request(app).get('/api/v1/analytics/capabilities').auth(token('a-1', 'DATA_ANALYST'), { type: 'bearer' });
    expect(res.body.data.allowedTools).toHaveLength(6);
    expect((await request(app).get('/api/v1/analytics/capabilities')).status).toBe(401);
  });
});

describe('GET /api/v1/analytics/sessions', () => {
  it("lists only the caller's own sessions, newest first, with the masked question", async () => {
    const { app } = buildTestApp();
    const a = token('analyst-a', 'DATA_ANALYST');
    const b = token('analyst-b', 'DATA_ANALYST');
    await ask(app, a, 'What does churn risk mean?');
    await ask(app, a, 'Churn for card 4111 1111 1111 1111 owners');
    await ask(app, b, 'Total monthly spend by region');

    const mine = await request(app).get('/api/v1/analytics/sessions').auth(a, { type: 'bearer' });
    expect(mine.status).toBe(200);
    expect(mine.body.data.items.map((item: { question: string }) => item.question)).toEqual([
      'Churn for card [CARD ****1111] owners',
      'What does churn risk mean?',
    ]);
    expect(mine.body.data.items[0]).toEqual({
      id: expect.any(String),
      question: 'Churn for card [CARD ****1111] owners',
      status: 'completed',
      errorCode: null,
      createdAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
      finishedAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
      dataSource: null,
    });
    expect(mine.body.data.nextCursor).toBeNull();
    expect(JSON.stringify(mine.body)).not.toMatch(/4111 1111|Total monthly spend/);

    const theirs = await request(app).get('/api/v1/analytics/sessions').auth(b, { type: 'bearer' });
    expect(theirs.body.data.items).toHaveLength(1);
  });

  it('an ADMIN also sees only their own sessions (no cross-user listing)', async () => {
    const { app } = buildTestApp();
    await ask(app, token('analyst-a', 'DATA_ANALYST'), 'churn by region');
    const admin = await request(app).get('/api/v1/analytics/sessions').auth(token('admin-1', 'ADMIN'), { type: 'bearer' });
    expect(admin.body.data.items).toEqual([]);
  });

  it('paginates with limit and nextCursor; another user\'s session id is not a usable cursor', async () => {
    const { app } = buildTestApp();
    const a = token('analyst-a', 'DATA_ANALYST');
    const b = token('analyst-b', 'DATA_ANALYST');
    for (const prompt of ['first question', 'second question', 'third question']) await ask(app, a, prompt);
    await ask(app, b, 'someone else');

    const page1 = await request(app).get('/api/v1/analytics/sessions?limit=2').auth(a, { type: 'bearer' });
    expect(page1.body.data.items).toHaveLength(2);
    const cursor = page1.body.data.nextCursor;
    expect(cursor).toEqual(expect.any(String));
    const page2 = await request(app).get(`/api/v1/analytics/sessions?limit=2&cursor=${cursor}`).auth(a, { type: 'bearer' });
    expect(page2.body.data.items).toHaveLength(1);
    expect(page2.body.data.nextCursor).toBeNull();
    const all = [...page1.body.data.items, ...page2.body.data.items].map((item: { id: string }) => item.id);
    expect(new Set(all).size).toBe(3);

    const foreign = (await request(app).get('/api/v1/analytics/sessions').auth(b, { type: 'bearer' })).body.data.items[0].id;
    const probe = await request(app).get(`/api/v1/analytics/sessions?cursor=${foreign}`).auth(a, { type: 'bearer' });
    expect(probe.body.data.items.map((item: { question: string }) => item.question)).not.toContain('someone else');
  });

  it.each(['limit=0', 'limit=51', 'limit=abc', 'cursor=not-a-uuid', 'page=2'])('rejects %s with 400', async (query) => {
    const { app } = buildTestApp();
    const res = await request(app).get(`/api/v1/analytics/sessions?${query}`).auth(token('a', 'DATA_ANALYST'), { type: 'bearer' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('SYNTACTIC_VALIDATION_FAILED');
  });
});

describe('CORS for the Vite dev origin (from CORS_ORIGIN)', () => {
  it('preflight allows POST with Authorization, Content-Type and Accept, with credentials', async () => {
    const { app } = buildTestApp();
    const res = await request(app)
      .options('/api/v1/analytics/query')
      .set('Origin', ORIGIN)
      .set('Access-Control-Request-Method', 'POST')
      .set('Access-Control-Request-Headers', 'authorization,content-type,accept');
    expect(res.status).toBe(204);
    expect(res.headers['access-control-allow-origin']).toBe(ORIGIN);
    expect(res.headers['access-control-allow-credentials']).toBe('true');
    expect(res.headers['access-control-allow-methods']).toContain('POST');
    expect(res.headers['access-control-allow-headers']?.toLowerCase()).toEqual(expect.stringContaining('authorization'));
    expect(res.headers['access-control-allow-headers']?.toLowerCase()).toEqual(expect.stringContaining('accept'));
  });

  it('does not answer a preflight for an origin outside the list', async () => {
    const { app } = buildTestApp();
    const res = await request(app).options('/api/v1/analytics/query').set('Origin', 'http://localhost:3000').set('Access-Control-Request-Method', 'POST');
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('the SSE stream works cross-origin and exposes the correlation header', async () => {
    const { app } = buildTestApp();
    const res = await request(app)
      .post('/api/v1/analytics/query')
      .set('Origin', ORIGIN)
      .set('Accept', 'text/event-stream')
      .auth(token('analyst-1', 'DATA_ANALYST'), { type: 'bearer' })
      .send({ prompt: 'What does churn risk mean?' })
      .buffer(true)
      .parse((r, callback) => {
        let text = '';
        r.on('data', (chunk: Buffer) => (text += chunk.toString()));
        r.on('end', () => callback(null, text));
      });
    expect(res.headers['content-type']).toContain('text/event-stream');
    expect(res.headers['access-control-allow-origin']).toBe(ORIGIN);
    expect(res.headers['access-control-allow-credentials']).toBe('true');
    expect(res.headers['access-control-expose-headers']).toContain('X-Correlation-ID');
    expect(String(res.body)).toContain('event: result');
  });

  it('the refresh cookie is httpOnly, scoped to /api/v1/auth and accepted cross-origin with credentials', async () => {
    const { app, addUser } = buildTestApp();
    await addUser('viewer@datamind.com', 'correct horse battery', 'VIEWER');
    const res = await request(app).post('/api/v1/auth/login').set('Origin', ORIGIN).send({ email: 'viewer@datamind.com', password: 'correct horse battery' });
    expect(res.headers['access-control-allow-credentials']).toBe('true');
    const cookie = String(res.headers['set-cookie']);
    expect(cookie).toMatch(/dm_rt=/);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/Path=\/api\/v1\/auth/);
    expect(cookie).toMatch(/SameSite=Lax/i);
  });
});