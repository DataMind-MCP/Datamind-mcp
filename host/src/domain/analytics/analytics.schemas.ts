/**
 * Canonical MCP tool contract: argument schemas, result schemas and the final
 * analytics response. This file is the single source of truth for the host and
 * is exported as JSON Schema to docs/contracts/mcp-tool-contract.json for the
 * Python FastMCP server (`npm run contract:export`).
 *
 * Zod is the only dependency (pure, no I/O), so the domain stays framework-free.
 * Every object is strict: unknown keys are rejected on the way in (arguments,
 * usually written by the LLM) and on the way out (server results), so nothing
 * outside the contract reaches the LLM or the UI.
 */
import { z } from 'zod';
import { InvalidToolArgumentsError, InvalidToolResultError, type ValidationIssue } from '../errors/AppError.js';
import { isMcpToolName, type McpToolName } from '../policies/rbac.policy.js';
import { CAPABILITIES, CONCEPTS } from '../rest/dataSources.schemas.js';
import { LLM_PROVIDERS, MAX_MODEL_ID_CHARS, MODEL_ID_PATTERN } from './llmProviders.js';

export type { McpToolName };

/**
 * Bump on any breaking change to a schema below (the Python side pins it).
 * 1.3.0: describe_data_source, analyze_metric, the dms token claim and the
 * optional meta.dataSource (External Data Sources Extension).
 */
export const MCP_CONTRACT_VERSION = '1.3.0';

// ===========================================================================
// Whitelists and limits
// ===========================================================================

export const CUSTOMER_FILTER_VALUES = {
  industry: ['fintech', 'healthcare', 'retail', 'manufacturing', 'logistics', 'education', 'saas'],
  plan_tier: ['starter', 'growth', 'enterprise'],
  region: ['north_america', 'europe', 'apac', 'middle_east'],
  status: ['active', 'at_risk', 'churned'],
  churn_risk: ['low', 'medium', 'high'],
} as const;
export type CustomerFilterField = keyof typeof CUSTOMER_FILTER_VALUES;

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

export const DOMAIN_TOPICS = ['churn', 'schema', 'metrics', 'guardrails'] as const;
export type DomainTopic = (typeof DOMAIN_TOPICS)[number];

/**
 * Model feature columns and their valid ranges. The server reads them from the
 * database; they appear in customer records but are never accepted as tool input.
 */
export const CHURN_FEATURE_RANGES = {
  tenure_months: [0, 600],
  monthly_spend: [0, 1_000_000],
  support_tickets_90d: [0, 1_000],
  last_login_days: [0, 3_650],
  contract_months: [1, 36],
  usage_score: [0, 100],
} as const;
export type ChurnFeatureName = keyof typeof CHURN_FEATURE_RANGES;

/** Customer and user ids: 1-64 letters, digits, "_" or "-". */
export const ENTITY_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
export const MAX_TOOL_LIMIT = 50;
export const DEFAULT_CUSTOMER_LIMIT = 20;
export const MAX_CHURN_BATCH_SIZE = 50;
export const MAX_DATE_RANGE_DAYS = 365;
export const MAX_DOMAIN_QUERY_CHARS = 500;
export const MAX_DOMAIN_MATCHES = 5;

// ===========================================================================
// Field schemas
// ===========================================================================

const DAY_MS = 86_400_000;
const entityId = z.string().regex(ENTITY_ID_PATTERN, 'Must be 1-64 letters, digits, "_" or "-"');
const isoDate = z.iso.date();
const isoTimestamp = z.iso.datetime({ offset: true, local: true });
const toolLimit = z.number().int().min(1).max(MAX_TOOL_LIMIT);
const count = z.number().int().min(0);
const money = z.number().finite().min(0);
const probability = z.number().min(0).max(1);
const feature = (name: ChurnFeatureName) =>
  z.number().finite().min(CHURN_FEATURE_RANGES[name][0]).max(CHURN_FEATURE_RANGES[name][1]);
