import type { Response } from 'express';
import type { DataSourceAdminContext, DataSourceAdminService } from '../../application/services/dataSourceAdmin.service.js';
import type { Principal } from '../../domain/entities/principal.js';
import { UnauthorizedError } from '../../domain/errors/AppError.js';
import { asyncHandler } from '../http/asyncHandler.js';
import { sendResponse } from '../http/response.js';
import { getValidated } from '../validators/validateRequest.js';
import * as s from '../validators/schemas/dataSources.schema.js';

const principalOf = (res: Response): Principal => {
  const principal = res.locals.principal;
  if (!principal) throw new UnauthorizedError();
  return principal;
};
const contextOf = (res: Response): DataSourceAdminContext => ({
  traceId: res.locals.traceId,
  ...(res.locals.signal ? { signal: res.locals.signal } : {}),
});

/**
 * admin.dataSources.* handlers (REST 1.2.0). The routes run authenticate and
 * requireRole('ADMIN') first; the service checks the role again. Bodies are
 * read from res.locals.validated only and never logged.
 */
export function createDataSourcesController(service: DataSourceAdminService) {
  return {
    list: asyncHandler(async (_req, res) => {
      sendResponse(res, 200, await service.list(principalOf(res), contextOf(res)));
    }),
    create: asyncHandler(async (_req, res) => {
      const { body } = getValidated(res.locals, s.createDataSourceSchemas);
      sendResponse(res, 201, await service.create(principalOf(res), body, contextOf(res)));
    }),
    detail: asyncHandler(async (_req, res) => {
      const { params } = getValidated(res.locals, s.dataSourceDetailSchemas);
      sendResponse(res, 200, await service.detail(principalOf(res), params.sourceId));
    }),
    connectionVersion: asyncHandler(async (_req, res) => {
      const { params, body } = getValidated(res.locals, s.connectionVersionSchemas);
      sendResponse(res, 201, await service.addConnectionVersion(principalOf(res), params.sourceId, body, contextOf(res)));
    }),
    test: asyncHandler(async (_req, res) => {
      const { params } = getValidated(res.locals, s.dataSourceActionSchemas);
      sendResponse(res, 200, await service.test(principalOf(res), params.sourceId, contextOf(res)));
    }),
    disable: asyncHandler(async (_req, res) => {
      const { params } = getValidated(res.locals, s.dataSourceActionSchemas);
      sendResponse(res, 200, await service.disable(principalOf(res), params.sourceId, contextOf(res)));
    }),
    enable: asyncHandler(async (_req, res) => {
      const { params } = getValidated(res.locals, s.dataSourceActionSchemas);
      sendResponse(res, 200, await service.enable(principalOf(res), params.sourceId, contextOf(res)));
    }),
    remove: asyncHandler(async (_req, res) => {
      const { params } = getValidated(res.locals, s.removeDataSourceSchemas);
      await service.remove(principalOf(res), params.sourceId, contextOf(res));
      res.setHeader('Cache-Control', 'no-store');
      res.status(204).end();
    }),
    setGrants: asyncHandler(async (_req, res) => {
      const { params, body } = getValidated(res.locals, s.setGrantsSchemas);
      sendResponse(res, 200, await service.setGrants(principalOf(res), params.sourceId, body, contextOf(res)));
    }),
    setAiProcessing: asyncHandler(async (_req, res) => {
      const { params, body } = getValidated(res.locals, s.setAiProcessingSchemas);
      sendResponse(res, 200, await service.setAiProcessing(principalOf(res), params.sourceId, body.allow, contextOf(res)));
    }),
    discover: asyncHandler(async (_req, res) => {
      const { params } = getValidated(res.locals, s.dataSourceActionSchemas);
      sendResponse(res, 201, await service.discover(principalOf(res), params.sourceId, contextOf(res)));
    }),
    discovery: asyncHandler(async (_req, res) => {
      const { params } = getValidated(res.locals, s.discoverySchemas);
      sendResponse(res, 200, await service.discovery(principalOf(res), params.sourceId, params.discoveryId));
    }),
    preview: asyncHandler(async (_req, res) => {
      const { params, body } = getValidated(res.locals, s.previewSchemas);
      res.setHeader('Cache-Control', 'no-store');
      sendResponse(res, 200, await service.preview(principalOf(res), params.sourceId, body, contextOf(res)));
    }),
    createMapping: asyncHandler(async (_req, res) => {
      const { params, body } = getValidated(res.locals, s.createMappingSchemas);
      sendResponse(res, 201, await service.createMapping(principalOf(res), params.sourceId, body, contextOf(res)));
    }),
    validateMapping: asyncHandler(async (_req, res) => {
      const { params } = getValidated(res.locals, s.mappingActionSchemas);
      sendResponse(res, 200, await service.validateMapping(principalOf(res), params.sourceId, params.version, contextOf(res)));
    }),
    testMapping: asyncHandler(async (_req, res) => {
      const { params } = getValidated(res.locals, s.mappingActionSchemas);
      sendResponse(res, 200, await service.testMapping(principalOf(res), params.sourceId, params.version, contextOf(res)));
    }),
    activate: asyncHandler(async (_req, res) => {
      const { params, body } = getValidated(res.locals, s.activateSchemas);
      sendResponse(res, 200, await service.activate(principalOf(res), params.sourceId, body, contextOf(res)));
    }),
  };
}
