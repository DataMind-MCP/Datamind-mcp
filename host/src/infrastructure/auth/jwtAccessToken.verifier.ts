import jwt from 'jsonwebtoken';
import type { AccessTokenVerifier } from '../../application/ports/auth.port.js';
import type { Principal } from '../../domain/entities/principal.js';
import { UnauthorizedError } from '../../domain/errors/AppError.js';
import { isRole } from '../../domain/policies/rbac.policy.js';

export interface JwtVerifierOptions {
  readonly secret: string;
  readonly issuer: string;
  readonly audience: string;
}

/**
 * Stateless access-token verification: any instance can verify any token,
 * so no sticky sessions are needed behind the load balancer.
 */
export class JwtAccessTokenVerifier implements AccessTokenVerifier {
  constructor(private readonly options: JwtVerifierOptions) {}

  verify(token: string): Principal {
    let payload: string | jwt.JwtPayload;
    try {
      payload = jwt.verify(token, this.options.secret, {
        // Pin the algorithm: blocks "alg: none" and RS/HS confusion attacks.
        algorithms: ['HS256'],
        issuer: this.options.issuer,
        audience: this.options.audience,
        clockTolerance: 5,
      });
    } catch (error) {
      if (error instanceof jwt.TokenExpiredError) throw new UnauthorizedError('Access token expired');
      throw new UnauthorizedError('Invalid access token');
    }

    if (typeof payload === 'string' || typeof payload.sub !== 'string' || payload.sub.length === 0) {
      throw new UnauthorizedError('Invalid access token');
    }
    const role: unknown = payload['role'];
    if (!isRole(role)) throw new UnauthorizedError('Invalid access token');
    if (payload['typ'] !== 'access') throw new UnauthorizedError('Invalid access token');

    return { userId: payload.sub, role };
  }
}
