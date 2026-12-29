/**
 * P6-07: user administration (ADMIN only) and the separate refresh bucket.
 *
 * Covers every role on every admin route, create/list/role/deactivate/
 * reactivate, self and last-admin protections (also under concurrency),
 * deactivation ending refresh and /auth/me at once, no hash or password in
 * responses or logs, one audit event per mutation, strict input, the refresh
 * limiter separate from the login limiter, and concurrent refreshes.
 */
import request from 'supertest';
import { REFRESH_COOKIE } from '../src/presentation/controllers/auth.controller.js';
import { adminUserDataSchema, adminUserListDataSchema } from '../src/domain/rest/restContract.schemas.js';
import type { Role } from '../src/domain/policies/rbac.policy.js';
import { buildTestApp, captureLogger, signAccessToken } from './helpers.js';

jest.setTimeout(30_000);

const PASSWORD = 'correct horse battery';
const BASE = '/api/v1/admin/users';
type App = Parameters<typeof request>[0];

async function setup(env: Record<string, string> = {}) {
  const { logger, lines } = captureLogger();
  const ctx = buildTestApp({ logger, env: { RATE_LIMIT_AUTH_MAX: '1000', ...env } });
  const admin = await ctx.addUser('admin@datamind.com', PASSWORD, 'ADMIN');
  const analyst = await ctx.addUser('analyst@datamind.com', PASSWORD, 'DATA_ANALYST');
  const viewer = await ctx.addUser('viewer@datamind.com', PASSWORD, 'VIEWER');
  const as = (user: { id: string; role: Role }) => signAccessToken(user.id, user.role);
  return { ...ctx, lines, admin, analyst, viewer, as };
}

const call = (app: App, method: 'get' | 'post', path: string, token: string, body?: object) => {
  const req = request(app)[method](`${BASE}${path}`).auth(token, { type: 'bearer' });
  return body === undefined ? req : req.send(body);
};

const refreshCookie = (res: request.Response): string | undefined => {
  const header = res.headers['set-cookie'] as unknown as string[] | undefined;
  const raw = header?.find((c) => c.startsWith(`${REFRESH_COOKIE}=`));
  return raw ? decodeURIComponent(raw.slice(REFRESH_COOKIE.length + 1).split(';')[0] ?? '') : undefined;
};
const login = (app: App, email: string) => request(app).post('/api/v1/auth/login').send({ email, password: PASSWORD });
const refresh = (app: App, token: string) =>
  request(app).post('/api/v1/auth/refresh').set('Cookie', `${REFRESH_COOKIE}=${encodeURIComponent(token)}`);

const adminEvents = (lines: Record<string, unknown>[]) =>
  lines.filter((l) => typeof l['event'] === 'string' && String(l['event']).startsWith('admin_user_'));

describe('authorization', () => {
  const routes: [string, 'get' | 'post', (id: string) => string, object | undefined][] = [
    ['list', 'get', () => '', undefined],
    ['create', 'post', () => '', { email: 'x@datamind.com', password: PASSWORD, role: 'VIEWER' }],
    ['setRole', 'post', (id) => `/${id}/role`, { role: 'VIEWER' }],
    ['deactivate', 'post', (id) => `/${id}/deactivate`, {}],
    ['reactivate', 'post', (id) => `/${id}/reactivate`, {}],
  ];

  it.each(routes)('%s: 401 without a token, 403 for DATA_ANALYST and VIEWER, nothing changes', async (_name, method, path, body) => {
    const { app, analyst, viewer, as, users, lines } = await setup();
    expect((await request(app)[method](`${BASE}${path(viewer.id)}`)).status).toBe(401);
    for (const user of [analyst, viewer]) {
      const res = await call(app, method, path(viewer.id), as(user), body);
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('FORBIDDEN_ROLE');
    }
    expect((await users.findById(viewer.id))?.isActive).toBe(true);
    expect((await users.findByEmail('x@datamind.com'))).toBeUndefined();
    expect(adminEvents(lines)).toEqual([]);
  });
});

