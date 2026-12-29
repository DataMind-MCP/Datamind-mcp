/**
 * The client schemas against the frozen contracts:
 * - every example of docs/contracts/rest-api-contract.json parses with the
 *   strict schema of its endpoint (inside a real envelope);
 * - every enum in `$defs` has the same values as its Zod mirror;
 * - `finalResponse` and `sseEvents` of docs/contracts/mcp-tool-contract.json
 *   have the same keys and required keys as the stream schemas.
 * A drift on either side fails here.
 */
import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import mcpContract from '../../../docs/contracts/mcp-tool-contract.json';
import { table } from '../lib/cn';
import { REST_CONTRACT, exampleData } from '../test/contractFixtures';
import * as aiProviders from './schemas/aiProviders';
import * as auth from './schemas/auth';
import * as common from './schemas/common';
import * as dashboard from './schemas/dashboard';
import * as dataSources from './schemas/dataSources';
import { errorEnvelopeSchema, successEnvelope } from './schemas/envelope';
import * as sessions from './schemas/sessions';
import { STREAM_FRAME_SCHEMAS, finalResponseSchema } from './schemas/stream';

const SCHEMA_BY_ENDPOINT = table<string, z.ZodType | null>({
  'auth.login': auth.authSessionDataSchema,
  'auth.refresh': auth.authSessionDataSchema,
  'auth.logout': auth.loggedOutDataSchema,
  'auth.me': auth.meDataSchema,
  'analytics.capabilities': auth.capabilitiesDataSchema,
  // Streams or JSON-mode final result; checked against the MCP contract below.
  'analytics.query': null,
  'analytics.sessions.list': sessions.sessionListDataSchema,
  'analytics.sessions.detail': sessions.sessionDetailDataSchema,
  'analytics.sessions.trace': sessions.sessionTraceDataSchema,
  'analytics.overview': dashboard.overviewDataSchema,
  'customers.list': dashboard.customerListDataSchema,
  'customers.detail': dashboard.customerDetailDataSchema,
  'customers.activity': dashboard.customerActivityDataSchema,
  'churn.predict': dashboard.churnPredictDataSchema,
  'churn.overview': dashboard.churnOverviewDataSchema,
  'churn.modelMetrics': dashboard.modelMetricsDataSchema,
  'system.status': dashboard.systemStatusDataSchema,
  'admin.users.list': dashboard.adminUserListDataSchema,
  'admin.users.create': dashboard.adminUserDataSchema,
  'admin.users.setRole': dashboard.adminUserDataSchema,
  'admin.users.deactivate': dashboard.adminUserDataSchema,
  'admin.users.reactivate': dashboard.adminUserDataSchema,
  'admin.aiProviders.list': aiProviders.aiProvidersDataSchema,
  'admin.aiProviders.test': aiProviders.providerModelsDataSchema,
  'admin.aiProviders.create': aiProviders.providerConfigSummarySchema,
  'admin.aiProviders.update': aiProviders.providerConfigSummarySchema,
  'admin.aiProviders.refreshModels': aiProviders.providerModelsDataSchema,
  'admin.aiProviders.inferenceTest': aiProviders.inferenceTestDataSchema,
  'admin.aiProviders.activate': aiProviders.aiProvidersDataSchema,
  'admin.aiProviders.disable': aiProviders.providerConfigSummarySchema,
  'admin.aiProviders.enable': aiProviders.providerConfigSummarySchema,
  // REST 1.2.0: External Data Sources Extension.
  'admin.dataSources.list': dataSources.dataSourceListDataSchema,
  'admin.dataSources.create': dataSources.dataSourceDetailSchema,
  'admin.dataSources.detail': dataSources.dataSourceDetailSchema,
  'admin.dataSources.connectionVersion': dataSources.dataSourceDetailSchema,
  'admin.dataSources.test': dataSources.inspectionSchema,
  'admin.dataSources.discover': dataSources.discoverySummarySchema,
  'admin.dataSources.discovery': dataSources.discoverySnapshotSchema,
  'admin.dataSources.preview': dataSources.previewDataSchema,
  'admin.dataSources.createMapping': dataSources.mappingVersionSchema,
  'admin.dataSources.validateMapping': dataSources.validationReportSchema,
  'admin.dataSources.testMapping': dataSources.probesDataSchema,
  'admin.dataSources.activate': dataSources.dataSourceDetailSchema,
  'admin.dataSources.disable': dataSources.dataSourceDetailSchema,
  'admin.dataSources.enable': dataSources.dataSourceDetailSchema,
  'admin.dataSources.setGrants': dataSources.sourceGrantsSchema,
  'admin.dataSources.setAiProcessing': dataSources.dataSourceDetailSchema,
  'analytics.dataSources': dataSources.selectableSourcesDataSchema,
});

/** 204 No Content: no envelope and no data (admin.aiProviders.remove, admin.dataSources.remove). */
const NO_CONTENT_ENDPOINTS: ReadonlySet<string> = new Set([
  'admin.aiProviders.remove',
  'admin.dataSources.remove',
]);

const META = {
  traceId: '3f6c1a52-8d1e-4f7b-9a3c-2b5e7d9f0a14',
  timestamp: '2026-12-23T10:00:00.000Z',
};

