import jwt from 'jsonwebtoken';
import { UnauthorizedError } from '../src/domain/errors/AppError.js';
import { Argon2PasswordHasher, OWASP_ARGON2_PARAMS } from '../src/infrastructure/security/password-hasher.js';
import { hashToken } from '../src/infrastructure/security/token-hash.util.js';
import { JwtService } from '../src/infrastructure/security/jwt.service.js';
import { testConfig, jwtServiceFor } from './helpers.js';

jest.setTimeout(60_000);

describe('Argon2PasswordHasher (OWASP params)', () => {
  const hasher = new Argon2PasswordHasher();
  let stored: string;

  beforeAll(async () => {
    stored = await hasher.hash('correct horse battery staple');
  });

  it('produces an argon2id hash with m=64MiB, t=3, p=4 and a random salt', async () => {
    expect(stored).toMatch(/^\$argon2id\$v=19\$m=65536,p=4,t=3\$/);
    expect(await hasher.hash('correct horse battery staple')).not.toBe(stored);
    expect(OWASP_ARGON2_PARAMS).toEqual({ memoryCost: 65_536, timeCost: 3, parallelism: 4 });
  });

  it('verifies the right password and rejects wrong ones', async () => {
    expect(await hasher.verify(stored, 'correct horse battery staple')).toBe(true);
    expect(await hasher.verify(stored, 'correct horse battery stapl')).toBe(false);
  });

  it('returns false (does not throw) for a corrupt stored hash', async () => {
    expect(await hasher.verify('not-a-phc-string', 'whatever')).toBe(false);
  });

  it('unknown users cost the same as real verifications (anti-enumeration)', async () => {
    await hasher.warmUp();
    const once = async (fn: () => Promise<boolean>): Promise<number> => {
      const start = performance.now();
      await fn();
      return performance.now() - start;
    };
    // Interleaved pairs, alternating which path goes first, compared by median:
    // two back-to-back loops measured different load (other Jest workers hash
    // too), which made the ratio drift although both paths do the same work.
    const known: number[] = [];
    const unknown: number[] = [];
    for (let i = 0; i < 6; i += 1) {
      const pair = [
        async () => known.push(await once(() => hasher.verify(stored, 'wrong password'))),
        async () => unknown.push(await once(() => hasher.verify(undefined, 'wrong password'))),
      ];
      if (i % 2 === 1) pair.reverse();
      for (const step of pair) await step();
    }
    const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;
    const k = median(known);
    const u = median(unknown);
    expect(await hasher.verify(undefined, 'anything')).toBe(false);
    // A skipped hash would be ~1000x faster; both paths do a full argon2 verify.
    expect(Math.max(k, u) / Math.min(k, u)).toBeLessThan(2);
  });

  it('flags hashes made with weaker parameters for rehash', async () => {
    const weak = await new Argon2PasswordHasher({ memoryCost: 4096, timeCost: 1, parallelism: 1 }).hash('pw');
    expect(hasher.needsRehash(weak)).toBe(true);
    expect(hasher.needsRehash(stored)).toBe(false);
  });

  it('rejects passwords over 128 characters when hashing', async () => {
    await expect(hasher.hash('x'.repeat(129))).rejects.toThrow(RangeError);
  });
});

