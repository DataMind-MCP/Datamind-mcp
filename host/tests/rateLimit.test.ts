import request from 'supertest';
import type { RateLimitDecision, RateLimitRule, RateLimitStore } from '../src/application/ports/rateLimit.port.js';
import { MemorySlidingWindowStore } from '../src/infrastructure/rateLimit/memorySlidingWindow.store.js';
import { ResilientRateLimitStore } from '../src/infrastructure/rateLimit/resilient.store.js';
import { clientIpKey } from '../src/presentation/http/clientIp.js';
import { buildTestApp, signAccessToken, silentLogger } from './helpers.js';

describe('sliding window store', () => {
  it('allows `limit` hits per window and frees slots as old hits expire', async () => {
    let now = 0;
    const store = new MemorySlidingWindowStore({ now: () => now });
    const rule = { key: 'k', limit: 3, windowMs: 1000 };

    const first = await store.consume(rule);
    expect(first).toMatchObject({ allowed: true, remaining: 2 });
    now = 400;
    await store.consume(rule);
    await store.consume(rule);
    const blocked = await store.consume(rule);
    expect(blocked).toMatchObject({ allowed: false, remaining: 0 });
    expect(blocked.resetMs).toBe(600); // first hit (t=0) expires at t=1000

    now = 1001; // only the t=0 hit has left the window: exactly one slot
    expect((await store.consume(rule)).allowed).toBe(true);
    expect((await store.consume(rule)).allowed).toBe(false);
    store.dispose();
  });

  it('bounds memory by evicting the least recently used keys', async () => {
    const store = new MemorySlidingWindowStore({ maxKeys: 100 });
    for (let i = 0; i < 500; i += 1) await store.consume({ key: `ip:${i}`, limit: 5, windowMs: 60_000 });
    expect(store.size()).toBe(100);
    store.dispose();
  });

  it('falls back to the memory store when the primary throws', async () => {
    const broken: RateLimitStore = {
      consume: async (_rule: RateLimitRule): Promise<RateLimitDecision> => {
        throw new Error('ECONNREFUSED');
      },
    };
    const fallback = new MemorySlidingWindowStore();
    const store = new ResilientRateLimitStore(broken, fallback, () => true, silentLogger());
    const decision = await store.consume({ key: 'k', limit: 1, windowMs: 1000 });
    expect(decision).toMatchObject({ allowed: true, degraded: true });
    fallback.dispose();
  });
});

describe('client IP keys', () => {
  it.each([
    ['203.0.113.7', '203.0.113.7'],
    ['::ffff:203.0.113.7', '203.0.113.7'],
    ['2001:db8:abcd:12:1:2:3:4', '2001:0db8:abcd:0012::/64'],
    ['2001:db8:abcd:12::9', '2001:0db8:abcd:0012::/64'],
    [undefined, 'unknown'],
  ])('%s -> %s', (ip, key) => {
    expect(clientIpKey(ip)).toBe(key);
  });
});

describe('tier 2: IP limiter on auth endpoints', () => {
  const login = { email: 'analyst@example.com', password: 'correct horse battery' };

  it('allows 5 attempts per IP then answers 429 with Retry-After', async () => {
    const { app } = buildTestApp();
    for (let i = 0; i < 5; i += 1) {
      const res = await request(app).post('/api/v1/auth/login').set('X-Forwarded-For', '198.51.100.1').send(login);
      expect(res.status).toBe(401);
      expect(res.headers['x-ratelimit-remaining']).toBe(String(4 - i));
    }
    const blocked = await request(app).post('/api/v1/auth/login').set('X-Forwarded-For', '198.51.100.1').send(login);
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe('RATE_LIMIT_EXCEEDED');
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(800);
    expect(blocked.headers['x-ratelimit-limit']).toBe('5');
  });

  it('uses the real client IP from X-Forwarded-For (trust proxy = 1)', async () => {
    const { app } = buildTestApp({ env: { RATE_LIMIT_AUTH_MAX: '1' } });
    const a = await request(app).post('/api/v1/auth/login').set('X-Forwarded-For', '198.51.100.1').send(login);
    const b = await request(app).post('/api/v1/auth/login').set('X-Forwarded-For', '198.51.100.2').send(login);
    expect([a.status, b.status]).toEqual([401, 401]);
  });

  it('ignores spoofed left-most X-Forwarded-For entries', async () => {
    const { app } = buildTestApp({ env: { RATE_LIMIT_AUTH_MAX: '1' } });
    // The proxy appends the real IP last; the attacker controls everything before it.
    await request(app).post('/api/v1/auth/login').set('X-Forwarded-For', '1.1.1.1, 198.51.100.9').send(login);
    const spoofed = await request(app)
      .post('/api/v1/auth/login')
      .set('X-Forwarded-For', '2.2.2.2, 198.51.100.9')
      .send(login);
    expect(spoofed.status).toBe(429);
  });

  it('counts malformed attempts too (limiter runs before validation)', async () => {
    const { app } = buildTestApp({ env: { RATE_LIMIT_AUTH_MAX: '1' } });
    const bad = await request(app).post('/api/v1/auth/login').send({ email: 'nope' });
    expect(bad.status).toBe(400);
    const next = await request(app).post('/api/v1/auth/login').send(login);
    expect(next.status).toBe(429);
  });
});

describe('tier 3: per-user limiter by role', () => {
  const body = { prompt: 'churn by region' };

  it.each([
    ['DATA_ANALYST', 10],
    ['ADMIN', 30],
  ] as const)('%s gets %d queries per window', async (role, max) => {
    const { app } = buildTestApp();
    const token = signAccessToken(`user-${role}`, role);
    for (let i = 0; i < max; i += 1) {
      const res = await request(app).post('/api/v1/analytics/query').auth(token, { type: 'bearer' }).send(body);
      expect(res.status).toBe(501);
    }
    const blocked = await request(app).post('/api/v1/analytics/query').auth(token, { type: 'bearer' }).send(body);
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.details.scope).toBe('user');
  });

  it('keys by user, not IP: two users behind one NAT have separate budgets', async () => {
    const { app } = buildTestApp({ env: { RATE_LIMIT_USER_ANALYST_MAX: '1' } });
    const a = signAccessToken('user-a', 'DATA_ANALYST');
    const b = signAccessToken('user-b', 'DATA_ANALYST');
    await request(app).post('/api/v1/analytics/query').auth(a, { type: 'bearer' }).send(body);
    const res = await request(app).post('/api/v1/analytics/query').auth(b, { type: 'bearer' }).send(body);
    expect(res.status).toBe(501);
  });
});

describe('tier 1: global limiter', () => {
  it('caps total traffic and hides the global counter on allowed responses', async () => {
    const { app } = buildTestApp({ env: { RATE_LIMIT_GLOBAL_MAX: '3' } });
    for (let i = 0; i < 3; i += 1) {
      const res = await request(app).get('/api/v1/nope').set('X-Forwarded-For', `198.51.100.${i}`);
      expect(res.status).toBe(404);
      expect(res.headers['x-ratelimit-limit']).toBeUndefined();
    }
    const blocked = await request(app).get('/api/v1/nope').set('X-Forwarded-For', '198.51.100.99');
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.details.scope).toBe('global');
  });

  it('never limits health probes', async () => {
    const { app } = buildTestApp({ env: { RATE_LIMIT_GLOBAL_MAX: '1' } });
    for (let i = 0; i < 5; i += 1) {
      expect((await request(app).get('/api/v1/health/live')).status).toBe(200);
    }
  });
});
