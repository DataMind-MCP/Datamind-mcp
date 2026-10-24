import express from 'express';
import request, { type Response } from 'supertest';
import { REFRESH_GRACE_WINDOW_MS, TOKEN_REUSE_MESSAGE } from '../src/application/use-cases/refresh-token.use-case.js';
import type { AnalyticsAgent } from '../src/application/ports/agent.port.js';
import { Argon2PasswordHasher } from '../src/infrastructure/security/password-hasher.js';
import { hashToken } from '../src/infrastructure/security/token-hash.util.js';
import { REFRESH_COOKIE } from '../src/presentation/controllers/auth.controller.js';
import { globalErrorHandler } from '../src/presentation/middlewares/errorHandler.middleware.js';
import { requireRole } from '../src/presentation/middlewares/rbac.middleware.js';
import { buildTestApp, captureLogger, signAccessToken } from './helpers.js';

jest.setTimeout(60_000);

const PASSWORD = 'correct horse battery staple';
const LOGIN = '/api/v1/auth/login';
const REFRESH = '/api/v1/auth/refresh';
const LOGOUT = '/api/v1/auth/logout';
const ME = '/api/v1/auth/me';

/** Parse the refresh cookie from Set-Cookie (undefined when not set). */
function refreshCookie(res: Response): { value: string; raw: string } | undefined {
  const header = res.headers['set-cookie'] as unknown as string[] | undefined;
  const raw = header?.find((c) => c.startsWith(`${REFRESH_COOKIE}=`));
  if (!raw) return undefined;
  return { value: decodeURIComponent(raw.slice(REFRESH_COOKIE.length + 1).split(';')[0] ?? ''), raw };
}

const cookieHeader = (token: string): string => `${REFRESH_COOKIE}=${encodeURIComponent(token)}`;

async function setupWithUsers(options: Parameters<typeof buildTestApp>[0] = {}) {
  const ctx = buildTestApp({ ...options, env: { RATE_LIMIT_AUTH_MAX: '1000', ...options.env } });
  await ctx.addUser('admin@datamind.com', PASSWORD, 'ADMIN');
  await ctx.addUser('analyst@datamind.com', PASSWORD, 'DATA_ANALYST');
  await ctx.addUser('viewer@datamind.com', PASSWORD, 'VIEWER');
  return ctx;
}

async function loginAs(app: express.Express, email: string) {
  const res = await request(app).post(LOGIN).send({ email, password: PASSWORD });
  const cookie = refreshCookie(res);
  if (res.status !== 200 || !cookie) throw new Error(`login failed: ${res.status}`);
  return { res, refreshToken: cookie.value, accessToken: res.body.data.accessToken as string };
}

// ---------------------------------------------------------------------------

describe('Test 1: successful login', () => {
  it('sets a hardened HttpOnly refresh cookie and returns a valid access JWT', async () => {
    const { app, tokenService, tokens } = await setupWithUsers();
    const res = await request(app).post(LOGIN).send({ email: 'Analyst@DataMind.com', password: PASSWORD });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      success: true,
      error: null,
      data: { user: { email: 'analyst@datamind.com', role: 'DATA_ANALYST' }, tokenType: 'Bearer' },
    });
    expect(res.body.data.user.passwordHash).toBeUndefined();
    expect(tokenService.verifyAccessToken(res.body.data.accessToken)).toMatchObject({
      email: 'analyst@datamind.com',
      role: 'DATA_ANALYST',
    });

    const cookie = refreshCookie(res);
    expect(cookie?.raw).toMatch(/HttpOnly/);
    expect(cookie?.raw).toMatch(/Path=\/api\/v1\/auth/);
    expect(cookie?.raw).toMatch(/SameSite=Lax/);
    expect(cookie?.raw).not.toMatch(/Secure/); // dev / test: plain http
    // The refresh token never appears in the JSON body, and only its hash is stored.
    expect(JSON.stringify(res.body)).not.toContain(cookie?.value);
    expect([...tokens.tokens.values()][0]?.tokenHash).toBe(hashToken(cookie?.value ?? ''));
  });

  it('uses Secure + SameSite=Strict cookies in production', async () => {
    const { app } = await setupWithUsers({ env: { NODE_ENV: 'production', CORS_ORIGIN: 'https://app.example.com', INTERNAL_SERVICE_SECRET: 'internal-service-secret-0123456789abcdef' } });
    const res = await request(app).post(LOGIN).send({ email: 'viewer@datamind.com', password: PASSWORD });
    const raw = refreshCookie(res)?.raw ?? '';
    expect(raw).toMatch(/Secure/);
    expect(raw).toMatch(/SameSite=Strict/);
    expect(raw).toMatch(/HttpOnly/);
  });

  it('GET /auth/me returns the current user and requires a valid access token', async () => {
    const { app } = await setupWithUsers();
    const { accessToken } = await loginAs(app, 'admin@datamind.com');

    const me = await request(app).get(ME).auth(accessToken, { type: 'bearer' });
    expect(me.status).toBe(200);
    expect(me.body.data.user).toMatchObject({ email: 'admin@datamind.com', role: 'ADMIN' });
    expect((await request(app).get(ME)).status).toBe(401);
  });
});