/** Same format the host's maskPII produces: first character, "***", then the domain. */
const maskedEmail = z
  .string()
  .max(254)
  .regex(/^[^\s@]\*\*\*@[^\s@]+\.[^\s@]+$/, 'contact_email must be masked (x***@domain)');

/** Timestamps without an offset are UTC (the server applies the same rule). */
export const timestampToEpochMs = (timestamp: string): number =>
  Date.parse(/(?:Z|[+-]\d{2}:?\d{2})$/i.test(timestamp) ? timestamp : `${timestamp}Z`);

export const dateRangeSchema = z
  .strictObject({
    start: isoDate.optional().describe('First day, inclusive (YYYY-MM-DD)'),
    end: isoDate.optional().describe('Last day, inclusive (YYYY-MM-DD)'),
  })
  .superRefine((range, ctx) => {
    if (!range.start || !range.end) return;
    const spanDays = (Date.parse(range.end) - Date.parse(range.start)) / DAY_MS;
    if (spanDays < 0) ctx.addIssue({ code: 'custom', path: ['end'], message: 'end must be on or after start' });
    else if (spanDays > MAX_DATE_RANGE_DAYS) {
      ctx.addIssue({ code: 'custom', path: ['end'], message: `A range may span at most ${MAX_DATE_RANGE_DAYS} days` });
    }
  });

export const timestampRangeSchema = z
  .strictObject({
    start: isoTimestamp.optional().describe('ISO-8601 start; no offset means UTC'),
    end: isoTimestamp.optional().describe('ISO-8601 end; no offset means UTC'),
  })
  .superRefine((range, ctx) => {
    if (range.start && range.end && timestampToEpochMs(range.end) < timestampToEpochMs(range.start)) {
      ctx.addIssue({ code: 'custom', path: ['end'], message: 'end must be on or after start' });
    }
  });

export const customerFilterParamsSchema = z.strictObject({
  industry: z.enum(CUSTOMER_FILTER_VALUES.industry).optional(),
  plan_tier: z.enum(CUSTOMER_FILTER_VALUES.plan_tier).optional(),
  region: z.enum(CUSTOMER_FILTER_VALUES.region).optional(),
  status: z.enum(CUSTOMER_FILTER_VALUES.status).optional(),
  churn_risk: z.enum(CUSTOMER_FILTER_VALUES.churn_risk).optional(),
});

// ===========================================================================
// Tool arguments
// ===========================================================================

export const getCustomerMetricsArgsSchema = z.strictObject({
  filter_params: customerFilterParamsSchema.optional().describe('Exact-match filters; whitelisted values only'),
  date_range: dateRangeSchema.optional().describe(`Signup-date window, at most ${MAX_DATE_RANGE_DAYS} days`),
  limit: toolLimit.optional().describe(`Customers returned, 1-${MAX_TOOL_LIMIT} (default ${DEFAULT_CUSTOMER_LIMIT})`),
});

export const searchActivityLogsArgsSchema = z.strictObject({
  user_id: entityId.describe('Account id, for example CUST-0001'),
  event_types: z.array(z.enum(ACTIVITY_EVENT_TYPES)).min(1).max(ACTIVITY_EVENT_TYPES.length).optional(),
  timestamp_range: timestampRangeSchema.optional(),
  limit: toolLimit.optional().describe(`Events returned, 1-${MAX_TOOL_LIMIT} (default ${MAX_TOOL_LIMIT})`),
});

/**
 * Ids only. The server loads the model features itself, so the LLM can never
 * supply (or invent) feature values: any other key is rejected.
 */
export const predictChurnArgsSchema = z.strictObject({
  customer_ids: z
    .array(entityId)
    .min(1)
    .max(MAX_CHURN_BATCH_SIZE)
    .describe(`1-${MAX_CHURN_BATCH_SIZE} customer ids, for example from get_customer_metrics`),
});

