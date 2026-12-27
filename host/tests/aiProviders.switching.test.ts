/**
 * The active provider at run time (AI_PROVIDER_MANAGEMENT.md sections 6-7):
 * per-run snapshots across a switch, meta.modelId, LLM_NOT_AVAILABLE before
 * any SSE byte, user-facing failure reasons, capabilities and system.status,
 * restart with and without the master key. Fake adapters only.
 */
import request from 'supertest';
import { AnalyticsAgentOrchestrator } from '../src/application/orchestrator/AnalyticsAgentOrchestrator.js';
import type { ProviderCheckStatus } from '../src/domain/analytics/llmProviders.js';
import { systemStatusDataSchema } from '../src/domain/rest/restContract.schemas.js';
import type { CredentialKeyring } from '../src/infrastructure/security/credentialKeyring.js';
import { MockMcpClient } from '../src/infrastructure/mcp/MockMcpClient.js';
import { validateToolArguments } from '../src/infrastructure/security/injection-guard.js';
import { hostPrivacyFilter } from '../src/infrastructure/security/security.utils.js';
import { FakeLlmService, FakeProviderAdapter, Gate, fakeAdapters, type FakeAdapters } from './fakes/fakeProviderAdapters.js';
import { InMemoryAuditRepository } from './fakes/inMemoryAgentStores.js';
import { ADMIN, LOCAL_RULE_MODEL_ID, newKeyring, TEST_KEY } from './fakes/aiProviderHarness.js';
import { InMemoryAdminAuditRepository, InMemoryLlmProviderConfigRepository } from './fakes/inMemoryLlmProviderStores.js';
import { buildTestApp, signAccessToken, silentLogger } from './helpers.js';
import type { AiProviderAdapters } from '../src/application/ports/aiProviders.port.js';

jest.setTimeout(30_000);

type App = Parameters<typeof request>[0];
const PROMPT = 'Which enterprise customers are likely to churn?';
const adminToken = () => signAccessToken(ADMIN.userId, 'ADMIN');
const analystToken = () => signAccessToken('analyst-1', 'DATA_ANALYST');

interface Stores {
  readonly keyring: CredentialKeyring | undefined;
  readonly adapters: AiProviderAdapters;
  readonly fakes: FakeAdapters;
  readonly repository: InMemoryLlmProviderConfigRepository;
  readonly audit: InMemoryAdminAuditRepository;
}

function stores(): Stores {
  const { adapters, fakes } = fakeAdapters();
  for (const fake of Object.values(fakes)) fake.validKeys.add(TEST_KEY);
  const audit = new InMemoryAdminAuditRepository();
  return { keyring: newKeyring(), adapters, fakes, repository: new InMemoryLlmProviderConfigRepository(audit), audit };
}

/** A Host instance over the given stores (a restart is a new instance over the same stores). */
function host(s: Stores, keyringOverride?: CredentialKeyring | null) {
  // null: no LLM_CREDENTIALS_KEYS on this instance.
  const keyring = keyringOverride === undefined ? s.keyring : (keyringOverride ?? undefined);
  return buildTestApp({
    env: { RATE_LIMIT_USER_ANALYST_MAX: '1000', MAX_CONCURRENT_QUERIES_PER_USER: '20' },
    aiProviders: { ...(keyring ? { keyring } : {}), adapters: s.adapters, repository: s.repository, audit: s.audit },
  });
}

const admin = (app: App) => ({
  /** apiKey null: keyless provider (no apiKey field). */
  create: async (provider: string, modelId: string, apiKey: string | null = TEST_KEY) => {
    const res = await request(app)
      .post('/api/v1/admin/ai-providers/configs')
      .auth(adminToken(), { type: 'bearer' })
      .send({ provider, modelId, ...(apiKey === null ? {} : { apiKey }) });
    expect([res.status, res.status === 201 ? undefined : res.body.error]).toEqual([201, undefined]);
    return res.body.data.id as string;
  },
  activate: async (id: string) => {
    const res = await request(app).post(`/api/v1/admin/ai-providers/configs/${id}/activate`).auth(adminToken(), { type: 'bearer' }).send({});
    expect(res.status).toBe(200);
    return res.body.data;
  },
  list: async () => (await request(app).get('/api/v1/admin/ai-providers').auth(adminToken(), { type: 'bearer' })).body.data,
});

const ask = (app: App, accept = 'application/json') =>
  request(app).post('/api/v1/analytics/query').set('Accept', accept).auth(analystToken(), { type: 'bearer' }).send({ prompt: PROMPT });

const capabilities = async (app: App) =>
  (await request(app).get('/api/v1/analytics/capabilities').auth(adminToken(), { type: 'bearer' })).body.data;

