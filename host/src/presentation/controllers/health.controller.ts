import type { RequestHandler } from 'express';
import type { HealthService } from '../../application/services/health.service.js';
import { asyncHandler } from '../http/asyncHandler.js';
import { sendError, sendResponse } from '../http/response.js';

/** Liveness: "is this process able to serve?" Never checks dependencies (avoids restart storms). */
export const liveness: RequestHandler = (_req, res) => {
  sendResponse(res, 200, { status: 'alive', uptimeSeconds: Math.round(process.uptime()) });
};

/** Readiness: "should the load balancer send traffic here?" Checks every dependency. */
export const readiness = (health: HealthService): RequestHandler =>
  asyncHandler(async (_req, res) => {
    const report = await health.readiness();
    if (report.status === 'ready') {
      sendResponse(res, 200, report);
      return;
    }
    sendError(res, 503, {
      code: 'SERVICE_UNAVAILABLE',
      message: health.isDraining() ? 'Instance is shutting down' : 'A critical dependency is unavailable',
      details: report,
    });
  });
