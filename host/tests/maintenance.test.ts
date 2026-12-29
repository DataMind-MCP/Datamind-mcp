import { createHmac } from 'node:crypto';
import request from 'supertest';
import { CleanupExpiredTokensUseCase } from '../src/application/use-cases/cleanup-tokens.use-case.js';

import type { AnalyticsAgent } from '../src/application/ports/agent.port.js';
import { DatabaseUnavailableError, UnauthorizedError } from '../src/domain/errors/AppError.js';
import { classifyDatabaseError, isDatabaseUnavailableError } from '../src/infrastructure/database/dbErrors.js';
import { startRecurringJob } from '../src/infrastructure/jobs/recurringJob.js';
import {
  INTERNAL_TOKEN_AUDIENCE,
  INTERNAL_TOKEN_TTL_SECONDS,
  InternalTokenService,
} from '../src/infrastructure/security/internal-token.service.js';
import { PrismaMcpAuditRepository, toAuditParameters } from '../src/repository/mcpAudit.repository.js';
import { PrismaQuerySessionRepository, toSessionTitle } from '../src/repository/querySession.repository.js';
import { PrismaTokenRepository } from '../src/repository/token.repository.js';
import type { PrismaClient } from '../src/repository/prisma.service.js';
import { parseEnv } from '../src/infrastructure/config/env.js';
import { InMemoryTokenRepository } from './fakes/inMemoryRepositories.js';
import { BASE_ENV, buildTestApp, signAccessToken } from './helpers.js';

const DAY_MS = 86_400_000;
const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn() };

// ---------------------------------------------------------------------------
// 1. Database outage -> 503 DATABASE_UNAVAILABLE
// ---------------------------------------------------------------------------

describe('database outage classification', () => {
  const named = (name: string, extra: object = {}) => Object.assign(new Error('boom'), { name, ...extra });

  it.each([
    ['PrismaClientInitializationError', named('PrismaClientInitializationError')],
    ['P1001 cannot reach server', named('PrismaClientKnownRequestError', { code: 'P1001' })],
    ['P2024 pool timeout', named('PrismaClientKnownRequestError', { code: 'P2024' })],
    [
      'driver adapter DatabaseNotReachable',
      named('PrismaClientKnownRequestError', {
        code: 'P9999',
        meta: { driverAdapterError: { cause: { kind: 'DatabaseNotReachable' } } },
      }),
    ],
    ['ECONNREFUSED', Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:5432'), { code: 'ECONNREFUSED' })],
    ['pg 57P01 admin shutdown', Object.assign(new Error('terminating'), { code: '57P01' })],
    ['pg pool exhausted', new Error('timeout exceeded when trying to connect')],
    ['wrapped in cause', new Error('outer', { cause: Object.assign(new Error('x'), { code: 'ECONNRESET' }) })],
    ['AggregateError', new AggregateError([Object.assign(new Error('x'), { code: 'ECONNREFUSED' })])],
  ])('treats %s as an outage', (_label, error) => {
    expect(isDatabaseUnavailableError(error)).toBe(true);
    expect(classifyDatabaseError(error)).toBeInstanceOf(DatabaseUnavailableError);
  });

  it.each([
    ['unique violation P2002', named('PrismaClientKnownRequestError', { code: 'P2002' })],
    ['record not found P2025', named('PrismaClientKnownRequestError', { code: 'P2025' })],
    ['engine panic (query bug, not an outage)', named('PrismaClientRustPanicError')],
    ['plain bug', new TypeError('undefined is not a function')],
    ['non-error', 'string'],
  ])('does not treat %s as an outage', (_label, error) => {
    expect(isDatabaseUnavailableError(error)).toBe(false);
  });

  it('answers 503 DATABASE_UNAVAILABLE with Retry-After and no driver details', async () => {
    const agent: AnalyticsAgent = {
      run: async () => {
        throw Object.assign(new Error("Can't reach database server at db.internal:5432 password=hunter2"), {
          name: 'PrismaClientKnownRequestError',
          code: 'P1001',
        });
      },
    };
    const { app } = buildTestApp({ agent });
    const res = await request(app)
      .post('/api/v1/analytics/query')
      .auth(signAccessToken('analyst-1', 'DATA_ANALYST'), { type: 'bearer' })
      .send({ prompt: 'churn by region' });

    expect(res.status).toBe(503);
    expect(res.headers['retry-after']).toBe('5');
    expect(res.body.error).toEqual({
      code: 'DATABASE_UNAVAILABLE',
      message: 'The database is temporarily unavailable, please retry shortly',
    });
    expect(JSON.stringify(res.body)).not.toMatch(/hunter2|db\.internal/);
  });

  it.each([
    ['PrismaClientInitializationError', () => named('PrismaClientInitializationError')],
    ['P1001', () => named('PrismaClientKnownRequestError', { code: 'P1001' })],
    ['ECONNREFUSED', () => Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:5432'), { code: 'ECONNREFUSED' })],
  ])('login with %s -> 503 DATABASE_UNAVAILABLE + Retry-After: 5 + full envelope', async (_label, make) => {
    const { app, users } = buildTestApp();
    jest.spyOn(users, 'findByEmail').mockRejectedValue(make());
    const res = await request(app)
      .post('/api/v1/auth/login')
      .set('X-Correlation-ID', 'trace-db-outage-0001')
      .send({ email: 'admin@datamind.com', password: 'Password123!' });

    expect(res.status).toBe(503);
    expect(res.headers['retry-after']).toBe('5');
    expect(res.body).toEqual({
      success: false,
      data: null,
      error: { code: 'DATABASE_UNAVAILABLE', message: 'The database is temporarily unavailable, please retry shortly' },
      meta: { traceId: 'trace-db-outage-0001', instanceId: 'test-instance-1', timestamp: expect.any(String) },
    });
  });

  it('a database outage inside an authenticated query route also yields 503 + Retry-After: 5', async () => {
    const { app, users } = buildTestApp();
    // /auth/me reads the user from the database.
    jest.spyOn(users, 'findById').mockRejectedValue(named('PrismaClientKnownRequestError', { code: 'P1001' }));
    const res = await request(app).get('/api/v1/auth/me').auth(signAccessToken('u1', 'ADMIN'), { type: 'bearer' });
    expect(res.status).toBe(503);
    expect(res.headers['retry-after']).toBe('5');
    expect(res.body.error.code).toBe('DATABASE_UNAVAILABLE');
  });

  it('login during an outage returns 503, not 500 or a misleading 401', async () => {
    const { app, users } = buildTestApp();
    jest.spyOn(users, 'findByEmail').mockRejectedValue(named('PrismaClientInitializationError'));
    const res = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'analyst@datamind.com', password: 'correct horse battery' });
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('DATABASE_UNAVAILABLE');
  });
});

