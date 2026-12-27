import type { RequestHandler } from 'express';
import type { AnalyticsInfoService } from '../../application/services/analyticsInfo.service.js';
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