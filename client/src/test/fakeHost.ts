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
  /** Host mode reported in `dataMode` and capabilities. */
  mode: 'live' | 'demo' = 'live';
  /** Per-endpoint `data` overrides (REST contract endpoint id -> data). */
  readonly overrides = new Map<string, unknown>();
  /** Per-endpoint error answers (`reason` becomes `error.details.reason`). */
  readonly failures = new Map<string, { status: number; code: string; reason?: string }>();
  /**
   * AI provider administration store (REST 1.1.0 `admin.aiProviders.*`),
   * seeded from the contract's first list example: xai active, local-rule saved.
   */
  aiProviders = exampleData('admin.aiProviders.list') as FakeAiProviders;
  /** Credential check result per provider (default `ok` with two models). */
  readonly aiChecks = new Map<string, string>();
  /** Bodies of the AI provider admin requests (test-only inspection). */
  readonly aiBodies: unknown[] = [];
  /** SSE frames sent for POST /analytics/query. */
  stream: string[] = answerStream(FIXTURE_ANSWER);
  /** When set, the last frame waits for this. */
  streamGate: Promise<void> | null = null;
  /** JSON error before the stream opens. */
  queryFailure: { status: number; code: string } | null = null;
  readonly queryBodies: unknown[] = [];
  readonly predictBodies: unknown[] = [];
  readonly adminBodies: unknown[] = [];
  /** User administration store, seeded from the three test accounts. */
  readonly users = new Map<string, FakeUserRow>(
    Object.values(ACCOUNTS).map((a) => [
      a.id,
      {
        id: a.id,
        email: a.email,
        role: a.role,
        isActive: true,
        createdAt: STAMP,
        updatedAt: STAMP,
      },
    ]),
  );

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

  /**
   * Payload for a data endpoint: an override set by the test, else the
   * contract example. In demo mode every `dataMode` becomes `demo`, and model
   * metrics are the contract's "no model" example (the demo formula is not a
   * trained model).
   */
  payload(name: string, index = 0): unknown {
    if (this.mode === 'demo' && name === 'churn.modelMetrics' && !this.overrides.has(name)) {
      return exampleData(name, 1);
    }
    const data = this.overrides.has(name)
      ? structuredClone<unknown>(this.overrides.get(name))
      : exampleData(name, index);
    if (this.mode !== 'demo' || typeof data !== 'object' || data === null) return data;
    if (name === 'analytics.capabilities') return { ...data, mode: 'demo', demoFallbackMode: true };
    return 'dataMode' in data ? { ...data, dataMode: 'demo' } : data;
  }

  #guard(request: Request, roles: readonly Role[]): FakeAccount | Response {
    this.#record(request);
    const account = this.#bearer(request);
    if (!account) return fail(401, 'UNAUTHORIZED');
    if (!roles.includes(account.role)) return fail(403, 'FORBIDDEN_ROLE');
    return account;
  }

  #data(name: string, roles: readonly Role[], index = 0) {
    return async ({ request }: { request: Request }) => {
      await Promise.resolve();
      const account = this.#guard(request, roles);
      if (account instanceof Response) return account;
      if (this.failures.has(name)) {
        const failure = this.failures.get(name);
        if (failure) return fail(failure.status, failure.code);
      }
      return ok(this.payload(name, index) as JsonBodyType);
    };
  }

  #admin(request: Request): FakeAccount | Response {
    return this.#guard(request, ['ADMIN']);
  }

  #userResponse(user: FakeUserRow) {
    return ok({ user: { ...user } });
  }

  #activeAdmins(): number {
    return [...this.users.values()].filter((u) => u.role === 'ADMIN' && u.isActive).length;
  }

  /** Models the fake provider lists for `provider` (none when the check fails). */
  aiModels(provider: string): { status: string; models: { id: string }[] } {
    if (provider === 'local-rule') {
      return { status: 'ok', models: [{ id: 'baseline-keyword-router-v1' }] };
    }
    const status = this.aiChecks.get(provider) ?? 'ok';
    const prefix = provider === 'xai' ? 'grok-example' : `${provider}-example`;
    return {
      status,
      models: status === 'ok' ? [{ id: `${prefix}-1` }, { id: `${prefix}-2` }] : [],
    };
  }

  #aiFailure(name: string): Response | null {
    const failure = this.failures.get(name);
    return failure ? failWith(failure.status, failure.code, failure.reason) : null;
  }

  #aiConfig(configId: string): FakeAiConfig | undefined {
    return this.aiProviders.configs.find((c) => c.id === configId);
  }

  #aiLabel(provider: string): string {
    return this.aiProviders.registry.find((r) => r.provider === provider)?.label ?? provider;
  }

  /** The ten admin.aiProviders routes, with the Host's refusals. */
  #aiProviderHandlers() {
    const base = `${API}/admin/ai-providers`;
    const state = () => ok(structuredClone(this.aiProviders));
    const summary = (c: FakeAiConfig) => ok({ ...c });
    const now = () => '2026-12-26T11:00:00.000Z';
    /** Status of checking `provider` with `modelId` (the model must be listed). */
    const checkStatus = (provider: string, modelId: string): FakeCheckStatus => {
      const result = this.aiModels(provider);
      if (result.status !== 'ok') return result.status as FakeCheckStatus;
      return result.models.some((m) => m.id === modelId) ? 'ok' : 'model_unavailable';
    };
    /** Null when the check passes, else a 422 PROVIDER_CHECK_FAILED with `details.reason`. */
    const check = (provider: string, modelId: string): Response | null => {
      const status = checkStatus(provider, modelId);
      return status === 'ok' ? null : failWith(422, 'PROVIDER_CHECK_FAILED', status);
    };
    const withConfig =
      (
        name: string,
        handle: (config: FakeAiConfig, request: Request) => Promise<Response> | Response,
      ) =>
      async ({ request, params }: { request: Request; params: Record<string, unknown> }) => {
        const account = this.#admin(request);
        if (account instanceof Response) return account;
        const failure = this.#aiFailure(name);
        if (failure) return failure;
        const config = this.#aiConfig(String(params.configId));
        if (!config) return fail(404, 'RESOURCE_NOT_FOUND');
        return handle(config, request);
      };
    return [
      http.get(base, ({ request }) => {
        const account = this.#admin(request);
        if (account instanceof Response) return account;
        return this.#aiFailure('admin.aiProviders.list') ?? state();
      }),
      http.post(`${base}/test`, async ({ request }) => {
        const account = this.#admin(request);
        if (account instanceof Response) return account;
        const body = (await request.json()) as { provider: string; apiKey: string };
        this.aiBodies.push({ route: 'test', ...body });
        const failure = this.#aiFailure('admin.aiProviders.test');
        if (failure) return failure;
        return ok({ ...this.aiModels(body.provider), checkedAt: now() });
      }),
      http.post(`${base}/configs`, async ({ request }) => {
        const account = this.#admin(request);
        if (account instanceof Response) return account;
        const body = (await request.json()) as {
          provider: string;
          apiKey?: string;
          modelId: string;
        };
        this.aiBodies.push({ route: 'create', ...body });
        const failure = this.#aiFailure('admin.aiProviders.create');
        if (failure) return failure;
        const keyed = body.provider !== 'local-rule';
        if (keyed && this.aiProviders.storage !== 'ready')
          return fail(503, 'PROVIDER_STORAGE_UNAVAILABLE');
        if (this.aiProviders.configs.some((c) => c.provider === body.provider))
          return fail(409, 'PROVIDER_ALREADY_CONFIGURED');
        const refused = check(body.provider, body.modelId);
        if (refused) return refused;
        const config: FakeAiConfig = {
          id: `00000000-0000-4000-8000-${String(0xb0 + this.aiProviders.configs.length).padStart(12, '0')}`,
          provider: body.provider,
          label: this.#aiLabel(body.provider),
          modelId: body.modelId,
          keyConfigured: keyed,
          enabled: true,
          active: false,
          lastValidatedAt: keyed ? now() : null,
          lastValidationStatus: keyed ? 'ok' : null,
          lastInferenceTestAt: null,
          lastInferenceStatus: null,
          createdAt: now(),
          updatedAt: now(),
        };
        this.aiProviders.configs.push(config);
        return ok({ ...config }, { status: 201 });
      }),
      http.patch(
        `${base}/configs/:configId`,
        withConfig('admin.aiProviders.update', async (config, request) => {
          const body = (await request.json()) as { apiKey?: string; modelId?: string };
          this.aiBodies.push({ route: 'update', configId: config.id, ...body });
          if (body.apiKey !== undefined && this.aiProviders.storage !== 'ready')
            return fail(503, 'PROVIDER_STORAGE_UNAVAILABLE');
          const refused = check(config.provider, body.modelId ?? config.modelId);
          if (refused) return refused;
          config.modelId = body.modelId ?? config.modelId;
          config.lastValidatedAt = now();
          config.lastValidationStatus = 'ok';
          config.updatedAt = now();
          return summary(config);
        }),
      ),
      http.delete(
        `${base}/configs/:configId`,
        withConfig('admin.aiProviders.remove', (config) => {
          this.aiBodies.push({ route: 'remove', configId: config.id });
          if (config.active) return fail(409, 'PROVIDER_ACTIVE');
          this.aiProviders.configs = this.aiProviders.configs.filter((c) => c.id !== config.id);
          return new HttpResponse(null, { status: 204 });
        }),
      ),
      http.post(
        `${base}/configs/:configId/:action`,
        async ({ request, params }: { request: Request; params: Record<string, unknown> }) => {
          const action = String(params.action);
          const name = AI_ACTIONS.get(action);
          if (!name) return fail(404, 'RESOURCE_NOT_FOUND');
          return withConfig(name, async (config, req) => {
            this.aiBodies.push({
              route: action,
              configId: config.id,
              body: (await req.json()) as unknown,
            });
            if (action === 'models') {
              const result = this.aiModels(config.provider);
              config.lastValidatedAt = now();
              config.lastValidationStatus = result.status as FakeCheckStatus;
              return ok({ ...result, checkedAt: now() });
            }
            if (action === 'inference-test') {
              const status = this.aiModels(config.provider).status as FakeCheckStatus;
              config.lastInferenceTestAt = now();
              config.lastInferenceStatus = status;
              return ok({
                status,
                modelId: config.modelId,
                latencyMs: 640,
                ...(status === 'ok' ? { usage: { inputTokens: 12, outputTokens: 3 } } : {}),
                checkedAt: now(),
              });
            }
            if (action === 'activate') {
              if (!config.enabled) return semantic('configId', 'PROVIDER_DISABLED');
              const status = checkStatus(config.provider, config.modelId);
              config.lastValidatedAt = now();
              config.lastValidationStatus = status;
              if (status !== 'ok') return failWith(422, 'PROVIDER_CHECK_FAILED', status);
              for (const c of this.aiProviders.configs) c.active = c.id === config.id;
              this.aiProviders.active = {
                provider: config.provider,
                modelId: config.modelId,
                source: 'admin',
                configId: config.id,
                activatedAt: now(),
              };
              return state();
            }
            if (action === 'disable' && config.active) return fail(409, 'PROVIDER_ACTIVE');
            config.enabled = action === 'enable';
            config.updatedAt = now();
            return summary(config);
          })({ request, params });
        },
      ),
    ];
  }

  handlers() {
    const all: readonly Role[] = ['ADMIN', 'DATA_ANALYST', 'VIEWER'];
    const analysts: readonly Role[] = ['ADMIN', 'DATA_ANALYST'];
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
      http.get(`${API}/customers/:customerId`, async ({ request, params }) => {
        await Promise.resolve();
        const account = this.#guard(request, all);
        if (account instanceof Response) return account;
        const data = this.payload('customers.detail') as { customer: { customerId: string } };
        if (
          params.customerId !== data.customer.customerId &&
          !this.overrides.has('customers.detail')
        ) {
          return fail(404, 'RESOURCE_NOT_FOUND');
        }
        return ok(data as JsonBodyType);
      }),
      http.get(`${API}/customers/:customerId/activity`, this.#data('customers.activity', analysts)),
      http.post(`${API}/churn/predict`, async ({ request }) => {
        const account = this.#guard(request, analysts);
        if (account instanceof Response) return account;
        this.predictBodies.push(await request.json());
        const failure = this.failures.get('churn.predict');
        if (failure) return fail(failure.status, failure.code);
        return ok(this.payload('churn.predict') as JsonBodyType);
      }),
      http.get(`${API}/churn/overview`, this.#data('churn.overview', all)),
      http.get(`${API}/churn/model-metrics`, this.#data('churn.modelMetrics', all)),
      http.get(`${API}/analytics/sessions`, this.#data('analytics.sessions.list', all)),
      http.get(`${API}/analytics/sessions/:sessionId`, async ({ request, params }) => {
        await Promise.resolve();
        const account = this.#guard(request, all);
        if (account instanceof Response) return account;
        const data = this.payload('analytics.sessions.detail') as { id: string };
        // Owner only: any other id is 404 (as the Host does).
        if (params.sessionId !== data.id) return fail(404, 'RESOURCE_NOT_FOUND');
        return ok(data as JsonBodyType);
      }),
      http.get(`${API}/analytics/sessions/:sessionId/trace`, async ({ request, params }) => {
        await Promise.resolve();
        const account = this.#guard(request, all);
        if (account instanceof Response) return account;
        const data = this.payload('analytics.sessions.trace') as { sessionId: string };
        if (params.sessionId !== data.sessionId) return fail(404, 'RESOURCE_NOT_FOUND');
        return ok(data as JsonBodyType);
      }),
      http.post(`${API}/analytics/query`, async ({ request }) => {
        const account = this.#guard(request, all);
        if (account instanceof Response) return account;
        this.queryBodies.push(await request.json());
        if (this.queryFailure) return fail(this.queryFailure.status, this.queryFailure.code);
        const frames = this.stream;
        const gate = this.streamGate;
        const encoder = new TextEncoder();
        const body = new ReadableStream<Uint8Array>({
          async start(controller) {
            for (const [index, frame] of frames.entries()) {
              if (gate && index === frames.length - 1) await gate;
              controller.enqueue(encoder.encode(frame));
              await Promise.resolve();
            }
            controller.close();
          },
        });
        return new HttpResponse(body, {
          headers: { 'content-type': 'text/event-stream; charset=utf-8' },
        });
      }),
      http.get(`${API}/system/status`, this.#data('system.status', ['ADMIN'])),
      // REST 1.2.0: external sources list (ADMIN) and selectable sources (every role).
      http.get(`${API}/admin/data-sources`, this.#data('admin.dataSources.list', ['ADMIN'])),
      http.get(
        `${API}/analytics/data-sources`,
        this.#data('analytics.dataSources', ['ADMIN', 'DATA_ANALYST', 'VIEWER']),
      ),
      ...this.#aiProviderHandlers(),
      http.get(`${API}/admin/users`, ({ request }) => {
        const account = this.#admin(request);
        if (account instanceof Response) return account;
        const url = new URL(request.url);
        const status = url.searchParams.get('status') ?? 'all';
        const role = url.searchParams.get('role');
        const items = [...this.users.values()].filter(
          (u) =>
            (status === 'all' || (status === 'active') === u.isActive) &&
            (!role || u.role === role),
        );
        return ok({ items, nextCursor: null });
      }),
      http.post(`${API}/admin/users`, async ({ request }) => {
        const account = this.#admin(request);
        if (account instanceof Response) return account;
        const body = (await request.json()) as { email: string; password: string; role: Role };
        this.adminBodies.push(body);
        const email = body.email.trim().toLowerCase();
        if ([...this.users.values()].some((u) => u.email === email))
          return fail(409, 'RESOURCE_ALREADY_EXISTS');
        const id = `00000000-0000-4000-8000-${String(100 + this.users.size).padStart(12, '0')}`;
        const user: FakeUserRow = {
          id,
          email,
          role: body.role,
          isActive: true,
          createdAt: STAMP,
          updatedAt: STAMP,
        };
        this.users.set(id, user);
        return ok({ user }, { status: 201 });
      }),
      http.post(`${API}/admin/users/:userId/:action`, async ({ request, params }) => {
        const account = this.#admin(request);
        if (account instanceof Response) return account;
        const userId = String(params.userId);
        const user = this.users.get(userId);
        if (!user) return fail(404, 'RESOURCE_NOT_FOUND');
        const action = String(params.action);
        const body = (await request.json()) as { role?: Role };
        this.adminBodies.push({ action, userId, ...body });
        const lastAdmin = user.role === 'ADMIN' && user.isActive && this.#activeAdmins() <= 1;
        if (action === 'role') {
          if (userId === account.id) return semantic('userId', 'SELF_ROLE_CHANGE');
          if (lastAdmin && body.role !== 'ADMIN') return semantic('userId', 'LAST_ACTIVE_ADMIN');
          if (body.role) user.role = body.role;
        } else if (action === 'deactivate') {
          if (userId === account.id) return semantic('userId', 'SELF_DEACTIVATION');
          if (lastAdmin) return semantic('userId', 'LAST_ACTIVE_ADMIN');
          user.isActive = false;
        } else if (action === 'reactivate') {
          user.isActive = true;
        } else {
          return fail(404, 'RESOURCE_NOT_FOUND');
        }
        return this.#userResponse(user);
      }),
    ];
  }
}

const STAMP = '2026-12-24T10:00:00.000Z';

export interface FakeUserRow {
  id: string;
  email: string;
  role: Role;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

/** `POST /admin/ai-providers/configs/:configId/:action` → REST contract endpoint id. */
const AI_ACTIONS = new Map<string, string>([
  ['models', 'admin.aiProviders.refreshModels'],
  ['inference-test', 'admin.aiProviders.inferenceTest'],
  ['activate', 'admin.aiProviders.activate'],
  ['disable', 'admin.aiProviders.disable'],
  ['enable', 'admin.aiProviders.enable'],
]);

type FakeCheckStatus =
  | 'ok'
  | 'auth_failed'
  | 'model_unavailable'
  | 'rate_limited'
  | 'timeout'
  | 'unavailable'
  | 'bad_response'
  | 'error';

export interface FakeAiConfig {
  id: string;
  provider: string;
  label: string;
  modelId: string;
  keyConfigured: boolean;
  enabled: boolean;
  active: boolean;
  lastValidatedAt: string | null;
  lastValidationStatus: FakeCheckStatus | null;
  lastInferenceTestAt: string | null;
  lastInferenceStatus: FakeCheckStatus | null;
  createdAt: string;
  updatedAt: string;
}

export interface FakeAiProviders {
  storage: 'ready' | 'not_configured';
  active: {
    provider: string;
    modelId: string;
    source: 'admin' | 'environment';
    configId: string | null;
    activatedAt: string | null;
  };
  registry: {
    provider: string;
    label: string;
    requiresKey: boolean;
    inferenceTestCostNote: string | null;
  }[];
  configs: FakeAiConfig[];
}

/** Error envelope with `details.reason` when given (PROVIDER_CHECK_FAILED, LLM errors). */
export const failWith = (status: number, code: string, reason?: string) =>
  HttpResponse.json(
    {
      success: false,
      data: null,
      meta: meta('trace-error-0001'),
      error: {
        code,
        message: `raw server text for ${code} <script>`,
        ...(reason ? { details: { reason } } : {}),
      },
    },
    { status },
  );

/** 422 with one validation issue (the Host's SemanticValidationError shape). */
export const semantic = (path: string, code: string) =>
  HttpResponse.json(
    {
      success: false,
      data: null,
      meta: meta('trace-error-0001'),
      error: {
        code: 'SEMANTIC_VALIDATION_ERROR',
        message: 'raw server text',
        details: { issues: [{ path, code, message: 'raw issue text' }] },
      },
    },
    { status: 422 },
  );

export const sseFrame = (event: string, data: unknown) =>
  `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

/** A completed run: the contract-shaped transcript of docs/api/sse-protocol.md. */
export function answerStream(result: unknown): string[] {
  return [
    sseFrame('progress', { stage: 'started' }),
    sseFrame('progress', { stage: 'tools_discovered', tools: ['get_customer_metrics'] }),
    sseFrame('progress', { stage: 'thinking', step: 1 }),
    sseFrame('tool', {
      step: 1,
      tool: 'get_customer_metrics',
      status: 'success',
      durationMs: 51,
      summary: '2 customers returned',
    }),
    sseFrame('progress', { stage: 'answering', step: 2 }),
    sseFrame('result', result),
  ];
}

/** Test-only answer (deterministic fixture, not business data). */
export const FIXTURE_ANSWER = {
  summary: 'Found 2 customers with total monthly spend of 229.00 [unverified].',
  tableData: {
    columns: [
      { key: 'companyName', label: 'Company' },
      { key: 'monthlySpend', label: 'Monthly spend' },
    ],
    rows: [
      { companyName: 'Example Analytics', monthlySpend: 49 },
      { companyName: 'Example Foods', monthlySpend: 180 },
    ],
  },
  chartConfig: {
    type: 'bar',
    title: 'Monthly spend by company',
    xKey: 'companyName',
    yKeys: ['monthlySpend'],
  },
  executionTrace: [
    {
      step: 1,
      tool: 'get_customer_metrics',
      status: 'success',
      durationMs: 51,
      summary: '2 customers returned',
    },
  ],
  meta: { demoFallbackMode: false, llmProvider: 'local-rule' },
};
