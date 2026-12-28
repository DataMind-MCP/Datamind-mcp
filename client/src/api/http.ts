/**
 * The only module that calls `fetch` for JSON (ESLint enforces it; the stream
 * reader in sse.ts is the other one). Rules (Requirement 7.3, 7.4):
 *
 * - Same origin only: every URL is `<page origin><apiBaseUrl><path>`; anything
 *   that would leave the origin throws before a request is made.
 * - Access token from memory (TokenSource), sent as a Bearer header; the refresh
 *   token never passes through JavaScript (HttpOnly cookie, auth routes only).
 * - Every response is parsed with the strict envelope and `data` schema; a body
 *   that does not match is an `invalid_response` error, never half-used data.
 * - A 401 `UNAUTHORIZED` on a Bearer request triggers one shared refresh
 *   (single flight in the TokenSource) and at most one retry of that request.
 * - Timeout and caller cancellation through AbortSignal; errors normalised to
 *   ApiError with a safe message, the status, the code and the trace id.
 * - X-Correlation-ID on every request (the Host echoes it as meta.traceId).
 */
import type { z } from 'zod';
import { ApiError, parseIssues, parseReason, parseRetryAfter } from './errors';
import { errorEnvelopeSchema, successEnvelope, type ResponseMeta } from './schemas/envelope';

export const DEFAULT_TIMEOUT_MS = 15_000;

export interface TokenSource {
  /** Current access token, or undefined when signed out. Never logged. */
  getAccessToken(): string | undefined;
  /** One shared refresh for every caller; resolves true when a new token is ready. */
  refresh(): Promise<boolean>;
  /** The Host refused a fresh token: end the session (safe unauthenticated state). */
  expire(reason: 'expired'): void;
}

export type QueryValue = string | number | boolean | readonly string[] | undefined;

export interface RequestOptions {
  readonly method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  readonly query?: Readonly<Record<string, QueryValue>>;
  readonly body?: unknown;
  readonly signal?: AbortSignal | undefined;
  readonly timeoutMs?: number;
  /** `bearer` (default) sends the access token; `none` sends no Authorization header. */
  readonly auth?: 'bearer' | 'none';
  /** Auth routes send the refresh cookie (`same-origin`); everything else sends no cookie. */
  readonly withCookie?: boolean;
}

export interface ApiResult<T> {
  readonly data: T;
  readonly meta: ResponseMeta;
}

export interface ApiClientOptions {
  /** Same-origin path prefix, e.g. `/api/v1`. */
  readonly baseUrl: string;
  readonly fetch?: typeof fetch;
  /** The page origin (tests may set it). */
  readonly origin?: () => string;
  readonly newId?: () => string;
}

const SAFE_SEGMENT = /^[A-Za-z0-9_~:@-][A-Za-z0-9._~:@-]*$/;

/** `/seg/seg...`: no empty segments, no `.`/`..`, no characters that need encoding. */
function isSafePath(path: string): boolean {
  if (!path.startsWith('/') || path.length > 512) return false;
  return path
    .slice(1)
    .split('/')
    .every((segment) => SAFE_SEGMENT.test(segment) && !segment.includes('..'));
}

export class ApiClient {
  private tokens: TokenSource | undefined;
  private readonly fetchImpl: typeof fetch;
  private readonly origin: () => string;
  private readonly newId: () => string;

  constructor(private readonly options: ApiClientOptions) {
    // Bound here so `this` is never the client inside fetch. This module and
    // sse.ts are the only files ESLint allows to touch the network.
    this.fetchImpl = options.fetch ?? fetch.bind(globalThis);
    this.origin = options.origin ?? (() => window.location.origin);
    this.newId = options.newId ?? (() => crypto.randomUUID());
  }

  setTokenSource(tokens: TokenSource): void {
    this.tokens = tokens;
  }

