import type { RequestHandler } from 'express';
import type { AnalyticsQueryService } from '../../application/services/analyticsQuery.service.js';
import { UnauthorizedError } from '../../domain/errors/AppError.js';
import { asyncHandler } from '../http/asyncHandler.js';
import { sendResponse } from '../http/response.js';
import { getValidated } from '../validators/validateRequest.js';
import { analyticsQuerySchemas } from '../validators/schemas/analyticsQuery.schema.js';

export const createAnalyticsQuery = (service: AnalyticsQueryService): RequestHandler =>
  asyncHandler(async (_req, res) => {
    const principal = res.locals.principal;
    if (!principal) throw new UnauthorizedError();

    const { body } = getValidated(res.locals, analyticsQuerySchemas);
    const result = await service.execute(principal, body, {
      traceId: res.locals.traceId,
      signal: res.locals.signal,
    });

    // The request may have timed out (and been answered) while the agent ran.
    if (res.headersSent) return;
    sendResponse(res, 200, result);
  });
