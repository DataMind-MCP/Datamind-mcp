import type { RequestHandler, Response } from 'express';
import type { AdminCallContext, AiProviderAdminService } from '../../application/services/aiProviderAdmin.service.js';
import type { Principal } from '../../domain/entities/principal.js';
import { UnauthorizedError } from '../../domain/errors/AppError.js';
import { asyncHandler } from '../http/asyncHandler.js';
import { sendResponse } from '../http/response.js';
import { getValidated } from '../validators/validateRequest.js';
import {
  aiProviderActionSchemas,
  createAiProviderSchemas,
  inferenceTestSchemas,
  removeAiProviderSchemas,
  testAiProviderSchemas,
  updateAiProviderSchemas,
} from '../validators/schemas/aiProviders.schema.js';

const principalOf = (res: Response): Principal => {
  const principal = res.locals.principal;
  if (!principal) throw new UnauthorizedError();
  return principal;
};

const contextOf = (res: Response): AdminCallContext => ({
  traceId: res.locals.traceId,
  ...(res.locals.signal ? { signal: res.locals.signal } : {}),
});

/**
 * admin.aiProviders.* handlers. The routes run authenticate and
 * requireRole('ADMIN') first; the service checks the role again.
 * Request bodies are read from res.locals.validated only and never logged.
 */
export function createAiProvidersController(service: AiProviderAdminService) {
  return {
    list: asyncHandler(async (_req, res) => {
      sendResponse(res, 200, await service.list(principalOf(res)));
    }),
    test: asyncHandler(async (_req, res) => {
      const { body } = getValidated(res.locals, testAiProviderSchemas);
      sendResponse(res, 200, await service.test(principalOf(res), body, contextOf(res)));
    }),
    create: asyncHandler(async (_req, res) => {
      const { body } = getValidated(res.locals, createAiProviderSchemas);
      sendResponse(res, 201, await service.create(principalOf(res), body, contextOf(res)));
    }),
    update: asyncHandler(async (_req, res) => {
      const { params, body } = getValidated(res.locals, updateAiProviderSchemas);
      sendResponse(res, 200, await service.update(principalOf(res), params.configId, body, contextOf(res)));
    }),
    refreshModels: asyncHandler(async (_req, res) => {
      const { params } = getValidated(res.locals, aiProviderActionSchemas);
      sendResponse(res, 200, await service.refreshModels(principalOf(res), params.configId, contextOf(res)));
    }),
    inferenceTest: asyncHandler(async (_req, res) => {
      const { params } = getValidated(res.locals, inferenceTestSchemas);
      sendResponse(res, 200, await service.inferenceTest(principalOf(res), params.configId, contextOf(res)));
    }),
    activate: asyncHandler(async (_req, res) => {
      const { params } = getValidated(res.locals, aiProviderActionSchemas);
      sendResponse(res, 200, await service.activate(principalOf(res), params.configId, contextOf(res)));
    }),
    disable: asyncHandler(async (_req, res) => {
      const { params } = getValidated(res.locals, aiProviderActionSchemas);
      sendResponse(res, 200, await service.disable(principalOf(res), params.configId, contextOf(res)));
    }),
    enable: asyncHandler(async (_req, res) => {
      const { params } = getValidated(res.locals, aiProviderActionSchemas);
      sendResponse(res, 200, await service.enable(principalOf(res), params.configId, contextOf(res)));
    }),
    remove: asyncHandler(async (_req, res) => {
      const { params } = getValidated(res.locals, removeAiProviderSchemas);
      await service.remove(principalOf(res), params.configId, contextOf(res));
      // 204 No Content: the only Host response without an envelope body.
      res.setHeader('Cache-Control', 'no-store');
      res.status(204).end();
    }),
  } satisfies Record<string, RequestHandler>;
}
