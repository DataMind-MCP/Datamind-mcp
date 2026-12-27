/**
 * P6-05: overview, customers, churn and system status for the dashboard.
 *
 * Reads only through the DashboardDataSource (Python /internal/v1 in live
 * mode, labelled fixtures in demo mode); no database access here.
 *
 * Roles are enforced here as well as by the routes and by Python, and the
 * VIEWER field rules are re-applied to every response, so a fault in one
 * layer cannot widen access:
 * - customers.activity and churn.predict: ADMIN, DATA_ANALYST;
 * - VIEWER: no churn probability, no willChurn, no topAtRisk, no sort by
 *   churnProbability (403);
 * - system.status: ADMIN only. Component state and latency only, never an
 *   error string, URL or key. When Python is unreachable the business stores
 *   and model are `unknown` and the call still answers 200.
 */
import type { Principal } from '../../domain/entities/principal.js';
import { ForbiddenRoleError, SemanticValidationError } from '../../domain/errors/AppError.js';
import type {
  ChurnOverviewData,
  ChurnPredictData,
  ComponentState,
  CustomerActivityData,
  CustomerDetailData,
  CustomerListData,
  InternalStatusData,
  ModelMetricsData,
  OverviewData,
  SystemStatusData,
} from '../../domain/rest/restContract.schemas.js';
import type { LlmProviderName } from '../../domain/analytics/llmProviders.js';
import type { Role } from '../../domain/policies/rbac.policy.js';
import type {
  ActivityQuery,
  CustomerListQuery,
  DashboardDataSource,
  OverviewQuery,
} from '../ports/dashboardData.port.js';
import type { LoggerPort } from '../ports/logger.port.js';
import type { ReadinessReport } from './health.service.js';

export interface DashboardSettings {
  readonly contractVersion: string;
  readonly llm: { readonly provider: LlmProviderName; readonly model: string | null; readonly configured: boolean };
}

export interface DashboardDeps {
  readonly source: DashboardDataSource;
  readonly readiness: () => Promise<ReadinessReport>;
  /** Clock for the server-side check times (tests). */
  readonly now?: () => Date;
  readonly settings: DashboardSettings;
  /**
   * The active provider (ActiveLlmResolver.status); replaces settings.llm when
   * wired. configured=false when the active admin configuration cannot be loaded.
   */
  readonly llmStatus?: () => Promise<DashboardSettings['llm']>;
  readonly logger?: LoggerPort;
}

/** system.status `llm.model` holds at most 100 characters; a longer id is reported as null rather than cut. */
const SYSTEM_STATUS_MODEL_MAX = 100;

export interface CallContext {
  readonly traceId: string;
  readonly signal?: AbortSignal;
}

const ANALYSTS: readonly Role[] = ['ADMIN', 'DATA_ANALYST'];
const UNKNOWN: ComponentState = { status: 'unknown', latencyMs: null, checkedAt: null, lastUpAt: null };
const EMPTY_DATASET: SystemStatusData['dataset'] = {
  asOfDate: null,
  datasetVersion: null,
  generatorVersion: null,
  seed: null,
  customerCount: null,
  generatedAt: null,
};

/**
 * Server-side check times of the Host components (REST 1.2.0, P9-01):
 * `checkedAt` is the latest readiness check, `lastUpAt` the latest one that
 * reported `up`. Kept per process, so they no longer depend on the browser.
 */
export class ComponentHistory {
  private readonly lastUp = new Map<string, string>();

  constructor(private readonly now: () => Date = () => new Date()) {}

  record(name: string, component: { readonly status: 'up' | 'down'; readonly latencyMs: number } | undefined): ComponentState {
    if (!component) return { ...UNKNOWN, lastUpAt: this.lastUp.get(name) ?? null };
    const at = this.now().toISOString();
    if (component.status === 'up') this.lastUp.set(name, at);
    return {
      status: component.status,
      latencyMs: Math.max(0, Math.round(component.latencyMs)),
      checkedAt: at,
      lastUpAt: this.lastUp.get(name) ?? null,
    };
  }
}

function requireRoles(principal: Principal, roles: readonly Role[]): void {
  if (!roles.includes(principal.role)) throw new ForbiddenRoleError(`Role ${principal.role} cannot access this resource`);
}

