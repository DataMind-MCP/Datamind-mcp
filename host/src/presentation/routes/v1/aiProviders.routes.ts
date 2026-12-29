import { Router, type RequestHandler } from 'express';
import type { createAiProvidersController } from '../../controllers/aiProviders.controller.js';
import { requireRole } from '../../middlewares/rbac.middleware.js';
import { validateRequest } from '../../validators/validateRequest.js';
import {
  aiProviderActionSchemas,
  createAiProviderSchemas,
  inferenceTestSchemas,
  listAiProvidersSchemas,
  removeAiProviderSchemas,
  testAiProviderSchemas,
  updateAiProviderSchemas,
} from '../../validators/schemas/aiProviders.schema.js';

/** Path under API_PREFIX; app.ts gives these routes a time budget above the provider-check budget. */
export const AI_PROVIDERS_PATH = '/admin/ai-providers';

/**
 * REST 1.1.0 admin.aiProviders.*, mounted at /admin. Order: authenticate ->
 * requireRole('ADMIN') -> strict validation -> controller (the service checks
 * the role again). The global rate-limit tier applies (mounted in app.ts).
 */
export function aiProvidersRoutes(deps: {
  readonly authenticate: RequestHandler;
  readonly controller: ReturnType<typeof createAiProvidersController>;
}): Router {
  const router = Router();
  const admin = [deps.authenticate, requireRole('ADMIN')];
  const { controller } = deps;
  router.get('/ai-providers', ...admin, validateRequest(listAiProvidersSchemas), controller.list);
  router.post('/ai-providers/test', ...admin, validateRequest(testAiProviderSchemas), controller.test);
  router.post('/ai-providers/configs', ...admin, validateRequest(createAiProviderSchemas), controller.create);
  router.patch('/ai-providers/configs/:configId', ...admin, validateRequest(updateAiProviderSchemas), controller.update);
  router.delete('/ai-providers/configs/:configId', ...admin, validateRequest(removeAiProviderSchemas), controller.remove);
  router.post('/ai-providers/configs/:configId/models', ...admin, validateRequest(aiProviderActionSchemas), controller.refreshModels);
  router.post('/ai-providers/configs/:configId/inference-test', ...admin, validateRequest(inferenceTestSchemas), controller.inferenceTest);
  router.post('/ai-providers/configs/:configId/activate', ...admin, validateRequest(aiProviderActionSchemas), controller.activate);
  router.post('/ai-providers/configs/:configId/disable', ...admin, validateRequest(aiProviderActionSchemas), controller.disable);
  router.post('/ai-providers/configs/:configId/enable', ...admin, validateRequest(aiProviderActionSchemas), controller.enable);
  return router;
}
