/**
 * Typed functions for every Host endpoint of REST contract 1.2.0
 * (docs/contracts/rest-api-contract.json). Each call goes through ApiClient, so
 * it is same-origin, carries the in-memory Bearer token, and returns data that
 * passed the strict schema of its endpoint. The auth endpoints live in
 * SessionManager (session.ts) because they change the session.
 *
 * Path parameters are checked before they are put into a URL, so a value from
 * the address bar can never change the path.
 */
import type { ApiClient, ApiResult, QueryValue } from './http';
import { ApiError } from './errors';
import { capabilitiesDataSchema, type CapabilitiesData } from './schemas/auth';
import * as ds from './schemas/dataSources';
import type {
  ActivateBody,
  ConnectionVersionBody,
  CreateMappingBody,
  DataSourceCreateBody,
  DataSourceDetail,
  DataSourceListData,
  DiscoverySnapshot,
  DiscoverySummary,
  Inspection,
  MappingVersion,
  PreviewBody,
  PreviewData,
  ProbesData,
  SelectableSourcesData,
  SourceGrants,
  ValidationReport,
} from './schemas/dataSources';
import type { Role } from './schemas/common';
import {
  adminUserDataSchema,
  adminUserListDataSchema,
  churnOverviewDataSchema,
  churnPredictDataSchema,
  customerActivityDataSchema,
  customerDetailDataSchema,
  customerListDataSchema,
  modelMetricsDataSchema,
  overviewDataSchema,
  systemStatusDataSchema,
  type AdminUserListData,
  type ChurnOverviewData,
  type ChurnPredictData,
  type CustomerActivityData,
  type CustomerDetailData,
  type CustomerListData,
  type ModelMetricsData,
  type OverviewData,
  type SystemStatusData,
} from './schemas/dashboard';
import {
  sessionDetailDataSchema,
  sessionListDataSchema,
  sessionTraceDataSchema,
  type SessionDetailData,
  type SessionListData,
  type SessionTraceData,
} from './schemas/sessions';
import {
  aiProvidersDataSchema,
  inferenceTestDataSchema,
  providerConfigSummarySchema,
  providerModelsDataSchema,
  type AiProviderCreateBody,
  type AiProvidersData,
  type AiProviderTestBody,
  type AiProviderUpdateBody,
  type InferenceTestData,
  type ProviderConfigSummary,
  type ProviderModelsData,
} from './schemas/aiProviders';
import type { z } from 'zod';

type Signal = AbortSignal | undefined;

/**
 * Calls that make the Host contact an AI provider (credential check, model
 * list, inference test, activation). The Host's own budget is 15 s per check,
 * so the client waits longer and shows the Host's status instead of its own timeout.
 */
const PROVIDER_CALL_TIMEOUT_MS = 30_000;
/** Data-source checks, discovery and probes reach an external database through Python. */
const SOURCE_CALL_TIMEOUT_MS = 80_000;

export interface OverviewQuery {
  readonly months?: number;
  readonly activityDays?: number;
}

export type CustomerSort =
  | 'customerId'
  | 'companyName'
  | 'monthlySpend'
  | 'totalSpending'
  | 'lastLoginDays'
  | 'churnProbability'
  | 'signupDate';

export interface CustomerListQuery {
  readonly search?: string;
  readonly planTier?: 'starter' | 'growth' | 'enterprise';
  readonly industry?: string;
  readonly region?: string;
  readonly status?: 'active' | 'at_risk' | 'churned';
  readonly churnRisk?: 'low' | 'medium' | 'high';
  readonly sort?: CustomerSort;
  readonly order?: 'asc' | 'desc';
  readonly page?: number;
  readonly pageSize?: number;
}

export interface CustomerActivityQuery {
  readonly eventTypes?: readonly string[];
  readonly from?: string;
  readonly to?: string;
  readonly limit?: number;
  readonly cursor?: string;
}

