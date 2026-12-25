import type { User } from '../entities/user.js';
import type { Role } from '../policies/rbac.policy.js';

export interface CreateUserInput {
  /** Must already be normalised (trimmed, lowercased). */
  readonly email: string;
  readonly passwordHash: string;
  readonly role?: Role;
}

export type UserStatusFilter = 'active' | 'inactive' | 'all';
export const MAX_USER_PAGE_SIZE = 100;

export interface UserListQuery {
  readonly status: UserStatusFilter;
  readonly role?: Role;
  readonly limit: number;
  /** Id of the last user of the previous page. */
  readonly cursor?: string;
}

export interface UserPage {
  /** Oldest first (createdAt, then id). */
  readonly items: readonly User[];
  readonly nextCursor?: string;
}

/**
 * Result of a guarded role or status change (P6-07). `last_admin`: the change
 * would leave no active ADMIN, so nothing was written. The check and the write
 * are one atomic step, so two admins demoting each other at once cannot both win.
 */
export type GuardedUserUpdate =
  | { readonly outcome: 'updated' | 'unchanged'; readonly user: User }
  | { readonly outcome: 'not_found' }
  | { readonly outcome: 'last_admin' };

export interface IUserRepository {
  findById(id: string): Promise<User | undefined>;
  /** Exact match on the normalised email. */
  findByEmail(email: string): Promise<User | undefined>;
  create(input: CreateUserInput): Promise<User>;
  /** Activate / deactivate. Returns undefined when the user does not exist. */
  updateStatus(id: string, isActive: boolean): Promise<User | undefined>;
  /** Replace the stored hash (used for transparent rehash on login). */
  updatePasswordHash(id: string, passwordHash: string): Promise<void>;
  /** Users for the admin list, keyset-paginated (P6-07). */
  list(query: UserListQuery): Promise<UserPage>;
  /** Change the role unless that removes the last active ADMIN. */
  updateRoleGuarded(id: string, role: Role): Promise<GuardedUserUpdate>;
  /** Activate or deactivate unless that removes the last active ADMIN. */
  updateStatusGuarded(id: string, isActive: boolean): Promise<GuardedUserUpdate>;
}
