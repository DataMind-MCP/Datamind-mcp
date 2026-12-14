/**
 * Server-Sent Events framing.
 *
 * Once a stream has started (headers sent), errors can no longer change the
 * HTTP status, so they are delivered as a final `event: error` frame carrying
 * the same safe error body the JSON envelope would carry, and the stream ends.
 */
import type { Response } from 'express';
import { buildMeta, type ApiErrorBody, type ResponseMeta } from './response.js';

export const SSE_CONTENT_TYPE = 'text/event-stream';

const EVENT_NAME_RE = /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/;

/** Payload of the terminal `event: error` frame. */
export interface SseErrorPayload {
  /** The status the request would have had as a plain JSON response. */
  readonly status: number;
  readonly error: ApiErrorBody;
  readonly meta: ResponseMeta;
}

/** One SSE frame: `event:`, optional `id:`, one `data:` line per payload line, blank line. */
export function formatSseEvent(event: string, data: unknown, id?: string): string {
  if (!EVENT_NAME_RE.test(event)) throw new RangeError('Invalid SSE event name');
  if (id !== undefined && /[\r\n]/.test(id)) throw new RangeError('SSE id must be a single line');
  const lines = [`event: ${event}`];
  if (id !== undefined) lines.push(`id: ${id}`);
  // JSON.stringify never emits raw newlines; the split is a guard for other payloads.
  for (const line of (JSON.stringify(data) ?? 'null').split(/\r?\n/)) lines.push(`data: ${line}`);
  return `${lines.join('\n')}\n\n`;
}

export const isEventStream = (res: Response): boolean =>
  String(res.getHeader('Content-Type') ?? '')
    .toLowerCase()
    .startsWith(SSE_CONTENT_TYPE);

export function formatSseErrorFrame(res: Response, status: number, error: ApiErrorBody): string {
  const payload: SseErrorPayload = { status, error, meta: buildMeta(res) };
  return formatSseEvent('error', payload);
}

/** Write the terminal error frame and close the stream (no-op once the client is gone). */
export function endSseWithError(res: Response, status: number, error: ApiErrorBody): void {
  if (res.writableEnded || res.destroyed) return;
  res.write(formatSseErrorFrame(res, status, error));
  res.end();
}