export const retrieveDomainContextArgsSchema = z.strictObject({
  query: z.string().trim().min(1).max(MAX_DOMAIN_QUERY_CHARS).describe('What to look up, in plain words'),
  topic: z.enum(DOMAIN_TOPICS).optional(),
});

// ===========================================================================
// Tool results (the server has already masked PII)
// ===========================================================================

export const customerRecordSchema = z.strictObject({
  customer_id: entityId,
  company_name: z.string().min(1).max(200),
  contact_name: z.string().max(200),
  contact_email: maskedEmail,
  industry: z.enum(CUSTOMER_FILTER_VALUES.industry),
  plan_tier: z.enum(CUSTOMER_FILTER_VALUES.plan_tier),
  region: z.enum(CUSTOMER_FILTER_VALUES.region),
  status: z.enum(CUSTOMER_FILTER_VALUES.status),
  churn_risk: z.enum(CUSTOMER_FILTER_VALUES.churn_risk),
  signup_date: isoDate,
  seats: count,
  tenure_months: feature('tenure_months'),
  monthly_spend: feature('monthly_spend'),
  support_tickets_90d: feature('support_tickets_90d'),
  last_login_days: feature('last_login_days'),
  contract_months: feature('contract_months'),
  usage_score: feature('usage_score'),
});

export const customerMetricsResultSchema = z.strictObject({
  filters: customerFilterParamsSchema,
  date_range: dateRangeSchema.nullable(),
  limit: toolLimit,
  summary: z.strictObject({
    /** Matching customers before `limit` was applied. */
    customers: count,
    total_monthly_spend: money,
    avg_monthly_spend: money.nullable(),
    avg_usage_score: z.number().min(0).max(100).nullable(),
    by_status: z.partialRecord(z.enum(CUSTOMER_FILTER_VALUES.status), count),
  }),
  customers: z.array(customerRecordSchema).max(MAX_TOOL_LIMIT),
});

export const activityEventSchema = z.strictObject({
  user_id: entityId,
  event_type: z.enum(ACTIVITY_EVENT_TYPES),
  timestamp: isoTimestamp,
  metadata: z.record(z.string().max(64), z.union([z.string().max(200), z.number(), z.boolean(), z.null()])).optional(),
});

export const activityLogsResultSchema = z
  .strictObject({
    user_id: entityId,
    returned: count,
    /** Counts over every matching event, not only the returned page. */
    event_counts: z.partialRecord(z.enum(ACTIVITY_EVENT_TYPES), count),
    events: z.array(activityEventSchema).max(MAX_TOOL_LIMIT),
  })
  .refine((result) => result.returned === result.events.length, {
    path: ['returned'],
    message: 'returned must equal events.length',
  });

export const churnPredictionSchema = z.strictObject({
  customer_id: entityId,
  churn_probability: probability,
  churn_risk: z.enum(CUSTOMER_FILTER_VALUES.churn_risk),
  will_churn: z.boolean(),
});

export const predictChurnResultSchema = z.strictObject({
  model_version: z.string().min(1).max(64),
  predictions: z.array(churnPredictionSchema).max(MAX_CHURN_BATCH_SIZE),
  not_found: z.array(entityId).max(MAX_CHURN_BATCH_SIZE),
});

export const domainContextEntrySchema = z.strictObject({
  id: entityId,
  topic: z.enum(DOMAIN_TOPICS),
  title: z.string().min(1).max(200),
  content: z.string().min(1).max(2_000),
});

export const domainContextResultSchema = z.strictObject({
  query: z.string().max(MAX_DOMAIN_QUERY_CHARS),
  topic: z.enum(DOMAIN_TOPICS).nullable(),
  matches: z.array(domainContextEntrySchema).max(MAX_DOMAIN_MATCHES),
});

// ===========================================================================
// Semantic tools (MCP 1.3.0, External Data Sources Extension)
// ===========================================================================

