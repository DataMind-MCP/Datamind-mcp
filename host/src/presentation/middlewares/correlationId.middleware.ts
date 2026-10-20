import { randomUUID } from 'node:crypto';
import type { RequestHandler } from 'express';

export const CORRELATION_HEADER = 'X-Correlation-ID';

/**
 * Accept a caller-supplied id only if it is short and uses a safe charset.
 * Anything else is replaced: an attacker-controlled id with newlines or
 * megabytes of text would otherwise poison every log line for that request.
 */
const SAFE_ID = /^[A-Za-z0-9._:-]{8,128}$/;

export const correlationIdMiddleware: RequestHandler = (req, res, next) => {
  const incoming = req.get(CORRELATION_HEADER);
  const traceId = incoming && SAFE_ID.test(incoming) ? incoming : randomUUID();
  res.locals.traceId = traceId;
  // Set on the response early: pino-http reads it from here as the request id.
  res.setHeader(CORRELATION_HEADER, traceId);
  next();
};
