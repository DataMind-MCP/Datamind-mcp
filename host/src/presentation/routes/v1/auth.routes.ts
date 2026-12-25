import { Router, type RequestHandler } from 'express';
import type { createAuthController } from '../../controllers/auth.controller.js';
import { validateRequest } from '../../validators/validateRequest.js';
import { loginSchemas, refreshSchemas } from '../../validators/schemas/auth.schema.js';

export interface AuthRoutesDeps {
  /** Login bucket (RATE_LIMIT_AUTH_*). */
  readonly ipLimiter: RequestHandler;
  /** Separate refresh bucket (RATE_LIMIT_REFRESH_*). */
  readonly refreshLimiter: RequestHandler;
  readonly authenticate: RequestHandler;
  readonly controller: ReturnType<typeof createAuthController>;
}

/**
 * The Tier-2 IP limiter runs before validation on credential endpoints, so
 * malformed brute-force attempts still consume budget.
 */
export function authRoutes({ ipLimiter, refreshLimiter, authenticate, controller }: AuthRoutesDeps): Router {
  const router = Router();
  router.post('/login', ipLimiter, validateRequest(loginSchemas), controller.login);
  router.post('/refresh', refreshLimiter, validateRequest(refreshSchemas), controller.refresh);
  router.post('/logout', validateRequest(refreshSchemas), controller.logout);
  router.get('/me', authenticate, validateRequest({}), controller.me);
  return router;
}
