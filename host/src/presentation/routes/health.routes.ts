import { Router } from 'express';
import type { HealthService } from '../../application/services/health.service.js';
import { liveness, readiness } from '../controllers/health.controller.js';

export function healthRoutes(health: HealthService): Router {
  const router = Router();
  router.get('/live', liveness);
  router.get('/ready', readiness(health));
  return router;
}
