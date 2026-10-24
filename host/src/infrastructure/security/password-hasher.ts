/**
 * Argon2id password hashing (OWASP Password Storage Cheat Sheet, first option:
 * m=64 MiB, t=3, p=4).
 *
 * Memory note: every concurrent hash allocates 64 MiB. Login is behind the
 * per-IP limiter (5 / 15 min) and the global limiter, which bounds how many
 * hashes an attacker can force at once.
 */
import { randomBytes } from 'node:crypto';
import { argon2id, hash, needsRehash, verify } from 'argon2';
import type { PasswordHasher } from '../../application/ports/security.port.js';

export interface Argon2Params {
  readonly memoryCost: number;
  readonly timeCost: number;
  readonly parallelism: number;
}

export const OWASP_ARGON2_PARAMS: Argon2Params = Object.freeze({ memoryCost: 65_536, timeCost: 3, parallelism: 4 });

/** Mirrors the password length bounds of the login schema. */
const MAX_PASSWORD_LENGTH = 128;

export class Argon2PasswordHasher implements PasswordHasher {
  /**
   * Hash of a random secret, made with the same parameters as real hashes,
   * so verifying against it costs exactly as much as a real verification.
   */
  private dummyHash: Promise<string> | undefined;

  constructor(private readonly params: Argon2Params = OWASP_ARGON2_PARAMS) {}

  async hash(password: string): Promise<string> {
    if (password.length === 0 || password.length > MAX_PASSWORD_LENGTH) {
      throw new RangeError(`Password length must be 1-${MAX_PASSWORD_LENGTH}`);
    }
    return hash(password, { type: argon2id, ...this.params });
  }

  async verify(storedHash: string | undefined, password: string): Promise<boolean> {
    // Oversized input: still burn one dummy verification, then reject.
    const candidate = password.length > MAX_PASSWORD_LENGTH ? '' : password;
    if (storedHash === undefined || candidate === '') {
      await this.verifySafely(await this.getDummyHash(), password.slice(0, MAX_PASSWORD_LENGTH));
      return false;
    }
    return this.verifySafely(storedHash, candidate);
  }

  needsRehash(storedHash: string): boolean {
    try {
      return needsRehash(storedHash, { ...this.params });
    } catch {
      return true;
    }
  }

  /** Warm the dummy hash at startup so the first unknown-user login is not faster. */
  async warmUp(): Promise<void> {
    await this.getDummyHash();
  }

  private getDummyHash(): Promise<string> {
    this.dummyHash ??= hash(randomBytes(32).toString('base64url'), { type: argon2id, ...this.params });
    return this.dummyHash;
  }

  /** A corrupt stored hash must deny access, never crash the request. */
  private async verifySafely(storedHash: string, password: string): Promise<boolean> {
    try {
      return await verify(storedHash, password);
    } catch {
      return false;
    }
  }
}
