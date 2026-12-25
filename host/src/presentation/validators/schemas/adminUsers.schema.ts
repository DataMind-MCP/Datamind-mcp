import { z } from 'zod';
import { MAX_USER_PAGE_SIZE } from '../../../domain/interfaces/IUserRepository.js';
import { ROLES } from '../../../domain/policies/rbac.policy.js';
import { queryInt } from '../validateRequest.js';

const role = z.enum(ROLES);
const userParams = z.strictObject({ userId: z.uuid() });

export const listUsersSchemas = {
  query: z.strictObject({
    status: z.enum(['active', 'inactive', 'all']).optional(),
    role: role.optional(),
    limit: queryInt(1, MAX_USER_PAGE_SIZE).optional(),
    cursor: z.uuid().optional(),
  }),
};

export const createUserSchemas = {
  query: z.strictObject({}),
  body: z.strictObject({
    email: z.string().trim().toLowerCase().pipe(z.email().max(254)),
    // Not trimmed: whitespace can be part of a password. Upper bound limits hashing cost.
    password: z.string().min(8).max(128),
    role,
  }),
};

export const setRoleSchemas = {
  params: userParams,
  query: z.strictObject({}),
  body: z.strictObject({ role }),
};

/** Deactivate and reactivate: empty body (`{}` or none). */
export const userActionSchemas = {
  params: userParams,
  query: z.strictObject({}),
  body: z.strictObject({}).optional(),
};
