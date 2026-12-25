import type { RequestHandler, Response } from 'express';
import type { CallContext, DashboardService } from '../../application/services/dashboard.service.js';
import type { Principal } from '../../domain/entities/principal.js';
import { UnauthorizedError } from '../../domain/errors/AppError.js';
import { asyncHandler } from '../http/asyncHandler.js';
import { sendResponse } from '../http/response.js';
import { getValidated } from '../validators/validateRequest.js';
import {
  churnOverviewSchemas,
  churnPredictSchemas,
  customerActivitySchemas,
  customerDetailSchemas,
  customerListSchemas,
  overviewSchemas,
} from '../validators/schemas/dashboard.schema.js';

const principalOf = (res: Response): Principal => {
  const principal = res.locals.principal;
  if (!principal) throw new UnauthorizedError();
  return principal;
};

const contextOf = (res: Response): CallContext => ({
  traceId: res.locals.traceId,
  ...(res.locals.signal ? { signal: res.locals.signal } : {}),
});

/** P6-05 handlers; each answers the contract `data` object inside the envelope. */
export function createDashboardController(service: DashboardService) {
  return {
    overview: asyncHandler(async (_req, res) => {
      const { query } = getValidated(res.locals, overviewSchemas);
      sendResponse(res, 200, await service.overview(principalOf(res), query, contextOf(res)));
    }),
    customers: asyncHandler(async (_req, res) => {
      const { query } = getValidated(res.locals, customerListSchemas);
      sendResponse(res, 200, await service.customers(principalOf(res), query, contextOf(res)));
    }),
    customer: asyncHandler(async (_req, res) => {
      const { params } = getValidated(res.locals, customerDetailSchemas);
      sendResponse(res, 200, await service.customer(principalOf(res), params.customerId, contextOf(res)));
    }),
    activity: asyncHandler(async (_req, res) => {
      const { params, query } = getValidated(res.locals, customerActivitySchemas);
      sendResponse(res, 200, await service.activity(principalOf(res), params.customerId, query, contextOf(res)));
    }),
    predict: asyncHandler(async (_req, res) => {
      const { body } = getValidated(res.locals, churnPredictSchemas);
      sendResponse(res, 200, await service.predict(principalOf(res), body.customerIds, contextOf(res)));
    }),
    churnOverview: asyncHandler(async (_req, res) => {
      const { query } = getValidated(res.locals, churnOverviewSchemas);
      sendResponse(res, 200, await service.churnOverview(principalOf(res), query, contextOf(res)));
    }),
    modelMetrics: asyncHandler(async (_req, res) => {
      sendResponse(res, 200, await service.modelMetrics(principalOf(res), contextOf(res)));
    }),
    systemStatus: asyncHandler(async (_req, res) => {
      sendResponse(res, 200, await service.systemStatus(principalOf(res), contextOf(res)));
    }),
  } satisfies Record<string, RequestHandler>;
}
