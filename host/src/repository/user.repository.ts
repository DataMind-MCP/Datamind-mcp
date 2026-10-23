import type { User } from '../domain/entities/user.js';
import type { CreateUserInput, IUserRepository } from '../domain/interfaces/IUserRepository.js';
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
}
