import type { RequestHandler } from 'express';
import type { AnalyticsInfoService } from '../../application/services/analyticsInfo.service.js';
import { INTERNAL_SOURCE_LABEL, type DataSourceRoutingService } from '../../application/services/dataSourceRouting.service.js';
import { CAPABILITIES } from '../../domain/rest/dataSources.schemas.js';
import { UnauthorizedError } from '../../domain/errors/AppError.js';
import { asyncHandler } from '../http/asyncHandler.js';
import { sendResponse } from '../http/response.js';
import { getValidated } from '../validators/validateRequest.js';
import { sessionDetailSchemas, sessionListSchemas } from '../validators/schemas/analyticsInfo.schema.js';

/** GET {API_PREFIX}/analytics/capabilities */
export const createCapabilities = (info: AnalyticsInfoService): RequestHandler =>
  asyncHandler(async (_req, res) => {
    const principal = res.locals.principal;
    if (!principal) throw new UnauthorizedError();
    sendResponse(res, 200, await info.capabilities(principal));
  });

/** GET {API_PREFIX}/analytics/sessions/:sessionId (owner only; otherwise 404). */
export const createSessionDetail = (info: AnalyticsInfoService): RequestHandler =>
  asyncHandler(async (_req, res) => {
    const principal = res.locals.principal;
    if (!principal) throw new UnauthorizedError();
    const { params } = getValidated(res.locals, sessionDetailSchemas);
    sendResponse(res, 200, await info.getSession(principal, params.sessionId));
  });

/** GET {API_PREFIX}/analytics/sessions/:sessionId/trace (owner only; otherwise 404). */
export const createSessionTrace = (info: AnalyticsInfoService): RequestHandler =>
  asyncHandler(async (_req, res) => {
    const principal = res.locals.principal;
    if (!principal) throw new UnauthorizedError();
    const { params } = getValidated(res.locals, sessionDetailSchemas);
    sendResponse(res, 200, await info.getTrace(principal, params.sessionId));
  });

/** GET {API_PREFIX}/analytics/sessions?limit=20&cursor=<id> */
export const createSessionList = (info: AnalyticsInfoService): RequestHandler =>
  asyncHandler(async (_req, res) => {
    const principal = res.locals.principal;
    if (!principal) throw new UnauthorizedError();
    const { query } = getValidated(res.locals, sessionListSchemas);
    sendResponse(res, 200, await info.listSessions(principal, query));
  });

/**
 * GET {API_PREFIX}/analytics/data-sources (REST 1.2.0): the internal source
 * first, then the active external sources the caller may select. Without the
 * routing service (no registry) only the internal source is offered.
 */
export const createSelectableSources = (sources: Pick<DataSourceRoutingService, 'selectable'> | undefined): RequestHandler =>
  asyncHandler(async (_req, res) => {
    const principal = res.locals.principal;
    if (!principal) throw new UnauthorizedError();
    const items = sources
      ? await sources.selectable(principal)
      : [{ id: 'internal', label: INTERNAL_SOURCE_LABEL, kind: 'internal' as const, capabilities: [...CAPABILITIES], aiProcessing: true }];
    sendResponse(res, 200, { items });
  });