describe('ADMIN operations', () => {
  it('lists users with filters and keyset pages; never a hash', async () => {
    const { app, admin, as } = await setup();
    const all = await call(app, 'get', '', as(admin));
    expect(all.status).toBe(200);
    expect(adminUserListDataSchema.safeParse(all.body.data).success).toBe(true);
    expect(all.body.data.items.map((u: { email: string }) => u.email)).toEqual([
      'admin@datamind.com',
      'analyst@datamind.com',
      'viewer@datamind.com',
    ]);
    expect(JSON.stringify(all.body)).not.toMatch(/passwordHash|argon2|\$argon/);
    const page1 = await call(app, 'get', '?limit=2', as(admin));
    const page2 = await call(app, 'get', `?limit=2&cursor=${page1.body.data.nextCursor}`, as(admin));
    expect([...page1.body.data.items, ...page2.body.data.items]).toHaveLength(3);
    expect(page2.body.data.nextCursor).toBeNull();
    const viewers = await call(app, 'get', '?role=VIEWER', as(admin));
    expect(viewers.body.data.items).toHaveLength(1);
    for (const bad of ['?limit=0', '?limit=101', '?status=deleted', '?role=ROOT', '?cursor=x', '?page=2']) {
      expect((await call(app, 'get', bad, as(admin))).status).toBe(400);
    }
  });

  it('creates a user with a hashed password (201), normalises the email, refuses duplicates (409); the new user can log in', async () => {
    const { app, admin, as, users, lines } = await setup();
    const res = await call(app, 'post', '', as(admin), { email: ' New.Analyst@DataMind.com ', password: PASSWORD, role: 'DATA_ANALYST' });
    expect(res.status).toBe(201);
    expect(adminUserDataSchema.safeParse(res.body.data).success).toBe(true);
    expect(res.body.data.user).toMatchObject({ email: 'new.analyst@datamind.com', role: 'DATA_ANALYST', isActive: true });
    const stored = await users.findByEmail('new.analyst@datamind.com');
    expect(stored?.passwordHash).toMatch(/^\$argon2id\$/);
    expect(stored?.passwordHash).not.toContain(PASSWORD);
    expect((await login(app, 'new.analyst@datamind.com')).status).toBe(200);

    const dup = await call(app, 'post', '', as(admin), { email: 'new.analyst@datamind.com', password: PASSWORD, role: 'VIEWER' });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('RESOURCE_ALREADY_EXISTS');

    for (const body of [
      { email: 'a@b.co', password: 'short', role: 'VIEWER' },
      { email: 'not-an-email', password: PASSWORD, role: 'VIEWER' },
      { email: 'a@b.co', password: PASSWORD, role: 'ROOT' },
      { email: 'a@b.co', password: PASSWORD },
      { email: 'a@b.co', password: PASSWORD, role: 'VIEWER', isActive: false },
    ]) {
      expect((await call(app, 'post', '', as(admin), body)).status).toBe(400);
    }
    const text = JSON.stringify(lines);
    expect(text).not.toContain(PASSWORD);
    expect(text).not.toContain('new.analyst@datamind.com');
    expect(adminEvents(lines)).toEqual([
      expect.objectContaining({ event: 'admin_user_created', actorUserId: admin.id, targetUserId: stored?.id, change: { role: 'DATA_ANALYST' } }),
    ]);
  });

  it('changes a role (applies on the next refresh); same role is idempotent without an audit event', async () => {
    const { app, admin, viewer, as, lines } = await setup();
    const session = await login(app, 'viewer@datamind.com');
    const res = await call(app, 'post', `/${viewer.id}/role`, as(admin), { role: 'DATA_ANALYST' });
    expect(res.status).toBe(200);
    expect(res.body.data.user.role).toBe('DATA_ANALYST');
    const refreshed = await refresh(app, refreshCookie(session) ?? '');
    expect(refreshed.body.data.user.role).toBe('DATA_ANALYST');
    expect((await call(app, 'post', `/${viewer.id}/role`, as(admin), { role: 'DATA_ANALYST' })).status).toBe(200);
    expect(adminEvents(lines).map((l) => l['event'])).toEqual(['admin_user_role_changed']);
  });

  it('deactivation revokes refresh tokens and /auth/me at once; login is refused; reactivation allows login again', async () => {
    const { app, admin, analyst, as, lines } = await setup();
    const session = await login(app, 'analyst@datamind.com');
    const access = session.body.data.accessToken as string;
    const off = await call(app, 'post', `/${analyst.id}/deactivate`, as(admin), {});
    expect(off.status).toBe(200);
    expect(off.body.data.user.isActive).toBe(false);
    expect((await refresh(app, refreshCookie(session) ?? '')).status).toBe(401);
    expect((await request(app).get('/api/v1/auth/me').auth(access, { type: 'bearer' })).status).toBe(401);
    expect((await login(app, 'analyst@datamind.com')).status).toBe(401);
    // Idempotent.
    expect((await call(app, 'post', `/${analyst.id}/deactivate`, as(admin))).status).toBe(200);

    const on = await call(app, 'post', `/${analyst.id}/reactivate`, as(admin), {});
    expect(on.body.data.user.isActive).toBe(true);
    expect((await login(app, 'analyst@datamind.com')).status).toBe(200);
    expect(adminEvents(lines).map((l) => l['event'])).toEqual(['admin_user_deactivated', 'admin_user_reactivated']);
    expect(adminEvents(lines)[0]).toMatchObject({ targetUserId: analyst.id, change: { refreshTokensRevoked: 1 } });
  });

  it('refuses self role change and self deactivation (422), and unknown users (404)', async () => {
    const { app, admin, as } = await setup();
    for (const [path, body] of [[`/${admin.id}/role`, { role: 'VIEWER' }], [`/${admin.id}/deactivate`, {}]] as const) {
      const res = await call(app, 'post', path, as(admin), body);
      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('SEMANTIC_VALIDATION_ERROR');
    }
    const ghost = '6f0f8a0e-0000-4000-8000-000000000999';
    for (const path of [`/${ghost}/role`, `/${ghost}/deactivate`, `/${ghost}/reactivate`]) {
      const res = await call(app, 'post', path, as(admin), path.endsWith('role') ? { role: 'VIEWER' } : {});
      expect(res.status).toBe(404);
    }
    expect((await call(app, 'post', '/not-a-uuid/deactivate', as(admin), {})).status).toBe(400);
    expect((await call(app, 'post', `/${admin.id}/reactivate`, as(admin), { force: true })).status).toBe(400);
  });

  it('never demotes or deactivates the last active ADMIN, even when two admins act at once', async () => {
    const { app, admin, addUser, as, users } = await setup();
    const second = await addUser('second.admin@datamind.com', PASSWORD, 'ADMIN');
    // Two admins demote each other concurrently: exactly one wins.
    const [a, b] = await Promise.all([
      call(app, 'post', `/${second.id}/role`, as(admin), { role: 'VIEWER' }),
      call(app, 'post', `/${admin.id}/role`, as(second), { role: 'VIEWER' }),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 422]);
    const admins = (await users.list({ status: 'active', role: 'ADMIN', limit: 10 })).items;
    expect(admins).toHaveLength(1);
    const [remaining] = admins;
    const demoted = remaining?.id === admin.id ? second : admin;
    // The demoted user cannot act as an admin with a fresh token...
    expect((await call(app, 'get', '', signAccessToken(demoted.id, 'VIEWER'))).status).toBe(403);
    // ...and a third admin may not remove the last one.
    const third = await addUser('third.admin@datamind.com', PASSWORD, 'ADMIN');
    await call(app, 'post', `/${third.id}/deactivate`, as(remaining!), {});
    const last = await call(app, 'post', `/${remaining!.id}/deactivate`, signAccessToken(third.id, 'ADMIN'), {});
    expect(last.status).toBe(422);
    expect(last.body.error.details.issues[0].code).toBe('LAST_ACTIVE_ADMIN');
  });
});

