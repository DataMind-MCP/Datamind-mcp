import { LoginUseCase, INVALID_CREDENTIALS } from '../src/application/use-cases/login.use-case.js';
import { LogoutUseCase } from '../src/application/use-cases/logout.use-case.js';
import {
  REFRESH_GRACE_WINDOW_MS,
  RefreshTokenUseCase,
  TOKEN_REUSE_MESSAGE,
} from '../src/application/use-cases/refresh-token.use-case.js';
import { UnauthorizedError } from '../src/domain/errors/AppError.js';
import { Argon2PasswordHasher } from '../src/infrastructure/security/password-hasher.js';
import { timingSafeCompare } from '../src/infrastructure/security/security.utils.js';
import { hashToken } from '../src/infrastructure/security/token-hash.util.js';
import { InMemoryTokenRepository, InMemoryUserRepository } from './fakes/inMemoryRepositories.js';
import { jwtServiceFor, testConfig } from './helpers.js';

/** Low-cost argon2 parameters keep the suite fast; production params are tested in security.test.ts. */
const fastHasher = new Argon2PasswordHasher({ memoryCost: 4096, timeCost: 1, parallelism: 1 });
const PASSWORD = 'correct horse battery staple';

const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn() };

async function setup() {
  const users = new InMemoryUserRepository();
  const tokens = new InMemoryTokenRepository();
  const tokenService = jwtServiceFor(testConfig());
  let now = Date.now();
  const clock = { now: () => new Date(now) };
  const advance = (ms: number) => {
    now += ms;
  };

  const analyst = await users.create({
    email: 'analyst@datamind.com',
    passwordHash: await fastHasher.hash(PASSWORD),
    role: 'DATA_ANALYST',
  });

  const login = new LoginUseCase({ users, tokens, hasher: fastHasher, tokenService, hashToken, logger });
  const refresh = new RefreshTokenUseCase({ users, tokens, tokenService, hashToken, timingSafeCompare, logger, clock });
  const logout = new LogoutUseCase({ tokens, tokenService, hashToken, logger });
  return { users, tokens, tokenService, login, refresh, logout, analyst, advance };
}

const tokenOf = (session: { refreshToken?: { token: string } }): string => {
  if (!session.refreshToken) throw new Error('expected a refresh token');
  return session.refreshToken.token;
};

describe('LoginUseCase', () => {
  it('issues access + refresh tokens and stores only the hash of the refresh token', async () => {
    const { login, tokens, tokenService, analyst } = await setup();
    const session = await login.execute({ email: '  Analyst@DataMind.com ', password: PASSWORD });

    expect(session.user).toEqual({ id: analyst.id, email: 'analyst@datamind.com', role: 'DATA_ANALYST' });
    expect(tokenService.verifyAccessToken(session.accessToken)).toMatchObject({ userId: analyst.id, role: 'DATA_ANALYST' });
    const stored = [...tokens.tokens.values()];
    expect(stored).toHaveLength(1);
    expect(stored[0]?.tokenHash).toBe(hashToken(tokenOf(session)));
    expect(JSON.stringify(stored)).not.toContain(tokenOf(session));
  });

  it('starts a new family per login (one family per device)', async () => {
    const { login, tokens } = await setup();
    await login.execute({ email: 'analyst@datamind.com', password: PASSWORD });
    await login.execute({ email: 'analyst@datamind.com', password: PASSWORD });
    expect(new Set([...tokens.tokens.values()].map((t) => t.familyId)).size).toBe(2);
  });

  it('returns the identical error for wrong password, unknown email and inactive account', async () => {
    const { login, users, analyst } = await setup();
    const verify = jest.spyOn(fastHasher, 'verify');
    const attempt = (email: string, password: string) => login.execute({ email, password }).catch((e: unknown) => e);

    const wrongPassword = await attempt('analyst@datamind.com', 'wrong password!!');
    const unknownEmail = await attempt('nobody@datamind.com', PASSWORD);
    await users.updateStatus(analyst.id, false);
    const inactive = await attempt('analyst@datamind.com', PASSWORD);

    for (const error of [wrongPassword, unknownEmail, inactive]) {
      expect(error).toBeInstanceOf(UnauthorizedError);
      expect((error as Error).message).toBe(INVALID_CREDENTIALS);
    }
    // Every path performed a password verification (unknown user -> dummy hash).
    expect(verify).toHaveBeenCalledTimes(3);
    expect(verify.mock.calls[1]?.[0]).toBeUndefined();
    verify.mockRestore();
  });
});