  /** Same-origin URL for `path` (which starts with `/`), or a thrown error. */
  url(path: string, query?: RequestOptions['query']): URL {
    if (!isSafePath(path)) {
      throw new Error('API path must be a plain absolute path');
    }
    const origin = this.origin();
    const url = new URL(`${this.options.baseUrl}${path}`, origin);
    if (url.origin !== origin) throw new Error('API requests must stay on the page origin');
    for (const [key, value] of Object.entries(query ?? {})) {
      if (value === undefined) continue;
      // The contract encodes list query values as comma-separated strings.
      url.searchParams.set(key, Array.isArray(value) ? value.join(',') : String(value));
    }
    return url;
  }

  /** Headers for a request; the Authorization value is never stored elsewhere. */
  headers(options: {
    readonly auth: 'bearer' | 'none';
    readonly json: boolean;
    readonly accept: string;
  }): Headers {
    const headers = new Headers({ Accept: options.accept, 'X-Correlation-ID': this.newId() });
    if (options.json) headers.set('Content-Type', 'application/json');
    const token = options.auth === 'bearer' ? this.tokens?.getAccessToken() : undefined;
    if (token) headers.set('Authorization', `Bearer ${token}`);
    return headers;
  }

  async request<S extends z.ZodType>(
    path: string,
    schema: S,
    options: RequestOptions = {},
  ): Promise<ApiResult<z.output<S>>> {
    return this.withRefresh(options, () => this.send(path, schema, options));
  }

  /**
   * A request whose success is `204 No Content` (REST 1.1.0
   * `admin.aiProviders.remove`, the only Host response without an envelope).
   * Any other 2xx is a contract violation; errors are the usual envelope.
   */
  async requestNoContent(path: string, options: RequestOptions = {}): Promise<void> {
    return this.withRefresh(options, () => this.sendNoContent(path, options));
  }

  /** On a 401 `UNAUTHORIZED` to a Bearer request: one shared refresh, then exactly one retry. */
  private async withRefresh<T>(options: RequestOptions, call: () => Promise<T>): Promise<T> {
    try {
      return await call();
    } catch (error) {
      const unauthorized =
        error instanceof ApiError && error.status === 401 && error.code === 'UNAUTHORIZED';
      if (!unauthorized || (options.auth ?? 'bearer') !== 'bearer' || !this.tokens) throw error;
      const refreshed = await this.tokens.refresh();
      if (!refreshed) throw error;
      try {
        return await call();
      } catch (retryError) {
        if (retryError instanceof ApiError && retryError.status === 401)
          this.tokens.expire('expired');
        throw retryError;
      }
    }
  }

  /**
   * One fetch with timeout and cancellation. Returns the raw Response for the
   * stream reader; maps transport failures to ApiError.
   */
  async fetchRaw(
    url: URL,
    init: {
      readonly method: string;
      readonly headers: Headers;
      readonly body?: string;
      readonly withCookie: boolean;
    },
    signal: AbortSignal | undefined,
    timeoutMs: number,
  ): Promise<{ response: Response; signal: AbortSignal; timedOut: () => boolean }> {
    if (signal?.aborted) throw new ApiError({ kind: 'aborted', code: 'ABORTED' });
    const timeout = AbortSignal.timeout(timeoutMs);
    const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
    const timedOut = () => timeout.aborted && !(signal?.aborted ?? false);
    try {
      const response = await this.fetchImpl(url, {
        method: init.method,
        headers: init.headers,
        body: init.body ?? null,
        signal: combined,
        credentials: init.withCookie ? 'same-origin' : 'omit',
        cache: 'no-store',
        redirect: 'error',
        referrerPolicy: 'no-referrer',
      });
      return { response, signal: combined, timedOut };
    } catch {
      throw transportError(signal, timedOut());
    }
  }

  private async send<S extends z.ZodType>(
    path: string,
    schema: S,
    options: RequestOptions,
  ): Promise<ApiResult<z.output<S>>> {
    const auth = options.auth ?? 'bearer';
    const hasBody = options.body !== undefined;
    const { response, timedOut } = await this.fetchRaw(
      this.url(path, options.query),
      {
        method: options.method ?? (hasBody ? 'POST' : 'GET'),
        headers: this.headers({ auth, json: hasBody, accept: 'application/json' }),
        ...(hasBody ? { body: JSON.stringify(options.body) } : {}),
        withCookie: options.withCookie ?? false,
      },
      options.signal,
      options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    );
    let payload: unknown;
    try {
      payload = await readJson(response);
    } catch (error) {
      if (error instanceof ApiError) throw error;
      throw transportError(options.signal, timedOut());
    }
    return parseEnvelope(response, payload, schema);
  }

