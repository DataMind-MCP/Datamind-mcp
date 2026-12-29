import { Router, type RequestHandler } from 'express';
import type { AnalyticsInfoService } from '../../../application/services/analyticsInfo.service.js';
import type { AnalyticsQueryService } from '../../../application/services/analyticsQuery.service.js';
import type { DataSourceRoutingService } from '../../../application/services/dataSourceRouting.service.js';
import {
  createCapabilities,
  createSelectableSources,
  createSessionDetail,
  createSessionList,
  createSessionTrace,
} from '../../controllers/analyticsInfo.controller.js';
import { selectableSourcesSchemas } from '../../validators/schemas/dataSources.schema.js';
import { createAnalyticsQuery } from '../../controllers/analyticsQuery.controller.js';
import { sessionDetailSchemas, sessionListSchemas } from '../../validators/schemas/analyticsInfo.schema.js';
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
  readonly info: AnalyticsInfoService;
  readonly streams: SseStreamRegistry;
  readonly sources?: Pick<DataSourceRoutingService, 'selectable'>;
}): Router {
  const router = Router();
  // REST 1.2.0: the sources the caller may select for a workspace session.
  router.get('/data-sources', deps.authenticate, validateRequest(selectableSourcesSchemas), createSelectableSources(deps.sources));
  // Read-only metadata: authenticated, outside the per-user query budget (the global limiter still applies).
  router.get('/capabilities', deps.authenticate, validateRequest({}), createCapabilities(deps.info));
  router.get('/sessions', deps.authenticate, validateRequest(sessionListSchemas), createSessionList(deps.info));
  // P6-06: owner only; another user's or an unknown session is 404.
  router.get('/sessions/:sessionId', deps.authenticate, validateRequest(sessionDetailSchemas), createSessionDetail(deps.info));
  router.get(
    '/sessions/:sessionId/trace',
    deps.authenticate,
    validateRequest(sessionDetailSchemas),
    createSessionTrace(deps.info),
  );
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
