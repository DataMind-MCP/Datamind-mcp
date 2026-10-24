import { Router, type RequestHandler } from 'express';
import type { AnalyticsQueryService } from '../../../application/services/analyticsQuery.service.js';
import { createAnalyticsQuery } from '../../controllers/analyticsQuery.controller.js';
import { requireToolAccess } from '../../middlewares/rbac.middleware.js';
import { getValidated, validateRequest } from '../../validators/validateRequest.js';
import { analyticsQuerySchemas } from '../../validators/schemas/analyticsQuery.schema.js';

/**
 * Order: authenticate -> per-user limiter -> syntactic validation ->
 * RBAC gatekeeper 1 (requested tools) -> controller, where the use case runs
 * semantic + security validation and RBAC gatekeeper 2.
 */
export function analyticsQueryRoutes(deps: {
  readonly authenticate: RequestHandler;
  readonly userLimiter: RequestHandler;
  readonly service: AnalyticsQueryService;
}): Router {
  const router = Router();
  // Mounted at /analytics -> POST {API_PREFIX}/analytics/query
  router.post(
    '/query',
    deps.authenticate,
    deps.userLimiter,
    validateRequest(analyticsQuerySchemas),
    requireToolAccess((res) => getValidated(res.locals, analyticsQuerySchemas).body.tools),
    createAnalyticsQuery(deps.service),
  );
  return router;
}
