/**
 * Typed functions for every Host endpoint of REST contract 1.0.0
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
import type { z } from 'zod';

type Signal = AbortSignal | undefined;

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
  };
}

export type DataMindApi = ReturnType<typeof createApi>;