// ---------------------------------------------------------------------------
// 2. Refresh-token retention cleanup
// ---------------------------------------------------------------------------

describe('refresh-token retention cleanup', () => {
  const now = new Date('2026-10-23T12:00:00Z');

  it('Prisma query deletes rows expired before (now - olderThanDays) using the expires_at index', async () => {
    const deleteMany = jest.fn().mockResolvedValue({ count: 42 });
    const repo = new PrismaTokenRepository({ refreshToken: { deleteMany } } as unknown as PrismaClient);

    await expect(repo.deleteExpiredAndRevokedTokens(30, now)).resolves.toBe(42);
    expect(deleteMany).toHaveBeenCalledWith({ where: { expiresAt: { lt: new Date(now.getTime() - 30 * DAY_MS) } } });

    await repo.deleteExpiredAndRevokedTokens(0, now);
    expect(deleteMany).toHaveBeenLastCalledWith({ where: { expiresAt: { lt: now } } });
  });

  it('defaults to 30 days and rejects invalid retention values', async () => {
    const deleteMany = jest.fn().mockResolvedValue({ count: 0 });
    const repo = new PrismaTokenRepository({ refreshToken: { deleteMany } } as unknown as PrismaClient);
    await repo.deleteExpiredAndRevokedTokens();
    const cutoff = (deleteMany.mock.calls[0][0] as { where: { expiresAt: { lt: Date } } }).where.expiresAt.lt;
    expect(Date.now() - cutoff.getTime()).toBeGreaterThanOrEqual(30 * DAY_MS - 1000);

    await expect(repo.deleteExpiredAndRevokedTokens(-1, now)).rejects.toThrow(RangeError);
    await expect(repo.deleteExpiredAndRevokedTokens(1.5, now)).rejects.toThrow(RangeError);
    expect(deleteMany).toHaveBeenCalledTimes(1);
  });

  it('deletes only long-expired rows and keeps revoked-but-unexpired rows needed for reuse detection', async () => {
    const tokens = new InMemoryTokenRepository();
    const save = (id: string, expiresAt: Date) =>
      tokens.saveToken({ id, tokenHash: id.padEnd(64, '0'), userId: 'u', familyId: 'f', expiresAt });

    await save('old-expired', new Date(now.getTime() - 40 * DAY_MS));
    await save('old-expired-revoked', new Date(now.getTime() - 31 * DAY_MS));
    await tokens.revokeToken('old-expired-revoked');
    await save('recently-expired', new Date(now.getTime() - 5 * DAY_MS));
    await save('revoked-active', new Date(now.getTime() + 5 * DAY_MS));
    await tokens.revokeToken('revoked-active');
    await save('active', new Date(now.getTime() + 5 * DAY_MS));

    const result = await new CleanupExpiredTokensUseCase({ tokens, logger, retentionDays: 30, isDatabaseUnavailable: isDatabaseUnavailableError, clock: { now: () => now } }).execute();

    expect(result).toEqual({ deleted: 2, skipped: false });
    expect([...tokens.tokens.keys()].sort()).toEqual(['active', 'recently-expired', 'revoked-active']);
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'refresh_token_cleanup', deleted: 2, retentionDays: 30 }),
      expect.any(String),
    );
  });

  describe('database outage during cleanup', () => {
    const outage = (code: string) => Object.assign(new Error(`db down ${code}`), { code });
    const brokenRepo = (error: unknown) => {
      const tokens = new InMemoryTokenRepository();
      jest.spyOn(tokens, 'deleteExpiredAndRevokedTokens').mockRejectedValue(error);
      return tokens;
    };
    const makeUseCase = (tokens: InMemoryTokenRepository) =>
      new CleanupExpiredTokensUseCase({
        tokens,
        logger,
        retentionDays: 30,
        isDatabaseUnavailable: isDatabaseUnavailableError,
      });

    it.each(['ECONNREFUSED', 'P1001', 'ETIMEDOUT'])(
      '%s: warns "Token cleanup skipped", returns 0 and never throws or logs an error',
      async (code) => {
        logger.warn.mockClear();
        logger.error.mockClear();
        await expect(makeUseCase(brokenRepo(outage(code))).execute()).resolves.toEqual({ deleted: 0, skipped: true });
        expect(logger.warn).toHaveBeenCalledWith(
          expect.objectContaining({ event: 'refresh_token_cleanup_skipped', reason: 'database_unavailable', dbCode: code }),
          'Token cleanup skipped: database connection unavailable',
        );
        expect(logger.error).not.toHaveBeenCalled();
      },
    );

    it('still throws on non-outage failures (bugs must stay loud)', async () => {
      await expect(makeUseCase(brokenRepo(new TypeError('bug'))).execute()).rejects.toThrow('bug');
    });

    it('through the scheduler: no "recurring job failed", job keeps running, nothing unhandled', async () => {
      // A fake clock: the job's 10 ms ticks no longer depend on how busy the
      // machine is (parallel Jest workers starved the real event loop).
      jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick'] });
      const unhandled = jest.fn();
      process.on('unhandledRejection', unhandled);
      logger.warn.mockClear();
      logger.error.mockClear();
      try {
        const useCase = makeUseCase(brokenRepo(outage('ECONNREFUSED')));
        const job = startRecurringJob({ name: 'cleanup', intervalMs: 10, initialDelayMs: 0, jitter: 0, logger, run: () => useCase.execute() });
        await jest.advanceTimersByTimeAsync(100);
        await job.stop();
        await new Promise((resolve) => setImmediate(resolve));
      } finally {
        process.off('unhandledRejection', unhandled);
        jest.useRealTimers();
      }

      expect(logger.warn.mock.calls.filter(([, msg]) => msg === 'Token cleanup skipped: database connection unavailable').length).toBeGreaterThanOrEqual(3);
      expect(logger.error).not.toHaveBeenCalled();
      expect(unhandled).not.toHaveBeenCalled();
    });

    it('PrismaTokenRepository itself still rejects, classified as an outage (outage handling lives in the use case)', async () => {
      const deleteMany = jest.fn().mockRejectedValue(outage('P1001'));
      const repo = new PrismaTokenRepository({ refreshToken: { deleteMany } } as unknown as PrismaClient);
      const error = await repo.deleteExpiredAndRevokedTokens(30).catch((e: unknown) => e);
      expect(isDatabaseUnavailableError(error)).toBe(true);
    });
  });

  it('recurring job runs, never overlaps, survives failures and stops cleanly', async () => {
    // A fake clock: the same 10 ms interval and 15 ms runs, measured in
    // scheduler time instead of wall time (parallel workers starved real timers).
    jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick'] });
    let concurrent = 0;
    let maxConcurrent = 0;
    let runs = 0;
    let runsAtStop = 0;
    try {
      const job = startRecurringJob({
        name: 'test',
        intervalMs: 10,
        initialDelayMs: 0,
        jitter: 0,
        logger,
        run: async () => {
          runs += 1;
          concurrent += 1;
          maxConcurrent = Math.max(maxConcurrent, concurrent);
          await new Promise((resolve) => setTimeout(resolve, 15));
          concurrent -= 1;
          if (runs === 2) throw new Error('transient');
        },
      });
      await jest.advanceTimersByTimeAsync(150);
      // stop() waits for the in-flight run, whose 15 ms sleep is on the fake clock.
      const stopping = job.stop();
      await jest.advanceTimersByTimeAsync(15);
      await stopping;
      runsAtStop = runs;
      await jest.advanceTimersByTimeAsync(50);
    } finally {
      jest.useRealTimers();
    }

    expect(runsAtStop).toBeGreaterThanOrEqual(3);
    expect(maxConcurrent).toBe(1);
    expect(runs).toBe(runsAtStop);
    expect(logger.error).toHaveBeenCalledWith(expect.objectContaining({ job: 'test' }), 'recurring job failed');
  });
});

