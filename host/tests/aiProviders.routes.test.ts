/**
 * admin.aiProviders.* over HTTP (REST 1.1.0): authentication and roles on all
 * ten routes, strict validation, response shapes (Zod mirrors), 204 on remove,
 * CORS for PATCH/DELETE, the injection guard and apiKey, and secret
 * non-disclosure across a full lifecycle (responses, errors, audit, logs).
 * Fake adapters only: no provider network calls.
 */
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { ZodType } from 'zod';
import type { Role } from '../src/domain/policies/rbac.policy.js';
import {
  aiProvidersDataSchema,
  inferenceTestDataSchema,
  providerConfigSummarySchema,
  providerModelsDataSchema,
} from '../src/domain/rest/restContract.schemas.js';
import { fakeAdapters } from './fakes/fakeProviderAdapters.js';
import { ADMIN, LOCAL_RULE_MODEL_ID, newKeyring, OTHER_KEY, TEST_KEY } from './fakes/aiProviderHarness.js';
import { InMemoryAdminAuditRepository, InMemoryLlmProviderConfigRepository } from './fakes/inMemoryLlmProviderStores.js';
import { buildTestApp, captureLogger, signAccessToken } from './helpers.js';

jest.setTimeout(30_000);

type App = Parameters<typeof request>[0];
type Method = 'get' | 'post' | 'patch' | 'delete';

const BASE = '/api/v1/admin/ai-providers';
const ORIGIN = 'http://localhost:5173';
/** Both characters the SQL rules of the injection guard look at. */
const TRICKY_KEY = "sk-x' OR '1'='1' -- ;drop";

const tokenFor = (role: Role): string => signAccessToken(role === 'ADMIN' ? ADMIN.userId : `user-${role.toLowerCase()}`, role);

function send(app: App, method: Method, path: string, body?: object, role: Role | null = 'ADMIN') {
  let req = request(app)[method](`${BASE}${path}`);
  if (role) req = req.auth(tokenFor(role), { type: 'bearer' });
  return body === undefined ? req : req.send(body);
}

function setup(options: { keyring?: boolean; logger?: ReturnType<typeof captureLogger>['logger'] } = {}) {
  const fake = fakeAdapters();
  for (const adapter of Object.values(fake.fakes)) {
    for (const key of [TEST_KEY, OTHER_KEY, TRICKY_KEY]) adapter.validKeys.add(key);
  }
  const audit = new InMemoryAdminAuditRepository();
  const repository = new InMemoryLlmProviderConfigRepository(audit);
  const built = buildTestApp({
    env: { RATE_LIMIT_USER_ANALYST_MAX: '1000', MAX_CONCURRENT_QUERIES_PER_USER: '20' },
    ...(options.logger ? { logger: options.logger } : {}),
    aiProviders: {
      ...(options.keyring === false ? {} : { keyring: newKeyring() }),
      adapters: fake.adapters,
      repository,
      audit,
    },
  });
  return { ...built, fakes: fake.fakes };
}

const expectShape = (schema: ZodType, data: unknown) => {
  const result = schema.safeParse(data);
  expect(result.success ? [] : result.error.issues).toEqual([]);
};

const ID = randomUUID();
const ROUTES: readonly [Method, string, object?][] = [
  ['get', ''],
  ['post', '/test', { provider: 'openai', apiKey: TEST_KEY }],
  ['post', '/configs', { provider: 'openai', apiKey: TEST_KEY, modelId: 'openai-model-1' }],
  ['patch', `/configs/${ID}`, { modelId: 'openai-model-2' }],
  ['delete', `/configs/${ID}`],
  ['post', `/configs/${ID}/models`, {}],
  ['post', `/configs/${ID}/inference-test`, { confirmUsage: true }],
  ['post', `/configs/${ID}/activate`, {}],
  ['post', `/configs/${ID}/disable`, {}],
  ['post', `/configs/${ID}/enable`, {}],
];

describe('authentication and roles (all ten routes)', () => {
  const { app, fakes, aiAudit, aiRepository } = setup();

  it.each(ROUTES.map(([method, path, body]) => [method.toUpperCase(), path, method, body] as const))('%s %s', async (_m, path, method, body) => {
    const anonymous = await send(app, method, path, body, null);
    expect([anonymous.status, anonymous.body.error?.code]).toEqual([401, 'UNAUTHORIZED']);
    for (const role of ['DATA_ANALYST', 'VIEWER'] as const) {
      const res = await send(app, method, path, body, role);
      expect([res.status, res.body.error?.code]).toEqual([403, 'FORBIDDEN_ROLE']);
    }
    expect(fakes.openai.listModelsKeys).toEqual([]);
    expect(aiAudit.rows).toEqual([]);
    expect(aiRepository.rows.size).toBe(0);
  });
});

