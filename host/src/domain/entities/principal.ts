import type { Role } from '../policies/rbac.policy.js';

/** The authenticated caller, derived from a verified access token. */
export interface Principal {
  readonly userId: string;
  readonly role: Role;
}
