/**
 * Contract between the host and the Python FastMCP server.
 *
 * Argument and result shapes mirror server/tools/*.py exactly (snake_case is
 * kept on purpose: these objects are sent over MCP as-is). The whitelists
 * below are the single source of truth for what the host will ever forward;
 * the Python guardrails enforce the same lists a second time.
 */
import type { McpToolName } from '../policies/rbac.policy.js';

export type { McpToolName };

// ---------------------------------------------------------------------------
// Whitelists (mirror server/guardrails/query_validator.py)
// ---------------------------------------------------------------------------

export const CUSTOMER_FILTER_VALUES = {
  industry: ['fintech', 'healthcare', 'retail', 'manufacturing', 'logistics', 'education', 'saas'],
  plan_tier: ['starter', 'growth', 'enterprise'],
  region: ['north_america', 'europe', 'apac', 'middle_east'],
  status: ['active', 'at_risk', 'churned'],
  churn_risk: ['low', 'medium', 'high'],
} as const;

export type CustomerFilterField = keyof typeof CUSTOMER_FILTER_VALUES;
export const CUSTOMER_FILTER_FIELDS = Object.keys(CUSTOMER_FILTER_VALUES) as CustomerFilterField[];

export const ACTIVITY_EVENT_TYPES = [
  'login',
  'logout',
  'page_view',
  'report_export',
  'dashboard_view',
  'api_call',
  'support_ticket',
  'billing_update',
  'feature_usage',
] as const;
export type ActivityEventType = (typeof ACTIVITY_EVENT_TYPES)[number];

/** ML feature columns and their accepted numeric ranges (server/ml/inference.py). */
export const CHURN_FEATURE_RANGES = {
  tenure_months: [0, 600],
  monthly_spend: [0, 1_000_000],
  support_tickets_90d: [0, 1_000],
  last_login_days: [0, 3_650],
  contract_months: [1, 36],
  usage_score: [0, 100],
} as const;
export type ChurnFeatureName = keyof typeof CHURN_FEATURE_RANGES;

export const DOMAIN_TOPICS = ['churn', 'schema', 'metrics', 'guardrails'] as const;
export type DomainTopic = (typeof DOMAIN_TOPICS)[number];

/** Identifier format accepted for customer and user ids. */
export const ENTITY_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
export const MAX_TOOL_LIMIT = 50;
export const MAX_BATCH_SIZE = 100;

// ---------------------------------------------------------------------------
// Tool arguments
// ---------------------------------------------------------------------------

export interface DateRange {
  /** YYYY-MM-DD, inclusive. */
  readonly start?: string;
  readonly end?: string;
}

export interface TimestampRange {
  /** ISO-8601; values without an offset are treated as UTC by the server. */
  readonly start?: string;
  readonly end?: string;
}

export type CustomerFilterParams = {
  readonly [F in CustomerFilterField]?: (typeof CUSTOMER_FILTER_VALUES)[F][number];
};

export interface GetCustomerMetricsArgs {
  readonly filter_params?: CustomerFilterParams;
  readonly date_range?: DateRange;
  readonly limit?: number;
}

export interface SearchActivityLogsArgs {
  readonly user_id: string;
  readonly event_types?: readonly ActivityEventType[];
  readonly timestamp_range?: TimestampRange;
  readonly limit?: number;
}

export type ChurnFeatures = { readonly [F in ChurnFeatureName]: number };

/** Exactly one input source. */
export type PredictChurnArgs =
  | { readonly customer_ids: readonly string[]; readonly feature_payload?: never }
  | { readonly feature_payload: readonly ChurnFeatures[]; readonly customer_ids?: never };

export interface RetrieveDomainContextArgs {
  readonly query: string;
  readonly topic?: DomainTopic;
}

export interface McpToolArguments {
  readonly get_customer_metrics: GetCustomerMetricsArgs;
  readonly search_activity_logs: SearchActivityLogsArgs;
  readonly predict_churn: PredictChurnArgs;
  readonly retrieve_domain_context: RetrieveDomainContextArgs;
}

// ---------------------------------------------------------------------------
// Tool results (PII already masked by the server)
// ---------------------------------------------------------------------------

