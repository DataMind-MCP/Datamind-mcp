/**
 * Test-only stand-in for the Host's auth behaviour, served through MSW. It
 * models the parts the client depends on: one refresh cookie per browser,
 * rotation on every refresh, 401 for an unknown or revoked cookie, 401 for a
 * deactivated account, 429 with Retry-After, and the success/error envelope.
 * Data endpoints answer with the contract examples. Real-Host evidence is
 * collected separately (Stage 3 checkpoint); this is for unit tests only.
 */
import { http, HttpResponse, type JsonBodyType } from 'msw';
import type { Role } from '../api/schemas/common';
import { exampleData } from './contractFixtures';

export const API = `${window.location.origin}/api/v1`;

export const meta = (traceId = 'trace-test-0001') => ({
  traceId,
  timestamp: '2026-12-22T10:00:00.000Z',
});

export const ok = (data: JsonBodyType, init?: ResponseInit) =>
  HttpResponse.json({ success: true, data, meta: meta(), error: null }, init);

export const fail = (status: number, code: string, headers?: Record<string, string>) =>
  HttpResponse.json(
    {
      success: false,
      data: null,
      meta: meta('trace-error-0001'),
      // A raw server message the UI must never show.
      error: { code, message: `raw server text for ${code} <script>` },
    },
    { status, ...(headers ? { headers } : {}) },
  );

export interface FakeAccount {
  readonly id: string;
  readonly email: string;
  readonly password: string;
  readonly role: Role;
  active: boolean;
}

export const ACCOUNTS: Readonly<Record<Role, Omit<FakeAccount, 'active'>>> = {
  ADMIN: {
    id: '00000000-0000-4000-8000-000000000001',
    email: 'admin@datamind.test',
    password: 'admin-password-1',
    role: 'ADMIN',
  },
  DATA_ANALYST: {
    id: '00000000-0000-4000-8000-000000000002',
    email: 'analyst@datamind.test',
    password: 'analyst-password-1',
    role: 'DATA_ANALYST',
  },
  VIEWER: {
    id: '00000000-0000-4000-8000-000000000003',
    email: 'viewer@datamind.test',
    password: 'viewer-password-1',
    role: 'VIEWER',
  },
};

export function accountFor(role: Role): Omit<FakeAccount, 'active'> {
  switch (role) {
    case 'ADMIN':
      return ACCOUNTS.ADMIN;
    case 'DATA_ANALYST':
      return ACCOUNTS.DATA_ANALYST;
    case 'VIEWER':
      return ACCOUNTS.VIEWER;
  }
}

/** Per-test fake Host state. */
export class FakeHost {
  readonly accounts = new Map<string, FakeAccount>(
    Object.values(ACCOUNTS).map((a) => [a.email, { ...a, active: true }]),
  );
  /** The browser's refresh cookie (account email), or null. */
  cookie: string | null = null;
  /** Valid access tokens -> account email. */
  readonly tokens = new Map<string, string>();
  counter = 0;
  readonly calls: {
    method: string;
    path: string;
    authorization: string | null;
    correlationId: string | null;
  }[] = [];
  /** When set, /auth/refresh waits for this before answering. */
  refreshGate: Promise<void> | null = null;
  /** When set, /auth/login waits for this before answering. */
  loginGate: Promise<void> | null = null;
  loginLimited: number | null = null;
  refreshLimited = false;
  /** The presented refresh token was already rotated (family revoked). */
  reuseDetected = false;
  /** Connection refused for auth calls. */
  down = false;

  count(path: string): number {
    return this.calls.filter((call) => call.path === path).length;
  }