describe('strict validation -> 400 SYNTACTIC_VALIDATION_FAILED', () => {
  const { app, fakes, aiRepository } = setup();
  const long = 'k'.repeat(513);

  it.each([
    ['unknown query parameter', 'get', '?page=1', undefined],
    ['unknown query parameter on an action', 'post', `/configs/${ID}/activate?force=true`, {}],
    ['unknown body key on test', 'post', '/test', { provider: 'openai', apiKey: TEST_KEY, baseUrl: 'https://evil.example' }],
    ['unknown body key on create', 'post', '/configs', { provider: 'openai', apiKey: TEST_KEY, modelId: 'openai-model-1', enabled: true }],
    ['unknown body key on update', 'patch', `/configs/${ID}`, { modelId: 'openai-model-2', provider: 'xai' }],
    ['unknown body key on an action', 'post', `/configs/${ID}/activate`, { now: true }],
    ['non-UUID configId', 'post', '/configs/not-a-uuid/activate', {}],
    ['non-UUID configId on PATCH', 'patch', '/configs/123', { modelId: 'm' }],
    ['non-UUID configId on DELETE', 'delete', '/configs/abc', undefined],
    ['a body on DELETE', 'delete', `/configs/${ID}`, { confirm: true }],
    ['confirmUsage missing', 'post', `/configs/${ID}/inference-test`, {}],
    ['confirmUsage false', 'post', `/configs/${ID}/inference-test`, { confirmUsage: false }],
    ['confirmUsage "true"', 'post', `/configs/${ID}/inference-test`, { confirmUsage: 'true' }],
    ['apiKey too long (test)', 'post', '/test', { provider: 'openai', apiKey: long }],
    ['apiKey too long (create)', 'post', '/configs', { provider: 'openai', apiKey: long, modelId: 'openai-model-1' }],
    ['apiKey too long (update)', 'patch', `/configs/${ID}`, { apiKey: long }],
    ['empty apiKey', 'post', '/test', { provider: 'openai', apiKey: '' }],
    ['unknown provider (create)', 'post', '/configs', { provider: 'openrouter', apiKey: TEST_KEY, modelId: 'm' }],
    ['unknown provider (test)', 'post', '/test', { provider: 'mistral', apiKey: TEST_KEY }],
    ['local-rule on test (keyed providers only)', 'post', '/test', { provider: 'local-rule', apiKey: TEST_KEY }],
    ['empty update', 'patch', `/configs/${ID}`, {}],
    ['model id outside the pattern', 'post', '/configs', { provider: 'openai', apiKey: TEST_KEY, modelId: 'gpt 4o' }],
  ] as const)('%s', async (_name, method, path, body) => {
    const res = await send(app, method, path, body);
    expect([res.status, res.body.error?.code]).toEqual([400, 'SYNTACTIC_VALIDATION_FAILED']);
    expect(res.text).not.toContain(TEST_KEY);
    expect(res.text).not.toContain(long);
    expect(fakes.openai.listModelsKeys).toEqual([]);
    expect(aiRepository.rows.size).toBe(0);
  });
});

