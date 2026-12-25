/**
 * In-memory repositories with the same semantics as the Prisma ones,
 * including the atomic compare-and-set in revokeToken (JS is single-threaded,
 * so a synchronous check-and-write is atomic).
 */
import { randomUUID } from 'node:crypto';
import type { RefreshTokenRecord } from '../../src/domain/entities/refreshToken.js';
import type { User } from '../../src/domain/entities/user.js';
import type { ITokenRepository, SaveTokenInput } from '../../src/domain/interfaces/ITokenRepository.js';
import type {
  CreateUserInput,
  GuardedUserUpdate,
  IUserRepository,
  UserListQuery,
  UserPage,
} from '../../src/domain/interfaces/IUserRepository.js';
import type { Role } from '../../src/domain/policies/rbac.policy.js';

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

  async list(query: UserListQuery): Promise<UserPage> {
    await tick();
    const all = [...this.users.values()]
      .map((user, index) => ({ user, index }))
      .filter(({ user }) => query.status === 'all' || user.isActive === (query.status === 'active'))
      .filter(({ user }) => !query.role || user.role === query.role)
      .sort((a, b) => a.user.createdAt.getTime() - b.user.createdAt.getTime() || a.index - b.index)
      .map(({ user }) => user);
    const anchor = query.cursor ? all.findIndex((user) => user.id === query.cursor) : -1;
    const rest = anchor >= 0 ? all.slice(anchor + 1) : all;
    const items = rest.slice(0, query.limit);
    const last = items.at(-1);
    return rest.length > query.limit && last ? { items, nextCursor: last.id } : { items };
  }

  async updateRoleGuarded(id: string, role: Role): Promise<GuardedUserUpdate> {
    await tick();
    return this.guarded(id, (user) => (user.role === role ? null : { role }), (user) => user.role === 'ADMIN' && role !== 'ADMIN');
  }

  async updateStatusGuarded(id: string, isActive: boolean): Promise<GuardedUserUpdate> {
    await tick();
    return this.guarded(id, (user) => (user.isActive === isActive ? null : { isActive }), (user) => user.role === 'ADMIN' && !isActive);
  }

  /** Check and write with no await in between: atomic, like the Prisma transaction. */
  private guarded(
    id: string,
    change: (user: User) => Partial<Pick<User, 'role' | 'isActive'>> | null,
    removesAdmin: (user: User) => boolean,
  ): GuardedUserUpdate {
    const user = this.users.get(id);
    if (!user) return { outcome: 'not_found' };
    const data = change(user);
    if (!data) return { outcome: 'unchanged', user };
    const activeAdmins = [...this.users.values()].filter((u) => u.role === 'ADMIN' && u.isActive).length;
    if (user.isActive && removesAdmin(user) && activeAdmins <= 1) return { outcome: 'last_admin' };
    const updated = { ...user, ...data, updatedAt: new Date() };
    this.users.set(id, updated);
    return { outcome: 'updated', user: updated };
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
