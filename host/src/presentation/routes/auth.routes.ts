import { Router, type RequestHandler } from 'express';
import { NotImplementedError } from '../../domain/errors/AppError.js';
import { validateRequest } from '../validators/validateRequest.js';
import { loginSchemas, refreshSchemas } from '../validators/schemas/auth.schema.js';

/**
 * Auth surface. The IP limiter, validation and envelope are production-ready
 * now; credential checking (argon2 + user repository + token issuance) is the
 * next phase, so the handlers return 501 instead of faking a login.
 */
export function authRoutes(deps: { readonly ipLimiter: RequestHandler }): Router {
  const router = Router();
  const pending: RequestHandler = (_req, _res, next) => {
    next(new NotImplementedError('Authentication is not enabled yet'));
  };

  // The limiter runs before validation, so malformed brute-force attempts still consume budget.
  router.post('/login', deps.ipLimiter, validateRequest(loginSchemas), pending);
  router.post('/refresh', deps.ipLimiter, validateRequest(refreshSchemas), pending);
  return router;
}
