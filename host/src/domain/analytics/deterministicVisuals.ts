/**
 * Deterministic tool-output -> table/chart mapping.
 *
 * The LLM only writes the prose summary. Tables and charts are built here from
 * the validated tool results, with fixed rules per tool, so the model cannot
 * invent rows, columns or chart series.
 *
 *   get_customer_metrics    -> customer table + bar chart (monthly spend)
 *   predict_churn           -> prediction table (highest risk first) + bar chart (probability)
 *   search_activity_logs    -> events-per-day table + line chart (total per day)
 *   retrieve_domain_context -> matches table, no chart
 *   analyze_metric          -> one row per group + line (periods) or bar (segments) chart
 */
import {
  ACTIVITY_EVENT_TYPES,
  MAX_TABLE_ROWS,
  TOOL_RESULT_SCHEMAS,
  timestampToEpochMs,
  type ActivityEventType,
  type ActivityLogsResult,
  type AnalyzeMetricResult,
  type ChartConfig,
  type CustomerMetricsResult,
  type DomainContextResult,
  type McpToolName,
  type PredictChurnResult,
  type TableCell,
  type TableData,
} from './analytics.schemas.js';

export interface DeterministicVisuals {
  readonly tableData: TableData | null;
  readonly chartConfig: ChartConfig | null;
}

export const NO_VISUALS: DeterministicVisuals = Object.freeze({ tableData: null, chartConfig: null });

/** One executed tool call and its raw output, as recorded by the agent loop. */
export interface ToolOutputRecord {
  readonly tool: string;
  readonly output: unknown;
}

/** When several tools ran, the most specific answer provides the visuals. */
export const VISUAL_PRIORITY: readonly McpToolName[] = [
  'predict_churn',
  'analyze_metric',
  'get_customer_metrics',
  'search_activity_logs',
  'retrieve_domain_context',
];

type Row = Record<string, TableCell>;

