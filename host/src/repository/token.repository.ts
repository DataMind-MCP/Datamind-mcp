import type { RefreshTokenRecord } from '../domain/entities/refreshToken.js';
import type { ITokenRepository, SaveTokenInput } from '../domain/interfaces/ITokenRepository.js';
import type { RefreshToken as PrismaRefreshToken } from './generated/prisma/client.js';
import type { PrismaClient } from './prisma.service.js';

const DAY_MS = 86_400_000;

const toDomain = (row: PrismaRefreshToken): RefreshTokenRecord => ({
  id: row.id,
  tokenHash: row.tokenHash,
  userId: row.userId,
  familyId: row.familyId,
  isRevoked: row.isRevoked,
  revokedAt: row.revokedAt,
  replacedById: row.replacedById,
  expiresAt: row.expiresAt,
  createdAt: row.createdAt,
});

export class PrismaTokenRepository implements ITokenRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async saveToken(input: SaveTokenInput): Promise<RefreshTokenRecord> {
    return toDomain(await this.prisma.refreshToken.create({ data: { ...input } }));
  }

  async findByHash(tokenHash: string): Promise<RefreshTokenRecord | undefined> {
    const row = await this.prisma.refreshToken.findUnique({ where: { tokenHash } });
    return row ? toDomain(row) : undefined;
  }

  async findById(id: string): Promise<RefreshTokenRecord | undefined> {
    const row = await this.prisma.refreshToken.findUnique({ where: { id } });
    return row ? toDomain(row) : undefined;
  }

  /**
   * UPDATE ... WHERE id = $1 AND is_revoked = false
   * Postgres row locking guarantees only one concurrent UPDATE matches.
   */
  async revokeToken(id: string, options: { replacedById?: string; at?: Date } = {}): Promise<boolean> {
    const { count } = await this.prisma.refreshToken.updateMany({
      where: { id, isRevoked: false },
      data: {
        isRevoked: true,
        revokedAt: options.at ?? new Date(),
        ...(options.replacedById ? { replacedById: options.replacedById } : {}),
      },
    });
    return count === 1;
  }

  async revokeFamily(familyId: string, at: Date = new Date()): Promise<number> {
    const { count } = await this.prisma.refreshToken.updateMany({
      where: { familyId, isRevoked: false },
      data: { isRevoked: true, revokedAt: at },
    });
    return count;
  }

  async revokeAllUserTokens(userId: string, at: Date = new Date()): Promise<number> {
    const { count } = await this.prisma.refreshToken.updateMany({
      where: { userId, isRevoked: false },
      data: { isRevoked: true, revokedAt: at },
    });
    return count;
  }

  /**
   * DELETE FROM refresh_tokens WHERE expires_at < $cutoff
   * (cutoff = now - olderThanDays). Uses refresh_tokens_expires_at_idx.
   */
  async deleteExpiredAndRevokedTokens(olderThanDays = 30, now: Date = new Date()): Promise<number> {
    if (!Number.isInteger(olderThanDays) || olderThanDays < 0) {
      throw new RangeError('olderThanDays must be a non-negative integer');
    }
    const cutoff = new Date(now.getTime() - olderThanDays * DAY_MS);
    const { count } = await this.prisma.refreshToken.deleteMany({ where: { expiresAt: { lt: cutoff } } });
    return count;
  }
}
