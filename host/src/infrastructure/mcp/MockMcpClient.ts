/**
 * In-process IMcpClient over the deterministic demo dataset.
 *
 * Used for DEMO_FALLBACK_MODE, offline development and tests. It behaves like
 * the real client at the contract boundary: arguments are parsed with the
 * canonical schemas (so fabricated fields are rejected here too), results are
 * validated against the result schemas, and the abort signal is honoured.
 *
 * Every execution carries demoFallbackMode: true so sample data can never be
 * presented as live data.
 */
import { performance } from 'node:perf_hooks';
import {
  DEFAULT_CUSTOMER_LIMIT,
  MAX_DOMAIN_MATCHES,
  MAX_TOOL_LIMIT,
  MCP_TOOL_DESCRIPTIONS,
  parseToolArguments,
  parseToolResult,
  timestampToEpochMs,
  toolArgumentsJsonSchema,
  type ActivityLogsResult,
  type CustomerMetricsResult,
  type CustomerRecord,
  type DomainContextResult,
  type GetCustomerMetricsArgs,
  type McpToolArguments,
  type McpToolResults,
  type PredictChurnArgs,
  type PredictChurnResult,
  type RetrieveDomainContextArgs,
  type SearchActivityLogsArgs,
} from '../../domain/analytics/analytics.schemas.js';
import { NotFoundError } from '../../domain/errors/AppError.js';
import type {
  IMcpClient,
  McpCallContext,
  McpResourceContent,
  McpResourceUri,
  McpToolDescriptor,
  McpToolExecution,
} from '../../domain/interfaces/IMcpClient.js';
import { MCP_TOOLS, type McpToolName } from '../../domain/policies/rbac.policy.js';
import {
  CHURN_DECISION_THRESHOLD,
  DEMO_ACTIVITY_EVENTS,
  DEMO_CUSTOMERS,
  DEMO_DOMAIN_CONTEXT,
  DEMO_MODEL_VERSION,
  DEMO_RESOURCES,
  churnRiskBand,
  demoChurnProbability,
} from './fixtures/demoDataset.js';

export interface MockMcpClientOptions {
  /** Simulated latency per call in ms: a fixed value or a [min, max] range. Default [5, 20]; use 0 in tests. */
  readonly latencyMs?: number | readonly [number, number];
  /** Injected for deterministic latency in tests. */
  readonly random?: () => number;
}

const DEFAULT_LATENCY: readonly [number, number] = [5, 20];

const round2 = (value: number): number => Math.round(value * 100) / 100;

const DESCRIPTORS: readonly McpToolDescriptor[] = Object.freeze(
  MCP_TOOLS.map((name) => ({
    name,
    description: MCP_TOOL_DESCRIPTIONS[name],
    inputSchema: toolArgumentsJsonSchema(name),
    readOnly: true,
  })),
);

export class MockMcpClient implements IMcpClient {
  readonly demoFallbackMode = true;
  private readonly latency: readonly [number, number];
  private readonly random: () => number;

  constructor(options: MockMcpClientOptions = {}) {
    const latency = options.latencyMs ?? DEFAULT_LATENCY;
    this.latency = typeof latency === 'number' ? [latency, latency] : latency;
    this.random = options.random ?? Math.random;
  }

  async discoverTools(context: McpCallContext): Promise<readonly McpToolDescriptor[]> {
    await this.simulateLatency(context.signal);
    return DESCRIPTORS;
  }

  async executeTool<T extends McpToolName>(
    tool: T,
    args: McpToolArguments[T],
    context: McpCallContext,
  ): Promise<McpToolExecution<T>> {
    const started = performance.now();
    // Same strict contract as the real server: fabricated or unknown fields are rejected.
    const parsed = parseToolArguments(tool, args);
    await this.simulateLatency(context.signal);
    const result = parseToolResult(tool, this.run(tool, parsed));
    return { tool, result, durationMs: round2(performance.now() - started), demoFallbackMode: true };
  }

  async readResource(uri: McpResourceUri, context: McpCallContext): Promise<McpResourceContent> {
    await this.simulateLatency(context.signal);
    const resource = DEMO_RESOURCES[uri];
    if (!resource) throw new NotFoundError('MCP resource not found', { uri });
    return resource;
  }

  async isHealthy(): Promise<boolean> {
    return true;
  }

  // -------------------------------------------------------------------------

  private run<T extends McpToolName>(tool: T, args: McpToolArguments[T]): McpToolResults[T] {
    return runDemoTool(tool, args);
  }

  private simulateLatency(signal: AbortSignal): Promise<void> {
    if (signal.aborted) return Promise.reject(signal.reason);
    const [min, max] = this.latency;
    const ms = Math.round(min + this.random() * (max - min));
    if (ms <= 0) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const onAbort = (): void => {
        clearTimeout(timer);
        reject(signal.reason);
      };
      const timer = setTimeout(() => {
        signal.removeEventListener('abort', onAbort);
        resolve();
      }, ms);
      signal.addEventListener('abort', onAbort, { once: true });
    });
  }
}

