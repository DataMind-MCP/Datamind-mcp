import type { Role } from '../policies/rbac.policy.js';

export interface User {
  readonly id: string;
  readonly email: string;
  readonly passwordHash: string;
  readonly role: Role;
  readonly isActive: boolean;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

/** Safe to return to clients: no hash, no internal flags. */
export interface PublicUser {
  readonly id: string;
  readonly email: string;
  readonly role: Role;
}

export const toPublicUser = (user: Pick<User, 'id' | 'email' | 'role'>): PublicUser => ({
  id: user.id,
  email: user.email,
  role: user.role,
});