export const DATA_QUALITY_CODES = [
  'unmapped_values',
  'null_values',
  'orphan_rows',
  'excluded_rows',
  'duplicate_keys',
  'unverified_check',
  'partial_discovery',
  'outside_history',
] as const;
export const SEMANTIC_METRICS = [
  'customer_count',
  'active_customers',
  'churned_customers',
  'revenue',
  'transaction_count',
  'transaction_amount',
  'mrr',
  'event_count',
  'active_accounts',
  'support_tickets',
] as const;
export const SEMANTIC_GROUP_BY = ['period', 'plan_tier', 'region', 'industry', 'status', 'event_type'] as const;
export const SEMANTIC_PERIODS = ['day', 'week', 'month', 'quarter'] as const;
export const UNAVAILABLE_REASONS = ['capability_unavailable', 'unsupported_grouping', 'unsupported_filter', 'outside_history'] as const;
export const MAX_GROUPS = 50;
export const DEFAULT_GROUPS = 24;
const MAX_VERSION = 2_147_483_647;

const sourceLabel = z.string().min(1).max(80).regex(/^[^\u0000-\u001f]+$/);
const conceptField = z.string().regex(/^(customer|subscription|transaction|payment|activity_event)\.[a-z][a-z0-9_]{0,47}$/);
const businessName = z.string().regex(/^[a-z][a-z0-9_]{0,47}$/);
const capabilityId = z.enum(CAPABILITIES);
const concept = z.enum(CONCEPTS);

export const describeDataSourceArgsSchema = z.strictObject({});

export const describeDataSourceResultSchema = z.strictObject({
  source: z.strictObject({
    kind: z.enum(['internal', 'external']),
    label: sourceLabel,
    as_of: isoTimestamp,
    as_of_policy: z.enum(['dataset', 'request_time', 'mapped_field']),
    time_zone: z
      .string()
      .min(1)
      .max(64)
      .regex(/^(UTC|[A-Za-z]+(\/[A-Za-z0-9_+-]+){1,2})$/)
      // RegExp.source escapes "/"; the contract carries the plain pattern (same language).
      .meta({ pattern: '^(UTC|[A-Za-z]+(/[A-Za-z0-9_+-]+){1,2})$' }),
    history: z.strictObject({
      earliest: isoDate.nullable(),
      latest: isoDate.nullable(),
      max_range_days: z.number().int().min(1).max(MAX_DATE_RANGE_DAYS),
    }),
    mapping_version: z.number().int().min(1).max(MAX_VERSION).nullable(),
  }),
  capabilities: z
    .array(z.strictObject({ id: capabilityId, available: z.boolean(), missing: z.array(conceptField).max(20) }))
    .min(CAPABILITIES.length)
    .max(CAPABILITIES.length),
  concepts: z
    .array(z.strictObject({ concept, mapped: z.boolean(), missing_optional: z.array(businessName).max(30) }))
    .max(CONCEPTS.length),
  data_quality: z
    .array(
      z.strictObject({
        code: z.enum(DATA_QUALITY_CODES),
        concept,
        field: businessName.nullable(),
        count: count.nullable(),
        share: probability.nullable(),
      }),
    )
    .max(50),
});

export const analyzeMetricArgsSchema = z
  .strictObject({
    metric: z.enum(SEMANTIC_METRICS).describe('The aggregate to compute'),
    group_by: z.enum(SEMANTIC_GROUP_BY).optional().describe('Group the metric by period or by a customer attribute'),
    period: z.enum(SEMANTIC_PERIODS).optional().describe('Bucket size; required when group_by is period, refused otherwise'),
    date_range: dateRangeSchema.optional().describe(`Metric window (inclusive dates), at most ${MAX_DATE_RANGE_DAYS} days`),
    filters: customerFilterParamsSchema.optional().describe('Exact-match customer filters; whitelisted values only'),
    limit: z.number().int().min(1).max(MAX_GROUPS).optional().describe(`Groups returned, 1-${MAX_GROUPS} (default ${DEFAULT_GROUPS})`),
  })
  .superRefine((args, ctx) => {
    if (args.group_by === 'period' && !args.period) {
      ctx.addIssue({ code: 'custom', path: ['period'], message: 'period is required when group_by is period' });
    }
    if (args.group_by !== 'period' && args.period) {
      ctx.addIssue({ code: 'custom', path: ['period'], message: 'period is only allowed when group_by is period' });
    }
  })
  .meta({
    allOf: [
      {
        if: { required: ['group_by'], properties: { group_by: { const: 'period' } } },
        then: { required: ['period'] },
        else: { not: { required: ['period'] } },
      },
    ],
  });