  private async sendNoContent(path: string, options: RequestOptions): Promise<void> {
    const auth = options.auth ?? 'bearer';
    const hasBody = options.body !== undefined;
    const { response, timedOut } = await this.fetchRaw(
      this.url(path, options.query),
      {
        method: options.method ?? (hasBody ? 'POST' : 'GET'),
        headers: this.headers({ auth, json: hasBody, accept: 'application/json' }),
        ...(hasBody ? { body: JSON.stringify(options.body) } : {}),
        withCookie: options.withCookie ?? false,
      },
      options.signal,
      options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    );
    if (response.status === 204) return;
    let payload: unknown;
    try {
      payload = await readJson(response);
    } catch (error) {
      if (error instanceof ApiError) throw error;
      throw transportError(options.signal, timedOut());
    }
    if (response.ok) {
      throw new ApiError({
        kind: 'invalid_response',
        status: response.status,
        code: 'CONTRACT_MISMATCH',
        traceId: traceIdOf(payload),
      });
    }
    throwErrorEnvelope(response, payload);
  }
}

function transportError(signal: AbortSignal | undefined, timedOut: boolean): ApiError {
  if (signal?.aborted) return new ApiError({ kind: 'aborted', code: 'ABORTED' });
  if (timedOut) return new ApiError({ kind: 'timeout', code: 'TIMEOUT' });
  return new ApiError({ kind: 'network', code: 'NETWORK_ERROR' });
}

/** JSON body of a response; a non-JSON body is a contract violation. */
export async function readJson(response: Response): Promise<unknown> {
  const type = response.headers.get('content-type') ?? '';
  const text = await response.text();
  if (!type.toLowerCase().includes('application/json')) {
    throw new ApiError({ kind: 'invalid_response', status: response.status, code: 'NOT_JSON' });
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new ApiError({ kind: 'invalid_response', status: response.status, code: 'BAD_JSON' });
  }
}

/** Strict parse of a success or error envelope. */
export function parseEnvelope<S extends z.ZodType>(
  response: Response,
  payload: unknown,
  schema: S,
): ApiResult<z.output<S>> {
  if (response.ok) {
    const parsed = successEnvelope(schema).safeParse(payload);
    if (!parsed.success) {
      throw new ApiError({
        kind: 'invalid_response',
        status: response.status,
        code: 'CONTRACT_MISMATCH',
        traceId: traceIdOf(payload),
      });
    }
    // TypeScript cannot index the generic envelope type; the runtime parse above checked both fields.
    const envelope = parsed.data as { readonly data: z.output<S>; readonly meta: ResponseMeta };
    return { data: envelope.data, meta: envelope.meta };
  }
  return throwErrorEnvelope(response, payload);
}

/** The ApiError of a non-2xx response: the envelope's code, trace id, issues and reason. */
function throwErrorEnvelope(response: Response, payload: unknown): never {
  const parsed = errorEnvelopeSchema.safeParse(payload);
  if (!parsed.success) {
    throw new ApiError({
      kind: 'invalid_response',
      status: response.status,
      code: 'CONTRACT_MISMATCH',
      traceId: traceIdOf(payload),
    });
  }
  throw new ApiError({
    kind: 'http',
    status: response.status,
    code: parsed.data.error.code,
    traceId: parsed.data.meta.traceId,
    retryAfterSeconds: parseRetryAfter(response.headers.get('retry-after')),
    issues: parseIssues(parsed.data.error.details),
    reason: parseReason(parsed.data.error.details),
  });
}

function traceIdOf(payload: unknown): string | undefined {
  if (typeof payload !== 'object' || payload === null || !('meta' in payload)) return undefined;
  const meta: unknown = payload.meta;
  if (typeof meta !== 'object' || meta === null || !('traceId' in meta)) return undefined;
  const id: unknown = meta.traceId;
  return typeof id === 'string' && id.length <= 128 ? id : undefined;
}