describe('hashToken', () => {
  it('is deterministic 64-char hex SHA-256', () => {
    expect(hashToken('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(hashToken('abc')).toBe(hashToken('abc'));
    expect(hashToken('abd')).not.toBe(hashToken('abc'));
  });
});

describe('JwtService', () => {
  const config = testConfig();
  const service = jwtServiceFor(config);
  const familyId = '7b0b5f3e-6c1f-4d8a-9a2b-1f2e3d4c5b6a';

  it('issues a 15m HS256 access token with sub, email, role and type=access', () => {
    const { token, expiresAt } = service.issueAccessToken({ userId: 'u1', email: 'a@b.co', role: 'ADMIN' });
    const header = JSON.parse(Buffer.from(token.split('.')[0] ?? '', 'base64url').toString());
    const payload = jwt.decode(token) as jwt.JwtPayload;

    expect(header.alg).toBe('HS256');
    expect(payload).toMatchObject({ sub: 'u1', email: 'a@b.co', role: 'ADMIN', type: 'access' });
    expect((payload.exp ?? 0) - (payload.iat ?? 0)).toBe(15 * 60);
    expect(expiresAt.getTime()).toBe((payload.exp ?? 0) * 1000);
    expect(service.verifyAccessToken(token)).toEqual({ userId: 'u1', email: 'a@b.co', role: 'ADMIN' });
  });

  it('issues a 7d refresh token with sub, familyId, unique jti and type=refresh', () => {
    const a = service.issueRefreshToken({ userId: 'u1', familyId });
    const b = service.issueRefreshToken({ userId: 'u1', familyId });
    const payload = jwt.decode(a.token) as jwt.JwtPayload;

    expect(payload).toMatchObject({ sub: 'u1', familyId, jti: a.jti, type: 'refresh' });
    expect((payload.exp ?? 0) - (payload.iat ?? 0)).toBe(7 * 24 * 3600);
    expect(a.jti).not.toBe(b.jti);
    expect(hashToken(a.token)).not.toBe(hashToken(b.token));
    expect(service.verifyRefreshToken(a.token)).toEqual({ userId: 'u1', familyId, jti: a.jti });
  });

  it('never accepts a refresh token as an access token, or vice versa', () => {
    const refresh = service.issueRefreshToken({ userId: 'u1', familyId }).token;
    const access = service.issueAccessToken({ userId: 'u1', email: 'a@b.co', role: 'VIEWER' }).token;
    expect(() => service.verifyAccessToken(refresh)).toThrow(UnauthorizedError);
    expect(() => service.verifyRefreshToken(access)).toThrow(UnauthorizedError);
  });

  it.each([
    ['alg none', () => jwt.sign({ type: 'access', role: 'ADMIN', email: 'x@y.z' }, '', { algorithm: 'none', subject: 'u' })],
    [
      'HS512 with the right secret',
      () =>
        jwt.sign({ type: 'access', role: 'ADMIN', email: 'x@y.z' }, config.jwt.accessSecret, {
          algorithm: 'HS512',
          subject: 'u',
          issuer: config.jwt.issuer,
          audience: config.jwt.audience,
        }),
    ],
    [
      'signed with another secret',
      () =>
        jwt.sign({ type: 'access', role: 'ADMIN', email: 'x@y.z' }, 'x'.repeat(40), {
          algorithm: 'HS256',
          subject: 'u',
          issuer: config.jwt.issuer,
          audience: config.jwt.audience,
        }),
    ],
  ])('rejects a forged access token (%s)', (_label, forge) => {
    expect(() => service.verifyAccessToken(forge())).toThrow(UnauthorizedError);
  });

  it('rejects a tampered payload and reports expiry distinctly', () => {
    const { token } = service.issueAccessToken({ userId: 'u1', email: 'a@b.co', role: 'VIEWER' });
    const [h, , s] = token.split('.');
    const forged = Buffer.from(JSON.stringify({ sub: 'u1', role: 'ADMIN', type: 'access', email: 'a@b.co' })).toString(
      'base64url',
    );
    expect(() => service.verifyAccessToken(`${h}.${forged}.${s}`)).toThrow('Invalid access token');

    const expired = new JwtService({ ...optionsOf(config), accessExpiresIn: '1s' });
    const old = expired.issueAccessToken({ userId: 'u1', email: 'a@b.co', role: 'VIEWER' }).token;
    jest.useFakeTimers({ now: Date.now() + 60_000 });
    try {
      expect(() => expired.verifyAccessToken(old)).toThrow('Access token expired');
    } finally {
      jest.useRealTimers();
    }
  });
});

function optionsOf(config: ReturnType<typeof testConfig>) {
  return {
    accessSecret: config.jwt.accessSecret,
    refreshSecret: config.jwt.refreshSecret,
    accessExpiresIn: config.jwt.accessExpiresIn,
    refreshExpiresIn: config.jwt.refreshExpiresIn,
    issuer: config.jwt.issuer,
    audience: config.jwt.audience,
  };
}