describe('REST contract examples parse with the client schemas', () => {
  it('maps every contract endpoint (no endpoint without a client schema decision)', () => {
    expect(Object.keys(REST_CONTRACT.endpoints).sort()).toEqual(
      [...SCHEMA_BY_ENDPOINT.keys(), ...NO_CONTENT_ENDPOINTS].sort(),
    );
    expect(REST_CONTRACT.version).toBe('1.2.0');
  });

  const cases = Object.entries(REST_CONTRACT.endpoints).flatMap(([name, endpoint]) =>
    (endpoint.examples ?? []).map((example, index) => ({ name, index, example })),
  );

  it.each(cases)('$name example $index', ({ name, example }) => {
    if (NO_CONTENT_ENDPOINTS.has(name)) {
      expect(example.data).toBeUndefined();
      return;
    }
    const schema = SCHEMA_BY_ENDPOINT.get(name);
    if (!schema) throw new Error(`no schema for ${name}`);
    const parsed = successEnvelope(schema).safeParse({
      success: true,
      data: example.data,
      meta: META,
      error: null,
    });
    expect(parsed.error?.issues ?? []).toEqual([]);
  });

  it('parses an error envelope for every contract error code', () => {
    for (const code of Object.keys(REST_CONTRACT.errors)) {
      const parsed = errorEnvelopeSchema.safeParse({
        success: false,
        data: null,
        meta: META,
        error: { code, message: 'x' },
      });
      expect(parsed.success).toBe(true);
    }
  });

  it('rejects an unknown key anywhere (strict objects)', () => {
    const data = {
      ...(exampleData('auth.me') as object),
      extra: 1,
    };
    expect(auth.meDataSchema.safeParse(data).success).toBe(false);
  });
});

describe('REST contract enums match the Zod mirrors', () => {
  const defs = new Map(
    Object.entries(
      (REST_CONTRACT as unknown as { $defs: Record<string, { enum?: string[] }> }).$defs,
    ),
  );
  const MIRRORS = table<string, z.ZodEnum>({
    DataMode: common.dataModeSchema,
    PlanTier: common.planTierSchema,
    Industry: common.industrySchema,
    Region: common.regionSchema,
    CustomerStatus: common.customerStatusSchema,
    ChurnRisk: common.churnRiskSchema,
    ChurnRiskSource: common.churnRiskSourceSchema,
    SubscriptionType: common.subscriptionTypeSchema,
    ActivityEventType: common.activityEventTypeSchema,
    Role: common.roleSchema,
    LlmProvider: common.llmProviderSchema,
    McpTool: common.mcpToolSchema,
    SessionStatus: common.sessionStatusSchema,
    TraceStatus: common.traceStatusSchema,
    ManagedProvider: aiProviders.managedProviderSchema,
    KeyedManagedProvider: aiProviders.keyedManagedProviderSchema,
    ProviderCheckStatus: aiProviders.providerCheckStatusSchema,
    Capability: dataSources.capabilitySchema,
    SourceEngine: dataSources.sourceEngineSchema,
    SourceStatus: dataSources.sourceStatusSchema,
    SourceCheckStatus: dataSources.sourceCheckStatusSchema,
  });

  it.each([...MIRRORS.entries()])('%s', (name, schema) => {
    expect([...schema.options].sort()).toEqual([...(defs.get(name)?.enum ?? [])].sort());
  });
});

interface JsonObjectSchema {
  readonly properties: Record<string, unknown>;
  readonly required?: readonly string[];
}

/** Keys and required keys of a Zod object (optional/nullable unwrapped by Zod's own `optional` flag). */
function shapeOf(schema: z.ZodType): { keys: string[]; required: string[] } {
  const shape = (schema as unknown as { shape: Record<string, z.ZodType> }).shape;
  const entries = Object.entries(shape);
  const keys = entries.map(([key]) => key).sort();
  const required = entries
    .filter(([, field]) => !field.safeParse(undefined).success)
    .map(([key]) => key)
    .sort();
  return { keys, required };
}

describe('MCP contract (frozen) matches the stream schemas', () => {
  const mcp = mcpContract as unknown as {
    finalResponse: JsonObjectSchema;
    sseEvents: Record<'progress' | 'tool' | 'result' | 'error', JsonObjectSchema>;
  };

  it('finalResponse', () => {
    const { keys, required } = shapeOf(finalResponseSchema);
    expect(keys).toEqual(Object.keys(mcp.finalResponse.properties).sort());
    expect(required).toEqual([...(mcp.finalResponse.required ?? [])].sort());
  });

  it.each([
    ['progress', STREAM_FRAME_SCHEMAS.progress, mcp.sseEvents.progress],
    ['tool', STREAM_FRAME_SCHEMAS.tool, mcp.sseEvents.tool],
    ['result', STREAM_FRAME_SCHEMAS.result, mcp.sseEvents.result],
    ['error', STREAM_FRAME_SCHEMAS.error, mcp.sseEvents.error],
  ] as const)('sseEvents.%s', (_event, schema, json) => {
    const { keys, required } = shapeOf(schema);
    expect(keys).toEqual(Object.keys(json.properties).sort());
    expect(required).toEqual([...(json.required ?? [])].sort());
  });
});
