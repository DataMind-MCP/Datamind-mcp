/**
 * The Host's Zod mirrors parse every example of docs/contracts/rest-api-contract.json
 * (REST contract 1.1.0), and refuse unknown keys. Endpoints are added here as
 * they are implemented (P6-05 to P6-07); the admin AI-provider endpoints are
 * mirrored ahead of their implementation (step 3) so the routes can import them.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { ZodType } from 'zod';
import { LLM_PROVIDERS, MANAGED_LLM_PROVIDERS, PROVIDER_CHECK_STATUSES } from '../src/domain/analytics/llmProviders.js';
import * as rest from '../src/domain/rest/restContract.schemas.js';

interface Example {
  readonly name: string;
  readonly role: string;
  readonly data?: unknown;
  readonly body?: unknown;
  readonly pathParams?: unknown;
}
interface Endpoint {
  readonly examples: readonly Example[];
  readonly response: { readonly status: number; readonly data?: unknown };
}

const CONTRACT = JSON.parse(
  readFileSync(path.resolve(__dirname, '..', '..', 'docs', 'contracts', 'rest-api-contract.json'), 'utf8'),
) as {
  readonly version: string;
  readonly endpoints: Record<string, Endpoint>;
  readonly $defs: Record<string, { readonly enum?: readonly string[] }>;
};

/** Endpoint id -> the Host schema of its `data`. */
const DATA_SCHEMAS: Record<string, ZodType> = {
  'analytics.sessions.list': rest.sessionListDataSchema,
  'analytics.sessions.detail': rest.sessionDetailDataSchema,
  'analytics.sessions.trace': rest.sessionTraceDataSchema,
  'admin.users.list': rest.adminUserListDataSchema,
  'admin.users.create': rest.adminUserDataSchema,
  'admin.users.setRole': rest.adminUserDataSchema,
  'admin.users.deactivate': rest.adminUserDataSchema,
  'admin.users.reactivate': rest.adminUserDataSchema,
  'analytics.overview': rest.overviewDataSchema,
  'customers.list': rest.customerListDataSchema,
  'customers.detail': rest.customerDetailDataSchema,
  'customers.activity': rest.customerActivityDataSchema,
  'churn.predict': rest.churnPredictDataSchema,
  'churn.overview': rest.churnOverviewDataSchema,
  'churn.modelMetrics': rest.modelMetricsDataSchema,
  'system.status': rest.systemStatusDataSchema,
  'admin.aiProviders.list': rest.aiProvidersDataSchema,
  'admin.aiProviders.test': rest.providerModelsDataSchema,
  'admin.aiProviders.create': rest.providerConfigSummarySchema,
  'admin.aiProviders.update': rest.providerConfigSummarySchema,
  'admin.aiProviders.refreshModels': rest.providerModelsDataSchema,
  'admin.aiProviders.inferenceTest': rest.inferenceTestDataSchema,
  'admin.aiProviders.activate': rest.aiProvidersDataSchema,
  'admin.aiProviders.disable': rest.providerConfigSummarySchema,
  'admin.aiProviders.enable': rest.providerConfigSummarySchema,
};

/** Endpoint id -> the Host schema of its request body (admin AI providers). */
const BODY_SCHEMAS: Record<string, ZodType> = {
  'admin.aiProviders.test': rest.aiProviderTestBodySchema,
  'admin.aiProviders.create': rest.aiProviderCreateBodySchema,
  'admin.aiProviders.update': rest.aiProviderUpdateBodySchema,
  'admin.aiProviders.refreshModels': rest.emptyBodySchema,
  'admin.aiProviders.inferenceTest': rest.aiProviderInferenceTestBodySchema,
  'admin.aiProviders.activate': rest.emptyBodySchema,
  'admin.aiProviders.disable': rest.emptyBodySchema,
  'admin.aiProviders.enable': rest.emptyBodySchema,
};

const AI_PROVIDER_ENDPOINTS = Object.keys(CONTRACT.endpoints).filter((id) => id.startsWith('admin.aiProviders.'));