export const analyzeMetricResultSchema = z
  .strictObject({
    metric: z.enum(SEMANTIC_METRICS),
    unit: z.enum(['count', 'currency', 'events']),
    currency: z
      .string()
      .regex(/^[A-Z]{3}$/)
      .nullable(),
    group_by: z.enum(SEMANTIC_GROUP_BY).nullable(),
    period: z.enum(SEMANTIC_PERIODS).nullable(),
    date_range: z.strictObject({ start: isoDate, end: isoDate }).nullable(),
    available: z.boolean(),
    unavailable_reason: z.enum(UNAVAILABLE_REASONS).nullable(),
    missing: z.array(conceptField).max(20),
    rows: z.array(z.strictObject({ key: z.string().min(1).max(64), value: z.number(), count })).max(MAX_GROUPS),
    total: z.strictObject({ value: z.number(), count }).nullable(),
    coverage: z.strictObject({
      considered: count,
      excluded: count,
      reasons: z.array(z.strictObject({ code: z.enum(DATA_QUALITY_CODES), count })).max(DATA_QUALITY_CODES.length),
    }),
    as_of: isoTimestamp,
    capability: capabilityId.nullable(),
  })
  .superRefine((result, ctx) => {
    if (!result.available) {
      if (result.rows.length > 0) ctx.addIssue({ code: 'custom', path: ['rows'], message: 'an unavailable result has no rows' });
      if (result.total !== null) ctx.addIssue({ code: 'custom', path: ['total'], message: 'an unavailable result has no total' });
      if (result.unavailable_reason === null) ctx.addIssue({ code: 'custom', path: ['unavailable_reason'], message: 'a reason is required' });
      return;
    }
    if (result.unavailable_reason !== null) ctx.addIssue({ code: 'custom', path: ['unavailable_reason'], message: 'must be null' });
    if (result.total === null) ctx.addIssue({ code: 'custom', path: ['total'], message: 'an available result has a total' });
    if (result.missing.length > 0) ctx.addIssue({ code: 'custom', path: ['missing'], message: 'must be empty' });
  })
  .meta({
    allOf: [
      {
        if: { properties: { available: { const: false } } },
        then: { properties: { rows: { maxItems: 0 }, total: { type: 'null' }, unavailable_reason: { type: 'string' } } },
        else: { properties: { unavailable_reason: { type: 'null' }, total: { type: 'object' }, missing: { maxItems: 0 } } },
      },
    ],
  });

/** `meta.dataSource` (EDS-4): set by the Host from the run's source snapshot, never seen by the LLM. */
export const answerDataSourceSchema = z
  .strictObject({
    kind: z.enum(['internal', 'external']),
    id: z.union([
      z.literal('internal'),
      z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/),
    ]),
    label: sourceLabel,
    mappingVersion: z.number().int().min(1).max(MAX_VERSION).nullable(),
    asOf: isoTimestamp,
  })
  .superRefine((source, ctx) => {
    const internal = source.kind === 'internal';
    if (internal !== (source.id === 'internal')) ctx.addIssue({ code: 'custom', path: ['id'], message: 'id must match kind' });
    if (internal !== (source.mappingVersion === null)) {
      ctx.addIssue({ code: 'custom', path: ['mappingVersion'], message: 'mappingVersion must match kind' });
    }
  })
  .meta({
    allOf: [
      {
        if: { properties: { kind: { const: 'internal' } } },
        then: { properties: { id: { const: 'internal' }, mappingVersion: { type: 'null' } } },
        else: {
          properties: {
            id: { type: 'string', pattern: '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' },
            mappingVersion: { type: 'integer', minimum: 1, maximum: MAX_VERSION },
          },
        },
      },
    ],
  });

