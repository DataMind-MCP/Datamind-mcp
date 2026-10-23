export interface RefreshTokenRecord {
  readonly id: string;
  /** SHA-256 hex of the token. The plain token is never persisted. */
  readonly tokenHash: string;
  readonly userId: string;
  readonly familyId: string;
  readonly isRevoked: boolean;
  readonly revokedAt: Date | null;
  /** Set when the token was revoked by rotation (points at its successor). */
  readonly replacedById: string | null;
  readonly expiresAt: Date;
  readonly createdAt: Date;
}
