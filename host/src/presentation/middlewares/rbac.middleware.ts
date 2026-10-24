/**
 * Gatekeeper 1 of 2 (presentation layer) for RBAC.
 *
 * Rejects a request before any work is done when the caller's role cannot
 * use what it asks for. Gatekeeper 2 is the use case itself
 * (AnalyticsQueryService -> assertCanInvokeTool), so a route that forgets
 * this middleware is still protected, and the planned agent loop re-checks
 * every individual tool call the LLM makes.
 */
import type { RequestHandler, Response } from 'express';
import { ForbiddenRoleError, UnauthorizedError } from '../../domain/errors/AppError.js';
import { canRoleExecuteTool, type Role } from '../../domain/policies/rbac.policy.js';

const principalOf = (res: Response) => {
  const principal = res.locals.principal;
  if (!principal) throw new UnauthorizedError();
  return principal;
};

/** Allow only the listed roles. Must run after authenticate. */
export const requireRole =
  (...roles: readonly Role[]): RequestHandler =>
  (_req, res, next) => {
    try {
      const { role } = principalOf(res);
      if (!roles.includes(role)) throw new ForbiddenRoleError(`Role ${role} cannot access this resource`);
      next();
    } catch (error) {
      next(error);
    }
  };

/**
 * Check every tool the request asks for against the role matrix.
 * `toolsOf` reads from res.locals.validated, so it must run after validateRequest.
 */
export const requireToolAccess =
  (toolsOf: (res: Response) => readonly string[] | undefined): RequestHandler =>
  (_req, res, next) => {
    try {
      const { role } = principalOf(res);
      const denied = (toolsOf(res) ?? []).filter((tool) => !canRoleExecuteTool(role, tool));
      if (denied.length > 0) {
        throw new ForbiddenRoleError(`Role ${role} is not allowed to use: ${denied.join(', ')}`);
      }
      next();
    } catch (error) {
      next(error);
    }
  };