describe('refresh bucket (RATE_LIMIT_REFRESH_*)', () => {
  it('refresh has its own limit: exhausting it does not block login, and vice versa', async () => {
    const { app } = await setup({ RATE_LIMIT_AUTH_MAX: '2', RATE_LIMIT_REFRESH_MAX: '3' });
    const session = await login(app, 'viewer@datamind.com');
    let token = refreshCookie(session) ?? '';
    for (let i = 0; i < 3; i += 1) {
      const res = await refresh(app, token);
      expect(res.status).toBe(200);
      token = refreshCookie(res) ?? token;
    }
    const blocked = await refresh(app, token);
    expect(blocked.status).toBe(429);
    expect(blocked.headers['x-ratelimit-limit']).toBe('3');
    expect((await login(app, 'viewer@datamind.com')).status).toBe(200);
    expect((await login(app, 'viewer@datamind.com')).status).toBe(429);
  });

  it('defaults to 30 per 15 minutes', async () => {
    const { config } = await setup();
    expect(config.rateLimit.refresh).toEqual({ max: 30, windowMs: 900_000 });
  });

  it('concurrent refreshes with one cookie: one rotation, the rest served from the grace window, no reuse alarm', async () => {
    const { app, lines } = await setup();
    const session = await login(app, 'viewer@datamind.com');
    const token = refreshCookie(session) ?? '';
    const results = await Promise.all(Array.from({ length: 6 }, () => refresh(app, token)));
    expect(results.map((r) => r.status)).toEqual(Array(6).fill(200));
    expect(results.filter((r) => refreshCookie(r)).length).toBe(1);
    expect(lines.some((l) => l['event'] === 'refresh_token_reuse_detected')).toBe(false);
  });

  it('a refresh racing a deactivation never leaves a usable refresh token', async () => {
    const { app, admin, viewer, as, tokens } = await setup();
    const session = await login(app, 'viewer@datamind.com');
    const token = refreshCookie(session) ?? '';
    const [rotated] = await Promise.all([refresh(app, token), call(app, 'post', `/${viewer.id}/deactivate`, as(admin), {})]);
    const next = refreshCookie(rotated);
    if (next) expect((await refresh(app, next)).status).toBe(401);
    const active = [...tokens.tokens.values()].filter((t) => t.userId === viewer.id && !t.isRevoked);
    expect(active).toEqual([]);
  });
});
