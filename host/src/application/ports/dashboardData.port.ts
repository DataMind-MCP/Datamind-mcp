import type { Principal } from '../../domain/entities/principal.js';
import type {
  ChurnOverviewData,
  ChurnPredictData,
  CustomerActivityData,
  CustomerDetailData,
  CustomerListData,
  InternalStatusData,
  ModelMetricsData,
  OverviewData,
} from '../../domain/rest/restContract.schemas.js';

export interface OverviewQuery {
  readonly months?: number;
  readonly activityDays?: number;
}

export interface CustomerListQuery {
  readonly search?: string;
  readonly planTier?: string;
  readonly industry?: string;
  readonly region?: string;
  readonly status?: string;
  readonly churnRisk?: string;
  readonly sort?: string;
  readonly order?: 'asc' | 'desc';
  readonly page?: number;
  readonly pageSize?: number;
}

export interface ActivityQuery {
  readonly eventTypes?: readonly string[];
  readonly from?: string;
  readonly to?: string;
  readonly limit?: number;
  readonly cursor?: string;
}

export interface DataCallContext {
  readonly principal: Principal;
  readonly traceId: string;
  readonly signal?: AbortSignal;
}

/**
 * Where the dashboard's business data comes from (P6-05): the Python
 * `/internal/v1` service in live mode, deterministic labelled fixtures in demo
 * mode (DEMO_FALLBACK_MODE=true). Exactly one is wired; there is no fallback
 * from live to demo, so the two are never mixed.
 */
export interface DashboardDataSource {
  readonly mode: 'live' | 'demo';
  overview(query: OverviewQuery, context: DataCallContext): Promise<OverviewData>;
  customers(query: CustomerListQuery, context: DataCallContext): Promise<CustomerListData>;
  customer(customerId: string, context: DataCallContext): Promise<CustomerDetailData>;
  activity(customerId: string, query: ActivityQuery, context: DataCallContext): Promise<CustomerActivityData>;
  predict(customerIds: readonly string[], context: DataCallContext): Promise<ChurnPredictData>;
  churnOverview(query: { readonly top?: number }, context: DataCallContext): Promise<ChurnOverviewData>;
  modelMetrics(context: DataCallContext): Promise<ModelMetricsData>;
  /** ADMIN only; business stores, dataset and model. */
  status(context: DataCallContext): Promise<InternalStatusData>;
}
