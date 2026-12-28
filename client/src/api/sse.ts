/**
 * Fetch-based reader for `POST /analytics/query` with `Accept: text/event-stream`
 * (docs/api/sse-protocol.md). `EventSource` cannot send a body or a Bearer
 * header, so the stream is read from `response.body` with a streaming
 * TextDecoder. One network chunk is never assumed to be one event:
 *
 * - bytes are decoded with `{ stream: true }`, so a UTF-8 character split
 *   across chunks is joined before it is read;
 * - lines end with LF, CRLF or CR (a CR at the very end of a chunk waits for
 *   the next one, in case an LF follows);
 * - a frame ends at a blank line; several frames in one chunk and one frame
 *   over many chunks are both handled; comment lines (`: ping`) are ignored;
 * - every frame is parsed as JSON and validated with the contract schema of its
 *   event; an unknown event, bad JSON or a schema mismatch ends the stream with
 *   an `invalid_response` error;
 * - the stream must end with exactly one `result` or `error` frame; anything
 *   after it is ignored and the reader is cancelled; a stream that ends without
 *   one is `interrupted`.
 */
import { z } from 'zod';
import { ApiError, parseReason, parseRetryAfter } from './errors';
import { parseEnvelope, readJson, type ApiClient, type TokenSource } from './http';
import {
  STREAM_FRAME_SCHEMAS,
  type AnalyticsQueryBody,
  type FinalResponse,
  type StreamFrame,
} from './schemas/stream';

/** Guard against a stream that never sends a frame separator. */
export const MAX_FRAME_CHARS = 1_000_000;

export interface RawFrame {
  readonly event: string;
  readonly data: string;
}

/** Incremental SSE parser (WHATWG event-stream rules, without `id`/`retry` handling). */
export class SseParser {
  readonly #decoder = new TextDecoder('utf-8', { fatal: false, ignoreBOM: false });
  #pending = '';
  #event = '';
  #data: string[] = [];
  #size = 0;

  /** Feed bytes; returns the frames completed by them, in order. */
  push(chunk: Uint8Array): RawFrame[] {
    return this.#lines(this.#decoder.decode(chunk, { stream: true }), false);
  }

  /** End of stream: decode the rest; an unterminated frame is discarded (reported by the caller). */
  end(): { readonly frames: RawFrame[]; readonly incomplete: boolean } {
    const frames = this.#lines(this.#decoder.decode(), true);
    const incomplete = this.#data.length > 0 || this.#event !== '' || this.#pending !== '';
    return { frames, incomplete };
  }