describe('REST contract mirrors', () => {
  it('track contract version 1.1.0', () => {
    expect(CONTRACT.version).toBe('1.1.0');
  });

  it('mirror the provider enums of $defs', () => {
    expect(CONTRACT.$defs.LlmProvider?.enum).toEqual([...LLM_PROVIDERS]);
    expect(CONTRACT.$defs.ManagedProvider?.enum).toEqual([...MANAGED_LLM_PROVIDERS]);
    expect(CONTRACT.$defs.ProviderCheckStatus?.enum).toEqual([...PROVIDER_CHECK_STATUSES]);
  });

  const cases = Object.entries(DATA_SCHEMAS).flatMap(([id, schema]) =>
    (CONTRACT.endpoints[id]?.examples ?? []).filter((e) => e.data !== undefined).map((e) => [id, e.name, schema, e.data] as const),
  );
  const bodyCases = Object.entries(BODY_SCHEMAS).flatMap(([id, schema]) =>
    (CONTRACT.endpoints[id]?.examples ?? []).filter((e) => e.body !== undefined).map((e) => [id, e.name, schema, e.body] as const),
  );

  it('cover at least one example per mirrored endpoint', () => {
    for (const id of Object.keys(DATA_SCHEMAS)) {
      expect(cases.some(([name]) => name === id)).toBe(true);
    }
    for (const id of Object.keys(BODY_SCHEMAS)) {
      expect(bodyCases.some(([name]) => name === id)).toBe(true);
    }
  });

  it.each(cases)('%s example "%s" parses', (_id, _name, schema, data) => {
    const parsed = schema.safeParse(data);
    expect(parsed.success ? [] : parsed.error.issues).toEqual([]);
  });

  it.each(cases)('%s example "%s" with an extra key is refused', (_id, _name, schema, data) => {
    expect(schema.safeParse({ ...(data as object), extra: 1 }).success).toBe(false);
  });

  it.each(bodyCases)('%s body example "%s" parses and refuses an extra key', (_id, _name, schema, body) => {
    const parsed = schema.safeParse(body);
    expect(parsed.success ? [] : parsed.error.issues).toEqual([]);
    expect(schema.safeParse({ ...(body as object), baseUrl: 'https://example.com' }).success).toBe(false);
  });
});

describe('admin AI-provider mirrors', () => {
  it('cover all ten endpoints; remove is 204 without data', () => {
    expect(AI_PROVIDER_ENDPOINTS).toHaveLength(10);
    for (const id of AI_PROVIDER_ENDPOINTS.filter((name) => name !== 'admin.aiProviders.remove')) {
      expect(DATA_SCHEMAS[id]).toBeDefined();
    }
    expect(CONTRACT.endpoints['admin.aiProviders.remove']?.response).toEqual({ status: 204 });
  });

  it('never return key material', () => {
    const summary = rest.providerConfigSummarySchema.shape;
    for (const field of ['apiKey', 'maskedKey', 'keyCiphertext', 'keyNonce', 'keyTag', 'keyVersion']) {
      expect(field in summary).toBe(false);
    }
    const example = CONTRACT.endpoints['admin.aiProviders.create']?.examples[0];
    expect(rest.providerConfigSummarySchema.safeParse({ ...(example?.data as object), apiKey: 'example-key-not-real-000000' }).success).toBe(false);
    expect(JSON.stringify(AI_PROVIDER_ENDPOINTS.map((id) => CONTRACT.endpoints[id]?.examples.map((e) => e.data)))).not.toContain('example-key-not-real');
  });

  it('refuse bad request bodies', () => {
    const key = 'example-key-not-real-000000';
    expect(rest.aiProviderTestBodySchema.safeParse({ provider: 'local-rule', apiKey: key }).success).toBe(false);
    expect(rest.aiProviderTestBodySchema.safeParse({ provider: 'openrouter', apiKey: key }).success).toBe(false);
    expect(rest.aiProviderTestBodySchema.safeParse({ provider: 'xai', apiKey: '' }).success).toBe(false);
    expect(rest.aiProviderTestBodySchema.safeParse({ provider: 'xai', apiKey: 'k'.repeat(513) }).success).toBe(false);
    expect(rest.aiProviderCreateBodySchema.safeParse({ provider: 'xai', apiKey: key, modelId: 'grok example' }).success).toBe(false);
    expect(rest.aiProviderUpdateBodySchema.safeParse({}).success).toBe(false);
    expect(rest.aiProviderInferenceTestBodySchema.safeParse({ confirmUsage: false }).success).toBe(false);
    expect(rest.aiProviderConfigPathSchema.safeParse({ configId: 'not-a-uuid' }).success).toBe(false);
  });
});