// ===========================================================================
// Per-tool maps and types
// ===========================================================================

export const TOOL_ARGUMENT_SCHEMAS = {
  get_customer_metrics: getCustomerMetricsArgsSchema,
  search_activity_logs: searchActivityLogsArgsSchema,
  predict_churn: predictChurnArgsSchema,
  retrieve_domain_context: retrieveDomainContextArgsSchema,
  describe_data_source: describeDataSourceArgsSchema,
  analyze_metric: analyzeMetricArgsSchema,
} as const satisfies Record<McpToolName, z.ZodType>;

export const TOOL_RESULT_SCHEMAS = {
  get_customer_metrics: customerMetricsResultSchema,
  search_activity_logs: activityLogsResultSchema,
  predict_churn: predictChurnResultSchema,
  retrieve_domain_context: domainContextResultSchema,
  describe_data_source: describeDataSourceResultSchema,
  analyze_metric: analyzeMetricResultSchema,
} as const satisfies Record<McpToolName, z.ZodType>;

export type McpToolArguments = { [T in McpToolName]: z.infer<(typeof TOOL_ARGUMENT_SCHEMAS)[T]> };
export type McpToolResults = { [T in McpToolName]: z.infer<(typeof TOOL_RESULT_SCHEMAS)[T]> };

export type CustomerFilterParams = z.infer<typeof customerFilterParamsSchema>;
export type DateRange = z.infer<typeof dateRangeSchema>;
export type TimestampRange = z.infer<typeof timestampRangeSchema>;
export type GetCustomerMetricsArgs = McpToolArguments['get_customer_metrics'];
export type SearchActivityLogsArgs = McpToolArguments['search_activity_logs'];
export type PredictChurnArgs = McpToolArguments['predict_churn'];
export type RetrieveDomainContextArgs = McpToolArguments['retrieve_domain_context'];
export type CustomerRecord = z.infer<typeof customerRecordSchema>;
export type CustomerMetricsResult = McpToolResults['get_customer_metrics'];
export type ActivityEvent = z.infer<typeof activityEventSchema>;
export type ActivityLogsResult = McpToolResults['search_activity_logs'];
export type ChurnRisk = CustomerRecord['churn_risk'];
export type ChurnPrediction = z.infer<typeof churnPredictionSchema>;
export type PredictChurnResult = McpToolResults['predict_churn'];
export type DomainContextEntry = z.infer<typeof domainContextEntrySchema>;
export type DomainContextResult = McpToolResults['retrieve_domain_context'];
export type DescribeDataSourceResult = McpToolResults['describe_data_source'];
export type AnalyzeMetricArgs = McpToolArguments['analyze_metric'];
export type AnalyzeMetricResult = McpToolResults['analyze_metric'];
export type AnswerDataSource = z.infer<typeof answerDataSourceSchema>;

/** Tool descriptions advertised to the LLM (the server should advertise the same text). */
export const MCP_TOOL_DESCRIPTIONS: Readonly<Record<McpToolName, string>> = {
  get_customer_metrics:
    'Customer accounts with spend, usage, status and churn-risk fields, plus aggregate metrics, from PostgreSQL. ' +
    'Filters accept whitelisted values only.',
  search_activity_logs:
    'Recent activity events (logins, page views, exports, support tickets...) for one account, from MongoDB.',
  predict_churn:
    `Churn probability and risk band for up to ${MAX_CHURN_BATCH_SIZE} customer ids. ` +
    'Pass ids only: the server loads the model features itself.',
  retrieve_domain_context: 'Business definitions: churn risk bands, schema fields, metric definitions and guardrails.',
  describe_data_source:
    "Describe the data source of this conversation: DataMind's internal dataset or an external source, its as-of time, " +
    'time zone and history boundaries, which analyses are available and which data is missing. Call it before answering ' +
    'questions about revenue, trends or segments, or when a question may not be supported. Takes no arguments; the Host ' +
    'fixes the source for the conversation.',
  analyze_metric:
    "Compute one aggregate metric over this conversation's data source, optionally grouped by period or by a customer " +
    "attribute and limited to a date range inside the source's history. When the source cannot support the request the " +
    'result has available=false, a reason and the missing data: say so instead of estimating. Never returns individual ' +
    'customer records.',
};

