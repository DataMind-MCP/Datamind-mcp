import { delay, http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { server } from '../test/msw';
import { API, fail, ok } from '../test/fakeHost';
import { ApiClient, type TokenSource } from './http';
import { ApiError } from './errors';

const dataSchema = z.strictObject({ value: z.number() });

function client(tokens?: TokenSource) {
  const c = new ApiClient({ baseUrl: '/api/v1' });
  if (tokens) c.setTokenSource(tokens);
  return c;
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

describe('ApiClient URLs', () => {
  it('builds same-origin URLs under the configured prefix', () => {
    const url = client().url('/customers', {
      page: 2,
      search: 'acme',
      eventTypes: ['login', 'logout'],
      skip: undefined,
    });
    expect(url.origin).toBe(window.location.origin);
    expect(url.pathname).toBe('/api/v1/customers');
    expect(url.searchParams.get('page')).toBe('2');
    expect(url.searchParams.get('eventTypes')).toBe('login,logout');
    expect(url.searchParams.has('skip')).toBe(false);
  });

  it.each([
    '//evil.example/x',
    'https://evil.example/x',
    '/../internal/v1/status',
    'customers',
    '/a//b',
    '/a b',
  ])('refuses the path %s before any request', (path) => {
    expect(() => client().url(path)).toThrow();
  });

  it('refuses a base URL that would leave the page origin', () => {
    const c = new ApiClient({ baseUrl: '//evil.example' });
    expect(() => c.url('/customers')).toThrow('page origin');
  });
});

describe('ApiClient requests', () => {
  it('parses a valid envelope and sends a correlation id, the Bearer token and no cookie', async () => {
    let seen: Request | undefined;
    server.use(
      http.get(`${API}/thing`, ({ request }) => {
        seen = request;
        return ok({ value: 1 });
      }),
    );
    const tokens = {
      getAccessToken: () => 'token-abc-0123456789',
      refresh: vi.fn(),
      expire: vi.fn(),
    };
    const result = await client(tokens).request('/thing', dataSchema);
    expect(result.data).toEqual({ value: 1 });
    expect(result.meta.traceId).toBe('trace-test-0001');
    expect(seen?.headers.get('authorization')).toBe('Bearer token-abc-0123456789');
    expect(seen?.headers.get('x-correlation-id')).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('passes credentials "omit" for data calls and "same-origin" for auth calls, never "include"', async () => {
    const inits: RequestInit[] = [];
    const spy: typeof fetch = (_input, init) => {
      if (init) inits.push(init);
      return Promise.resolve(
        Response.json({
          success: true,
          data: { value: 1 },
          meta: { traceId: 't', timestamp: 'x' },
          error: null,
        }),
      );
    };
    const c = new ApiClient({ baseUrl: '/api/v1', fetch: spy });
    await c.request('/thing', dataSchema);
    await c.request('/auth/refresh', dataSchema, { body: {}, auth: 'none', withCookie: true });
    expect(inits.map((i) => i.credentials)).toEqual(['omit', 'same-origin']);
    expect(inits.every((i) => i.redirect === 'error' && i.cache === 'no-store')).toBe(true);
  });

  it('sends no Authorization header for auth "none"', async () => {
    let seen: Request | undefined;
    server.use(
      http.post(`${API}/auth/refresh`, ({ request }) => {
        seen = request;
        return ok({ value: 2 });
      }),
    );
    const tokens = {
      getAccessToken: () => 'token-abc-0123456789',
      refresh: vi.fn(),
      expire: vi.fn(),
    };
    await client(tokens).request('/auth/refresh', dataSchema, {
      method: 'POST',
      body: {},
      auth: 'none',
      withCookie: true,
    });
    expect(seen?.headers.get('authorization')).toBeNull();
    expect(seen?.headers.get('content-type')).toBe('application/json');
  });

  it('rejects a success body that does not match the strict schema', async () => {
    server.use(http.get(`${API}/thing`, () => ok({ value: 1, extra: 'unexpected' })));
    const error = await caught(client().request('/thing', dataSchema));
    expect(error.kind).toBe('invalid_response');
    expect(error.code).toBe('CONTRACT_MISMATCH');
    expect(error.traceId).toBe('trace-test-0001');
  });

  it('rejects a non-JSON body and malformed JSON', async () => {
    server.use(
      http.get(`${API}/html`, () => HttpResponse.text('<html>proxy error</html>', { status: 502 })),
    );
    server.use(
      http.get(
        `${API}/bad`,
        () => new HttpResponse('{"success":', { headers: { 'content-type': 'application/json' } }),
      ),
    );
    expect((await caught(client().request('/html', dataSchema))).code).toBe('NOT_JSON');
    expect((await caught(client().request('/bad', dataSchema))).code).toBe('BAD_JSON');
  });

  it('maps an error envelope to a safe message with the status, code and reference id', async () => {
    server.use(http.get(`${API}/thing`, () => fail(503, 'MCP_UNAVAILABLE')));
    const error = await caught(client().request('/thing', dataSchema));
    expect(error).toMatchObject({
      kind: 'http',
      status: 503,
      code: 'MCP_UNAVAILABLE',
      traceId: 'trace-error-0001',
    });
    expect(error.message).toBe(
      'The analytics service is unavailable right now. Try again shortly.',
    );
    expect(error.message).not.toContain('raw server text');
    expect(error.retryable).toBe(true);
  });

  it('reads Retry-After on 429', async () => {
    server.use(
      http.get(`${API}/thing`, () => fail(429, 'RATE_LIMIT_EXCEEDED', { 'Retry-After': '120' })),
    );
    const error = await caught(client().request('/thing', dataSchema));
    expect(error.retryAfterSeconds).toBe(120);
    expect(error.retryable).toBe(false);
  });

  it('times out', async () => {
    server.use(
      http.get(`${API}/slow`, async () => {
        await delay('infinite');
        return ok({ value: 1 });
      }),
    );
    const error = await caught(client().request('/slow', dataSchema, { timeoutMs: 30 }));
    expect(error.kind).toBe('timeout');
    expect(error.retryable).toBe(true);
  });

  it('is cancelled by the caller signal', async () => {
    server.use(
      http.get(`${API}/slow`, async () => {
        await delay('infinite');
        return ok({ value: 1 });
      }),
    );
    const controller = new AbortController();
    const pending = client().request('/slow', dataSchema, { signal: controller.signal });
    controller.abort();
    const error = await caught(pending);
    expect(error.kind).toBe('aborted');
    expect(error.retryable).toBe(false);
  });

  it('reports a network failure (Host unavailable)', async () => {
    server.use(http.get(`${API}/thing`, () => HttpResponse.error()));
    const error = await caught(client().request('/thing', dataSchema));
    expect(error.kind).toBe('network');
    expect(error.message).toBe(
      'DataMind MCP cannot be reached. Check your connection and try again.',
    );
  });
});

describe('ApiClient 401 handling', () => {
  it('refreshes once and retries the request once', async () => {
    let token = 'old-token-0123456789';
    let calls = 0;
    server.use(
      http.get(`${API}/thing`, ({ request }) => {
        calls += 1;
        return request.headers.get('authorization') === 'Bearer new-token-0123456789'
          ? ok({ value: 3 })
          : fail(401, 'UNAUTHORIZED');
      }),
    );
    const tokens = {
      getAccessToken: () => token,
      refresh: vi.fn(() => {
        token = 'new-token-0123456789';
        return Promise.resolve(true);
      }),
      expire: vi.fn(),
    };
    const result = await client(tokens).request('/thing', dataSchema);
    expect(result.data.value).toBe(3);
    expect(tokens.refresh).toHaveBeenCalledTimes(1);
    expect(calls).toBe(2);
  });

  it('does not loop: a second 401 after a refresh ends the session', async () => {
    let calls = 0;
    server.use(
      http.get(`${API}/thing`, () => {
        calls += 1;
        return fail(401, 'UNAUTHORIZED');
      }),
    );
    const tokens = {
      getAccessToken: () => 'token-0123456789-abc',
      refresh: vi.fn(() => Promise.resolve(true)),
      expire: vi.fn(),
    };
    const error = await caught(client(tokens).request('/thing', dataSchema));
    expect(error.status).toBe(401);
    expect(calls).toBe(2);
    expect(tokens.refresh).toHaveBeenCalledTimes(1);
    expect(tokens.expire).toHaveBeenCalledWith('expired');
  });

  it('does not retry when the refresh fails', async () => {
    let calls = 0;
    server.use(
      http.get(`${API}/thing`, () => {
        calls += 1;
        return fail(401, 'UNAUTHORIZED');
      }),
    );
    const tokens = {
      getAccessToken: () => 'token-0123456789-abc',
      refresh: vi.fn(() => Promise.resolve(false)),
      expire: vi.fn(),
    };
    await caught(client(tokens).request('/thing', dataSchema));
    expect(calls).toBe(1);
  });

  it('never refreshes for 403, for auth routes, or for other 401 codes', async () => {
    server.use(
      http.get(`${API}/forbidden`, () => fail(403, 'FORBIDDEN_ROLE')),
      http.post(`${API}/auth/login`, () => fail(401, 'UNAUTHORIZED')),
      http.get(`${API}/reuse`, () => fail(401, 'TOKEN_REUSE_DETECTED')),
    );
    const tokens = {
      getAccessToken: () => 'token-0123456789-abc',
      refresh: vi.fn(),
      expire: vi.fn(),
    };
    const c = client(tokens);
    expect((await caught(c.request('/forbidden', dataSchema))).message).toBe(
      'Your account does not have access to this.',
    );
    await caught(c.request('/auth/login', dataSchema, { body: {}, auth: 'none' }));
    await caught(c.request('/reuse', dataSchema));
    expect(tokens.refresh).not.toHaveBeenCalled();
  });
});
