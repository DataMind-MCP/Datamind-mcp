import { Router, type RequestHandler } from 'express';
import type { AnalyticsQueryService } from '../../application/services/analyticsQuery.service.js';
import { createAnalyticsQuery } from '../controllers/analyticsQuery.controller.js';
import { validateRequest } from '../validators/validateRequest.js';
import { analyticsQuerySchemas } from '../validators/schemas/analyticsQuery.schema.js';

/**
 * Order: authenticate -> per-user limiter -> syntactic validation -> controller
 * (semantic + security validation and RBAC run inside the use case).
 */
export function analyticsQueryRoutes(deps: {
  readonly authenticate: RequestHandler;
  readonly userLimiter: RequestHandler;
  readonly service: AnalyticsQueryService;
}): Router {
  const router = Router();
  router.post(
    '/',
    deps.authenticate,
    deps.userLimiter,
    validateRequest(analyticsQuerySchemas),
    createAnalyticsQuery(deps.service),
  );
  return router;
}
