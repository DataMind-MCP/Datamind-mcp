import { Router, type RequestHandler } from 'express';
import type { createDashboardController } from '../../controllers/dashboard.controller.js';
import { requireRole } from '../../middlewares/rbac.middleware.js';
import { validateRequest } from '../../validators/validateRequest.js';
import {
  churnOverviewSchemas,
  churnPredictSchemas,
  customerActivitySchemas,
  customerDetailSchemas,
  customerListSchemas,
  emptySchemas,
  overviewSchemas,
} from '../../validators/schemas/dashboard.schema.js';

/**
 * P6-05, mounted at the API root: /analytics/overview, /customers...,
 * /churn/..., /system/status. Order: authenticate -> role gate (where the
 * contract restricts roles) -> strict validation -> controller. The service
 * and Python check the roles again. Rate limit: the global tier.
 */
export function dashboardRoutes(deps: {
  readonly authenticate: RequestHandler;
  readonly controller: ReturnType<typeof createDashboardController>;
}): Router {
  const router = Router();
  const { authenticate: auth, controller: c } = deps;
  const analysts = requireRole('ADMIN', 'DATA_ANALYST');
  router.get('/analytics/overview', auth, validateRequest(overviewSchemas), c.overview);
  router.get('/customers', auth, validateRequest(customerListSchemas), c.customers);
  router.get('/customers/:customerId', auth, validateRequest(customerDetailSchemas), c.customer);
  router.get('/customers/:customerId/activity', auth, analysts, validateRequest(customerActivitySchemas), c.activity);
  router.post('/churn/predict', auth, analysts, validateRequest(churnPredictSchemas), c.predict);
  router.get('/churn/overview', auth, validateRequest(churnOverviewSchemas), c.churnOverview);
  router.get('/churn/model-metrics', auth, validateRequest(emptySchemas), c.modelMetrics);
  router.get('/system/status', auth, requireRole('ADMIN'), validateRequest(emptySchemas), c.systemStatus);
  return router;
}