// ---------------------------------------------------------------------------
// 3. Internal FastMCP service token
// ---------------------------------------------------------------------------

describe('InternalTokenService', () => {
  const SECRET = 'internal-service-secret-0123456789abcdef';
  const T0 = Date.UTC(2026, 9, 23, 12, 0, 0);
  const decode = (part: string) => JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));

  it('produces an HS256 compact token with sub, role, iat and exp = iat + 60', () => {
    const service = new InternalTokenService(SECRET, () => T0);
    const token = service.generateInternalMcpToken('user-1', 'DATA_ANALYST');
    const [h, p, s] = token.split('.');

    expect(decode(h ?? '')).toEqual({ alg: 'HS256', typ: 'JWT' });
    const payload = decode(p ?? '');
    expect(payload).toMatchObject({ sub: 'user-1', role: 'DATA_ANALYST', iat: T0 / 1000, aud: INTERNAL_TOKEN_AUDIENCE });
    expect(payload.exp - payload.iat).toBe(INTERNAL_TOKEN_TTL_SECONDS);
    // Signature is exactly HMAC-SHA256(secret, header.payload), so PyJWT can verify it.
    expect(s).toBe(createHmac('sha256', SECRET).update(`${h}.${p}`).digest('base64url'));
    expect(service.verifyInternalMcpToken(token)).toMatchObject({ sub: 'user-1', role: 'DATA_ANALYST' });
  });

  it('rejects expired tokens (after 60s + 5s skew) and accepts them just before', () => {
    let now = T0;
    const service = new InternalTokenService(SECRET, () => now);
    const token = service.generateInternalMcpToken('user-1', 'ADMIN');
    now = T0 + 64_000;
    expect(() => service.verifyInternalMcpToken(token)).not.toThrow();
    now = T0 + 66_000;
    expect(() => service.verifyInternalMcpToken(token)).toThrow('Internal service token expired');
  });

  it('rejects tampered payloads, foreign keys, alg swaps and malformed input', () => {
    const service = new InternalTokenService(SECRET, () => T0);
    const token = service.generateInternalMcpToken('viewer-1', 'VIEWER');
    const [h, p, s] = token.split('.') as [string, string, string];
    const escalated = Buffer.from(JSON.stringify({ ...decode(p), role: 'ADMIN' })).toString('base64url');
    const noneHeader = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
    const otherKey = new InternalTokenService('x'.repeat(40), () => T0).generateInternalMcpToken('viewer-1', 'VIEWER');

    for (const bad of [`${h}.${escalated}.${s}`, `${noneHeader}.${p}.`, `${noneHeader}.${p}.${s}`, otherKey, 'a.b', '', `${token}x`]) {
      expect(() => service.verifyInternalMcpToken(bad)).toThrow(UnauthorizedError);
    }
  });

  it('rejects tokens issued in the future or with a lifetime over 60s', () => {
    const forge = (payload: object) => {
      const h = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
      const p = Buffer.from(JSON.stringify(payload)).toString('base64url');
      return `${h}.${p}.${createHmac('sha256', SECRET).update(`${h}.${p}`).digest('base64url')}`;
    };
    const service = new InternalTokenService(SECRET, () => T0);
    const base = { sub: 'u', role: 'ADMIN', iss: 'datamind-host', aud: 'datamind-mcp', jti: 'j' };
    const iat = T0 / 1000;
    expect(() => service.verifyInternalMcpToken(forge({ ...base, iat, exp: iat + 3600 }))).toThrow(UnauthorizedError);
    expect(() => service.verifyInternalMcpToken(forge({ ...base, iat: iat + 120, exp: iat + 180 }))).toThrow(
      UnauthorizedError,
    );
    expect(() => service.verifyInternalMcpToken(forge({ ...base, iat, exp: iat + 60 }))).not.toThrow();
  });

  it('validates inputs and requires a strong secret', () => {
    const service = new InternalTokenService(SECRET);
    expect(() => service.generateInternalMcpToken('', 'ADMIN')).toThrow(RangeError);
    expect(() => service.generateInternalMcpToken('u', 'ROOT')).toThrow(RangeError);
    expect(() => new InternalTokenService('short')).toThrow(RangeError);
  });

  it('config: falls back to JWT_ACCESS_SECRET in dev, must be set and distinct in production', () => {
    const dev = parseEnv(BASE_ENV);
    expect(dev.success && dev.config.internal).toEqual({
      serviceSecret: BASE_ENV['JWT_ACCESS_SECRET'],
      usingFallbackSecret: true,
    });
    const prod = { ...BASE_ENV, NODE_ENV: 'production', CORS_ORIGIN: 'https://app.example.com' };
    expect(parseEnv(prod).success).toBe(false);
    expect(parseEnv({ ...prod, INTERNAL_SERVICE_SECRET: BASE_ENV['JWT_ACCESS_SECRET'] ?? '' }).success).toBe(false);
    expect(parseEnv({ ...prod, INTERNAL_SERVICE_SECRET: SECRET }).success).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// 4. MCP tool audit repository
// ---------------------------------------------------------------------------

describe('PrismaMcpAuditRepository', () => {
  const setup = () => {
    const create = jest.fn().mockResolvedValue({});
    const repo = new PrismaMcpAuditRepository({ mcpToolAuditLog: { create } } as unknown as PrismaClient);
    return { repo, create };
  };

  it('persists one row per tool execution with masked parameters', async () => {
    const { repo, create } = setup();
    await repo.logExecution({
      userId: '1f0e1c2a-0000-4000-8000-000000000001',
      toolName: 'search_activity_logs',
      parameters: { user_id: 'CUST-0013', note: 'ping jane@acme.com', apiKey: 'sk-live-123' },
      executionDurationMs: 123.6,
      isSuccess: true,
      traceId: 'trace-abc',
    });

    expect(create).toHaveBeenCalledWith({
      data: {
        userId: '1f0e1c2a-0000-4000-8000-000000000001',
        toolName: 'search_activity_logs',
        parameters: { user_id: 'CUST-0013', note: 'ping j***@acme.com', apiKey: '[REDACTED]' },
        executionDurationMs: 124,
        isSuccess: true,
        status: 'SUCCESS',
        errorMessage: null,
        traceId: 'trace-abc',
      },
    });
  });

  it.each([
    ['denied', 'DENIED'],
    ['invalid', 'INVALID'],
    ['timeout', 'TIMEOUT'],
    ['error', 'ERROR'],
  ] as const)('records status %s as %s, never as a success, linked to its session', async (status, dbStatus) => {
    const { repo, create } = setup();
    await repo.logExecution({
      userId: 'u',
      toolName: 'predict_churn',
      parameters: { customer_ids: ['CUST-1'] },
      executionDurationMs: 0,
      isSuccess: false,
      status,
      errorMessage: 'FORBIDDEN_ROLE',
      traceId: 't',
      sessionId: '6c1f0e1c-0000-4000-8000-000000000009',
    });
    expect(create.mock.calls[0][0].data).toMatchObject({
      status: dbStatus,
      isSuccess: false,
      errorMessage: 'FORBIDDEN_ROLE',
      sessionId: '6c1f0e1c-0000-4000-8000-000000000009',
    });
  });

  it('enforces column limits and masks PII in error messages', async () => {
    const { repo, create } = setup();
    await repo.logExecution({
      userId: 'u',
      toolName: 't'.repeat(150),
      parameters: undefined,
      executionDurationMs: Number.NaN,
      isSuccess: false,
      errorMessage: `upstream rejected bob@corp.io ${'x'.repeat(5000)}`,
      traceId: 'z'.repeat(100),
    });
    const data = create.mock.calls[0][0].data;
    expect(data.toolName).toHaveLength(100);
    expect(data.traceId).toHaveLength(64);
    expect(data.executionDurationMs).toBe(0);
    expect(data.parameters).toEqual({});
    expect(data.errorMessage.length).toBeLessThanOrEqual(2000);
    expect(data.errorMessage).toContain('b***@corp.io');
  });

  it('stores only plain JSON and replaces oversized parameters with a marker', () => {
    expect(toAuditParameters({ at: new Date('2026-01-01T00:00:00Z'), fn: () => 1, n: 1 })).toEqual({
      at: '2026-01-01T00:00:00.000Z',
      n: 1,
    });
    expect(toAuditParameters({ blob: 'a'.repeat(20_000) })).toEqual({ _truncated: true, originalBytes: 20_011 });
  });

  it('propagates database errors so callers (or the error handler) can react', async () => {
    const create = jest.fn().mockRejectedValue(Object.assign(new Error('x'), { code: 'P1001' }));
    const repo = new PrismaMcpAuditRepository({ mcpToolAuditLog: { create } } as unknown as PrismaClient);
    await expect(
      repo.logExecution({ userId: 'u', toolName: 't', parameters: {}, executionDurationMs: 1, isSuccess: true, traceId: 't' }),
    ).rejects.toMatchObject({ code: 'P1001' });
  });
});

describe('PrismaQuerySessionRepository', () => {
  const setup = () => {
    const row = (data: Record<string, unknown>) => ({
      id: 's1', userId: 'u1', errorCode: null, finishedAt: null, createdAt: new Date(), updatedAt: new Date(), ...data,
    });
    const create = jest.fn(async ({ data }: { data: Record<string, unknown> }) => row(data));
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const now = new Date('2026-12-14T10:00:00Z');
    const repo = new PrismaQuerySessionRepository({ querySession: { create, updateMany } } as unknown as PrismaClient, () => now);
    return { repo, create, updateMany, now };
  };

  it('starts RUNNING and stores only the masked question, cut to 255 characters', async () => {
    const { repo, create } = setup();
    const question = `Card 4111 1111 1111 1111, SSN 123-45-6789, mail jane@acme.com, key sk-live-abcdef123456 ${'x'.repeat(400)}`;
    const session = await repo.start({ userId: 'u1', title: question });
    const stored = String(create.mock.calls[0]?.[0].data.title);
    expect(create.mock.calls[0]?.[0].data.status).toBe('RUNNING');
    expect(stored).toHaveLength(255);
    expect(stored).toContain('[CARD ****1111]');
    expect(stored).toContain('[SSN]');
    expect(stored).toContain('j***@acme.com');
    expect(stored).not.toMatch(/4111 1111|123-45-6789|jane@|sk-live-abcdef/);
    expect(session.status).toBe('running');
  });

  it.each([
    ['completed', 'COMPLETED', undefined],
    ['failed', 'FAILED', 'AGENT_DEADLINE_EXCEEDED'],
    ['aborted', 'ABORTED', 'CLIENT_DISCONNECTED'],
  ] as const)('finishes as %s only if still RUNNING', async (status, dbStatus, errorCode) => {
    const { repo, updateMany, now } = setup();
    await repo.finish('s1', { status, ...(errorCode ? { errorCode } : {}) });
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: 's1', status: 'RUNNING' },
      data: { status: dbStatus, errorCode: errorCode ?? null, finishedAt: now },
    });
  });

  it('toSessionTitle masks before cutting, so a cut never exposes half a card number', () => {
    const title = toSessionTitle(`${'a'.repeat(240)} 4111 1111 1111 1111`);
    expect(title).not.toMatch(/4111/);
  });
});