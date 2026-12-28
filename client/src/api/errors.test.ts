import { http } from 'msw';
import { describe, expect, it } from 'vitest';
import { retryOnce } from '../app/queryClient';
import { REST_CONTRACT } from '../test/contractFixtures';
import { API, ok } from '../test/fakeHost';
import { server } from '../test/msw';
import { createApi } from './endpoints';
import { ApiError, parseRetryAfter, userMessage } from './errors';
import { ApiClient } from './http';
import { isIsoTimestamp } from './schemas/common';

describe('ApiError messages', () => {
  it('has a specific, safe message for every contract error code', () => {
    const generic = userMessage('SOMETHING_NEW');
    for (const code of Object.keys(REST_CONTRACT.errors)) {
      const message = userMessage(code);
      expect(message, code).not.toBe(generic);
      expect(message).not.toMatch(/token|password|cookie|stack|sql/i);
    }
  });

  it('names the cause of an LLM provider failure from details.reason, never the provider text', () => {
    const generic = userMessage('LLM_UPSTREAM_ERROR');
    expect(generic).toBe('The language model is unavailable right now. Try again shortly.');
    const model = new ApiError({
      kind: 'http',
      status: 502,
      code: 'LLM_UPSTREAM_ERROR',
      reason: 'model',
    });
    expect(model.message).toMatch(/does not support tool calling/);
    expect(model.message).toMatch(/Settings → AI providers/);
    expect(
      new ApiError({ kind: 'http', code: 'LLM_UPSTREAM_ERROR', reason: 'auth' }).message,
    ).toMatch(/rejected the configured API key/);
    expect(
      new ApiError({ kind: 'http', code: 'LLM_UPSTREAM_ERROR', reason: 'rate_limited' }).message,
    ).toMatch(/limiting requests/);
    // Reasons without a specific text, and the same reason on another code, keep the code message.
    expect(
      new ApiError({ kind: 'http', code: 'LLM_UPSTREAM_ERROR', reason: 'unavailable' }).message,
    ).toBe(generic);
    expect(new ApiError({ kind: 'http', code: 'MCP_UNAVAILABLE', reason: 'model' }).message).toBe(
      userMessage('MCP_UNAVAILABLE'),
    );
  });
  it('uses the kind, not the code, for transport failures', () => {
    expect(new ApiError({ kind: 'timeout', code: 'MCP_UNAVAILABLE' }).message).toBe(
      'The request took too long. Try again.',
    );
    expect(new ApiError({ kind: 'http', status: 418, code: 'UNKNOWN' }).message).toBe(
      'Something went wrong. Try again later.',
    );
  });

  it('parses Retry-After as seconds or an HTTP date', () => {
    const now = Date.parse('2026-12-22T10:00:00Z');
    expect(parseRetryAfter('90', now)).toBe(90);
    expect(parseRetryAfter('Tue, 22 Dec 2026 10:02:00 GMT', now)).toBe(120);
    expect(parseRetryAfter('Tue, 22 Dec 2026 09:00:00 GMT', now)).toBe(0);
    expect(parseRetryAfter('soon', now)).toBeUndefined();
    expect(parseRetryAfter(null, now)).toBeUndefined();
  });
});

describe('query retry policy', () => {
  it('retries transient failures once and never retries final ones', () => {
    const network = new ApiError({ kind: 'network', code: 'NETWORK_ERROR' });
    expect(retryOnce(0, network)).toBe(true);
    expect(retryOnce(1, network)).toBe(false);
    for (const status of [400, 401, 403, 404, 422, 429, 500]) {
      expect(retryOnce(0, new ApiError({ kind: 'http', status, code: 'X' }))).toBe(false);
    }
    expect(retryOnce(0, new ApiError({ kind: 'http', status: 503, code: 'X' }))).toBe(true);
    expect(retryOnce(0, new ApiError({ kind: 'aborted', code: 'ABORTED' }))).toBe(false);
    expect(retryOnce(0, new ApiError({ kind: 'invalid_response', code: 'X' }))).toBe(false);
    expect(retryOnce(0, new Error('other'))).toBe(false);
  });
});

describe('endpoint path parameters', () => {
  it.each(['../system/status', 'CUST-1', 'cust-0001', 'CUST-0001/activity', '%2e%2e'])(
    'refuses customer id %s without a request',
    async (id) => {
      const api = createApi(new ApiClient({ baseUrl: '/api/v1' }));
      await expect(api.customer(id)).rejects.toMatchObject({ code: 'RESOURCE_NOT_FOUND' });
    },
  );

  it('refuses a session id that is not a uuid', async () => {
    const api = createApi(new ApiClient({ baseUrl: '/api/v1' }));
    await expect(api.sessionTrace('1 OR 1=1')).rejects.toMatchObject({
      code: 'RESOURCE_NOT_FOUND',
    });
  });

  it('sends list filters as query values', async () => {
    let url: URL | undefined;
    server.use(
      http.get(`${API}/customers/CUST-0001/activity`, ({ request }) => {
        url = new URL(request.url);
        return ok({
          dataMode: 'live',
          customerId: 'CUST-0001',
          eventCounts: {},
          items: [],
          nextCursor: null,
        });
      }),
    );
    const api = createApi(new ApiClient({ baseUrl: '/api/v1' }));
    await api.customerActivity('CUST-0001', { eventTypes: ['login', 'api_call'], limit: 20 });
    expect(url?.searchParams.get('eventTypes')).toBe('login,api_call');
    expect(url?.searchParams.get('limit')).toBe('20');
  });
});

describe('isIsoTimestamp', () => {
  it.each([
    ['2026-12-22T10:00:00Z', true],
    ['2026-12-22T10:00:00.123Z', true],
    ['2026-12-22T10:00:00.123456+05:30', true],
    ['2026-12-22T10:00:00', false],
    ['2026-12-22T10:00:00.Z', false],
    ['2026-12-22T10:00:00.1234567Z', false],
    ['2026-12-22 10:00:00Z', false],
    ['2026-12-22T10:00:00Zjunk', false],
  ])('%s -> %s', (value, expected) => {
    expect(isIsoTimestamp(value)).toBe(expected);
  });
});