// ===========================================================================
// Validation helpers
// ===========================================================================

const toIssues = (error: z.ZodError): ValidationIssue[] =>
  error.issues.map((issue) => ({
    path: issue.path.map(String).join('.') || '$',
    code: issue.code,
    message: issue.message,
  }));

/**
 * Strictly parse tool arguments. Unknown tools, unknown keys and values outside
 * the whitelists throw InvalidToolArgumentsError (422). The parsed copy is
 * returned; the raw object must never be forwarded.
 */
export function parseToolArguments<T extends McpToolName>(tool: T, args: unknown): McpToolArguments[T] {
  if (!isMcpToolName(tool)) {
    throw new InvalidToolArgumentsError(String(tool), [{ path: 'tool', code: 'unknown_tool', message: 'Unknown tool' }]);
  }
  const parsed = (TOOL_ARGUMENT_SCHEMAS[tool] as z.ZodType).safeParse(args ?? {});
  if (!parsed.success) throw new InvalidToolArgumentsError(tool, toIssues(parsed.error));
  return parsed.data as McpToolArguments[T];
}

/** Field-level issues of a tool result against the contract (empty when valid). Used by contract:verify. */
export function toolResultIssues(tool: McpToolName, output: unknown): ValidationIssue[] {
  const parsed = (TOOL_RESULT_SCHEMAS[tool] as z.ZodType).safeParse(output);
  return parsed.success ? [] : toIssues(parsed.error);
}

/** Strictly parse a tool result. A contract violation is INVALID_TOOL_RESULT (502), with issues kept in `meta`. */
export function parseToolResult<T extends McpToolName>(tool: T, output: unknown): McpToolResults[T] {
  const parsed = (TOOL_RESULT_SCHEMAS[tool] as z.ZodType).safeParse(output);
  if (!parsed.success) {
    throw new InvalidToolResultError(tool, { reason: 'result_contract_violation', issues: toIssues(parsed.error).slice(0, 20) });
  }
  return parsed.data as McpToolResults[T];
}

// ===========================================================================
// Final analytics response (what the API returns / the SSE "result" event)
// ===========================================================================

export const CHART_TYPES = ['bar', 'line', 'pie', 'area', 'scatter'] as const;
/** 'invalid' = unknown tool or arguments outside the contract (counted as a hallucination). */
export const TRACE_STATUSES = ['success', 'error', 'timeout', 'denied', 'invalid'] as const;
export const MAX_TABLE_ROWS = 100;
export const MAX_TABLE_COLUMNS = 20;
export const MAX_SUMMARY_CHARS = 4_000;
export const MAX_TRACE_STEPS = 50;

export const tableCellSchema = z.union([z.string(), z.number(), z.boolean(), z.null()]);

export const tableDataSchema = z.strictObject({
  columns: z
    .array(z.strictObject({ key: z.string().min(1).max(64), label: z.string().min(1).max(120) }))
    .min(1)
    .max(MAX_TABLE_COLUMNS),
  rows: z.array(z.record(z.string(), tableCellSchema)).max(MAX_TABLE_ROWS),
});

export const chartConfigSchema = z.strictObject({
  type: z.enum(CHART_TYPES),
  title: z.string().min(1).max(120),
  /** Column in tableData used for the x axis / categories. */
  xKey: z.string().min(1).max(64),
  /** Columns in tableData plotted as series. */
  yKeys: z.array(z.string().min(1).max(64)).min(1).max(5),
});

