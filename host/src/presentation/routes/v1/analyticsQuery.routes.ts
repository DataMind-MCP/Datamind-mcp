import { Router, type RequestHandler } from 'express';
import type { AnalyticsQueryService } from '../../../application/services/analyticsQuery.service.js';
import { createAnalyticsQuery } from '../../controllers/analyticsQuery.controller.js';
import type { SseStreamRegistry } from '../../http/sseStream.js';
import { requireToolAccess } from '../../middlewares/rbac.middleware.js';
import { getValidated, validateRequest } from '../../validators/validateRequest.js';
import { analyticsQuerySchemas } from '../../validators/schemas/analyticsQuery.schema.js';

/** Path under API_PREFIX; also used to exempt this route from REQUEST_TIMEOUT_MS. */
export const ANALYTICS_QUERY_PATH = '/analytics/query';

/**
 * Order: authenticate -> per-user limiter -> syntactic validation ->
 * RBAC gatekeeper 1 (requested tools) -> controller, where the use case runs
 * semantic + security validation and RBAC gatekeeper 2, and the agent loop
 * re-checks every single tool call.
 */
export function analyticsQueryRoutes(deps: {
  readonly authenticate: RequestHandler;
  readonly userLimiter: RequestHandler;
  readonly service: AnalyticsQueryService;
  readonly streams: SseStreamRegistry;
}): Router {
  const router = Router();
  // Mounted at /analytics -> POST {API_PREFIX}/analytics/query
  router.post(
    '/query',
    deps.authenticate,
    deps.userLimiter,
    validateRequest(analyticsQuerySchemas),
    requireToolAccess((res) => getValidated(res.locals, analyticsQuerySchemas).body.tools),
    createAnalyticsQuery({ service: deps.service, streams: deps.streams }),
  );
  return router;
}
