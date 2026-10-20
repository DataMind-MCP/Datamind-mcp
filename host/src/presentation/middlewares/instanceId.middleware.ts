import type { RequestHandler } from 'express';

export const INSTANCE_HEADER = 'X-Instance-ID';

/**
 * Tags each response with the instance that served it, so load balancing can
 * be observed (e.g. repeated curl calls alternate between ids). Disable with
 * EXPOSE_INSTANCE_ID=false if hostnames are considered sensitive.
 */
export const instanceIdMiddleware =
  (instanceId: string, expose: boolean): RequestHandler =>
  (_req, res, next) => {
    if (expose) {
      res.locals.instanceId = instanceId;
      res.setHeader(INSTANCE_HEADER, instanceId);
    }
    next();
  };