const systemLlm = async (app: App) => {
  const res = await request(app).get('/api/v1/system/status').auth(adminToken(), { type: 'bearer' });
  expect(res.status).toBe(200);
  const parsed = systemStatusDataSchema.safeParse(res.body.data);
  expect(parsed.success ? [] : parsed.error.issues).toEqual([]);
  return res.body.data.llm;
};

const waitFor = async (predicate: () => boolean, timeoutMs = 5_000): Promise<void> => {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error('timed out waiting for condition');
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
};

// ---------------------------------------------------------------------------

describe('a provider switch never changes a running question', () => {
  it('N runs held on A finish with A; M runs started after activating B use B', async () => {
    const s = stores();
    const { app } = host(s);
    const api = admin(app);
    const a = await api.create('openai', 'openai-model-1');
    const b = await api.create('anthropic', 'anthropic-model-2');
    await api.activate(a);

    const gate = new Gate();
    s.fakes.openai.gate = gate;
    s.fakes.anthropic.reportedModel = 'claude-reported-7';
    const N = 3;
    const M = 2;
    const held = Array.from({ length: N }, () => ask(app).then((res) => res));
    await waitFor(() => gate.waiting === N);

    const activated = await api.activate(b);
    expect(activated.active).toMatchObject({ provider: 'anthropic', configId: b });

    const later = await Promise.all(Array.from({ length: M }, () => ask(app).then((res) => res)));
    for (const res of later) {
      expect(res.status).toBe(200);
      expect(res.body.data.meta).toMatchObject({ llmProvider: 'anthropic', modelId: 'claude-reported-7' });
      expect(res.body.data.summary).toBe('Answered by anthropic');
    }
    expect(gate.waiting).toBe(N);

    gate.open();
    const first = await Promise.all(held);
    for (const res of first) {
      expect(res.status).toBe(200);
      // No reported model: meta.modelId is the configured model of the snapshot the run started with.
      expect(res.body.data.meta).toMatchObject({ llmProvider: 'openai', modelId: 'openai-model-1' });
      expect(res.body.data.summary).toBe('Answered by openai');
    }
    expect(s.fakes.openai.services.at(-1)?.calls).toBe(N);
    expect(s.fakes.anthropic.services.at(-1)?.calls).toBe(M);
  });
});

describe('meta.modelId', () => {
  const runWith = async (model: string, reported: string | undefined) => {
    const adapter = new FakeProviderAdapter('openai');
    adapter.reportedModel = reported;
    const agent = new AnalyticsAgentOrchestrator({
      llm: new FakeLlmService('openai', model, TEST_KEY, adapter),
      mcp: new MockMcpClient({ latencyMs: 0 }),
      audit: new InMemoryAuditRepository(),
      guard: validateToolArguments,
      privacy: hostPrivacyFilter,
      logger: silentLogger(),
      maxSteps: 4,
      mcpTimeoutMs: 5_000,
    });
    const result = await agent.run({
      principal: { userId: 'analyst-1', role: 'DATA_ANALYST' },
      query: { prompt: PROMPT },
      allowedTools: ['get_customer_metrics'],
      traceId: 't-model-id',
      signal: new AbortController().signal,
      deadlineAt: Date.now() + 10_000,
    });
    return result.meta;
  };

  it('is the reported model when it matches the pattern', async () => {
    expect(await runWith('gpt-configured', 'gpt-reported-2026')).toEqual({ demoFallbackMode: true, llmProvider: 'openai', modelId: 'gpt-reported-2026' });
  });

  it('falls back to the configured model when nothing (or an invalid id) is reported', async () => {
    expect((await runWith('gpt-configured', undefined)).modelId).toBe('gpt-configured');
    expect((await runWith('gpt-configured', 'bad id <b>')).modelId).toBe('gpt-configured');
    expect((await runWith('gpt-configured', 'x'.repeat(201))).modelId).toBe('gpt-configured');
  });

  it('is omitted when neither id matches the pattern', async () => {
    const meta = await runWith('configured model with spaces', 'reported model with spaces');
    expect(meta).toEqual({ demoFallbackMode: true, llmProvider: 'openai' });
    expect('modelId' in meta).toBe(false);
  });
});

