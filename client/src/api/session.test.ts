import { describe, expect, it, vi } from 'vitest';
import { createServices } from '../app/services';
import { ACCOUNTS, FakeHost } from '../test/fakeHost';
import { server } from '../test/msw';
import { ApiError } from './errors';

function setup() {
  const host = new FakeHost();
  server.use(...host.handlers());
  const services = createServices({ baseUrl: '/api/v1' });
  return { host, services, session: services.session, api: services.api };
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

function deferred() {
  let release: () => void = () => undefined;
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}

function storageIsEmpty() {
  return localStorage.length === 0 && sessionStorage.length === 0 && document.cookie === '';
}

describe('SessionManager sign-in', () => {
  it('signs in, keeps the access token in memory only, and exposes no token in state', async () => {
    const { session, host } = setup();
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const user = await session.login(ACCOUNTS.VIEWER.email, ACCOUNTS.VIEWER.password);
    expect(user).toEqual({ id: ACCOUNTS.VIEWER.id, email: ACCOUNTS.VIEWER.email, role: 'VIEWER' });
    expect(session.getState()).toEqual({ status: 'authenticated', user, reason: null });
    expect(session.getAccessToken()).toBe('access-token-0001-for-tests');
    expect(JSON.stringify(session.getState())).not.toContain('access-token');
    expect(setItem).not.toHaveBeenCalled();
    expect(storageIsEmpty()).toBe(true);
    expect(host.cookie).toBe(ACCOUNTS.VIEWER.email);
  });

  it('rejects invalid credentials with a safe 401 and stays signed out', async () => {
    const { session } = setup();
    const error = await caught(session.login(ACCOUNTS.VIEWER.email, 'wrong-password'));
    expect(error.status).toBe(401);
    expect(error.message).not.toContain('raw server text');
    expect(session.getAccessToken()).toBeUndefined();
    expect(session.getState().status).not.toBe('authenticated');
  });

  it('reports the login rate limit with Retry-After', async () => {
    const { session, host } = setup();
    host.loginLimited = 840;
    const error = await caught(session.login(ACCOUNTS.VIEWER.email, ACCOUNTS.VIEWER.password));
    expect(error).toMatchObject({
      status: 429,
      code: 'RATE_LIMIT_EXCEEDED',
      retryAfterSeconds: 840,
    });
  });

  it('refuses a deactivated account at sign-in', async () => {
    const { session, host } = setup();
    host.deactivate('DATA_ANALYST');
    const error = await caught(
      session.login(ACCOUNTS.DATA_ANALYST.email, ACCOUNTS.DATA_ANALYST.password),
    );
    expect(error.status).toBe(401);
  });

  it('reports an unavailable Host as a network error', async () => {
    const { session, host } = setup();
    host.down = true;
    const error = await caught(session.login(ACCOUNTS.VIEWER.email, ACCOUNTS.VIEWER.password));
    expect(error.kind).toBe('network');
  });
});

describe('SessionManager restore', () => {
  it('restores a session from the refresh cookie on page load', async () => {
    const { session, host } = setup();
    host.cookie = ACCOUNTS.ADMIN.email;
    expect(session.getState().status).toBe('restoring');
    await session.restore();
    expect(session.getState()).toMatchObject({ status: 'authenticated', user: { role: 'ADMIN' } });
    expect(host.count('/auth/refresh')).toBe(1);
  });

  it('treats a first visit without a cookie as signed out without a reason', async () => {
    const { session } = setup();
    await session.restore();
    expect(session.getState()).toEqual({ status: 'anonymous', user: null, reason: null });
  });

  it('shares one refresh between concurrent restores (StrictMode double effect)', async () => {
    const { session, host } = setup();
    host.cookie = ACCOUNTS.VIEWER.email;
    await Promise.all([session.restore(), session.restore()]);
    expect(host.count('/auth/refresh')).toBe(1);
  });
});

describe('SessionManager refresh', () => {
  it('deduplicates concurrent refreshes: five failing requests cause one /auth/refresh', async () => {
    const { session, host, api } = setup();
    await session.login(ACCOUNTS.DATA_ANALYST.email, ACCOUNTS.DATA_ANALYST.password);
    host.expireAccessTokens();
    const gate = deferred();
    host.refreshGate = gate.promise;
    const pending = Promise.all([
      api.overview(),
      api.customers(),
      api.churnOverview(),
      api.modelMetrics(),
      api.capabilities(),
    ]);
    await vi.waitFor(() => {
      expect(host.count('/analytics/overview')).toBe(1);
      expect(host.count('/analytics/capabilities')).toBe(1);
    });
    gate.release();
    const results = await pending;
    expect(results).toHaveLength(5);
    expect(host.count('/auth/refresh')).toBe(1);
    // Each request was sent twice at most: once with the old token, once after the refresh.
    expect(host.count('/customers')).toBe(2);
    expect(session.getAccessToken()).toBe('access-token-0002-for-tests');
  });

  it('ends the session safely when the refresh token has expired', async () => {
    const { session, host, api, services } = setup();
    await session.login(ACCOUNTS.VIEWER.email, ACCOUNTS.VIEWER.password);
    services.queryClient.setQueryData(['dm', 'overview', {}], { cached: true });
    const ended = vi.fn();
    session.onSessionEnd(ended);
    host.expireAccessTokens();
    host.cookie = null;
    const error = await caught(api.overview());
    expect(error.status).toBe(401);
    expect(session.getState()).toEqual({ status: 'anonymous', user: null, reason: 'expired' });
    expect(session.getAccessToken()).toBeUndefined();
    expect(ended).toHaveBeenCalledTimes(1);
    expect(services.queryClient.getQueryData(['dm', 'overview', {}])).toBeUndefined();
    expect(host.count('/auth/refresh')).toBe(1);
    expect(host.count('/analytics/overview')).toBe(1);
  });

  it('ends the session when the account is deactivated (401 on the request and on refresh)', async () => {
    const { session, host, api } = setup();
    await session.login(ACCOUNTS.DATA_ANALYST.email, ACCOUNTS.DATA_ANALYST.password);
    host.deactivate('DATA_ANALYST');
    await caught(api.customers());
    expect(session.getState()).toMatchObject({ status: 'anonymous', reason: 'expired' });
    expect(host.count('/customers')).toBe(1);
    expect(host.count('/auth/refresh')).toBe(1);
  });

  it.each([
    [
      'reuse',
      (host: FakeHost) => {
        host.reuseDetected = true;
      },
    ],
    [
      'rate_limited',
      (host: FakeHost) => {
        host.refreshLimited = true;
      },
    ],
    [
      'unavailable',
      (host: FakeHost) => {
        host.down = true;
      },
    ],
  ] as const)(
    'ends the session with reason "%s" when the refresh fails that way',
    async (reason, breakRefresh) => {
      const { session, host, api } = setup();
      await session.login(ACCOUNTS.VIEWER.email, ACCOUNTS.VIEWER.password);
      host.expireAccessTokens();
      breakRefresh(host);
      await caught(api.overview());
      expect(session.getState()).toEqual({ status: 'anonymous', user: null, reason });
      expect(session.getAccessToken()).toBeUndefined();
      expect(host.count('/auth/refresh')).toBe(1);
    },
  );

  it('rotates: each refresh replaces the access token', async () => {
    const { session } = setup();
    await session.login(ACCOUNTS.VIEWER.email, ACCOUNTS.VIEWER.password);
    const first = session.getAccessToken();
    expect(await session.refresh()).toBe(true);
    expect(session.getAccessToken()).not.toBe(first);
  });
});

describe('SessionManager sign-out', () => {
  it('calls the Host, clears the token, the user and the query cache', async () => {
    const { session, host, services } = setup();
    await session.login(ACCOUNTS.ADMIN.email, ACCOUNTS.ADMIN.password);
    services.queryClient.setQueryData(['dm', 'system', 'status'], { cached: true });
    await session.logout();
    expect(host.count('/auth/logout')).toBe(1);
    expect(host.cookie).toBeNull();
    expect(session.getState()).toEqual({ status: 'anonymous', user: null, reason: 'signed_out' });
    expect(session.getAccessToken()).toBeUndefined();
    expect(services.queryClient.getQueryCache().getAll()).toHaveLength(0);
  });

  it('signs out locally even when the Host cannot be reached', async () => {
    const { session, host } = setup();
    await session.login(ACCOUNTS.ADMIN.email, ACCOUNTS.ADMIN.password);
    host.down = true;
    await session.logout();
    expect(session.getState().status).toBe('anonymous');
    expect(session.getAccessToken()).toBeUndefined();
  });

  it('ignores a refresh that was in flight when the user signed out', async () => {
    const { session, host } = setup();
    await session.login(ACCOUNTS.VIEWER.email, ACCOUNTS.VIEWER.password);
    const gate = deferred();
    host.refreshGate = gate.promise;
    const refreshing = session.refresh();
    await vi.waitFor(() => {
      expect(host.count('/auth/refresh')).toBe(1);
    });
    host.refreshGate = null;
    await session.logout();
    host.cookie = ACCOUNTS.VIEWER.email; // pretend the late refresh still succeeds
    gate.release();
    expect(await refreshing).toBe(false);
    expect(session.getState()).toMatchObject({ status: 'anonymous', reason: 'signed_out' });
    expect(session.getAccessToken()).toBeUndefined();
  });
});
