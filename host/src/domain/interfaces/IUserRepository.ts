import type { User } from '../entities/user.js';
import type { Role } from '../policies/rbac.policy.js';

export interface CreateUserInput {
  /** Must already be normalised (trimmed, lowercased). */
  readonly email: string;
  readonly passwordHash: string;
  readonly role?: Role;
}

export interface IUserRepository {
  findById(id: string): Promise<User | undefined>;
  /** Exact match on the normalised email. */
  findByEmail(email: string): Promise<User | undefined>;
  create(input: CreateUserInput): Promise<User>;
  /** Activate / deactivate. Returns undefined when the user does not exist. */
  updateStatus(id: string, isActive: boolean): Promise<User | undefined>;
  /** Replace the stored hash (used for transparent rehash on login). */
  updatePasswordHash(id: string, passwordHash: string): Promise<void>;
}
