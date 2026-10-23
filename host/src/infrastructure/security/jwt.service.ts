/**
 * JWT issuing and verification.
 *
 * - Access tokens (15m) and refresh tokens (7d) use DIFFERENT secrets and a
 *   `type` claim, so neither can be used in place of the other.
 * - The algorithm is pinned to HS256 on both sign and verify, which blocks
 *   `alg: none` and algorithm-confusion attacks.
 * - Signature comparison happens inside jsonwebtoken (jws/jwa), which compares
 *   HMACs in constant time; re-implementing that here would add risk, not safety.
 */
import { randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import type {
  AccessTokenClaims,
  IssuedToken,
  RefreshTokenClaims,
  TokenService,
} from '../../application/ports/security.port.js';
import type { AccessTokenVerifier } from '../../application/ports/auth.port.js';
import type { Principal } from '../../domain/entities/principal.js';
import { UnauthorizedError } from '../../domain/errors/AppError.js';
import { isRole } from '../../domain/policies/rbac.policy.js';

const ALGORITHM = 'HS256' as const;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface JwtServiceOptions {
  readonly accessSecret: string;
  readonly refreshSecret: string;
  /** e.g. "15m" (validated by env.ts). */
  readonly accessExpiresIn: string;
  readonly refreshExpiresIn: string;
  readonly issuer: string;
  readonly audience: string;
}

type ExpiresIn = NonNullable<jwt.SignOptions['expiresIn']>;

export class JwtService implements TokenService, AccessTokenVerifier {
  constructor(private readonly options: JwtServiceOptions) {}

  issueAccessToken(claims: AccessTokenClaims): IssuedToken {
    return this.sign(
      { email: claims.email, role: claims.role, type: 'access' },
      claims.userId,
      this.options.accessSecret,
      this.options.accessExpiresIn,
      randomUUID(),
    );
  }

  issueRefreshToken(claims: Omit<RefreshTokenClaims, 'jti'>): IssuedToken & { readonly jti: string } {
    const jti = randomUUID();
    const issued = this.sign(
      { familyId: claims.familyId, type: 'refresh' },
      claims.userId,
      this.options.refreshSecret,
      this.options.refreshExpiresIn,
      jti,
    );
    return { ...issued, jti };
  }

  verifyAccessToken(token: string): Principal & { readonly email: string } {
    const payload = this.decode(token, this.options.accessSecret, 'Invalid access token', 'Access token expired');
    const role: unknown = payload['role'];
    const email: unknown = payload['email'];
    if (payload['type'] !== 'access' || !isRole(role) || typeof email !== 'string') {
      throw new UnauthorizedError('Invalid access token');
    }
    return { userId: payload.sub, role, email };
  }

  /** AccessTokenVerifier (used by authenticate.middleware). */
  verify(token: string): Principal {
    const { userId, role } = this.verifyAccessToken(token);
    return { userId, role };
  }

  verifyRefreshToken(token: string): RefreshTokenClaims {
    const payload = this.decode(token, this.options.refreshSecret, 'Invalid refresh token', 'Refresh token expired');
    const familyId: unknown = payload['familyId'];
    if (
      payload['type'] !== 'refresh' ||
      typeof familyId !== 'string' ||
      !UUID_RE.test(familyId) ||
      typeof payload.jti !== 'string'
    ) {
      throw new UnauthorizedError('Invalid refresh token');
    }
    return { userId: payload.sub, familyId, jti: payload.jti };
  }

  private sign(
    payload: Record<string, unknown>,
    subject: string,
    secret: string,
    expiresIn: string,
    jwtid: string,
  ): IssuedToken {
    const token = jwt.sign(payload, secret, {
      algorithm: ALGORITHM,
      subject,
      issuer: this.options.issuer,
      audience: this.options.audience,
      expiresIn: expiresIn as ExpiresIn,
      jwtid,
    });
    const decoded = jwt.decode(token);
    if (decoded === null || typeof decoded === 'string' || typeof decoded.exp !== 'number') {
      throw new Error('Failed to read expiry of issued token');
    }
    return { token, expiresAt: new Date(decoded.exp * 1000) };
  }

  private decode(
    token: string,
    secret: string,
    invalidMessage: string,
    expiredMessage: string,
  ): jwt.JwtPayload & { sub: string } {
    let payload: string | jwt.JwtPayload;
    try {
      payload = jwt.verify(token, secret, {
        algorithms: [ALGORITHM],
        issuer: this.options.issuer,
        audience: this.options.audience,
        clockTolerance: 5,
      });
    } catch (error) {
      if (error instanceof jwt.TokenExpiredError) throw new UnauthorizedError(expiredMessage);
      throw new UnauthorizedError(invalidMessage);
    }
    if (typeof payload === 'string' || typeof payload.sub !== 'string' || payload.sub.length === 0) {
      throw new UnauthorizedError(invalidMessage);
    }
    return payload as jwt.JwtPayload & { sub: string };
  }
}