describe('RefreshTokenUseCase (RTR)', () => {
  it('normal rotation: revokes the old token, issues a new one in the same family', async () => {
    const { login, refresh, tokens } = await setup();
    const first = await login.execute({ email: 'analyst@datamind.com', password: PASSWORD });
    const second = await refresh.execute(tokenOf(first));

    expect(second.refreshToken?.token).toBeDefined();
    expect(tokenOf(second)).not.toBe(tokenOf(first));
    const old = await tokens.findByHash(hashToken(tokenOf(first)));
    const next = await tokens.findByHash(hashToken(tokenOf(second)));
    expect(old).toMatchObject({ isRevoked: true, replacedById: next?.id });
    expect(next).toMatchObject({ isRevoked: false, familyId: old?.familyId });
  });

  it('grace window: a replay within 5s returns an access token only, no alarm, no new refresh token', async () => {
    const { login, refresh, tokens, advance } = await setup();
    const first = await login.execute({ email: 'analyst@datamind.com', password: PASSWORD });
    await refresh.execute(tokenOf(first));
    advance(REFRESH_GRACE_WINDOW_MS - 1000);

    const replay = await refresh.execute(tokenOf(first));
    expect(replay.accessToken).toBeDefined();
    expect(replay.refreshToken).toBeUndefined();
    expect(tokens.active()).toHaveLength(1);
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('truly concurrent refreshes: exactly one rotation, the others are served from the grace window', async () => {
    const { login, refresh, tokens } = await setup();
    const first = await login.execute({ email: 'analyst@datamind.com', password: PASSWORD });

    const results = await Promise.all([1, 2, 3, 4, 5].map(() => refresh.execute(tokenOf(first))));

    expect(results.filter((r) => r.refreshToken).length).toBe(1);
    expect(results.every((r) => typeof r.accessToken === 'string')).toBe(true);
    expect(tokens.active()).toHaveLength(1);
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('reuse after the grace window revokes the entire family and raises a security alert', async () => {
    const { login, refresh, tokens, advance } = await setup();
    const first = await login.execute({ email: 'analyst@datamind.com', password: PASSWORD });
    const second = await refresh.execute(tokenOf(first));
    const third = await refresh.execute(tokenOf(second));
    advance(REFRESH_GRACE_WINDOW_MS + 1);

    await expect(refresh.execute(tokenOf(first))).rejects.toThrow(TOKEN_REUSE_MESSAGE);
    expect(tokens.active()).toHaveLength(0);
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'refresh_token_reuse_detected' }),
      expect.any(String),
    );
    // The legitimate latest token is dead too: the attacker cannot keep a session.
    await expect(refresh.execute(tokenOf(third))).rejects.toThrow(UnauthorizedError);
  });

  it('only the attacked family is revoked; other devices stay logged in', async () => {
    const { login, refresh, tokens, advance } = await setup();
    const laptop = await login.execute({ email: 'analyst@datamind.com', password: PASSWORD });
    const phone = await login.execute({ email: 'analyst@datamind.com', password: PASSWORD });
    await refresh.execute(tokenOf(laptop));
    advance(REFRESH_GRACE_WINDOW_MS + 1);

    await expect(refresh.execute(tokenOf(laptop))).rejects.toThrow(TOKEN_REUSE_MESSAGE);
    expect(tokens.active().map((t) => t.tokenHash)).toEqual([hashToken(tokenOf(phone))]);
  });

  it('rejects forged, unknown and missing tokens', async () => {
    const { refresh, tokenService } = await setup();
    await expect(refresh.execute(undefined)).rejects.toThrow('Refresh token missing');
    await expect(refresh.execute('not.a.jwt')).rejects.toThrow(UnauthorizedError);
    const unknown = tokenService.issueRefreshToken({ userId: 'x', familyId: '7b0b5f3e-6c1f-4d8a-9a2b-1f2e3d4c5b6a' });
    await expect(refresh.execute(unknown.token)).rejects.toThrow('Invalid refresh token');
  });

  it('a deactivated user loses all sessions on the next refresh', async () => {
    const { login, refresh, users, tokens, analyst } = await setup();
    const session = await login.execute({ email: 'analyst@datamind.com', password: PASSWORD });
    await users.updateStatus(analyst.id, false);

    await expect(refresh.execute(tokenOf(session))).rejects.toThrow('Account is not active');
    expect(tokens.active()).toHaveLength(0);
  });

  it('picks up role changes from the database on refresh', async () => {
    const { login, refresh, users, tokenService, analyst } = await setup();
    const session = await login.execute({ email: 'analyst@datamind.com', password: PASSWORD });
    users.users.set(analyst.id, { ...analyst, role: 'VIEWER' });

    const next = await refresh.execute(tokenOf(session));
    expect(tokenService.verifyAccessToken(next.accessToken).role).toBe('VIEWER');
  });
});

describe('LogoutUseCase', () => {
  it('revokes the whole family and makes later refreshes fail without a reuse alarm', async () => {
    const { login, refresh, logout, tokens } = await setup();
    const first = await login.execute({ email: 'analyst@datamind.com', password: PASSWORD });
    const second = await refresh.execute(tokenOf(first));

    expect(await logout.execute(tokenOf(second))).toEqual({ revokedTokens: 1 });
    expect(tokens.active()).toHaveLength(0);
    await expect(refresh.execute(tokenOf(second))).rejects.toThrow('Session has ended');
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('is idempotent for missing, invalid and already-revoked tokens', async () => {
    const { login, logout } = await setup();
    const session = await login.execute({ email: 'analyst@datamind.com', password: PASSWORD });
    expect(await logout.execute(undefined)).toEqual({ revokedTokens: 0 });
    expect(await logout.execute('garbage')).toEqual({ revokedTokens: 0 });
    await logout.execute(tokenOf(session));
    expect(await logout.execute(tokenOf(session))).toEqual({ revokedTokens: 0 });
  });
});
