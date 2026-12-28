import { Router, type RequestHandler } from 'express';
import type { createDataSourcesController } from '../../controllers/dataSources.controller.js';
import { requireRole } from '../../middlewares/rbac.middleware.js';
import { validateRequest } from '../../validators/validateRequest.js';
import * as s from '../../validators/schemas/dataSources.schema.js';

/** Path under API_PREFIX; app.ts gives these routes a time budget for source checks. */
export const DATA_SOURCES_PATH = '/admin/data-sources';

/**
 * REST 1.2.0 admin.dataSources.*, mounted at /admin. Order: authenticate ->
 * requireRole('ADMIN') -> strict validation -> controller (the service checks
 * the role again). The global rate-limit tier applies.
 */
export function dataSourcesRoutes(deps: {
  readonly authenticate: RequestHandler;
  readonly controller: ReturnType<typeof createDataSourcesController>;
}): Router {
  const router = Router();
  const admin = [deps.authenticate, requireRole('ADMIN')];
  const c = deps.controller;
  router.get('/data-sources', ...admin, validateRequest(s.listDataSourcesSchemas), c.list);
  router.post('/data-sources', ...admin, validateRequest(s.createDataSourceSchemas), c.create);
  router.get('/data-sources/:sourceId', ...admin, validateRequest(s.dataSourceDetailSchemas), c.detail);
  router.delete('/data-sources/:sourceId', ...admin, validateRequest(s.removeDataSourceSchemas), c.remove);
  router.post('/data-sources/:sourceId/connection-versions', ...admin, validateRequest(s.connectionVersionSchemas), c.connectionVersion);
  router.post('/data-sources/:sourceId/test', ...admin, validateRequest(s.dataSourceActionSchemas), c.test);
  router.post('/data-sources/:sourceId/disable', ...admin, validateRequest(s.dataSourceActionSchemas), c.disable);
  router.post('/data-sources/:sourceId/enable', ...admin, validateRequest(s.dataSourceActionSchemas), c.enable);
  router.put('/data-sources/:sourceId/grants', ...admin, validateRequest(s.setGrantsSchemas), c.setGrants);
  router.put('/data-sources/:sourceId/ai-processing', ...admin, validateRequest(s.setAiProcessingSchemas), c.setAiProcessing);
  router.post('/data-sources/:sourceId/discover', ...admin, validateRequest(s.dataSourceActionSchemas), c.discover);
  router.get('/data-sources/:sourceId/discoveries/:discoveryId', ...admin, validateRequest(s.discoverySchemas), c.discovery);
  router.post('/data-sources/:sourceId/preview', ...admin, validateRequest(s.previewSchemas), c.preview);
  router.post('/data-sources/:sourceId/mapping-versions', ...admin, validateRequest(s.createMappingSchemas), c.createMapping);
  router.post('/data-sources/:sourceId/mapping-versions/:version/validate', ...admin, validateRequest(s.mappingActionSchemas), c.validateMapping);
  router.post('/data-sources/:sourceId/mapping-versions/:version/test', ...admin, validateRequest(s.mappingActionSchemas), c.testMapping);
  router.post('/data-sources/:sourceId/activate', ...admin, validateRequest(s.activateSchemas), c.activate);
  return router;
}