describe('LLM_NOT_AVAILABLE: a clean JSON 503 before any SSE byte, never a local-rule answer', () => {
  it('restart without the master key: questions 503 (JSON and SSE), list storage not_configured', async () => {
    const s = stores();
    const first = host(s);
    const id = await admin(first.app).create('openai', 'openai-model-2');
    await admin(first.app).activate(id);
    expect((await ask(first.app)).body.data.meta.llmProvider).toBe('openai');

    const restarted = host(s, null);
    for (const accept of ['application/json', 'text/event-stream']) {
      const res = await ask(restarted.app, accept);
      expect(res.status).toBe(503);
      expect(res.headers['content-type']).toContain('application/json');
      expect(res.text).not.toContain('event:');
      expect(res.body).toMatchObject({
        success: false,
        data: null,
        error: { code: 'LLM_NOT_AVAILABLE', details: { reason: 'storage_not_configured' } },
      });
      expect(res.text).not.toContain('local-rule');
    }
    const list = await admin(restarted.app).list();
    expect(list.storage).toBe('not_configured');
    expect(list.active).toMatchObject({ provider: 'openai', source: 'admin', configId: id });
    expect(await capabilities(restarted.app)).toMatchObject({ llmProvider: 'openai', llmModel: null });
    expect(await systemLlm(restarted.app)).toEqual({ provider: 'openai', model: null, configured: false });
  });

  it('restart with the same keyring loads the same provider and model', async () => {
    const s = stores();
    const first = host(s);
    const id = await admin(first.app).create('gemini', 'gemini-model-2');
    await admin(first.app).activate(id);

    const restarted = host(s);
    const res = await ask(restarted.app);
    expect(res.status).toBe(200);
    expect(res.body.data.meta).toMatchObject({ llmProvider: 'gemini', modelId: 'gemini-model-2' });
    expect(s.fakes.gemini.services.at(-1)?.apiKey).toBe(TEST_KEY);
    expect((await admin(restarted.app).list()).active).toMatchObject({ provider: 'gemini', modelId: 'gemini-model-2', configId: id });
  });

  it('a stored key that cannot be opened (another keyring): 503 key_unknown', async () => {
    const s = stores();
    const first = host(s);
    await admin(first.app).activate(await admin(first.app).create('xai', 'xai-model-1'));
    const res = await ask(host(s, newKeyring('v7')).app, 'text/event-stream');
    expect([res.status, res.body.error?.code, res.body.error?.details]).toEqual([503, 'LLM_NOT_AVAILABLE', { reason: 'key_unknown' }]);
  });
});

describe('user-facing question errors: details.reason and details.provider only', () => {
  const cases: readonly [ProviderCheckStatus, string][] = [
    ['auth_failed', 'auth'],
    ['model_unavailable', 'model'],
    ['rate_limited', 'rate_limited'],
    ['unavailable', 'unavailable'],
    ['bad_response', 'bad_response'],
    ['timeout', 'timeout'],
  ];
  const s = stores();
  const { app } = host(s);
  let ready: Promise<void> | undefined;
  const prepare = () => (ready ??= admin(app).create('openai', 'openai-model-1').then((id) => admin(app).activate(id)).then(() => undefined));

  it.each(cases)('%s -> reason %s', async (status, reason) => {
    await prepare();
    s.fakes.openai.failQuestionsWith = status;
    const res = await ask(app);
    expect(res.status).toBe(502);
    expect(res.body.error).toEqual({
      code: 'LLM_UPSTREAM_ERROR',
      message: 'The language model provider is temporarily unavailable',
      details: { provider: 'openai', reason },
    });
    expect(res.text).not.toContain('Incorrect API key');
    expect(res.text).not.toContain('REDACTED');
    expect(res.text).not.toContain(TEST_KEY);
  });
});

describe('capabilities and system.status follow activation', () => {
  it('environment -> admin provider -> another provider; a model id over 100 characters is null in system.status', async () => {
    const s = stores();
    const longModel = `org/${'m'.repeat(140)}`;
    s.fakes.groq.models = ['groq-model-1', longModel];
    const { app } = host(s);
    const api = admin(app);

    expect(await capabilities(app)).toMatchObject({ llmProvider: 'local-rule', llmModel: LOCAL_RULE_MODEL_ID });
    expect(await systemLlm(app)).toEqual({ provider: 'local-rule', model: LOCAL_RULE_MODEL_ID, configured: true });

    await api.activate(await api.create('anthropic', 'anthropic-model-1'));
    expect(await capabilities(app)).toMatchObject({ llmProvider: 'anthropic', llmModel: 'anthropic-model-1' });
    expect(await systemLlm(app)).toEqual({ provider: 'anthropic', model: 'anthropic-model-1', configured: true });

    await api.activate(await api.create('groq', longModel));
    expect(await capabilities(app)).toMatchObject({ llmProvider: 'groq', llmModel: longModel });
    expect(await systemLlm(app)).toEqual({ provider: 'groq', model: null, configured: true });

    const local = await api.create('local-rule', LOCAL_RULE_MODEL_ID, null);
    await api.activate(local);
    expect(await systemLlm(app)).toEqual({ provider: 'local-rule', model: LOCAL_RULE_MODEL_ID, configured: true });
    expect((await ask(app)).body.data.meta.llmProvider).toBe('local-rule');
  });
});
