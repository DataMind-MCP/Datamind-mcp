import type { Response } from 'express';

export interface ResponseMeta {
  readonly traceId: string;
  readonly instanceId?: string;
  readonly timestamp: string;
}

export interface ApiErrorBody {
  readonly code: string;
  readonly message: string;
  readonly details?: unknown;
}

/** Every response (success or failure) uses this single envelope. */
export interface ApiEnvelope<T> {
  readonly success: boolean;
  readonly data: T | null;
  readonly meta: ResponseMeta;
  readonly error: ApiErrorBody | null;
}

export const buildMeta = (res: Response): ResponseMeta => ({
  traceId: res.locals.traceId,
  ...(res.locals.instanceId === undefined ? {} : { instanceId: res.locals.instanceId }),
  timestamp: new Date().toISOString(),
});

export function sendResponse<T>(res: Response, statusCode: number, data: T): void {
  const body: ApiEnvelope<T> = { success: true, data, meta: buildMeta(res), error: null };
  // Analytics answers are user-specific; never let a shared cache store them.
  res.setHeader('Cache-Control', 'no-store');
  res.status(statusCode).json(body);
}

export function sendError(res: Response, statusCode: number, error: ApiErrorBody): void {
  const body: ApiEnvelope<null> = { success: false, data: null, meta: buildMeta(res), error };
  res.setHeader('Cache-Control', 'no-store');
  res.status(statusCode).json(body);
}