describe('responses match the REST Zod mirrors', () => {
  it('list, test, create, update, models, inference-test, activate, disable, enable, remove', async () => {
    const { app } = setup();
    const list = await send(app, 'get', '');
    expect(list.status).toBe(200);
    expect(list.headers['cache-control']).toContain('no-store');
    expectShape(aiProvidersDataSchema, list.body.data);

    const tested = await send(app, 'post', '/test', { provider: 'anthropic', apiKey: TEST_KEY });
    expect(tested.status).toBe(200);
    expectShape(providerModelsDataSchema, tested.body.data);

    const created = await send(app, 'post', '/configs', { provider: 'anthropic', apiKey: TEST_KEY, modelId: 'anthropic-model-1' });
    expect(created.status).toBe(201);
    expectShape(providerConfigSummarySchema, created.body.data);
    const id = created.body.data.id as string;

    const updated = await send(app, 'patch', `/configs/${id}`, { modelId: 'anthropic-model-2' });
    expect(updated.status).toBe(200);
    expectShape(providerConfigSummarySchema, updated.body.data);

    const models = await send(app, 'post', `/configs/${id}/models`);
    expect(models.status).toBe(200);
    expectShape(providerModelsDataSchema, models.body.data);

    const inference = await send(app, 'post', `/configs/${id}/inference-test`, { confirmUsage: true });
    expect(inference.status).toBe(200);
    expectShape(inferenceTestDataSchema, inference.body.data);

    const local = await send(app, 'post', '/configs', { provider: 'local-rule', modelId: LOCAL_RULE_MODEL_ID });
    expect(local.status).toBe(201);
    const activated = await send(app, 'post', `/configs/${local.body.data.id}/activate`, {});
    expect(activated.status).toBe(200);
    expectShape(aiProvidersDataSchema, activated.body.data);
    expect(activated.body.data.active).toMatchObject({ provider: 'local-rule', source: 'admin', configId: local.body.data.id });

    for (const action of ['disable', 'enable'] as const) {
      const res = await send(app, 'post', `/configs/${id}/${action}`);
      expect(res.status).toBe(200);
      expectShape(providerConfigSummarySchema, res.body.data);
      expect(res.body.data.enabled).toBe(action === 'enable');
    }

    const removed = await send(app, 'delete', `/configs/${id}`);
    expect(removed.status).toBe(204);
    expect(removed.text).toBe('');
    expect(removed.headers['content-type']).toBeUndefined();
    expect(removed.headers['cache-control']).toContain('no-store');
    expect((await send(app, 'delete', `/configs/${id}`)).status).toBe(404);
    const activeRemove = await send(app, 'delete', `/configs/${local.body.data.id}`);
    expect([activeRemove.status, activeRemove.body.error.code]).toEqual([409, 'PROVIDER_ACTIVE']);
  });

  it('error statuses: 404, 409 duplicate, 422 PROVIDER_CHECK_FAILED with details.reason, 503 without key storage', async () => {
    const { app } = setup();
    expect((await send(app, 'post', `/configs/${randomUUID()}/activate`, {})).status).toBe(404);
    expect((await send(app, 'post', '/configs', { provider: 'groq', apiKey: TEST_KEY, modelId: 'groq-model-1' })).status).toBe(201);
    const duplicate = await send(app, 'post', '/configs', { provider: 'groq', apiKey: OTHER_KEY, modelId: 'groq-model-1' });
    expect([duplicate.status, duplicate.body.error.code]).toEqual([409, 'PROVIDER_ALREADY_CONFIGURED']);
    const rejected = await send(app, 'post', '/configs', { provider: 'xai', apiKey: 'sk-rejected-0000', modelId: 'xai-model-1' });
    expect([rejected.status, rejected.body.error]).toEqual([
      422,
      { code: 'PROVIDER_CHECK_FAILED', message: 'The AI provider check failed', details: { reason: 'auth_failed' } },
    ]);
    const unlisted = await send(app, 'post', '/configs', { provider: 'xai', apiKey: TEST_KEY, modelId: 'xai-unlisted' });
    expect(unlisted.body.error.details).toEqual({ reason: 'model_unavailable' });

    const noStorage = setup({ keyring: false });
    const refused = await send(noStorage.app, 'post', '/configs', { provider: 'openai', apiKey: TEST_KEY, modelId: 'openai-model-1' });
    expect([refused.status, refused.body.error.code, refused.body.error.details]).toEqual([503, 'PROVIDER_STORAGE_UNAVAILABLE', { reason: 'storage_not_configured' }]);
    expect((await send(noStorage.app, 'get', '')).body.data.storage).toBe('not_configured');
  });
});

