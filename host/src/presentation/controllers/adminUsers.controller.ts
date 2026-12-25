import type { RequestHandler, Response } from 'express';
import type { AdminUsersService } from '../../application/services/adminUsers.service.js';
import type { Principal } from '../../domain/entities/principal.js';
import { UnauthorizedError } from '../../domain/errors/AppError.js';
import { asyncHandler } from '../http/asyncHandler.js';
import { sendResponse } from '../http/response.js';
import { getValidated } from '../validators/validateRequest.js';
import {
  createUserSchemas,
  listUsersSchemas,
  setRoleSchemas,
  userActionSchemas,
} from '../validators/schemas/adminUsers.schema.js';

const principalOf = (res: Response): Principal => {
  const principal = res.locals.principal;
  if (!principal) throw new UnauthorizedError();
  return principal;
};

/** P6-07 handlers. The routes run authenticate and requireRole('ADMIN') first. */
export function createAdminUsersController(service: AdminUsersService): {
  readonly list: RequestHandler;
  readonly create: RequestHandler;
  readonly setRole: RequestHandler;
  readonly deactivate: RequestHandler;
  readonly reactivate: RequestHandler;
} {
  return {
    list: asyncHandler(async (_req, res) => {
      const { query } = getValidated(res.locals, listUsersSchemas);
      sendResponse(res, 200, await service.list(principalOf(res), query));
    }),
    create: asyncHandler(async (_req, res) => {
      const { body } = getValidated(res.locals, createUserSchemas);
      const user = await service.create(principalOf(res), body, { traceId: res.locals.traceId });
      sendResponse(res, 201, { user });
    }),
    setRole: asyncHandler(async (_req, res) => {
      const { params, body } = getValidated(res.locals, setRoleSchemas);
      const user = await service.setRole(principalOf(res), params.userId, body.role, { traceId: res.locals.traceId });
      sendResponse(res, 200, { user });
    }),
    deactivate: asyncHandler(async (_req, res) => {
      const { params } = getValidated(res.locals, userActionSchemas);
      const user = await service.deactivate(principalOf(res), params.userId, { traceId: res.locals.traceId });
      sendResponse(res, 200, { user });
    }),
    reactivate: asyncHandler(async (_req, res) => {
      const { params } = getValidated(res.locals, userActionSchemas);
      const user = await service.reactivate(principalOf(res), params.userId, { traceId: res.locals.traceId });
      sendResponse(res, 200, { user });
    }),
  };
}
