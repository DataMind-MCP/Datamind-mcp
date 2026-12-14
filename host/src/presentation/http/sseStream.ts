/**
 * One open SSE response, plus a registry of all open ones so graceful
 * shutdown can end each with a terminal `event: error` frame (instead of
 * cutting the socket) and abort the agent run behind it.
 */
import type { Response } from 'express';
import { ServiceUnavailableError } from '../../domain/errors/AppError.js';
import { SSE_CONTENT_TYPE, endSseWithError, formatSseEvent } from './sse.js';

/** Comment frames keep proxies (ALB idle timeout 60 s, Nginx) from closing a quiet stream. */
export const SSE_HEARTBEAT_MS = 15_000;
export const SHUTDOWN_MESSAGE = 'The server is shutting down; please retry';

export class SseStream {
  private readonly controller = new AbortController();
  private heartbeat: NodeJS.Timeout | undefined;
  private closed = false;

  constructor(
    private readonly res: Response,
    private readonly onClosed: (stream: SseStream) => void,
    private readonly heartbeatMs = SSE_HEARTBEAT_MS,
  ) {}

  /** Aborted when the server terminates this stream (shutdown). */
  get signal(): AbortSignal {
    return this.controller.signal;
  }

  /** false once the stream ended, was terminated, or the client disconnected. */
  get isWritable(): boolean {
    return !this.closed && !this.res.writableEnded && !this.res.destroyed;
  }

  open(): this {
    const { res } = this;
    res.status(200);
    res.setHeader('Content-Type', `${SSE_CONTENT_TYPE}; charset=utf-8`);
    res.setHeader('Cache-Control', 'no-store, no-transform');
    // Nginx: do not buffer the stream.
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();
    this.heartbeat = setInterval(() => {
      if (this.isWritable) res.write(': ping\n\n');
    }, this.heartbeatMs);
    this.heartbeat.unref();
    res.once('close', () => this.dispose());
    return this;
  }

  send(event: string, data: unknown): void {
    if (this.isWritable) this.res.write(formatSseEvent(event, data));
  }

  end(): void {
    if (this.isWritable) this.res.end();
    this.dispose();
  }

  /** Shutdown path: terminal error frame, then abort whatever is still producing events. */
  terminate(error: ServiceUnavailableError): void {
    if (this.isWritable) {
      endSseWithError(this.res, error.statusCode, { code: error.code, message: error.message });
    }
    this.dispose();
    this.controller.abort(error);
  }

  private dispose(): void {
    if (this.closed) return;
    this.closed = true;
    clearInterval(this.heartbeat);
    this.onClosed(this);
  }
}

export class SseStreamRegistry {
  private readonly streams = new Set<SseStream>();

  constructor(private readonly heartbeatMs = SSE_HEARTBEAT_MS) {}

  get size(): number {
    return this.streams.size;
  }

  /** Send the SSE headers and track the stream until it closes. */
  open(res: Response): SseStream {
    const stream = new SseStream(res, (closed) => this.streams.delete(closed), this.heartbeatMs);
    this.streams.add(stream);
    return stream.open();
  }

  /** Graceful shutdown: end every open stream with `event: error` (503). Returns how many were open. */
  closeAll(message = SHUTDOWN_MESSAGE): number {
    const open = [...this.streams];
    const error = new ServiceUnavailableError(message);
    for (const stream of open) stream.terminate(error);
    return open.length;
  }
}
