/**
 * Refresh Token Rotation (RTR) with a 5-second concurrency grace window and
 * family-wide reuse detection.
 *
 *   T1 (presented) --rotate--> T2 --rotate--> T3 ...   (one familyId per login)
 *
 * 1. Normal rotation: T1 is active. An atomic compare-and-set revokes it and
 *    links it to its successor; exactly one concurrent request can win.
 * 2. Grace window: T1 was rotated less than 5s ago and its successor is still
 *    active. This is the React app firing parallel refreshes (two tabs, a
 *    retry, StrictMode). We return a fresh ACCESS token only and leave the
 *    refresh cookie alone, so no second valid refresh token ever exists.
 * 3. Reuse attack: T1 was revoked more than 5s ago, yet someone presents it.
 *    Either the user or an attacker holds a stolen copy, and we cannot tell
 *    which, so the whole family is revoked and every holder must log in again.
 */
import { randomUUID } from 'node:crypto';
import type { RefreshTokenRecord } from '../../domain/entities/refreshToken.js';
import { toPublicUser, type User } from '../../domain/entities/user.js';
import { TOKEN_REUSE_MESSAGE, TokenReuseDetectedError, UnauthorizedError } from '../../domain/errors/AppError.js';
import type { ITokenRepository } from '../../domain/interfaces/ITokenRepository.js';
import type { IUserRepository } from '../../domain/interfaces/IUserRepository.js';
import type { LoggerPort } from '../ports/logger.port.js';
import type { TokenService } from '../ports/security.port.js';
import { systemClock, type AuthClock, type AuthSession } from './auth.types.js';

export const REFRESH_GRACE_WINDOW_MS = 5_000;
export { TOKEN_REUSE_MESSAGE };
const INVALID = 'Invalid refresh token';

export interface RefreshDeps {
  readonly users: IUserRepository;
  readonly tokens: ITokenRepository;
  readonly tokenService: TokenService;
  readonly hashToken: (token: string) => string;
  readonly timingSafeCompare: (a: string, b: string) => boolean;
  readonly logger: LoggerPort;
  readonly clock?: AuthClock;
  readonly graceWindowMs?: number;
}

export class RefreshTokenUseCase {
  private readonly clock: AuthClock;
  private readonly graceMs: number;

  constructor(private readonly deps: RefreshDeps) {
    this.clock = deps.clock ?? systemClock;
    this.graceMs = deps.graceWindowMs ?? REFRESH_GRACE_WINDOW_MS;
  }

  async execute(presentedToken: string | undefined): Promise<AuthSession> {
    if (!presentedToken) throw new UnauthorizedError('Refresh token missing');
    const { tokens, tokenService, hashToken, timingSafeCompare } = this.deps;

    // Cheap rejection of forged / expired tokens before touching the database.
    const claims = tokenService.verifyRefreshToken(presentedToken);
    const tokenHash = hashToken(presentedToken);
    const record = await tokens.findByHash(tokenHash);

    // The indexed lookup already matched; the constant-time re-check plus the
    // claim cross-checks guard against a mismatched or tampered row.
    if (
      !record ||
      !timingSafeCompare(record.tokenHash, tokenHash) ||
      record.userId !== claims.userId ||
      record.familyId !== claims.familyId
    ) {
      throw new UnauthorizedError(INVALID);
    }

    const now = this.clock.now();
    if (record.expiresAt.getTime() <= now.getTime()) throw new UnauthorizedError('Refresh token expired');

    const user = await this.loadActiveUser(record);

    if (record.isRevoked) return this.handleRevoked(record, user, now);

    // ---- Normal rotation ----
    const successorId = randomUUID();
    const won = await tokens.revokeToken(record.id, { replacedById: successorId, at: now });
    if (!won) {
      // Another request rotated this token between our read and our write.
      const latest = await tokens.findById(record.id);
      if (!latest) throw new UnauthorizedError(INVALID);
      return this.handleRevoked(latest, user, now);
    }

    const refresh = tokenService.issueRefreshToken({ userId: user.id, familyId: record.familyId });
    await tokens.saveToken({
      id: successorId,
      tokenHash: hashToken(refresh.token),
      userId: user.id,
      familyId: record.familyId,
      expiresAt: refresh.expiresAt,
    });
    // P6-07: an admin may have deactivated the user while this rotation ran
    // (after loadActiveUser, before saveToken). Re-read after the write, so the
    // new token never outlives the deactivation's revokeAllUserTokens.
    await this.loadActiveUser(record);
    return this.session(user, { token: refresh.token, expiresAt: refresh.expiresAt });
  }

  private async handleRevoked(record: RefreshTokenRecord, user: User, now: Date): Promise<AuthSession> {
    const { tokens, logger } = this.deps;
    const revokedAgoMs = record.revokedAt ? now.getTime() - record.revokedAt.getTime() : Number.POSITIVE_INFINITY;

    if (revokedAgoMs <= this.graceMs) {
      // Revoked by logout / family revocation (no successor): the session is over.
      if (!record.replacedById) throw new UnauthorizedError('Session has ended');
      // Rotated moments ago: valid only if the rotation chain is still alive.
      if (await this.chainIsAlive(record.replacedById, now)) {
        logger.info(
          { event: 'refresh_grace_hit', userId: user.id, familyId: record.familyId, revokedAgoMs },
          'concurrent refresh served from grace window',
        );
        return this.session(user, undefined);
      }
      throw new UnauthorizedError('Session has ended');
    }

    // ---- Reuse attack ----
    const revoked = await tokens.revokeFamily(record.familyId, now);
    logger.error(
      {
        event: 'refresh_token_reuse_detected',
        severity: 'security',
        userId: user.id,
        familyId: record.familyId,
        tokenId: record.id,
        revokedAgoMs,
        familyTokensRevoked: revoked,
      },
      'refresh token reuse detected; token family revoked',
    );
    throw new TokenReuseDetectedError({ familyId: record.familyId, familyTokensRevoked: revoked });
  }

  /**
   * Follow replacedById links from the successor. The chain is alive when it
   * ends in an active, unexpired token, or in a successor that is not saved
   * yet (the winning request revokes first and inserts second). It is dead
   * when a link was revoked without a successor (logout / family revocation).
   */
  private async chainIsAlive(successorId: string, now: Date): Promise<boolean> {
    let nextId: string | null = successorId;
    for (let depth = 0; nextId && depth < 10; depth += 1) {
      const token: RefreshTokenRecord | undefined = await this.deps.tokens.findById(nextId);
      if (!token) return depth === 0; // only the immediate successor may still be in flight
      if (!token.isRevoked) return token.expiresAt.getTime() > now.getTime();
      nextId = token.replacedById;
    }
    return false;
  }

  /** Deactivated or deleted users lose every session immediately. */
  private async loadActiveUser(record: RefreshTokenRecord): Promise<User> {
    const user = await this.deps.users.findById(record.userId);
    if (!user || !user.isActive) {
      await this.deps.tokens.revokeAllUserTokens(record.userId, this.clock.now());
      throw new UnauthorizedError('Account is not active');
    }
    return user;
  }

  /** The role comes from the database, so promotions/demotions apply on the next refresh. */
  private session(user: User, refreshToken: AuthSession['refreshToken']): AuthSession {
    const access = this.deps.tokenService.issueAccessToken({ userId: user.id, email: user.email, role: user.role });
    return {
      user: toPublicUser(user),
      accessToken: access.token,
      accessTokenExpiresAt: access.expiresAt,
      ...(refreshToken ? { refreshToken } : {}),
    };
  }
}
