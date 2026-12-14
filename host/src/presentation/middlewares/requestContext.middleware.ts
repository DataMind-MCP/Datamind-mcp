import type { Request, RequestHandler } from 'express';
import type { InflightTracker } from '../../infrastructure/lifecycle/inflightTracker.js';
import { sendError } from '../http/response.js';

export interface RequestContextOptions {
  readonly inflight: InflightTracker;
  readonly timeoutMs: number;
  readonly isDraining: () => boolean;
  /**
   * Per-request budget override. The agent route returns AGENT_STREAM_TIMEOUT_MS
   * plus a grace period: the agent's own deadline fires first and reports
   * properly, this timer is only a backstop.
   */
  readonly timeoutFor?: (req: Request) => number | undefined;
}

/**
 * Per-request lifecycle:
 * - counts the request as in-flight until the response finishes or the socket closes;
 * - exposes an AbortSignal that fires when the client disconnects or the request
 *   exceeds its budget, so downstream LLM/MCP calls can be cancelled;
 * - enforces the budget by answering 503 itself (calling next(err) from a timer
 *   would re-enter the middleware chain while a handler is still running);
 * - sends `Connection: close` while draining so keep-alive clients reconnect
 *   to a healthy instance instead of reusing this one.
 */
export const requestContextMiddleware =
  ({ inflight, timeoutMs, isDraining, timeoutFor }: RequestContextOptions): RequestHandler =>
  (req, res, next) => {
    const budgetMs = timeoutFor?.(req) ?? timeoutMs;
    const controller = new AbortController();
    res.locals.signal = controller.signal;
    inflight.start();

    const timer = setTimeout(() => {
      controller.abort(new Error('request timeout'));
      if (!res.headersSent) {
        res.locals.log?.warn({ timeoutMs: budgetMs }, 'request exceeded its time budget');
        sendError(res, 503, { code: 'SERVICE_UNAVAILABLE', message: 'Request timed out' });
      }
    }, budgetMs);
    timer.unref();

    let done = false;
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
