import { Router, type RequestHandler } from 'express';
import type { createAdminUsersController } from '../../controllers/adminUsers.controller.js';
import { requireRole } from '../../middlewares/rbac.middleware.js';
import { validateRequest } from '../../validators/validateRequest.js';
import {
  createUserSchemas,
  listUsersSchemas,
  setRoleSchemas,
  userActionSchemas,
} from '../../validators/schemas/adminUsers.schema.js';

/**
 * P6-07, mounted at /admin. Order: authenticate -> requireRole('ADMIN') ->
 * strict validation -> controller (the service checks the role again).
 * POST only for actions, so the CORS method list (GET, POST, OPTIONS) is unchanged.
 */
export function adminUsersRoutes(deps: {
  readonly authenticate: RequestHandler;
  readonly controller: ReturnType<typeof createAdminUsersController>;
}): Router {
  const router = Router();
  const admin = [deps.authenticate, requireRole('ADMIN')];
  router.get('/users', ...admin, validateRequest(listUsersSchemas), deps.controller.list);
  router.post('/users', ...admin, validateRequest(createUserSchemas), deps.controller.create);
  router.post('/users/:userId/role', ...admin, validateRequest(setRoleSchemas), deps.controller.setRole);
  router.post('/users/:userId/deactivate', ...admin, validateRequest(userActionSchemas), deps.controller.deactivate);
  router.post('/users/:userId/reactivate', ...admin, validateRequest(userActionSchemas), deps.controller.reactivate);
  return router;
}
