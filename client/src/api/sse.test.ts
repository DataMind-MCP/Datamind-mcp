import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { API, fail } from '../test/fakeHost';
import { server } from '../test/msw';
import { ApiError } from './errors';
import { ApiClient } from './http';
import { MAX_FRAME_CHARS, readStream, SseParser, streamAnalyticsQuery, validateFrame } from './sse';

const encoder = new TextEncoder();
const enc = (text: string) => encoder.encode(text);

const RESULT = {
  summary: 'Found 5 customers (enterprise) — total monthly spend 36,900 €. ✓',
  tableData: {
    columns: [{ key: 'planTier', label: 'Plan' }],
    rows: [{ planTier: 'enterprise' }],
  },
  chartConfig: null,
  executionTrace: [
    {
      step: 1,
      tool: 'get_customer_metrics',
      status: 'success',
      durationMs: 51,
      summary: '5 customers returned',
    },
  ],
  meta: { demoFallbackMode: true, llmProvider: 'local-rule' },
};

const frame = (event: string, data: unknown) =>
  `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

/** The real transcript of docs/api/sse-protocol.md section 4 (result shortened). */
const TRANSCRIPT =
  frame('progress', { stage: 'started' }) +
  ': ping\n\n' +
  frame('progress', {
    stage: 'tools_discovered',
    tools: ['get_customer_metrics', 'retrieve_domain_context'],
  }) +
  frame('progress', { stage: 'thinking', step: 1 }) +
  frame('tool', RESULT.executionTrace[0]) +
  frame('progress', { stage: 'answering', step: 2 }) +
  frame('result', RESULT);

function streamOf(chunks: readonly Uint8Array[]): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    },
  });
}

/** Splits bytes into pieces of `size` (1 = byte by byte). */
function split(bytes: Uint8Array, size: number): Uint8Array[] {
  const out: Uint8Array[] = [];
  for (let i = 0; i < bytes.length; i += size) out.push(bytes.slice(i, i + size));
  return out;
}

function parseAll(chunks: readonly Uint8Array[]) {
  const parser = new SseParser();
  const frames = chunks.flatMap((chunk) => parser.push(chunk));
  const end = parser.end();
  return { frames: [...frames, ...end.frames], incomplete: end.incomplete };
}

async function caught(promise: Promise<unknown>): Promise<ApiError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ApiError) return error;
    throw error;
  }
  throw new Error('expected an ApiError');
}

describe('SseParser chunk boundaries', () => {
  const whole = parseAll([enc(TRANSCRIPT)]);

  it('reads several frames from one chunk and skips heartbeat comments', () => {
    expect(whole.frames.map((f) => f.event)).toEqual([
      'progress',
      'progress',
      'progress',
      'tool',
      'progress',
      'result',
    ]);
    expect(whole.incomplete).toBe(false);
  });

  it.each([1, 2, 3, 7, 64])('gives the same frames when the bytes arrive %i at a time', (size) => {
    expect(parseAll(split(enc(TRANSCRIPT), size))).toEqual(whole);
  });

  it('joins a UTF-8 character split across chunks', () => {
    const bytes = enc(frame('result', RESULT));
    // Find the 3-byte "—" (E2 80 94) and cut inside it.
    const at = bytes.findIndex(
      (b, i) => b === 0xe2 && bytes[i + 1] === 0x80 && bytes[i + 2] === 0x94,
    );
    expect(at).toBeGreaterThan(0);
    const { frames } = parseAll([
      bytes.slice(0, at + 1),
      bytes.slice(at + 1, at + 2),
      bytes.slice(at + 2),
    ]);
    expect(frames).toHaveLength(1);
    expect(JSON.parse(frames[0]?.data ?? '')).toEqual(RESULT);
  });

  it('accepts CRLF and CR line endings, including a CR at the end of a chunk', () => {
    const crlf = TRANSCRIPT.replaceAll('\n', '\r\n');
    const cr = TRANSCRIPT.replaceAll('\n', '\r');
    expect(parseAll([enc(crlf)])).toEqual(whole);
    expect(parseAll([enc(cr)])).toEqual(whole);
    const bytes = enc(crlf);
    const cut = bytes.indexOf(0x0d) + 1; // right after the first CR
    expect(parseAll([bytes.slice(0, cut), bytes.slice(cut)])).toEqual(whole);
  });

  it('joins multi-line data with newlines and strips one leading space only', () => {
    const { frames } = parseAll([enc('event: x\ndata:a\ndata:  b\n\n')]);
    expect(frames).toEqual([{ event: 'x', data: 'a\n b' }]);
  });

  it('reports an unterminated frame at the end of the stream', () => {
    const text = frame('progress', { stage: 'started' }) + 'event: result\ndata: {"summ';
    const { frames, incomplete } = parseAll([enc(text)]);
    expect(frames).toHaveLength(1);
    expect(incomplete).toBe(true);
  });

  it('refuses a frame larger than the limit', () => {
    const parser = new SseParser();
    expect(() => parser.push(enc(`data: ${'x'.repeat(MAX_FRAME_CHARS + 1)}`))).toThrow(ApiError);
  });
});

describe('validateFrame', () => {
  it('validates each event against the contract', () => {
    expect(validateFrame({ event: 'progress', data: '{"stage":"started"}' })).toEqual({
      event: 'progress',
      data: { stage: 'started' },
    });
  });

  it.each([
    ['unknown event', { event: 'message', data: '{}' }, 'UNKNOWN_EVENT'],
    ['malformed JSON', { event: 'tool', data: '{"step":' }, 'BAD_FRAME_JSON'],
    [
      'extra key',
      { event: 'progress', data: '{"stage":"started","debug":"x"}' },
      'FRAME_CONTRACT_MISMATCH',
    ],
    ['wrong stage', { event: 'progress', data: '{"stage":"done"}' }, 'FRAME_CONTRACT_MISMATCH'],
    ['incomplete result', { event: 'result', data: '{"summary":"x"}' }, 'FRAME_CONTRACT_MISMATCH'],
  ])('rejects %s', (_name, raw, code) => {
    expect(() => validateFrame(raw)).toThrow(
      expect.objectContaining({ kind: 'invalid_response', code }),
    );
  });
});

describe('readStream', () => {
  it('passes progress and tool frames in order and resolves with the validated result', async () => {
    const onFrame = vi.fn<(frame: { readonly event: string }) => void>();
    const result = await readStream(streamOf(split(enc(TRANSCRIPT), 5)), { onFrame });
    expect(result).toEqual(RESULT);
    expect(onFrame.mock.calls.map(([f]) => f.event)).toEqual([
      'progress',
      'progress',
      'progress',
      'tool',
      'progress',
    ]);
  });

  it('turns an error frame into a safe ApiError with its status, code and reference id', async () => {
    const text =
      frame('progress', { stage: 'started' }) +
      frame('error', {
        status: 504,
        error: {
          code: 'AGENT_DEADLINE_EXCEEDED',
          message: 'raw server text',
          details: { timeoutMs: 90000 },
        },
        meta: { traceId: 'trace-stream-1', timestamp: '2026-12-22T10:00:00.000Z' },
      });
    const error = await caught(readStream(streamOf([enc(text)])));
    expect(error).toMatchObject({
      kind: 'http',
      status: 504,
      code: 'AGENT_DEADLINE_EXCEEDED',
      traceId: 'trace-stream-1',
    });
    expect(error.message).toBe('The question took too long to answer. Try narrowing it.');
  });

  it('keeps details.reason of an error frame, so an LLM failure names its cause (not the provider text)', async () => {
    const text = frame('error', {
      status: 502,
      error: {
        code: 'LLM_UPSTREAM_ERROR',
        message: '`tool calling` is not supported with this model',
        details: { provider: 'groq', reason: 'model' },
      },
      meta: { traceId: 'trace-stream-2', timestamp: '2026-12-29T10:00:00.000Z' },
    });
    const error = await caught(readStream(streamOf([enc(text)])));
    expect(error).toMatchObject({
      code: 'LLM_UPSTREAM_ERROR',
      reason: 'model',
      traceId: 'trace-stream-2',
    });
    expect(error.message).toMatch(/does not support tool calling/);
    expect(error.message).not.toContain('`tool calling`');
  });

  it('reports a stream that ends without result or error as interrupted', async () => {
    const error = await caught(
      readStream(streamOf([enc(frame('progress', { stage: 'started' }))])),
    );
    expect(error.kind).toBe('interrupted');
    expect(error.retryable).toBe(true);
  });

  it('stops at the terminal frame and ignores anything after it', async () => {
    const text = TRANSCRIPT + frame('progress', { stage: 'thinking', step: 9 }) + 'garbage';
    const onFrame = vi.fn();
    await expect(readStream(streamOf([enc(text)]), { onFrame })).resolves.toEqual(RESULT);
    expect(onFrame).toHaveBeenCalledTimes(5);
  });

  it('fails closed on a malformed frame', async () => {
    const text =
      frame('progress', { stage: 'started' }) +
      'event: tool\ndata: not json\n\n' +
      frame('result', RESULT);
    expect((await caught(readStream(streamOf([enc(text)])))).code).toBe('BAD_FRAME_JSON');
  });

  it('is cancelled by the signal while waiting for the next chunk', async () => {
    const controller = new AbortController();
    let cancelled = false;
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(enc(frame('progress', { stage: 'started' })));
      },
      cancel() {
        cancelled = true;
      },
    });
    const pending = readStream(stream, {
      signal: controller.signal,
      onFrame: () => {
        controller.abort();
      },
    });
    const error = await caught(pending);
    expect(error.kind).toBe('aborted');
    expect(cancelled).toBe(true);
  });

  it('reports a connection drop in the middle of the stream as a network error', async () => {
    let breakStream: (error: unknown) => void = () => undefined;
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(enc(frame('progress', { stage: 'started' })));
        breakStream = (error) => {
          c.error(error);
        };
      },
    });
    const onFrame = vi.fn(() => {
      breakStream(new TypeError('network'));
    });
    const error = await caught(readStream(stream, { onFrame }));
    expect(error.kind).toBe('network');
    expect(error.code).toBe('STREAM_NETWORK_ERROR');
    // The first frame was delivered before the connection dropped.
    expect(onFrame).toHaveBeenCalledTimes(1);
  });
});

describe('streamAnalyticsQuery (fetch + POST + Bearer)', () => {
  function sseResponse(text: string) {
    return new HttpResponse(streamOf(split(enc(text), 9)), {
      headers: { 'content-type': 'text/event-stream; charset=utf-8' },
    });
  }

  function tokensFor(initial: string) {
    const tokens = {
      token: initial,
      getAccessToken: () => tokens.token,
      refresh: vi.fn(() => {
        tokens.token = 'fresh-token-0123456789';
        return Promise.resolve(true);
      }),
      expire: vi.fn(),
    };
    return tokens;
  }

  it('posts the question with the Bearer token and Accept: text/event-stream', async () => {
    let seen: Request | undefined;
    let body: unknown;
    server.use(
      http.post(`${API}/analytics/query`, async ({ request }) => {
        seen = request;
        body = await request.json();
        return sseResponse(TRANSCRIPT);
      }),
    );
    const client = new ApiClient({ baseUrl: '/api/v1' });
    const tokens = tokensFor('token-0123456789-abcd');
    client.setTokenSource(tokens);
    const result = await streamAnalyticsQuery(client, tokens, { prompt: 'Total monthly spend' });
    expect(result).toEqual(RESULT);
    expect(seen?.headers.get('accept')).toBe('text/event-stream');
    expect(seen?.headers.get('authorization')).toBe('Bearer token-0123456789-abcd');
    expect(body).toEqual({ prompt: 'Total monthly spend' });
  });

  it('reads a JSON error sent before the stream opens (429 with Retry-After)', async () => {
    server.use(
      http.post(`${API}/analytics/query`, () =>
        fail(429, 'CONCURRENT_QUERY_LIMIT', { 'Retry-After': '5' }),
      ),
    );
    const client = new ApiClient({ baseUrl: '/api/v1' });
    const tokens = tokensFor('token-0123456789-abcd');
    client.setTokenSource(tokens);
    const error = await caught(streamAnalyticsQuery(client, tokens, { prompt: 'x' }));
    expect(error).toMatchObject({
      status: 429,
      code: 'CONCURRENT_QUERY_LIMIT',
      retryAfterSeconds: 5,
    });
    expect(tokens.refresh).not.toHaveBeenCalled();
  });

  it('refreshes once on 401 and retries the question once', async () => {
    let calls = 0;
    server.use(
      http.post(`${API}/analytics/query`, ({ request }) => {
        calls += 1;
        return request.headers.get('authorization') === 'Bearer fresh-token-0123456789'
          ? sseResponse(TRANSCRIPT)
          : fail(401, 'UNAUTHORIZED');
      }),
    );
    const client = new ApiClient({ baseUrl: '/api/v1' });
    const tokens = tokensFor('stale-token-0123456789');
    client.setTokenSource(tokens);
    await expect(streamAnalyticsQuery(client, tokens, { prompt: 'x' })).resolves.toEqual(RESULT);
    expect(calls).toBe(2);
    expect(tokens.refresh).toHaveBeenCalledTimes(1);
  });

  it('does not loop when the retry is also 401: the session ends', async () => {
    let calls = 0;
    server.use(
      http.post(`${API}/analytics/query`, () => {
        calls += 1;
        return fail(401, 'UNAUTHORIZED');
      }),
    );
    const client = new ApiClient({ baseUrl: '/api/v1' });
    const tokens = tokensFor('stale-token-0123456789');
    client.setTokenSource(tokens);
    expect((await caught(streamAnalyticsQuery(client, tokens, { prompt: 'x' }))).status).toBe(401);
    expect(calls).toBe(2);
    expect(tokens.expire).toHaveBeenCalledWith('expired');
  });
});