describe('Test 2: no user enumeration', () => {
  it('wrong password and unknown email return identical 401 responses', async () => {
    const { app } = await setupWithUsers();
    const wrong = await request(app).post(LOGIN).send({ email: 'analyst@datamind.com', password: 'wrong password!' });
    const unknown = await request(app).post(LOGIN).send({ email: 'ghost@datamind.com', password: PASSWORD });

    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(wrong.body.error).toEqual(unknown.body.error);
    expect(wrong.body.error).toEqual({ code: 'UNAUTHORIZED', message: 'Invalid email or password' });
    expect(refreshCookie(wrong)).toBeUndefined();
    expect(refreshCookie(unknown)).toBeUndefined();
  });

  it('wrong password and unknown email take the same time (production argon2 parameters)', async () => {
    const hasher = new Argon2PasswordHasher();
    await hasher.warmUp();
    const { app } = await setupWithUsers({ hasher });
    const timeOf = async (email: string): Promise<number> => {
      const start = performance.now();
      for (let i = 0; i < 3; i += 1) await request(app).post(LOGIN).send({ email, password: 'wrong password!' });
      return performance.now() - start;
    };
    await timeOf('analyst@datamind.com'); // warm up
    const known = await timeOf('analyst@datamind.com');
    const unknown = await timeOf('ghost@datamind.com');
    // Skipping argon2 for unknown users would make them ~100x faster.
    expect(Math.max(known, unknown) / Math.min(known, unknown)).toBeLessThan(2);
  });
});

describe('Test 3: refresh token rotation', () => {
  it('issues a new access token and a new refresh cookie, invalidating the old one', async () => {
    const { app, tokenService } = await setupWithUsers();
    const { refreshToken } = await loginAs(app, 'analyst@datamind.com');

    const res = await request(app).post(REFRESH).set('Cookie', cookieHeader(refreshToken));
    expect(res.status).toBe(200);
    expect(tokenService.verifyAccessToken(res.body.data.accessToken).role).toBe('DATA_ANALYST');
    const rotated = refreshCookie(res);
    expect(rotated?.value).toBeDefined();
    expect(rotated?.value).not.toBe(refreshToken);
    expect(rotated?.raw).toMatch(/HttpOnly/);

    // The new token works for the next rotation.
    const next = await request(app).post(REFRESH).set('Cookie', cookieHeader(rotated?.value ?? ''));
    expect(next.status).toBe(200);
  });

  it('rejects a missing cookie and clears the cookie on failure', async () => {
    const { app } = await setupWithUsers();
    const res = await request(app).post(REFRESH);
    expect(res.status).toBe(401);
    expect(refreshCookie(res)?.raw).toMatch(/Expires=Thu, 01 Jan 1970/);
  });

  it('logout revokes the session and clears the cookie with identical attributes', async () => {
    const { app } = await setupWithUsers();
    const { refreshToken } = await loginAs(app, 'analyst@datamind.com');

    const out = await request(app).post(LOGOUT).set('Cookie', cookieHeader(refreshToken));
    expect(out.status).toBe(200);
    expect(out.body.data).toEqual({ loggedOut: true });
    const cleared = refreshCookie(out)?.raw ?? '';
    expect(cleared).toMatch(/Path=\/api\/v1\/auth/);
    expect(cleared).toMatch(/HttpOnly/);
    expect(cleared).toMatch(/Expires=Thu, 01 Jan 1970/);

    expect((await request(app).post(REFRESH).set('Cookie', cookieHeader(refreshToken))).status).toBe(401);
  });
});

describe('Test 4: reuse after the grace window', () => {
  it('revokes the whole family, logs a security alert and returns 401', async () => {
    let now = Date.now();
    const { logger, lines } = captureLogger();
    const { app, tokens } = await setupWithUsers({ clock: { now: () => new Date(now) }, logger });
    const { refreshToken: stolen } = await loginAs(app, 'analyst@datamind.com');

    // Legitimate client rotates; attacker holds the old token.
    const rotated = await request(app).post(REFRESH).set('Cookie', cookieHeader(stolen));
    const legitToken = refreshCookie(rotated)?.value ?? '';
    now += REFRESH_GRACE_WINDOW_MS + 1_000;

    const attack = await request(app).post(REFRESH).set('Cookie', cookieHeader(stolen));
    expect(attack.status).toBe(401);
    expect(attack.body.error.message).toBe(TOKEN_REUSE_MESSAGE);
    expect(tokens.active()).toHaveLength(0);
    expect(lines.some((line) => line['event'] === 'refresh_token_reuse_detected' && line['level'] === 'error')).toBe(
      true,
    );

    // The legitimate holder is logged out too, so a hijacker gains nothing.
    expect((await request(app).post(REFRESH).set('Cookie', cookieHeader(legitToken))).status).toBe(401);
  });
});