  #issue(email: string) {
    const account = this.accounts.get(email);
    if (!account) throw new Error('no account');
    this.counter += 1;
    const token = `access-token-${String(this.counter).padStart(4, '0')}-for-tests`;
    this.tokens.set(token, email);
    return {
      user: { id: account.id, email: account.email, role: account.role },
      accessToken: token,
      tokenType: 'Bearer',
      accessTokenExpiresAt: '2026-12-22T10:15:00.000Z',
    };
  }

  /** Every access token stops working (as when it expires). */
  expireAccessTokens(): void {
    this.tokens.clear();
  }

  deactivate(role: Role): void {
    const account = this.accounts.get(accountFor(role).email);
    if (account) account.active = false;
    this.expireAccessTokens();
  }

  #record(request: Request) {
    this.calls.push({
      method: request.method,
      path: new URL(request.url).pathname.replace('/api/v1', ''),
      authorization: request.headers.get('authorization'),
      correlationId: request.headers.get('x-correlation-id'),
    });
  }

  #bearer(request: Request): FakeAccount | null {
    const header = request.headers.get('authorization') ?? '';
    const email = this.tokens.get(header.replace(/^Bearer /, ''));
    const account = email ? this.accounts.get(email) : undefined;
    return account?.active ? account : null;
  }

  #data(name: string, roles: readonly Role[], index = 0) {
    return async ({ request }: { request: Request }) => {
      await Promise.resolve();
      this.#record(request);
      const account = this.#bearer(request);
      if (!account) return fail(401, 'UNAUTHORIZED');
      if (!roles.includes(account.role)) return fail(403, 'FORBIDDEN_ROLE');
      return ok(exampleData(name, index) as JsonBodyType);
    };
  }

  handlers() {
    const all: readonly Role[] = ['ADMIN', 'DATA_ANALYST', 'VIEWER'];
    return [
      http.post(`${API}/auth/login`, async ({ request }) => {
        this.#record(request);
        if (this.loginGate) await this.loginGate;
        if (this.down) return HttpResponse.error();
        if (this.loginLimited !== null) {
          return fail(429, 'RATE_LIMIT_EXCEEDED', { 'Retry-After': String(this.loginLimited) });
        }
        const body = (await request.json()) as { email?: string; password?: string };
        const account = body.email ? this.accounts.get(body.email) : undefined;
        if (!account || account.password !== body.password || !account.active) {
          return fail(401, 'UNAUTHORIZED');
        }
        this.cookie = account.email;
        return ok(this.#issue(account.email));
      }),
      http.post(`${API}/auth/refresh`, async ({ request }) => {
        this.#record(request);
        if (this.refreshGate) await this.refreshGate;
        if (this.refreshLimited) return fail(429, 'RATE_LIMIT_EXCEEDED', { 'Retry-After': '60' });
        if (this.down) return HttpResponse.error();
        if (this.reuseDetected) {
          this.cookie = null;
          return fail(401, 'TOKEN_REUSE_DETECTED');
        }
        const email = this.cookie;
        const account = email ? this.accounts.get(email) : undefined;
        if (!account?.active) {
          this.cookie = null;
          return fail(401, 'UNAUTHORIZED');
        }
        return ok(this.#issue(account.email));
      }),
      http.post(`${API}/auth/logout`, ({ request }) => {
        this.#record(request);
        if (this.down) return HttpResponse.error();
        this.cookie = null;
        return ok({ loggedOut: true });
      }),
      http.get(`${API}/auth/me`, ({ request }) => {
        this.#record(request);
        const account = this.#bearer(request);
        if (!account) return fail(401, 'UNAUTHORIZED');
        return ok({ user: { id: account.id, email: account.email, role: account.role } });
      }),
      http.get(`${API}/analytics/capabilities`, this.#data('analytics.capabilities', all)),
      http.get(`${API}/analytics/overview`, this.#data('analytics.overview', all)),
      http.get(`${API}/customers`, this.#data('customers.list', all)),
      http.get(`${API}/churn/overview`, this.#data('churn.overview', all)),
      http.get(`${API}/churn/model-metrics`, this.#data('churn.modelMetrics', all)),
      http.get(`${API}/analytics/sessions`, this.#data('analytics.sessions.list', all)),
      http.get(`${API}/system/status`, this.#data('system.status', ['ADMIN'])),
      http.get(`${API}/admin/users`, this.#data('admin.users.list', ['ADMIN'])),
    ];
  }
}
