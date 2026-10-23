import type { PublicUser } from '../../domain/entities/user.js';

export interface AuthSession {
  readonly user: PublicUser;
  readonly accessToken: string;
  readonly accessTokenExpiresAt: Date;
  /**
   * Present when a new refresh token was issued (login, normal rotation).
   * Absent in the concurrency grace path: the client keeps the cookie that
   * the winning request set, so no second valid refresh token is created.
   */
  readonly refreshToken?: { readonly token: string; readonly expiresAt: Date };
}

export interface AuthClock {
  now(): Date;
}

export const systemClock: AuthClock = { now: () => new Date() };

/** Lowercase + trim, matching the login schema. */
export const normalizeEmail = (email: string): string => email.trim().toLowerCase();