describe('Test 5: concurrent refreshes inside the grace window', () => {
  it('all succeed, only one rotation happens, and no reuse alarm fires', async () => {
    const { logger, lines } = captureLogger();
    const { app, tokens } = await setupWithUsers({ logger });
    const { refreshToken } = await loginAs(app, 'analyst@datamind.com');

    const results = await Promise.all(
      Array.from({ length: 5 }, () => request(app).post(REFRESH).set('Cookie', cookieHeader(refreshToken))),
    );

    expect(results.map((r) => r.status)).toEqual([200, 200, 200, 200, 200]);
    expect(results.every((r) => typeof r.body.data.accessToken === 'string')).toBe(true);
    // Exactly one response rotated the cookie; the others left it untouched.
    expect(results.filter((r) => refreshCookie(r)).length).toBe(1);
    expect(tokens.active()).toHaveLength(1);
    expect(lines.some((line) => line['event'] === 'refresh_token_reuse_detected')).toBe(false);
  });
});

describe('Test 6: dual-gatekeeper RBAC', () => {
  const agent: AnalyticsAgent = { run: jest.fn() };

  it.each(['predict_churn', 'search_activity_logs'])('blocks VIEWER from %s with 403 FORBIDDEN_ROLE', async (tool) => {
    const { app } = await setupWithUsers({ agent });
    const { accessToken } = await loginAs(app, 'viewer@datamind.com');

    const res = await request(app)
      .post('/api/v1/analytics/query')
      .auth(accessToken, { type: 'bearer' })
      .send({ prompt: 'who is likely to churn?', tools: [tool] });

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN_ROLE');
    expect(agent.run).not.toHaveBeenCalled();
  });

  it('allows VIEWER the tools it owns and DATA_ANALYST the analytical tools', async () => {
    const run = jest.fn(async () => ({ answer: 'ok', toolCalls: [], steps: 1 }));
    const { app } = await setupWithUsers({ agent: { run } });
    const viewer = await loginAs(app, 'viewer@datamind.com');
    const analyst = await loginAs(app, 'analyst@datamind.com');

    const v = await request(app)
      .post('/api/v1/analytics/query')
      .auth(viewer.accessToken, { type: 'bearer' })
      .send({ prompt: 'monthly spend by region', tools: ['get_customer_metrics'] });
    const a = await request(app)
      .post('/api/v1/analytics/query')
      .auth(analyst.accessToken, { type: 'bearer' })
      .send({ prompt: 'who is likely to churn?', tools: ['predict_churn', 'search_activity_logs'] });

    expect([v.status, a.status]).toEqual([200, 200]);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("gatekeeper 2: with no tools requested, the use case gives the agent only the role's tools", async () => {
    const run = jest.fn(async (req: { allowedTools: readonly string[] }) => ({
      answer: req.allowedTools.join(','),
      toolCalls: [],
      steps: 1,
    }));
    const { app } = await setupWithUsers({ agent: { run } });
    const res = await request(app)
      .post('/api/v1/analytics/query')
      .auth(signAccessToken('viewer-x', 'VIEWER'), { type: 'bearer' })
      .send({ prompt: 'summarise the customer base' });
    expect(res.body.data.answer).toBe('get_customer_metrics,retrieve_domain_context');
  });

  it('requireRole rejects roles outside the allow-list', async () => {
    const app = express();
    app.get(
      '/admin',
      (_req, res, next) => {
        res.locals.principal = { userId: 'v', role: 'VIEWER' };
        res.locals.traceId = 't';
        next();
      },
      requireRole('ADMIN'),
      (_req, res) => {
        res.json({ ok: true });
      },
    );
    app.use(globalErrorHandler('15kb', false));
    const res = await request(app).get('/admin');
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN_ROLE');
  });
});

describe('account lifecycle', () => {
  it('deactivated accounts cannot log in and their sessions die on refresh', async () => {
    const { app, users } = await setupWithUsers();
    const { refreshToken, accessToken } = await loginAs(app, 'analyst@datamind.com');
    const analyst = await users.findByEmail('analyst@datamind.com');
    await users.updateStatus(analyst?.id ?? '', false);

    const login = await request(app).post(LOGIN).send({ email: 'analyst@datamind.com', password: PASSWORD });
    expect(login.status).toBe(401);
    expect(login.body.error.message).toBe('Invalid email or password');
    expect((await request(app).post(REFRESH).set('Cookie', cookieHeader(refreshToken))).status).toBe(401);
    expect((await request(app).get(ME).auth(accessToken, { type: 'bearer' })).status).toBe(401);
  });
});