export type ChurnRisk = 'low' | 'medium' | 'high';

export interface CustomerRecord extends ChurnFeatures {
  readonly customer_id: string;
  readonly company_name: string;
  readonly contact_name: string;
  readonly contact_email: string;
  readonly industry: string;
  readonly plan_tier: string;
  readonly region: string;
  readonly status: string;
  readonly churn_risk: ChurnRisk;
  readonly signup_date: string;
  readonly seats: number;
}

export interface CustomerMetricsResult {
  readonly filters: CustomerFilterParams;
  readonly limit: number;
  readonly summary: {
    readonly customers: number;
    readonly total_monthly_spend?: number;
    readonly avg_monthly_spend?: number;
    readonly avg_usage_score?: number;
    readonly by_status?: Readonly<Record<string, number>>;
  };
  readonly customers: readonly CustomerRecord[];
}

export interface ActivityEvent {
  readonly user_id: string;
  readonly event_type: ActivityEventType | string;
  readonly timestamp: string;
  readonly metadata?: Readonly<Record<string, unknown>>;
}

export interface ActivityLogsResult {
  readonly user_id: string;
  readonly returned: number;
  readonly event_counts: Readonly<Record<string, number>>;
  readonly events: readonly ActivityEvent[];
}

export interface ChurnPrediction {
  readonly churn_probability: number;
  readonly churn_risk: ChurnRisk;
  readonly will_churn: boolean;
  readonly customer_id?: string;
  readonly index?: number;
}

export interface PredictChurnResult {
  readonly source: 'customers' | 'feature_payload';
  readonly predictions: readonly ChurnPrediction[];
  readonly not_found?: readonly string[];
}

export interface DomainContextEntry {
  readonly id: string;
  readonly topic: DomainTopic;
  readonly title: string;
  readonly content: string;
}

export interface DomainContextResult {
  readonly query: string;
  readonly topic: DomainTopic | null;
  readonly matches: readonly DomainContextEntry[];
}

export interface McpToolResults {
  readonly get_customer_metrics: CustomerMetricsResult;
  readonly search_activity_logs: ActivityLogsResult;
  readonly predict_churn: PredictChurnResult;
  readonly retrieve_domain_context: DomainContextResult;
}

// ---------------------------------------------------------------------------
// Resources
// ---------------------------------------------------------------------------

export const MCP_RESOURCE_URIS = {
  postgresSchema: 'datamind://schema/postgresql',
  mongoSchema: 'datamind://schema/mongodb',
  churnModelMetadata: 'datamind://models/churn/metadata',
} as const;
export type McpResourceUri = (typeof MCP_RESOURCE_URIS)[keyof typeof MCP_RESOURCE_URIS];

export interface McpResourceContent {
  readonly uri: McpResourceUri;
  readonly mimeType: string;
  readonly text: string;
}

// ---------------------------------------------------------------------------
// Client
// ---------------------------------------------------------------------------

export interface McpToolDescriptor {
  readonly name: McpToolName;
  readonly description: string;
  /** JSON Schema as advertised by the server (used to build LLM tool definitions). */
  readonly inputSchema: Readonly<Record<string, unknown>>;
  readonly readOnly: boolean;
}

export interface McpCallContext {
  readonly traceId: string;
  readonly signal: AbortSignal;
  /** Per-call budget; defaults to MCP_TIMEOUT_MS. */
  readonly timeoutMs?: number;
}

export interface McpToolExecution<T extends McpToolName> {
  readonly tool: T;
  readonly result: McpToolResults[T];
  readonly durationMs: number;
}

export interface IMcpClient {
  /** Tools the server advertises, filtered to the known whitelist. */
  discoverTools(context: McpCallContext): Promise<readonly McpToolDescriptor[]>;
  /** Arguments must already be validated by the tool-argument guard. */
  executeTool<T extends McpToolName>(
    tool: T,
    args: McpToolArguments[T],
    context: McpCallContext,
  ): Promise<McpToolExecution<T>>;
  readResource(uri: McpResourceUri, context: McpCallContext): Promise<McpResourceContent>;
  isHealthy(signal?: AbortSignal): Promise<boolean>;
}
