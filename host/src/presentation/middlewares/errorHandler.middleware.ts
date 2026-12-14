/**
 * Single exit point for every error.
 *
 * 1. Normalize: domain errors pass through; Prisma/pg/driver errors become
 *    domain errors; body-parser errors become 400/413; anything else is an
 *    unknown failure.
 * 2. Log: 4xx as warn, 5xx as error, with code, status, trace and instance
 *    ids, internal `meta`, and the original error (full detail stays in logs).
 * 3. Respond with the leak-proof envelope. Operational errors return their
 *    own (safe) message; non-operational errors and unknown failures always
 *    return a generic 500. In production nothing internal (stack, SQL, paths,
 *    driver messages) is ever included.
 * 4. Streams: if an SSE response has already started, the same safe body is
 *    sent as a terminal `event: error` frame (the status can no longer change).
 */
import type { ErrorRequestHandler, RequestHandler, Response } from 'express';
import {
  AppError,
  MalformedRequestError,
  NotFoundError,
  PayloadTooLargeError,
  isAppError,
} from '../../domain/errors/AppError.js';
import { normalizeDatabaseError } from '../../infrastructure/database/prismaError.normalizer.js';
import { sendError, type ApiErrorBody } from '../http/response.js';
import { endSseWithError, isEventStream } from '../http/sse.js';

/** body-parser errors carry a `type` field. */
const parserErrorType = (error: unknown): string | undefined => {
  if (typeof error !== 'object' || error === null || !('type' in error)) return undefined;
  return typeof error.type === 'string' ? error.type : undefined;
};

export const notFoundHandler: RequestHandler = (req, _res, next) => {
  next(new NotFoundError(`Route ${req.method} ${req.path} not found`));
};

/**
 * express.json() failures: body-parser sets `type: 'entity.parse.failed'`, and
 * the error is also a SyntaxError with `status: 400` and the raw `body`.
 * Either signature means "the client sent invalid JSON".
 */
const isJsonSyntaxError = (error: unknown): boolean =>
  error instanceof SyntaxError &&
  'body' in error &&
  (('status' in error && error.status === 400) || ('statusCode' in error && error.statusCode === 400));

export function normalizeError(error: unknown, bodyLimit: string): AppError | undefined {
  if (isAppError(error)) return error;
  // Never echo the offending body (or the parser's "Unexpected token ..." text).
  if (isJsonSyntaxError(error)) return new MalformedRequestError('Request body is not valid JSON');
  switch (parserErrorType(error)) {
    case 'entity.too.large':
      return new PayloadTooLargeError(bodyLimit);
    case 'entity.parse.failed':
      return new MalformedRequestError('Request body is not valid JSON');
    case 'encoding.unsupported':
    case 'charset.unsupported':
      return new MalformedRequestError('Unsupported request encoding');
    default:
      return normalizeDatabaseError(error);
  }
}

const GENERIC_500 = { code: 'INTERNAL_SERVER_ERROR', message: 'An unexpected error occurred' } as const;

function logError(res: Response, status: number, appError: AppError | undefined, original: unknown): void {
  const log = res.locals.log;
  if (!log) return;
  const context = {
    status,
    code: appError?.code ?? GENERIC_500.code,
    traceId: res.locals.traceId,
    instanceId: res.locals.instanceId,
    ...(appError?.meta === undefined ? {} : { errorMeta: appError.meta }),
  };
  if (status >= 500) {
    // Full detail (stack, driver message, cause chain) goes to the log only.
    log.error({ ...context, err: original }, appError?.message ?? 'unhandled error');
  } else {
    // Expected client errors: no stack, they are not bugs.
    log.warn(context, appError?.message ?? 'request failed');
  }
}

export interface ErrorResponse {
  readonly status: number;
  readonly body: ApiErrorBody;
  readonly retryAfterSeconds?: number;
  /** The normalized domain error, if the failure was recognised. */
  readonly appError: AppError | undefined;
}

/**
 * Pure mapping from any thrown value to the client-safe status + body. Shared
 * by the JSON envelope and the SSE error frame, so both expose exactly the
 * same information (e.g. AgentMaxStepsExceededError -> 422 with { maxSteps }).
 */
export function buildErrorResponse(error: unknown, bodyLimit: string, exposeInternalDetails: boolean): ErrorResponse {
  const appError = normalizeError(error, bodyLimit);
  const retry = appError?.retryAfterSeconds === undefined ? {} : { retryAfterSeconds: appError.retryAfterSeconds };

  if (appError !== undefined && appError.isOperational) {
    return {
      status: appError.statusCode,
      body: {
        code: appError.code,
        message: appError.message,
        ...(appError.details === undefined ? {} : { details: appError.details }),
      },
      ...retry,
      appError,
    };
  }
  // Non-operational / unknown: generic body. Outside production only, the
  // top-level message (never the stack) is included to speed up debugging.
  return {
    status: 500,
    body: {
      ...GENERIC_500,
      ...(exposeInternalDetails && error instanceof Error
        ? { details: { debugMessage: error.message, errorCode: appError?.code } }
        : {}),
    },
    ...retry,
    appError,
  };
}

export const globalErrorHandler =
  (bodyLimit: string, exposeInternalDetails: boolean): ErrorRequestHandler =>
  (error: unknown, _req, res, next) => {
    if (res.headersSent) {
      // Already answered (e.g. the request timed out while a handler was running).
      if (res.writableEnded) {
        res.locals.log?.warn({ err: error, traceId: res.locals.traceId }, 'error after response was sent');
        return;
      }
      // SSE stream in progress: finish it with an `event: error` frame.
      if (isEventStream(res)) {
        const streamed = buildErrorResponse(error, bodyLimit, exposeInternalDetails);
        logError(res, streamed.status, streamed.appError, error);
        endSseWithError(res, streamed.status, streamed.body);
        return;
      }
      // Any other partial response: delegate so Express destroys the socket.
      next(error);
      return;
    }

    const response = buildErrorResponse(error, bodyLimit, exposeInternalDetails);
    logError(res, response.status, response.appError, error);
    if (response.retryAfterSeconds !== undefined && !res.getHeader('Retry-After')) {
      res.setHeader('Retry-After', String(response.retryAfterSeconds));
    }
    sendError(res, response.status, response.body);
  };
