import type { User } from '../domain/entities/user.js';
import {
  MAX_USER_PAGE_SIZE,
  type CreateUserInput,
  type GuardedUserUpdate,
  type IUserRepository,
  type UserListQuery,
  type UserPage,
} from '../domain/interfaces/IUserRepository.js';
import type { Role } from '../domain/policies/rbac.policy.js';
import type { User as PrismaUser } from './generated/prisma/client.js';
import type { PrismaClient } from './prisma.service.js';

const toDomain = (row: PrismaUser): User => ({
  id: row.id,
  email: row.email,
  passwordHash: row.passwordHash,
  role: row.role,
  isActive: row.isActive,
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
});

/** Prisma error code for "record to update not found". */
const isNotFound = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2025';

export class PrismaUserRepository implements IUserRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async findById(id: string): Promise<User | undefined> {
    const row = await this.prisma.user.findUnique({ where: { id } });
    return row ? toDomain(row) : undefined;
  }

  async findByEmail(email: string): Promise<User | undefined> {
    const row = await this.prisma.user.findUnique({ where: { email } });
    return row ? toDomain(row) : undefined;
  }

  async create(input: CreateUserInput): Promise<User> {
    const row = await this.prisma.user.create({
      data: { email: input.email, passwordHash: input.passwordHash, ...(input.role ? { role: input.role } : {}) },
    });
    return toDomain(row);
  }

  async updateStatus(id: string, isActive: boolean): Promise<User | undefined> {
    try {
      return toDomain(await this.prisma.user.update({ where: { id }, data: { isActive } }));
    } catch (error) {
      if (isNotFound(error)) return undefined;
      throw error;
    }
  }

  async updatePasswordHash(id: string, passwordHash: string): Promise<void> {
    await this.prisma.user.updateMany({ where: { id }, data: { passwordHash } });
  }

  async list(query: UserListQuery): Promise<UserPage> {
    const limit = Math.min(Math.max(1, Math.trunc(query.limit)), MAX_USER_PAGE_SIZE);
    const filter = {
      ...(query.status === 'all' ? {} : { isActive: query.status === 'active' }),
      ...(query.role ? { role: query.role } : {}),
    };
    const anchor = query.cursor
      ? await this.prisma.user.findUnique({ where: { id: query.cursor }, select: { id: true, createdAt: true } })
      : null;
    const rows = await this.prisma.user.findMany({
      where: {
        ...filter,
        ...(anchor
          ? { OR: [{ createdAt: { gt: anchor.createdAt } }, { createdAt: anchor.createdAt, id: { gt: anchor.id } }] }
          : {}),
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: limit + 1,
    });
    const items = rows.slice(0, limit).map(toDomain);
    const last = items.at(-1);
    return rows.length > limit && last ? { items, nextCursor: last.id } : { items };
  }

  updateRoleGuarded(id: string, role: Role): Promise<GuardedUserUpdate> {
    return this.guarded(id, (user) => (user.role === role ? null : { role }), (user) => user.role === 'ADMIN' && role !== 'ADMIN');
  }

  updateStatusGuarded(id: string, isActive: boolean): Promise<GuardedUserUpdate> {
    return this.guarded(id, (user) => (user.isActive === isActive ? null : { isActive }), (user) => user.role === 'ADMIN' && !isActive);
  }

  /**
   * One transaction: lock every active ADMIN row, then the target row (always in
   * this order, so concurrent changes queue instead of deadlocking), re-check,
   * write. Under READ COMMITTED a waiting transaction re-evaluates the locked
   * rows, so it sees the other change and refuses to remove the last admin.
   */
  private guarded(
    id: string,
    change: (user: PrismaUser) => { role?: Role; isActive?: boolean } | null,
    removesAdmin: (user: PrismaUser) => boolean,
  ): Promise<GuardedUserUpdate> {
    return this.prisma.$transaction(async (tx) => {
      const admins = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM users WHERE role = 'ADMIN' AND is_active = true FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM users WHERE id = ${id}::uuid FOR UPDATE`;
      const target = await tx.user.findUnique({ where: { id } });
      if (!target) return { outcome: 'not_found' } as const;
      const data = change(target);
      if (!data) return { outcome: 'unchanged', user: toDomain(target) } as const;
      const isActiveAdmin = admins.some((admin) => admin.id === target.id);
      if (isActiveAdmin && removesAdmin(target) && admins.length <= 1) return { outcome: 'last_admin' } as const;
      return { outcome: 'updated', user: toDomain(await tx.user.update({ where: { id }, data })) } as const;
    });
  }
}