describe('CORS and the injection guard', () => {
  it.each(['PATCH', 'DELETE'])('preflight allows %s', async (method) => {
    const { app } = setup();
    const res = await request(app)
      .options(`${BASE}/configs/${ID}`)
      .set('Origin', ORIGIN)
      .set('Access-Control-Request-Method', method)
      .set('Access-Control-Request-Headers', 'authorization,content-type');
    expect(res.status).toBe(204);
    expect(res.headers['access-control-allow-origin']).toBe(ORIGIN);
    const allowed = String(res.headers['access-control-allow-methods']).split(',');
    expect(allowed).toEqual(expect.arrayContaining(['PATCH', 'DELETE']));
  });

  it("accepts API keys containing -- and ' (apiKey is not pattern-scanned)", async () => {
    const { app, fakes } = setup();
    const tested = await send(app, 'post', '/test', { provider: 'openai', apiKey: TRICKY_KEY });
    expect([tested.status, tested.body.data?.status]).toEqual([200, 'ok']);
    const created = await send(app, 'post', '/configs', { provider: 'openai', apiKey: TEST_KEY, modelId: 'openai-model-1' });
    expect(created.status).toBe(201);
    const updated = await send(app, 'patch', `/configs/${created.body.data.id}`, { apiKey: TRICKY_KEY });
    expect(updated.status).toBe(200);
    expect(fakes.openai.listModelsKeys).toEqual([TRICKY_KEY, TEST_KEY, TRICKY_KEY]);
    // Other fields are still scanned.
    const modelInjection = await send(app, 'patch', `/configs/${created.body.data.id}`, { modelId: "x' OR 1=1 --" });
    expect([modelInjection.status, modelInjection.body.error.code]).toEqual([400, 'INJECTION_DETECTED']);
  });
});

describe('secret non-disclosure across the full lifecycle', () => {
  it('the test key never appears in a response, an error body, an audit row or a log line', async () => {
    const capture = captureLogger();
    const { app, fakes, aiAudit } = setup({ logger: capture.logger });
    const texts: string[] = [];
    const record = async (pending: request.Test) => {
      const res = await pending;
      texts.push(res.text, JSON.stringify(res.headers));
      return res;
    };
    const analyst = (body: object) =>
      record(request(app).post('/api/v1/analytics/query').auth(signAccessToken('analyst-1', 'DATA_ANALYST'), { type: 'bearer' }).send(body));

    await record(send(app, 'post', '/test', { provider: 'openai', apiKey: TEST_KEY }));
    await record(send(app, 'post', '/test', { provider: 'openai', apiKey: `${TEST_KEY}-wrong` }));
    await record(send(app, 'post', '/configs', { provider: 'anthropic', apiKey: `${TEST_KEY}-wrong`, modelId: 'anthropic-model-1' }));
    await record(send(app, 'post', '/configs', { provider: 'openai', apiKey: TEST_KEY, modelId: 'openai-unlisted' }));
    const created = await record(send(app, 'post', '/configs', { provider: 'openai', apiKey: TEST_KEY, modelId: 'openai-model-1' }));
    const id = created.body.data.id as string;
    await record(send(app, 'post', '/configs', { provider: 'openai', apiKey: TEST_KEY, modelId: 'openai-model-1' }));
    await record(send(app, 'patch', `/configs/${id}`, { apiKey: `${OTHER_KEY}-wrong` }));
    await record(send(app, 'patch', `/configs/${id}`, { apiKey: OTHER_KEY }));
    await record(send(app, 'patch', `/configs/${id}`, { apiKey: TEST_KEY, modelId: 'openai-model-2' }));
    await record(send(app, 'post', `/configs/${id}/models`));
    await record(send(app, 'post', `/configs/${id}/inference-test`, { confirmUsage: true }));
    fakes.openai.inferenceStatus = 'rate_limited';
    await record(send(app, 'post', `/configs/${id}/inference-test`, { confirmUsage: true }));
    await record(send(app, 'post', `/configs/${id}/activate`, {}));
    await record(send(app, 'get', ''));
    expect((await analyst({ prompt: 'Which enterprise customers are likely to churn?' })).body.data.meta.llmProvider).toBe('openai');
    fakes.openai.failQuestionsWith = 'auth_failed';
    expect((await analyst({ prompt: 'Which enterprise customers are likely to churn?' })).status).toBe(502);
    await record(send(app, 'post', `/configs/${id}/disable`));
    await record(send(app, 'delete', `/configs/${id}`));
    await record(request(app).get('/api/v1/system/status').auth(tokenFor('ADMIN'), { type: 'bearer' }));
    await record(request(app).get('/api/v1/analytics/capabilities').auth(tokenFor('ADMIN'), { type: 'bearer' }));

    // The keys reached the fake provider, so the test is meaningful.
    expect(fakes.openai.listModelsKeys).toContain(TEST_KEY);
    expect(fakes.openai.listModelsKeys).toContain(OTHER_KEY);
    expect(capture.lines.length).toBeGreaterThan(20);

    const haystacks = [...texts, JSON.stringify(aiAudit.rows), ...capture.lines.map((line) => JSON.stringify(line))];
    for (const secret of [TEST_KEY, OTHER_KEY, 'DMTEST']) {
      expect(haystacks.filter((text) => text.includes(secret))).toEqual([]);
    }
  });
});