  #lines(text: string, final: boolean): RawFrame[] {
    const frames: RawFrame[] = [];
    let buffer = this.#pending + text;
    this.#pending = '';
    for (;;) {
      const index = buffer.search(/\r\n|\r|\n/);
      if (index < 0) break;
      // A lone CR at the end may be the first half of CRLF: wait for more input.
      if (buffer.charAt(index) === '\r' && index === buffer.length - 1 && !final) break;
      const line = buffer.slice(0, index);
      const width = buffer.startsWith('\r\n', index) ? 2 : 1;
      buffer = buffer.slice(index + width);
      const frame = this.#line(line);
      if (frame) frames.push(frame);
    }
    this.#pending = buffer;
    if (this.#pending.length + this.#size > MAX_FRAME_CHARS) {
      throw new ApiError({ kind: 'invalid_response', code: 'FRAME_TOO_LARGE' });
    }
    return frames;
  }

  #line(line: string): RawFrame | null {
    if (line === '') {
      if (this.#data.length === 0 && this.#event === '') return null;
      const frame = { event: this.#event || 'message', data: this.#data.join('\n') };
      this.#event = '';
      this.#data = [];
      this.#size = 0;
      return frame;
    }
    if (line.startsWith(':')) return null; // comment / heartbeat
    const colon = line.indexOf(':');
    const field = colon < 0 ? line : line.slice(0, colon);
    let value = colon < 0 ? '' : line.slice(colon + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    if (field === 'event') this.#event = value;
    else if (field === 'data') {
      this.#data.push(value);
      this.#size += value.length;
      if (this.#size > MAX_FRAME_CHARS)
        throw new ApiError({ kind: 'invalid_response', code: 'FRAME_TOO_LARGE' });
    }
    // `id`, `retry` and unknown fields are ignored (the Host sends neither).
    return null;
  }
}

/** Validates one raw frame against the contract; throws `invalid_response`. */
export function validateFrame(raw: RawFrame): StreamFrame {
  const name = raw.event;
  if (name !== 'progress' && name !== 'tool' && name !== 'result' && name !== 'error') {
    throw new ApiError({ kind: 'invalid_response', code: 'UNKNOWN_EVENT' });
  }
  let json: unknown;
  try {
    json = JSON.parse(raw.data) as unknown;
  } catch {
    throw new ApiError({ kind: 'invalid_response', code: 'BAD_FRAME_JSON' });
  }
  switch (name) {
    case 'progress':
      return { event: name, data: strict(STREAM_FRAME_SCHEMAS.progress, json) };
    case 'tool':
      return { event: name, data: strict(STREAM_FRAME_SCHEMAS.tool, json) };
    case 'result':
      return { event: name, data: strict(STREAM_FRAME_SCHEMAS.result, json) };
    case 'error':
      return { event: name, data: strict(STREAM_FRAME_SCHEMAS.error, json) };
  }
}

function strict<S extends z.ZodType>(schema: S, json: unknown): z.output<S> {
  const parsed = schema.safeParse(json);
  if (!parsed.success) {
    throw new ApiError({ kind: 'invalid_response', code: 'FRAME_CONTRACT_MISMATCH' });
  }
  return parsed.data;
}

export interface StreamOptions {
  readonly signal?: AbortSignal;
  /** Called for every validated `progress` and `tool` frame, in order. */
  readonly onFrame?: (frame: Extract<StreamFrame, { event: 'progress' | 'tool' }>) => void;
  /** Time until the response headers arrive (the run itself is bounded by the Host). */
  readonly connectTimeoutMs?: number;
}

const CONNECT_TIMEOUT_MS = 15_000;

/**
 * Asks one question and streams the answer. Resolves with the validated final
 * result; rejects with ApiError for a JSON error before the stream (including
 * 401 after one shared refresh and one retry), an `error` frame, a contract
 * violation, cancellation, a network failure or an interrupted stream.
 */
export async function streamAnalyticsQuery(
  client: ApiClient,
  tokens: TokenSource,
  body: AnalyticsQueryBody,
  options: StreamOptions = {},
): Promise<FinalResponse> {
  const open = async () => {
    const { response, signal, timedOut } = await client.fetchRaw(
      client.url('/analytics/query'),
      {
        method: 'POST',
        headers: client.headers({ auth: 'bearer', json: true, accept: 'text/event-stream' }),
        body: JSON.stringify(body),
        withCookie: false,
      },
      options.signal,
      options.connectTimeoutMs ?? CONNECT_TIMEOUT_MS,
    );
    return { response, signal, timedOut };
  };

  let opened = await open();
  let retried = false;
  if (opened.response.status === 401) {
    const error = await jsonError(opened.response);
    if (error.code !== 'UNAUTHORIZED' || !(await tokens.refresh())) throw error;
    // One shared refresh, then exactly one retry of the question.
    opened = await open();
    retried = true;
  }
  const { response } = opened;
  const type = response.headers.get('content-type') ?? '';
  if (!response.ok || !type.toLowerCase().startsWith('text/event-stream')) {
    const error = await jsonError(response);
    if (retried && error.status === 401) tokens.expire('expired');
    throw error;
  }
  if (!response.body) throw new ApiError({ kind: 'invalid_response', code: 'NO_STREAM_BODY' });
  return readStream(response.body, options);
}

async function jsonError(response: Response): Promise<ApiError> {
  try {
    parseEnvelope(response, await readJson(response), z.unknown());
  } catch (error) {
    if (error instanceof ApiError) return error;
  }
  return new ApiError({
    kind: 'invalid_response',
    status: response.status,
    code: 'CONTRACT_MISMATCH',
    retryAfterSeconds: parseRetryAfter(response.headers.get('retry-after')),
  });
}

/** Reads and validates frames until the terminal frame. Exported for tests. */
export async function readStream(
  stream: ReadableStream<Uint8Array>,
  options: StreamOptions = {},
): Promise<FinalResponse> {
  const reader = stream.getReader();
  const parser = new SseParser();
  const signal = options.signal;
  const abort = () => {
    void reader.cancel().catch(() => undefined);
  };
  signal?.addEventListener('abort', abort, { once: true });
  try {
    for (;;) {
      if (signal?.aborted) throw new ApiError({ kind: 'aborted', code: 'ABORTED' });
      let chunk: ReadableStreamReadResult<Uint8Array>;
      try {
        chunk = await reader.read();
      } catch {
        if (signal?.aborted) throw new ApiError({ kind: 'aborted', code: 'ABORTED' });
        throw new ApiError({ kind: 'network', code: 'STREAM_NETWORK_ERROR' });
      }
      const frames = chunk.done ? parser.end().frames : parser.push(chunk.value);
      for (const raw of frames) {
        const frame = validateFrame(raw);
        if (frame.event === 'result') return frame.data;
        if (frame.event === 'error') {
          throw new ApiError({
            kind: 'http',
            status: frame.data.status,
            code: frame.data.error.code,
            traceId: frame.data.meta.traceId,
            // The fixed failure reason (allow-listed), so the message can name the cause.
            reason: parseReason(frame.data.error.details),
          });
        }
        options.onFrame?.(frame);
      }
      if (chunk.done) {
        if (signal?.aborted) throw new ApiError({ kind: 'aborted', code: 'ABORTED' });
        throw new ApiError({ kind: 'interrupted', code: 'STREAM_INTERRUPTED' });
      }
    }
  } finally {
    signal?.removeEventListener('abort', abort);
    // Stop reading after the terminal frame (or an error); frames after it are ignored.
    void reader.cancel().catch(() => undefined);
  }
}
