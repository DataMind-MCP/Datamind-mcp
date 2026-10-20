import type { Principal } from '../../domain/entities/principal.js';

export interface AccessTokenVerifier {
  /** Return the principal for a valid token or throw UnauthorizedError. */
  verify(token: string): Principal;
}
