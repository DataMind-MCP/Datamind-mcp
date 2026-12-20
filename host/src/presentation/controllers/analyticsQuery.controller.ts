/**
 * POST {API_PREFIX}/analytics/query
 *
 * Content negotiation:
 * - `Accept: text/event-stream` -> SSE: progress and tool events, then `result`.
 * - anything else               -> one JSON envelope with the final result.
 *
 * Both modes run service.prepare() first (semantic validation, prompt
 * firewall, RBAC, session creation). Nothing is written before it succeeds, so
 * every 4xx/5xx up to that point is a normal JSON error with the real status.
 * Only failures after the stream opened become a terminal `event: error`.
 */
import type { Request, RequestHandler } from 'express';
import type { AnalyticsQueryService } from '../../application/services/analyticsQuery.service.js';
import { UnauthorizedError } from '../../domain/errors/AppError.js';
import { asyncHandler } from '../http/asyncHandler.js';
import { sendResponse } from '../http/response.js';
import { SSE_CONTENT_TYPE } from '../http/sse.js';
import type { SseStreamRegistry } from '../http/sseStream.js';
import { getValidated } from '../validators/validateRequest.js';
import { analyticsQuerySchemas } from '../validators/schemas/analyticsQuery.schema.js';

export interface AnalyticsQueryControllerDependencies {
  readonly service: AnalyticsQueryService;
  readonly streams: SseStreamRegistry;
}

export const wantsEventStream = (req: Request): boolean =>
  (req.get('accept') ?? '').toLowerCase().includes(SSE_CONTENT_TYPE);

export const createAnalyticsQuery = ({ service, streams }: AnalyticsQueryControllerDependencies): RequestHandler =>
  asyncHandler(async (req, res, next) => {
    const principal = res.locals.principal;
    if (!principal) throw new UnauthorizedError();
    const { body } = getValidated(res.locals, analyticsQuerySchemas);

    // Throws before any byte is sent: JSON error with the real status.
    const prepared = await service.prepare(principal, body, { traceId: res.locals.traceId, signal: res.locals.signal });

    if (!wantsEventStream(req)) {
      const result = await service.run(prepared, { signal: res.locals.signal });
      // The backstop timer may have answered already.
      if (res.headersSent) return;
      sendResponse(res, 200, result);
      return;
    }

    const stream = streams.open(res);
    try {
      const result = await service.run(prepared, {
        // Client disconnect (res 'close' before the end) or shutdown stops the agent.
        signal: AbortSignal.any([res.locals.signal, stream.signal]),
        onEvent: (event) => stream.send(event.type, event.data),
      });
      stream.send('result', result);
      stream.end();
    } catch (error) {
      // Client gone, or shutdown already sent the terminal frame: nothing more to write.
      if (!stream.isWritable) return;
      // Headers are sent, so the error handler ends the stream with `event: error`.
      next(error);
    }
  });