export const executionTraceStepSchema = z.strictObject({
  step: z.number().int().min(1),
  /** As requested by the model; may name a tool that does not exist (status 'invalid'). */
  tool: z.string().min(1).max(100),
  status: z.enum(TRACE_STATUSES),
  durationMs: z.number().finite().min(0),
  /** Short, PII-free description of what was asked (never raw arguments). */
  summary: z.string().max(200),
});

export const analyticsResponseMetaSchema = z.strictObject({
  /** true whenever any data came from the mock MCP client: the UI must label it as sample data. */
  demoFallbackMode: z.boolean(),
  /** The adapter that produced the summary ('local-rule' = offline baseline, no model). */
  llmProvider: z.enum(LLM_PROVIDERS),
  /** The model that answered (reported by the provider, else the configured one). Optional since 1.2.0. */
  modelId: z.string().min(1).max(MAX_MODEL_ID_CHARS).regex(MODEL_ID_PATTERN).optional(),
  /** The run's data source (1.3.0): "External source: <label>" in the UI. Optional. */
  dataSource: answerDataSourceSchema.optional(),
});

export const structuredAnalyticsResponseSchema = z
  .strictObject({
    summary: z.string().min(1).max(MAX_SUMMARY_CHARS),
    tableData: tableDataSchema.nullable(),
    chartConfig: chartConfigSchema.nullable(),
    executionTrace: z.array(executionTraceStepSchema).max(MAX_TRACE_STEPS),
    meta: analyticsResponseMetaSchema,
  })
  .superRefine((response, ctx) => {
    const { tableData, chartConfig } = response;
    if (chartConfig && !tableData) {
      ctx.addIssue({ code: 'custom', path: ['chartConfig'], message: 'chartConfig requires tableData' });
      return;
    }
    if (!tableData) return;
    const keys = new Set(tableData.columns.map((column) => column.key));
    for (const key of chartConfig ? [chartConfig.xKey, ...chartConfig.yKeys] : []) {
      if (!keys.has(key)) ctx.addIssue({ code: 'custom', path: ['chartConfig'], message: `Unknown column '${key}'` });
    }
    tableData.rows.forEach((row, index) => {
      if (Object.keys(row).some((key) => !keys.has(key))) {
        ctx.addIssue({ code: 'custom', path: ['tableData', 'rows', index], message: 'Row has a key that is not a column' });
      }
    });
  });

export type TableCell = z.infer<typeof tableCellSchema>;
export type TableData = z.infer<typeof tableDataSchema>;
export type ChartType = (typeof CHART_TYPES)[number];
export type ChartConfig = z.infer<typeof chartConfigSchema>;
export type TraceStatus = (typeof TRACE_STATUSES)[number];
export type ExecutionTraceStep = z.infer<typeof executionTraceStepSchema>;
export type AnalyticsResponseMeta = z.infer<typeof analyticsResponseMetaSchema>;
export type StructuredAnalyticsResponse = z.infer<typeof structuredAnalyticsResponseSchema>;

// ===========================================================================
// JSON Schema export (contract baseline for the Python server)
// ===========================================================================

export type JsonSchema = Record<string, unknown>;

export const toJsonSchema = (schema: z.ZodType, io: 'input' | 'output'): JsonSchema => {
  const { $schema: _dialect, ...rest } = z.toJSONSchema(schema, { io, unrepresentable: 'any' }) as JsonSchema;
  return rest;
};

const argumentJsonSchemas = new Map<McpToolName, JsonSchema>();

/** JSON Schema for a tool's arguments, as advertised to the LLM (no $schema keyword). */
export function toolArgumentsJsonSchema(tool: McpToolName): JsonSchema {
  let schema = argumentJsonSchemas.get(tool);
  if (!schema) {
    schema = toJsonSchema(TOOL_ARGUMENT_SCHEMAS[tool], 'input');
    argumentJsonSchemas.set(tool, schema);
  }
  return schema;
}
