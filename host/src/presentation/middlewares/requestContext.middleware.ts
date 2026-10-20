import type { RequestHandler } from 'express';
import { ServiceUnavailableError } from '../../domain/errors/AppError.js';
import type { InflightTracker } from '../../infrastructure/lifecycle/inflightTracker.js';

export interface RequestContextOptions {
  readonly inflight: InflightTracker;
  readonly timeoutMs: number;
  readonly isDraining: () => boolean;
}

/**
 * Per-request lifecycle:
 * - counts the request as in-flight until the socket finishes or closes;
 * - exposes an AbortSignal that fires when the client disconnects or the
 *   request exceeds its budget, so LLM/MCP calls can be cancelled downstream;
 * - sends `Connection: close` while draining so keep-alive clients reconnect
 *   to a healthy instance instead of reusing this one.
 */
export const requestContextMiddleware =
  ({ inflight, timeoutMs, isDraining }: RequestContextOptions): RequestHandler =>
  (_req, res, next) => {
    const controller = new AbortController();
    res.locals.signal = controller.signal;

    inflight.start();
    let done = false;
    const timer = setTimeout(() => {
      controller.abort(new Error('request timeout'));
      if (!res.headersSent) next(new ServiceUnavailableError('Request timed out'));
    }, timeoutMs);
    timer.unref();

    const finish = (): void => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (!res.writableFinished) controller.abort(new Error('client disconnected'));
      inflight.finish();
    };
    res.once('finish', finish);
    res.once('close', finish);

    if (isDraining()) res.setHeader('Connection', 'close');
    next();
  };