// ---------------------------------------------------------------------------
// Tool handlers (pure functions over the dataset)
// ---------------------------------------------------------------------------

/**
 * Run one tool over the demo dataset. Arguments must already be parsed with
 * the contract schema. Shared with the fake MCP server used in tests, so the
 * mock and the fake server always return the same data.
 */
export function runDemoTool<T extends McpToolName>(tool: T, args: McpToolArguments[T]): McpToolResults[T] {
  const handlers: { readonly [K in McpToolName]: (input: McpToolArguments[K]) => McpToolResults[K] } = {
    get_customer_metrics: customerMetrics,
    search_activity_logs: activityLogs,
    predict_churn: predictChurn,
    retrieve_domain_context: domainContext,
  };
  return (handlers[tool] as (input: McpToolArguments[T]) => McpToolResults[T])(args);
}

function customerMetrics(args: GetCustomerMetricsArgs): CustomerMetricsResult {
  const filters = args.filter_params ?? {};
  const { start, end } = args.date_range ?? {};
  const matched = DEMO_CUSTOMERS.filter(
    (customer) =>
      (Object.keys(filters) as (keyof typeof filters)[]).every((field) => customer[field] === filters[field]) &&
      (start === undefined || customer.signup_date >= start) &&
      (end === undefined || customer.signup_date <= end),
  );
  const limit = args.limit ?? DEFAULT_CUSTOMER_LIMIT;
  const total = matched.reduce((sum, customer) => sum + customer.monthly_spend, 0);
  const byStatus: Partial<Record<CustomerRecord['status'], number>> = {};
  for (const customer of matched) byStatus[customer.status] = (byStatus[customer.status] ?? 0) + 1;

  return {
    filters,
    date_range: args.date_range ?? null,
    limit,
    summary: {
      customers: matched.length,
      total_monthly_spend: round2(total),
      avg_monthly_spend: matched.length ? round2(total / matched.length) : null,
      avg_usage_score: matched.length
        ? round2(matched.reduce((sum, customer) => sum + customer.usage_score, 0) / matched.length)
        : null,
      by_status: byStatus,
    },
    customers: matched.slice(0, limit),
  };
}

function activityLogs(args: SearchActivityLogsArgs): ActivityLogsResult {
  const types = args.event_types ? new Set(args.event_types) : undefined;
  const from = args.timestamp_range?.start === undefined ? -Infinity : timestampToEpochMs(args.timestamp_range.start);
  const to = args.timestamp_range?.end === undefined ? Infinity : timestampToEpochMs(args.timestamp_range.end);
  const matched = DEMO_ACTIVITY_EVENTS.filter((event) => {
    const at = Date.parse(event.timestamp);
    return event.user_id === args.user_id && (!types || types.has(event.event_type)) && at >= from && at <= to;
  });
  const counts: ActivityLogsResult['event_counts'] = {};
  for (const event of matched) counts[event.event_type] = (counts[event.event_type] ?? 0) + 1;
  const events = matched.slice(0, args.limit ?? MAX_TOOL_LIMIT);
  return { user_id: args.user_id, returned: events.length, event_counts: counts, events };
}

function predictChurn(args: PredictChurnArgs): PredictChurnResult {
  const ids = [...new Set(args.customer_ids)];
  const predictions: PredictChurnResult['predictions'][number][] = [];
  const notFound: string[] = [];
  for (const id of ids) {
    const customer = DEMO_CUSTOMERS.find((candidate) => candidate.customer_id === id);
    if (!customer) {
      notFound.push(id);
      continue;
    }
    const probability = demoChurnProbability(customer);
    predictions.push({
      customer_id: id,
      churn_probability: probability,
      churn_risk: churnRiskBand(probability),
      will_churn: probability >= CHURN_DECISION_THRESHOLD,
    });
  }
  return { model_version: DEMO_MODEL_VERSION, predictions, not_found: notFound };
}

/** Keyword overlap between the query and each entry; ties broken by id. */
function domainContext(args: RetrieveDomainContextArgs): DomainContextResult {
  const words = new Set(args.query.toLowerCase().match(/[a-z_]{3,}/g) ?? []);
  const candidates = DEMO_DOMAIN_CONTEXT.filter((entry) => args.topic === undefined || entry.topic === args.topic);
  const scored = candidates
    .map((entry) => {
      const text = `${entry.title} ${entry.content}`.toLowerCase();
      return { entry, score: [...words].filter((word) => text.includes(word)).length };
    })
    .filter(({ score }) => score > 0 || args.topic !== undefined)
    .sort((a, b) => b.score - a.score || (a.entry.id < b.entry.id ? -1 : 1));
  return {
    query: args.query,
    topic: args.topic ?? null,
    matches: scored.slice(0, Math.min(3, MAX_DOMAIN_MATCHES)).map(({ entry }) => entry),
  };
}
