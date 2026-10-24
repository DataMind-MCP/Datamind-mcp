import type { ErrorRequestHandler, RequestHandler } from 'express';
import {
  AppError,
  DatabaseUnavailableError,
  MalformedRequestError,
  NotFoundError,
  PayloadTooLargeError,
  isAppError,
} from '../../domain/errors/AppError.js';
import { classifyDatabaseError } from '../../infrastructure/database/dbErrors.js';
import { sendError } from '../http/response.js';

/** body-parser errors carry a `type` field. */
interface HttpParserError {
  readonly type?: string;
  readonly status?: number;
}

const isParserError = (error: unknown): error is HttpParserError =>
  typeof error === 'object' && error !== null && 'type' in error && typeof error.type === 'string';

export const notFoundHandler: RequestHandler = (req, _res, next) => {
  next(new NotFoundError(`Route ${req.method} ${req.path} not found`));
};

function normalize(error: unknown, bodyLimit: string): AppError | undefined {
  if (isAppError(error)) return error;
  // Postgres unreachable / pool exhausted: transient, so 503 (not 500).
  const dbOutage = classifyDatabaseError(error);
  if (dbOutage) return dbOutage;
  if (isParserError(error)) {
    switch (error.type) {
      case 'entity.too.large':
        return new PayloadTooLargeError(bodyLimit);
      case 'entity.parse.failed':
        return new MalformedRequestError('Request body is not valid JSON');
      case 'encoding.unsupported':
      case 'charset.unsupported':
        return new MalformedRequestError('Unsupported request encoding');
      default:
        return undefined;
    }
  }
  return undefined;
}

/**
 * Single exit point for errors. Operational errors are returned as-is;
 * anything else becomes a generic 500 so stack traces, SQL or library
 * messages never reach the client. Full detail goes to the log with traceId.
 */
export const globalErrorHandler =
  (bodyLimit: string, exposeInternalDetails: boolean): ErrorRequestHandler =>
  (error: unknown, _req, res, next) => {
    if (res.headersSent) {
      // Already answered (e.g. the request timed out while a handler was running).
      if (res.writableEnded) {
        res.locals.log?.warn({ err: error }, 'error after response was sent');
        return;
      }
      // Mid-stream: delegate so Express destroys the socket.
      next(error);
      return;
    }

    const appError = normalize(error, bodyLimit);
    const log = res.locals.log;

    if (appError && appError.isOperational) {
      // Log the original error (full driver detail); the client gets the safe message only.
      if (appError.statusCode >= 500) log?.error({ err: error }, appError.message);
      if (appError instanceof DatabaseUnavailableError) {
        res.setHeader('Retry-After', String(appError.retryAfterSeconds));
      }
      sendError(res, appError.statusCode, {
        code: appError.errorCode,
        message: appError.message,
        ...(appError.details === undefined ? {} : { details: appError.details }),
      });
      return;
    }

    log?.error({ err: error }, 'unhandled error');
    sendError(res, 500, {
      code: 'INTERNAL_SERVER_ERROR',
      message: 'An unexpected error occurred',
      ...(exposeInternalDetails && error instanceof Error ? { details: { message: error.message } } : {}),
    });
  };
