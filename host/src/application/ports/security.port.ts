import type { Principal } from '../../domain/entities/principal.js';
import type { Role } from '../../domain/policies/rbac.policy.js';

export interface PasswordHasher {
  hash(password: string): Promise<string>;
  /**
   * Constant-time verification. Pass `undefined` when no user was found:
   * implementations must still do a full hash so the response time does not
   * reveal whether the account exists.
   */
  verify(storedHash: string | undefined, password: string): Promise<boolean>;
  /** true when the stored hash uses weaker parameters than the current policy. */
  needsRehash(storedHash: string): boolean;
}

export interface AccessTokenClaims {
  readonly userId: string;
  readonly email: string;
  readonly role: Role;
}

export interface RefreshTokenClaims {
  readonly userId: string;
  readonly familyId: string;
  /** Unique id; also makes every refresh token string (and its hash) unique. */
  readonly jti: string;
}

export interface IssuedToken {
  readonly token: string;
  readonly expiresAt: Date;
}

export interface TokenService {
  issueAccessToken(claims: AccessTokenClaims): IssuedToken;
  issueRefreshToken(claims: Omit<RefreshTokenClaims, 'jti'>): IssuedToken & { readonly jti: string };
  verifyAccessToken(token: string): Principal & { readonly email: string };
  /** Signature, expiry, issuer, audience and type check. Throws UnauthorizedError. */
  verifyRefreshToken(token: string): RefreshTokenClaims;
}