const column = (key: string, label: string) => ({ key, label });
const compareText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const humanize = (key: string): string => {
  const words = key.replace(/_/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/**
 * Map one tool output to table + chart. Outputs that do not match the tool's
 * result schema, unknown tools and empty results all produce NO_VISUALS.
 */
export function buildDeterministicVisuals(toolName: string, toolOutput: unknown): DeterministicVisuals {
  switch (toolName) {
    case 'get_customer_metrics': {
      const parsed = TOOL_RESULT_SCHEMAS.get_customer_metrics.safeParse(toolOutput);
      return parsed.success ? customerMetricsVisuals(parsed.data) : NO_VISUALS;
    }
    case 'predict_churn': {
      const parsed = TOOL_RESULT_SCHEMAS.predict_churn.safeParse(toolOutput);
      return parsed.success ? churnVisuals(parsed.data) : NO_VISUALS;
    }
    case 'search_activity_logs': {
      const parsed = TOOL_RESULT_SCHEMAS.search_activity_logs.safeParse(toolOutput);
      return parsed.success ? activityVisuals(parsed.data) : NO_VISUALS;
    }
    case 'retrieve_domain_context': {
      const parsed = TOOL_RESULT_SCHEMAS.retrieve_domain_context.safeParse(toolOutput);
      return parsed.success ? domainContextVisuals(parsed.data) : NO_VISUALS;
    }
    case 'analyze_metric': {
      const parsed = TOOL_RESULT_SCHEMAS.analyze_metric.safeParse(toolOutput);
      return parsed.success ? metricVisuals(parsed.data) : NO_VISUALS;
    }
    default:
      return NO_VISUALS;
  }
}

/** Pick the visuals for a whole run: highest-priority tool first, latest call of that tool first. */
export function selectPrimaryVisuals(outputs: readonly ToolOutputRecord[]): DeterministicVisuals {
  const comparison = segmentComparisonVisuals(outputs);
  if (comparison) return comparison;
  for (const tool of VISUAL_PRIORITY) {
    for (let index = outputs.length - 1; index >= 0; index -= 1) {
      const record = outputs[index];
      if (record?.tool !== tool) continue;
      const visuals = buildDeterministicVisuals(record.tool, record.output);
      if (visuals.tableData) return visuals;
    }
  }
  return NO_VISUALS;
}

/**
 * Two or more get_customer_metrics results that each filter one value of the
 * same field (plan tier, region or industry) are a segment comparison: one
 * row per segment from each call's summary, which covers every matching
 * customer (not only the returned rows). Anything else returns undefined.
 */
export function segmentComparisonVisuals(outputs: readonly ToolOutputRecord[]): DeterministicVisuals | undefined {
  const results = outputs
    .filter((record) => record.tool === 'get_customer_metrics')
    .map((record) => TOOL_RESULT_SCHEMAS.get_customer_metrics.safeParse(record.output))
    .filter((parsed) => parsed.success)
    .map((parsed) => parsed.data);
  if (results.length < 2) return undefined;
  const keys = results.map((result) => Object.entries(result.filters).filter(([, value]) => value !== undefined));
  const field = keys[0]?.length === 1 ? keys[0][0]?.[0] : undefined;
  if (!field || !['plan_tier', 'region', 'industry'].includes(field)) return undefined;
  if (!keys.every((entries) => entries.length === 1 && entries[0]?.[0] === field)) return undefined;
  const rows: Row[] = results.map((result, index) => ({
    segment: String(keys[index]?.[0]?.[1] ?? ''),
    customers: result.summary.customers,
    avg_monthly_spend: result.summary.avg_monthly_spend,
    avg_usage_score: result.summary.avg_usage_score,
    active: result.summary.by_status.active ?? 0,
    at_risk: result.summary.by_status.at_risk ?? 0,
    churned: result.summary.by_status.churned ?? 0,
  }));
  return {
    tableData: {
      columns: [
        column('segment', humanize(field)),
        column('customers', 'Customers'),
        column('avg_monthly_spend', 'Average monthly spend'),
        column('avg_usage_score', 'Average usage score'),
        column('active', 'Active'),
        column('at_risk', 'At risk'),
        column('churned', 'Churned'),
      ],
      rows,
    },
    chartConfig: { type: 'bar', title: `Customers by ${humanize(field).toLowerCase()}`, xKey: 'segment', yKeys: ['customers'] },
  };
}

// ---------------------------------------------------------------------------
// Per-tool rules
// ---------------------------------------------------------------------------

function customerMetricsVisuals(result: CustomerMetricsResult): DeterministicVisuals {
  const rows: Row[] = result.customers.slice(0, MAX_TABLE_ROWS).map((customer) => ({
    customer_id: customer.customer_id,
    company_name: customer.company_name,
    plan_tier: customer.plan_tier,
    region: customer.region,
    status: customer.status,
    churn_risk: customer.churn_risk,
    monthly_spend: customer.monthly_spend,
    usage_score: customer.usage_score,
    last_login_days: customer.last_login_days,
  }));
  if (rows.length === 0) return NO_VISUALS;
  return {
    tableData: {
      columns: [
        column('customer_id', 'Customer'),
        column('company_name', 'Company'),
        column('plan_tier', 'Plan'),
        column('region', 'Region'),
        column('status', 'Status'),
        column('churn_risk', 'Churn risk'),
        column('monthly_spend', 'Monthly spend'),
        column('usage_score', 'Usage score'),
        column('last_login_days', 'Days since last login'),
      ],
      rows,
    },
    chartConfig: { type: 'bar', title: 'Monthly spend by customer', xKey: 'company_name', yKeys: ['monthly_spend'] },
  };
}

function churnVisuals(result: PredictChurnResult): DeterministicVisuals {
  const rows: Row[] = [...result.predictions]
    .sort((a, b) => b.churn_probability - a.churn_probability || compareText(a.customer_id, b.customer_id))
    .slice(0, MAX_TABLE_ROWS)
    .map((prediction) => ({
      customer_id: prediction.customer_id,
      churn_probability: prediction.churn_probability,
      churn_risk: prediction.churn_risk,
      will_churn: prediction.will_churn,
    }));
  if (rows.length === 0) return NO_VISUALS;
  return {
    tableData: {
      columns: [
        column('customer_id', 'Customer'),
        column('churn_probability', 'Churn probability'),
        column('churn_risk', 'Risk band'),
        column('will_churn', 'Predicted to churn'),
      ],
      rows,
    },
    chartConfig: { type: 'bar', title: 'Churn probability by customer', xKey: 'customer_id', yKeys: ['churn_probability'] },
  };
}

/** Events per UTC day, one column per event type present, plus a total. */
function activityVisuals(result: ActivityLogsResult): DeterministicVisuals {
  const days = new Map<string, Map<ActivityEventType, number>>();
  for (const event of result.events) {
    const day = new Date(timestampToEpochMs(event.timestamp)).toISOString().slice(0, 10);
    const counts = days.get(day) ?? new Map<ActivityEventType, number>();
    counts.set(event.event_type, (counts.get(event.event_type) ?? 0) + 1);
    days.set(day, counts);
  }
  if (days.size === 0) return NO_VISUALS;

  const types = ACTIVITY_EVENT_TYPES.filter((type) => [...days.values()].some((counts) => counts.has(type)));
  const rows: Row[] = [...days.keys()]
    .sort(compareText)
    .slice(0, MAX_TABLE_ROWS)
    .map((day) => {
      const counts = days.get(day) ?? new Map<ActivityEventType, number>();
      const row: Row = { date: day, total: [...counts.values()].reduce((sum, value) => sum + value, 0) };
      for (const type of types) row[type] = counts.get(type) ?? 0;
      return row;
    });
  return {
    tableData: {
      columns: [column('date', 'Date'), column('total', 'Events'), ...types.map((type) => column(type, humanize(type)))],
      rows,
    },
    chartConfig: { type: 'line', title: 'Activity events per day', xKey: 'date', yKeys: ['total'] },
  };
}

/** One row per group; a line chart over periods, a bar chart over segments. Unavailable: no visuals. */
function metricVisuals(result: AnalyzeMetricResult): DeterministicVisuals {
  if (!result.available || !result.group_by || result.rows.length === 0) return NO_VISUALS;
  const metric = humanize(result.metric);
  const rows: Row[] = result.rows.slice(0, MAX_TABLE_ROWS).map((row) => ({ group: row.key, value: row.value, records: row.count }));
  const valueLabel = result.currency ? `${metric} (${result.currency})` : metric;
  return {
    tableData: {
      columns: [column('group', humanize(result.group_by)), column('value', valueLabel), column('records', 'Records')],
      rows,
    },
    chartConfig: {
      type: result.group_by === 'period' ? 'line' : 'bar',
      title: `${metric} by ${humanize(result.group_by).toLowerCase()}`,
      xKey: 'group',
      yKeys: ['value'],
    },
  };
}

function domainContextVisuals(result: DomainContextResult): DeterministicVisuals {
  const rows: Row[] = result.matches.map((match) => ({ id: match.id, topic: match.topic, title: match.title }));
  if (rows.length === 0) return NO_VISUALS;
  return {
    tableData: { columns: [column('id', 'Id'), column('topic', 'Topic'), column('title', 'Title')], rows },
    chartConfig: null,
  };
}