export interface CursorQuery {
  readonly limit?: number;
  readonly cursor?: string;
}

export interface AdminUserListQuery extends CursorQuery {
  readonly status?: 'active' | 'inactive' | 'all';
  readonly role?: Role;
}

const CUSTOMER_ID = /^CUST-[0-9]{4,}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * A path parameter that does not match its contract pattern never reaches the
 * network. Callers are async functions, so this becomes a rejected promise.
 */
function pathParam(value: string, pattern: RegExp): string {
  if (!pattern.test(value))
    throw new ApiError({ kind: 'http', status: 404, code: 'RESOURCE_NOT_FOUND' });
  return value;
}

export function createApi(client: ApiClient) {
  const get = async <S extends z.ZodType>(
    path: string,
    schema: S,
    signal: Signal,
    query?: object,
  ): Promise<z.output<S>> => {
    // The query interfaces above only hold QueryValue fields; interfaces have no index signature.
    const result: ApiResult<z.output<S>> = await client.request(path, schema, {
      signal,
      ...(query ? { query: query as Readonly<Record<string, QueryValue>> } : {}),
    });
    return result.data;
  };
  const post = async <S extends z.ZodType>(
    path: string,
    schema: S,
    body: object,
    signal?: Signal,
  ) => (await client.request(path, schema, { method: 'POST', body, signal })).data;
  /** POST to an endpoint that contacts an AI provider (longer timeout). */
  const providerPost = async <S extends z.ZodType>(path: string, schema: S, body: object) =>
    (
      await client.request(path, schema, {
        method: 'POST',
        body,
        timeoutMs: PROVIDER_CALL_TIMEOUT_MS,
      })
    ).data;
  const aiConfig = (configId: string, suffix = '') =>
    `/admin/ai-providers/configs/${pathParam(configId, UUID)}${suffix}`;
  const source = (sourceId: string, suffix = '') =>
    `/admin/data-sources/${pathParam(sourceId, UUID)}${suffix}`;
  const mappingVersionParam = (version: number) => pathParam(String(version), /^[1-9][0-9]{0,9}$/);
  /** POST to an endpoint that reaches an external database through Python (longer timeout). */
  const sourcePost = async <S extends z.ZodType>(path: string, schema: S, body: object) =>
    (
      await client.request(path, schema, {
        method: 'POST',
        body,
        timeoutMs: SOURCE_CALL_TIMEOUT_MS,
      })
    ).data;

  return {
    capabilities: (signal?: Signal): Promise<CapabilitiesData> =>
      get('/analytics/capabilities', capabilitiesDataSchema, signal),
    overview: (query: OverviewQuery = {}, signal?: Signal): Promise<OverviewData> =>
      get('/analytics/overview', overviewDataSchema, signal, query),
    customers: (query: CustomerListQuery = {}, signal?: Signal): Promise<CustomerListData> =>
      get('/customers', customerListDataSchema, signal, query),
    customer: async (customerId: string, signal?: Signal): Promise<CustomerDetailData> =>
      get(`/customers/${pathParam(customerId, CUSTOMER_ID)}`, customerDetailDataSchema, signal),
    customerActivity: async (
      customerId: string,
      query: CustomerActivityQuery = {},
      signal?: Signal,
    ): Promise<CustomerActivityData> =>
      get(
        `/customers/${pathParam(customerId, CUSTOMER_ID)}/activity`,
        customerActivityDataSchema,
        signal,
        query,
      ),
    predictChurn: (customerIds: readonly string[], signal?: Signal): Promise<ChurnPredictData> =>
      post('/churn/predict', churnPredictDataSchema, { customerIds }, signal),
    churnOverview: (
      query: { readonly top?: number } = {},
      signal?: Signal,
    ): Promise<ChurnOverviewData> => get('/churn/overview', churnOverviewDataSchema, signal, query),
    modelMetrics: (signal?: Signal): Promise<ModelMetricsData> =>
      get('/churn/model-metrics', modelMetricsDataSchema, signal),
    sessions: (query: CursorQuery = {}, signal?: Signal): Promise<SessionListData> =>
      get('/analytics/sessions', sessionListDataSchema, signal, query),
    session: async (sessionId: string, signal?: Signal): Promise<SessionDetailData> =>
      get(`/analytics/sessions/${pathParam(sessionId, UUID)}`, sessionDetailDataSchema, signal),
    sessionTrace: async (sessionId: string, signal?: Signal): Promise<SessionTraceData> =>
      get(
        `/analytics/sessions/${pathParam(sessionId, UUID)}/trace`,
        sessionTraceDataSchema,
        signal,
      ),
    systemStatus: (signal?: Signal): Promise<SystemStatusData> =>
      get('/system/status', systemStatusDataSchema, signal),
    adminUsers: (query: AdminUserListQuery = {}, signal?: Signal): Promise<AdminUserListData> =>
      get('/admin/users', adminUserListDataSchema, signal, query),
    createUser: (body: {
      readonly email: string;
      readonly password: string;
      readonly role: Role;
    }) => post('/admin/users', adminUserDataSchema, body),
    setUserRole: async (userId: string, role: Role) =>
      post(`/admin/users/${pathParam(userId, UUID)}/role`, adminUserDataSchema, { role }),
    deactivateUser: async (userId: string) =>
      post(`/admin/users/${pathParam(userId, UUID)}/deactivate`, adminUserDataSchema, {}),
    reactivateUser: async (userId: string) =>
      post(`/admin/users/${pathParam(userId, UUID)}/reactivate`, adminUserDataSchema, {}),

    // REST 1.1.0 admin.aiProviders.* (ADMIN). Only `aiProviders` is a read; it makes no provider call.
    // The API key exists only in the body of `testAiProvider`, `createAiProvider` and
    // `updateAiProvider`; no response carries it.
    aiProviders: (signal?: Signal): Promise<AiProvidersData> =>
      get('/admin/ai-providers', aiProvidersDataSchema, signal),
    testAiProvider: (body: AiProviderTestBody): Promise<ProviderModelsData> =>
      providerPost('/admin/ai-providers/test', providerModelsDataSchema, body),
    createAiProvider: (body: AiProviderCreateBody): Promise<ProviderConfigSummary> =>
      providerPost('/admin/ai-providers/configs', providerConfigSummarySchema, body),
    updateAiProvider: async (
      configId: string,
      body: AiProviderUpdateBody,
    ): Promise<ProviderConfigSummary> =>
      (
        await client.request(aiConfig(configId), providerConfigSummarySchema, {
          method: 'PATCH',
          body,
          timeoutMs: PROVIDER_CALL_TIMEOUT_MS,
        })
      ).data,
    refreshAiProviderModels: async (configId: string): Promise<ProviderModelsData> =>
      providerPost(aiConfig(configId, '/models'), providerModelsDataSchema, {}),
    inferenceTestAiProvider: async (configId: string): Promise<InferenceTestData> =>
      providerPost(aiConfig(configId, '/inference-test'), inferenceTestDataSchema, {
        confirmUsage: true,
      }),
    activateAiProvider: async (configId: string): Promise<AiProvidersData> =>
      providerPost(aiConfig(configId, '/activate'), aiProvidersDataSchema, {}),
    disableAiProvider: async (configId: string): Promise<ProviderConfigSummary> =>
      post(aiConfig(configId, '/disable'), providerConfigSummarySchema, {}),
    enableAiProvider: async (configId: string): Promise<ProviderConfigSummary> =>
      post(aiConfig(configId, '/enable'), providerConfigSummarySchema, {}),
    removeAiProvider: async (configId: string): Promise<void> =>
      client.requestNoContent(aiConfig(configId), { method: 'DELETE' }),

    // REST 1.2.0 admin.dataSources.* (ADMIN) and analytics.dataSources (all roles).
    // The password exists only in the bodies of createDataSource and
    // addConnectionVersion; no response carries it or the sealed credential.
    dataSources: (signal?: Signal): Promise<DataSourceListData> =>
      get('/admin/data-sources', ds.dataSourceListDataSchema, signal),
    dataSource: async (sourceId: string, signal?: Signal): Promise<DataSourceDetail> =>
      get(source(sourceId), ds.dataSourceDetailSchema, signal),
    createDataSource: (body: DataSourceCreateBody): Promise<DataSourceDetail> =>
      sourcePost('/admin/data-sources', ds.dataSourceDetailSchema, body),
    addConnectionVersion: async (
      sourceId: string,
      body: ConnectionVersionBody,
    ): Promise<DataSourceDetail> =>
      sourcePost(source(sourceId, '/connection-versions'), ds.dataSourceDetailSchema, body),
    testDataSource: async (sourceId: string): Promise<Inspection> =>
      sourcePost(source(sourceId, '/test'), ds.inspectionSchema, {}),
    disableDataSource: async (sourceId: string): Promise<DataSourceDetail> =>
      post(source(sourceId, '/disable'), ds.dataSourceDetailSchema, {}),
    enableDataSource: async (sourceId: string): Promise<DataSourceDetail> =>
      sourcePost(source(sourceId, '/enable'), ds.dataSourceDetailSchema, {}),
    removeDataSource: async (sourceId: string): Promise<void> =>
      client.requestNoContent(source(sourceId), { method: 'DELETE' }),
    setDataSourceGrants: async (sourceId: string, body: SourceGrants): Promise<SourceGrants> =>
      (
        await client.request(source(sourceId, '/grants'), ds.sourceGrantsSchema, {
          method: 'PUT',
          body,
        })
      ).data,
    setDataSourceAiProcessing: async (
      sourceId: string,
      allow: boolean,
    ): Promise<DataSourceDetail> =>
      (
        await client.request(source(sourceId, '/ai-processing'), ds.dataSourceDetailSchema, {
          method: 'PUT',
          body: { allow },
        })
      ).data,
    discoverDataSource: async (sourceId: string): Promise<DiscoverySummary> =>
      sourcePost(source(sourceId, '/discover'), ds.discoverySummarySchema, {}),
    discovery: async (
      sourceId: string,
      discoveryId: string,
      signal?: Signal,
    ): Promise<DiscoverySnapshot> =>
      get(
        source(sourceId, `/discoveries/${pathParam(discoveryId, UUID)}`),
        ds.discoverySnapshotSchema,
        signal,
      ),
    previewDataSource: async (sourceId: string, body: PreviewBody): Promise<PreviewData> =>
      sourcePost(source(sourceId, '/preview'), ds.previewDataSchema, body),
    createMapping: async (sourceId: string, body: CreateMappingBody): Promise<MappingVersion> =>
      post(source(sourceId, '/mapping-versions'), ds.mappingVersionSchema, body),
    validateMapping: async (sourceId: string, version: number): Promise<ValidationReport> =>
      sourcePost(
        source(sourceId, `/mapping-versions/${mappingVersionParam(version)}/validate`),
        ds.validationReportSchema,
        {},
      ),
    testMapping: async (sourceId: string, version: number): Promise<ProbesData> =>
      sourcePost(
        source(sourceId, `/mapping-versions/${mappingVersionParam(version)}/test`),
        ds.probesDataSchema,
        {},
      ),
    activateDataSource: async (sourceId: string, body: ActivateBody): Promise<DataSourceDetail> =>
      sourcePost(source(sourceId, '/activate'), ds.dataSourceDetailSchema, body),
    selectableSources: (signal?: Signal): Promise<SelectableSourcesData> =>
      get('/analytics/data-sources', ds.selectableSourcesDataSchema, signal),
  };
}

export type DataMindApi = ReturnType<typeof createApi>;