export class DashboardService {
  private readonly history: ComponentHistory;

  constructor(private readonly deps: DashboardDeps) {
    this.history = new ComponentHistory(deps.now);
  }

  get mode(): 'live' | 'demo' {
    return this.deps.source.mode;
  }

  overview(principal: Principal, query: OverviewQuery, context: CallContext): Promise<OverviewData> {
    return this.deps.source.overview(query, { principal, ...context });
  }

  async customers(principal: Principal, query: CustomerListQuery, context: CallContext): Promise<CustomerListData> {
    if (principal.role === 'VIEWER' && query.sort === 'churnProbability') {
      throw new ForbiddenRoleError('Sorting by churn probability is not available for your role');
    }
    const data = await this.deps.source.customers(query, { principal, ...context });
    if (principal.role !== 'VIEWER') return data;
    return { ...data, items: data.items.map((item) => ({ ...item, churnProbability: null })) };
  }

  async customer(principal: Principal, customerId: string, context: CallContext): Promise<CustomerDetailData> {
    const data = await this.deps.source.customer(customerId, { principal, ...context });
    if (principal.role !== 'VIEWER') return data;
    return {
      ...data,
      customer: { ...data.customer, churnProbability: null },
      churn: { ...data.churn, probability: null, willChurn: null },
    };
  }

  activity(principal: Principal, customerId: string, query: ActivityQuery, context: CallContext): Promise<CustomerActivityData> {
    requireRoles(principal, ANALYSTS);
    if (query.from && query.to && Date.parse(query.from) > Date.parse(query.to)) {
      throw new SemanticValidationError([{ path: 'query.from', code: 'range', message: '`from` must not be after `to`' }]);
    }
    return this.deps.source.activity(customerId, query, { principal, ...context });
  }

  predict(principal: Principal, customerIds: readonly string[], context: CallContext): Promise<ChurnPredictData> {
    requireRoles(principal, ANALYSTS);
    return this.deps.source.predict(customerIds, { principal, ...context });
  }

  async churnOverview(principal: Principal, query: { readonly top?: number }, context: CallContext): Promise<ChurnOverviewData> {
    const data = await this.deps.source.churnOverview(query, { principal, ...context });
    return principal.role === 'VIEWER' ? { ...data, topAtRisk: null } : data;
  }

  modelMetrics(principal: Principal, context: CallContext): Promise<ModelMetricsData> {
    return this.deps.source.modelMetrics({ principal, ...context });
  }

  async systemStatus(principal: Principal, context: CallContext): Promise<SystemStatusData> {
    requireRoles(principal, ['ADMIN']);
    const [report, internal, llm] = await Promise.all([
      this.deps.readiness(),
      this.deps.source.status({ principal, ...context }).catch((error: unknown): InternalStatusData | undefined => {
        this.deps.logger?.warn({ err: error, traceId: context.traceId }, 'internal status unavailable');
        return undefined;
      }),
      this.llmStatus(context),
    ]);
    const host = (name: string): ComponentState => this.history.record(name, report.components[name]);
    return {
      mode: this.deps.source.mode,
      contractVersion: this.deps.settings.contractVersion,
      llm,
      components: {
        hostDatabase: host('postgres'),
        redis: host('redis'),
        mcpServer: host('mcp_server'),
        businessPostgres: internal?.components.businessPostgres ?? UNKNOWN,
        mongodb: internal?.components.mongodb ?? UNKNOWN,
      },
      dataset: internal?.dataset ?? EMPTY_DATASET,
      model: internal?.model ?? { status: 'unknown', modelVersion: null },
    };
  }

  private async llmStatus(context: CallContext): Promise<DashboardSettings['llm']> {
    let llm: DashboardSettings['llm'] = this.deps.settings.llm;
    if (this.deps.llmStatus) {
      try {
        llm = await this.deps.llmStatus();
      } catch (error) {
        this.deps.logger?.warn({ err: error, traceId: context.traceId }, 'active AI provider status unavailable');
        llm = { ...this.deps.settings.llm, configured: false };
      }
    }
    const model = llm.model !== null && llm.model.length <= SYSTEM_STATUS_MODEL_MAX ? llm.model : null;
    return { provider: llm.provider, model, configured: llm.configured };
  }
}
