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
import { InvalidToolArgumentsError, McpToolExecutionError, type ValidationIssue } from '../errors/AppError.js';
import { MCP_TOOLS, isMcpToolName, type McpToolName } from '../policies/rbac.policy.js';
import { LLM_PROVIDERS } from './llmProviders.js';

export type { McpToolName };

/** Bump on any breaking change to a schema below (the Python side pins it). */
export const MCP_CONTRACT_VERSION = '1.0.0';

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
// Per-tool maps and types
// ===========================================================================

export const TOOL_ARGUMENT_SCHEMAS = {
  get_customer_metrics: getCustomerMetricsArgsSchema,
  search_activity_logs: searchActivityLogsArgsSchema,
  predict_churn: predictChurnArgsSchema,
  retrieve_domain_context: retrieveDomainContextArgsSchema,
} as const satisfies Record<McpToolName, z.ZodType>;

export const TOOL_RESULT_SCHEMAS = {
  get_customer_metrics: customerMetricsResultSchema,
  search_activity_logs: activityLogsResultSchema,
  predict_churn: predictChurnResultSchema,
  retrieve_domain_context: domainContextResultSchema,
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

/** Strictly parse a tool result. A contract violation is a tool failure (502), with issues kept in `meta`. */
export function parseToolResult<T extends McpToolName>(tool: T, output: unknown): McpToolResults[T] {
  const parsed = (TOOL_RESULT_SCHEMAS[tool] as z.ZodType).safeParse(output);
  if (!parsed.success) {
    throw new McpToolExecutionError(tool, { reason: 'result_contract_violation', issues: toIssues(parsed.error).slice(0, 20) });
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

type JsonSchema = Record<string, unknown>;

const toJsonSchema = (schema: z.ZodType, io: 'input' | 'output'): JsonSchema => {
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

/** The whole contract as one JSON document (see scripts/export-mcp-contract.ts). */
export function buildMcpContractDocument(): JsonSchema {
  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    title: 'DataMind MCP tool contract',
    version: MCP_CONTRACT_VERSION,
    generatedFrom: 'host/src/domain/analytics/analytics.schemas.ts',
    rules: [
      'All objects are strict: unknown keys are rejected in arguments and in results.',
      'predict_churn accepts customer_ids only; feature values are loaded by the server, never sent by the caller.',
      `date_range: start <= end and at most ${MAX_DATE_RANGE_DAYS} days. timestamp_range: start <= end.`,
      'Timestamps without an offset are UTC.',
      'search_activity_logs: returned must equal events.length; event_counts covers every matching event.',
      'Results must already be PII-masked (contact_email as x***@domain).',
    ],
    constants: {
      CUSTOMER_FILTER_VALUES,
      ACTIVITY_EVENT_TYPES,
      DOMAIN_TOPICS,
      CHURN_FEATURE_RANGES,
      ENTITY_ID_PATTERN: ENTITY_ID_PATTERN.source,
      MAX_TOOL_LIMIT,
      DEFAULT_CUSTOMER_LIMIT,
      MAX_CHURN_BATCH_SIZE,
      MAX_DATE_RANGE_DAYS,
      MAX_DOMAIN_MATCHES,
    },
    tools: Object.fromEntries(
      MCP_TOOLS.map((tool) => [
        tool,
        {
          description: MCP_TOOL_DESCRIPTIONS[tool],
          readOnly: true,
          arguments: toolArgumentsJsonSchema(tool),
          result: toJsonSchema(TOOL_RESULT_SCHEMAS[tool], 'output'),
        },
      ]),
    ),
    finalResponse: toJsonSchema(structuredAnalyticsResponseSchema, 'output'),
  };
}

/** Stable serialized form (2-space indent, trailing newline). */
export const renderMcpContract = (): string => `${JSON.stringify(buildMcpContractDocument(), null, 2)}\n`;
