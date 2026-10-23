import { createHash } from 'node:crypto';

/**
 * Deterministic SHA-256 (hex, 64 chars) of a refresh token, used as the
 * database lookup key. A database leak therefore exposes no usable tokens.
 *
 * A plain hash (no salt, no slow KDF) is correct here: refresh tokens are
 * long random signed strings, not low-entropy passwords, so brute force is
 * infeasible, and the hash must be deterministic to be looked up by index.
 */
export function hashToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}
