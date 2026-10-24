/**
 * In-memory repositories with the same semantics as the Prisma ones,
 * including the atomic compare-and-set in revokeToken (JS is single-threaded,
 * so a synchronous check-and-write is atomic).
 */
import { randomUUID } from 'node:crypto';
import type { RefreshTokenRecord } from '../../src/domain/entities/refreshToken.js';
import type { User } from '../../src/domain/entities/user.js';
import type { ITokenRepository, SaveTokenInput } from '../../src/domain/interfaces/ITokenRepository.js';
import type { CreateUserInput, IUserRepository } from '../../src/domain/interfaces/IUserRepository.js';

/** Yield to the event loop so concurrent use-case calls genuinely interleave. */
const tick = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

export class InMemoryUserRepository implements IUserRepository {
  readonly users = new Map<string, User>();

  async findById(id: string): Promise<User | undefined> {
    await tick();
    return this.users.get(id);
  }

  async findByEmail(email: string): Promise<User | undefined> {
    await tick();
    return [...this.users.values()].find((user) => user.email === email);
  }

  async create(input: CreateUserInput): Promise<User> {
    await tick();
    if (await this.findByEmail(input.email)) throw new Error('unique constraint: email');
    const now = new Date();
    const user: User = {
      id: randomUUID(),
      email: input.email,
      passwordHash: input.passwordHash,
      role: input.role ?? 'VIEWER',
      isActive: true,
      createdAt: now,
      updatedAt: now,
    };
    this.users.set(user.id, user);
    return user;
  }

  async updateStatus(id: string, isActive: boolean): Promise<User | undefined> {
    await tick();
    const user = this.users.get(id);
    if (!user) return undefined;
    const updated = { ...user, isActive, updatedAt: new Date() };
    this.users.set(id, updated);
    return updated;
  }

  async updatePasswordHash(id: string, passwordHash: string): Promise<void> {
    const user = this.users.get(id);
    if (user) this.users.set(id, { ...user, passwordHash });
  }
}

export class InMemoryTokenRepository implements ITokenRepository {
  readonly tokens = new Map<string, RefreshTokenRecord>();

  async saveToken(input: SaveTokenInput): Promise<RefreshTokenRecord> {
    await tick();
    if ([...this.tokens.values()].some((t) => t.tokenHash === input.tokenHash)) {
      throw new Error('unique constraint: token_hash');
    }
    const record: RefreshTokenRecord = {
      ...input,
      isRevoked: false,
      revokedAt: null,
      replacedById: null,
      createdAt: new Date(),
    };
    this.tokens.set(record.id, record);
    return record;
  }

  async findByHash(tokenHash: string): Promise<RefreshTokenRecord | undefined> {
    await tick();
    return [...this.tokens.values()].find((t) => t.tokenHash === tokenHash);
  }

  async findById(id: string): Promise<RefreshTokenRecord | undefined> {
    await tick();
    return this.tokens.get(id);
  }

  async revokeToken(id: string, options: { replacedById?: string; at?: Date } = {}): Promise<boolean> {
    await tick();
    const token = this.tokens.get(id);
    if (!token || token.isRevoked) return false;
    this.tokens.set(id, {
      ...token,
      isRevoked: true,
      revokedAt: options.at ?? new Date(),
      replacedById: options.replacedById ?? token.replacedById,
    });
    return true;
  }

  async revokeFamily(familyId: string, at: Date = new Date()): Promise<number> {
    await tick();
    return this.revokeWhere((t) => t.familyId === familyId, at);
  }

  async revokeAllUserTokens(userId: string, at: Date = new Date()): Promise<number> {
    await tick();
    return this.revokeWhere((t) => t.userId === userId, at);
  }

  async deleteExpiredAndRevokedTokens(olderThanDays = 30, now: Date = new Date()): Promise<number> {
    await tick();
    const cutoff = now.getTime() - olderThanDays * 86_400_000;
    let count = 0;
    for (const [id, token] of this.tokens) {
      if (token.expiresAt.getTime() < cutoff) {
        this.tokens.delete(id);
        count += 1;
      }
    }
    return count;
  }

  active(): RefreshTokenRecord[] {
    return [...this.tokens.values()].filter((t) => !t.isRevoked);
  }

  private revokeWhere(match: (t: RefreshTokenRecord) => boolean, at: Date): number {
    let count = 0;
    for (const token of this.tokens.values()) {
      if (match(token) && !token.isRevoked) {
        this.tokens.set(token.id, { ...token, isRevoked: true, revokedAt: at });
        count += 1;
      }
    }
    return count;
  }
}
