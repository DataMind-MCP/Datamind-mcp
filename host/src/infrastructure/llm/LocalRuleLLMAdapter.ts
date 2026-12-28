/**
 * Offline, deterministic ILLMService (LLM_PROVIDER=local-rule).
 *
 * For tests, offline development and the Phase D baseline. No model is
 * called: tool selection comes from BaselineKeywordRouter, arguments from
 * fixed prompt rules, and the summary is a template filled only with numbers
 * taken from the tool results. It reports provider 'local-rule' and zero token
 * usage, so its answers are never mistaken for model output.
 *
 * Stateless: each step is derived from the conversation so far.
 *   step 1: tools that need no earlier result
 *   step 2: tools that need customer ids from get_customer_metrics
 *   final:  a summary built from the results
 */
import {
  MAX_CHURN_BATCH_SIZE,
  MAX_DOMAIN_QUERY_CHARS,
  TOOL_RESULT_SCHEMAS,
  type ActivityLogsResult,
  type AnalyzeMetricResult,
  type CustomerMetricsResult,
  type DescribeDataSourceResult,
  type DomainContextResult,
  type PredictChurnResult,
} from '../../domain/analytics/analytics.schemas.js';
import { unwrapToolData } from '../../domain/analytics/toolDataEnvelope.js';
import type { ILLMService, LlmMessage, LlmStepRequest, LlmStepResult, LlmToolCall, LlmUsage } from '../../domain/interfaces/ILLMService.js';
import { isMcpToolName, MCP_TOOLS, type McpToolName } from '../../domain/policies/rbac.policy.js';
import {
  BaselineKeywordRouter,
  extractCustomerFilters,
  extractEntityIds,
  inferDomainTopic,
  type RouteDecision,
} from './BaselineKeywordRouter.js';
import { LOCAL_RULE_MODEL } from './llmProviderPresets.js';
import { semanticStep } from './localRuleSemantic.js';
import {
  ACTIVITY_TREND_NOTE,
  capabilitiesAnswer,
  COMPARE_ACTIVITY_NOTE,
  detectIntent,
  REVENUE_HISTORY_NOTE,
  SUPPORT_TREND_NOTE,
  UNSUPPORTED_NOTE,
  type LocalIntent,
} from './localRuleIntents.js';

const ZERO_USAGE: LlmUsage = Object.freeze({ promptTokens: 0, completionTokens: 0 });
/** Customers taken from get_customer_metrics for a follow-up churn prediction. */
const CHURN_FOLLOW_UP_IDS = 10;
const METRICS_LIMIT = 10;

interface ToolResults {
  get_customer_metrics?: CustomerMetricsResult;
  search_activity_logs?: ActivityLogsResult;
  predict_churn?: PredictChurnResult;
  retrieve_domain_context?: DomainContextResult;
  describe_data_source?: DescribeDataSourceResult;
  analyze_metric?: AnalyzeMetricResult;
}

/** What happened since the last user message: which tools were called, and their parsed results. */
interface Progress {
  readonly called: ReadonlySet<McpToolName>;
  readonly results: ToolResults;
  /** Every valid get_customer_metrics result, in call order (segment comparisons make several). */
  readonly metrics: readonly CustomerMetricsResult[];
  /** Calls that came back as an error payload (tool error, timeout, invalid arguments, denied). */
  readonly failures: readonly { readonly tool: McpToolName; readonly code: string }[];
  readonly step: number;
}

const formatNumber = (value: number): string => value.toLocaleString('en-US', { maximumFractionDigits: 2 });
const label = (value: string): string => value.replace(/_/g, ' ');

export class LocalRuleLLMAdapter implements ILLMService {
  readonly provider = 'local-rule' as const;
  readonly model = LOCAL_RULE_MODEL;

  constructor(private readonly router: BaselineKeywordRouter = new BaselineKeywordRouter()) {}

  async nextStep(request: LlmStepRequest): Promise<{ result: LlmStepResult; usage: LlmUsage }> {
    if (request.signal.aborted) throw request.signal.reason;

    const prompt = lastUserPrompt(request.messages);
    const offered = request.tools.map((tool) => tool.name);
    const progress = readProgress(request.messages);

    // A run bound to an external source offers the semantic tools only (MCP 1.3.0).
    if (offered.includes('analyze_metric') && !offered.includes('get_customer_metrics')) {
      return { result: semanticStep(prompt, progress.called, progress.results, progress.failures, progress.step), usage: ZERO_USAGE };
    }

    const intent = detectIntent(prompt);
    if (intent) return { result: intentStep(intent, offered.filter(isMcpToolName), progress), usage: ZERO_USAGE };

    const route = this.router.route(prompt, offered);
    const calls = nextCalls(route, progress, prompt);
    const result: LlmStepResult =
      calls.length > 0 ? { type: 'tool_calls', calls } : { type: 'final', summary: summarize(route, progress.results, progress) };
    return { result, usage: ZERO_USAGE };
  }
}

// ---------------------------------------------------------------------------
// Conversation reading
// ---------------------------------------------------------------------------

function lastUserPrompt(messages: readonly LlmMessage[]): string {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message?.role === 'user') return message.content;
  }
  return '';
}

function readProgress(messages: readonly LlmMessage[]): Progress {
  let start = 0;
  messages.forEach((message, index) => {
    if (message.role === 'user') start = index + 1;
  });
  const recent = messages.slice(start);

  const toolById = new Map<string, McpToolName>();
  let step = 0;
  for (const message of recent) {
    if (message.role !== 'assistant' || !message.toolCalls) continue;
    step += 1;
    for (const call of message.toolCalls) if (isMcpToolName(call.name)) toolById.set(call.id, call.name);
  }

  const results: ToolResults = {};
  const metrics: CustomerMetricsResult[] = [];
  const failures: { tool: McpToolName; code: string }[] = [];
  for (const message of recent) {
    const tool = message.role === 'tool' && message.toolCallId ? toolById.get(message.toolCallId) : undefined;
    if (!tool) continue;
    // The agent wraps tool output in a <tool_data_*> envelope; plain JSON is accepted too.
    const parsed = unwrapToolData(message.content)?.data ?? parseJson(message.content);
    const valid = TOOL_RESULT_SCHEMAS[tool].safeParse(parsed);
    if (valid.success) {
      (results as Record<McpToolName, unknown>)[tool] ??= valid.data;
      if (tool === 'get_customer_metrics') metrics.push(valid.data as CustomerMetricsResult);
    } else {
      // An error payload ({ error: { code } }) is reported in the answer, never dropped silently.
      failures.push({ tool, code: errorCode(parsed) });
    }
  }
  return { called: new Set(toolById.values()), results, metrics, failures, step };
}

function errorCode(payload: unknown): string {
  const error = (payload as { error?: { code?: unknown } } | undefined)?.error;
  const code = typeof error?.code === 'string' ? error.code : 'INVALID_TOOL_RESULT';
  return /^[A-Z][A-Z0-9_]{0,63}$/.test(code) ? code : 'TOOL_ERROR';
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

// ---------------------------------------------------------------------------
// Planning
// ---------------------------------------------------------------------------

function nextCalls(route: RouteDecision, progress: Progress, prompt: string): LlmToolCall[] {
  const promptIds = extractEntityIds(prompt);
  const metricIds = progress.results.get_customer_metrics?.customers.map((customer) => customer.customer_id) ?? [];
  const calls: LlmToolCall[] = [];
  const add = (name: McpToolName, args: Record<string, unknown>): void => {
    calls.push({ id: `local-${progress.step + 1}-${calls.length + 1}`, name, arguments: args });
  };

  for (const tool of route.tools) {
    if (progress.called.has(tool)) continue;
    switch (tool) {
      case 'get_customer_metrics': {
        const filters = extractCustomerFilters(prompt);
        add(tool, { ...(Object.keys(filters).length > 0 ? { filter_params: filters } : {}), limit: METRICS_LIMIT });
        break;
      }
      case 'predict_churn': {
        const ids = promptIds.length > 0 ? promptIds : metricIds.slice(0, CHURN_FOLLOW_UP_IDS);
        // Without ids yet, wait for get_customer_metrics (if it is still to run).
        if (ids.length > 0) add(tool, { customer_ids: ids.slice(0, MAX_CHURN_BATCH_SIZE) });
        break;
      }
      case 'search_activity_logs': {
        const userId = promptIds[0] ?? metricIds[0];
        if (userId) add(tool, { user_id: userId });
        break;
      }
      case 'retrieve_domain_context': {
        const topic = inferDomainTopic(prompt);
        add(tool, { query: prompt.trim().slice(0, MAX_DOMAIN_QUERY_CHARS) || 'overview', ...(topic ? { topic } : {}) });
        break;
      }
    }
  }
  return calls;
}

// ---------------------------------------------------------------------------
// Summary (numbers come only from tool results)
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Intents the rule engine answers itself (see localRuleIntents.ts)
// ---------------------------------------------------------------------------

function intentStep(intent: LocalIntent, offered: readonly McpToolName[], progress: Progress): LlmStepResult {
  const final = (...parts: string[]): LlmStepResult => ({ type: 'final', summary: parts.filter(Boolean).join(' ') });
  switch (intent.kind) {
    case 'capabilities':
      return final(capabilitiesAnswer(offered, MCP_TOOLS));
    case 'revenue_history':
      return final(REVENUE_HISTORY_NOTE);
    case 'support_trend':
      return final(SUPPORT_TREND_NOTE);
    case 'activity_trend':
      return final(ACTIVITY_TREND_NOTE);
    case 'compare': {
      if (!offered.includes('get_customer_metrics')) return final(`Not available for your role: ${label('get_customer_metrics')}.`);
      if (!progress.called.has('get_customer_metrics')) {
        // One call per segment; limit 1 because only each call's summary (all matching customers) is used.
        return {
          type: 'tool_calls',
          calls: intent.values.map((value, index) => ({
            id: `local-${progress.step + 1}-${index + 1}`,
            name: 'get_customer_metrics',
            arguments: { filter_params: { [intent.field]: value }, limit: 1 },
          })),
        };
      }
      return final(compareSummary(intent, progress), failureNotes(progress));
    }
  }
}

function compareSummary(intent: Extract<LocalIntent, { kind: 'compare' }>, progress: Progress): string {
  const lines = intent.values.map((value) => {
    const result = progress.metrics.find((metrics) => metrics.filters[intent.field] === value);
    const name = segmentName(value);
    if (!result) return `${name}: no result.`;
    const { summary } = result;
    if (summary.customers === 0) return `${name}: no customers matched.`;
    const parts = [`${formatNumber(summary.customers)} customers`];
    if (summary.avg_monthly_spend !== null) parts.push(`average monthly spend ${formatNumber(summary.avg_monthly_spend)}`);
    if (summary.avg_usage_score !== null) parts.push(`average usage score ${formatNumber(summary.avg_usage_score)}`);
    parts.push(`${formatNumber(summary.by_status.at_risk ?? 0)} at risk`, `${formatNumber(summary.by_status.churned ?? 0)} churned`);
    return `${name}: ${parts.join(', ')}.`;
  });
  return [
    `Comparison by ${label(intent.field)} (current snapshot, every matching customer):`,
    ...lines,
    intent.mentionsActivity ? COMPARE_ACTIVITY_NOTE : '',
  ]
    .filter(Boolean)
    .join(' ');
}

const segmentName = (value: string): string =>
  value === 'saas' || value === 'apac' ? value.toUpperCase() : label(value).replace(/\b\w/g, (c) => c.toUpperCase());

function failureNotes(progress: Progress): string {
  return progress.failures
    .map(({ tool, code }) => `The ${label(tool)} call failed (${code}), so its data is not included.`)
    .join(' ');
}

function summarize(route: RouteDecision, results: ToolResults, progress: Progress): string {
  const parts: string[] = [];

  const metrics = results.get_customer_metrics;
  if (metrics) {
    const { summary } = metrics;
    const filters = Object.values(metrics.filters).map(label);
    const scope = filters.length ? ` (${filters.join(', ')})` : '';
    parts.push(
      summary.customers === 0
        ? `No customers matched${scope || ' the question'}.`
        : `Found ${summary.customers} customers${scope} with total monthly spend of ` +
            `${formatNumber(summary.total_monthly_spend)}` +
            (summary.avg_monthly_spend === null ? '.' : ` (average ${formatNumber(summary.avg_monthly_spend)}).`),
    );
  }

  const churn = results.predict_churn;
  if (churn) {
    const ranked = [...churn.predictions].sort((a, b) => b.churn_probability - a.churn_probability).slice(0, 3);
    parts.push(
      `Scored ${churn.predictions.length} customers for churn` +
        (ranked.length
          ? `; highest risk: ${ranked.map((p) => `${p.customer_id} (${p.churn_probability}, ${p.churn_risk})`).join(', ')}.`
          : '.'),
    );
    if (churn.not_found.length) parts.push(`Not found: ${churn.not_found.join(', ')}.`);
  }

  const activity = results.search_activity_logs;
  if (activity) {
    const latest = activity.events[0];
    parts.push(
      `${activity.user_id} has ${activity.returned} recent activity events` +
        (latest ? `; the latest is ${label(latest.event_type)} at ${latest.timestamp}.` : '.'),
    );
  }

  const domain = results.retrieve_domain_context;
  const context = domain?.matches[0];
  if (context) {
    // A fallback lookup (no analysis keyword matched) says so instead of passing a definition off as the answer.
    parts.push(route.fallback ? `No analysis matched this question; the closest business definition is ${context.title}: ${context.content}` : `${context.title}: ${context.content}`);
  } else if (domain) {
    parts.push(route.fallback ? UNSUPPORTED_NOTE : 'No business definition matched this question.');
  }

  if (route.excluded.length) {
    parts.push(`Not available for your role: ${route.excluded.map(label).join(', ')}.`);
  }
  const failures = failureNotes(progress);
  if (failures) parts.push(failures);
  if (parts.length > 0) return parts.join(' ');
  // Nothing ran and nothing failed: the tools this question needs were not called (for example no customer id).
  return route.fallback || route.tools.length === 0
    ? UNSUPPORTED_NOTE
    : 'The tools for this question could not run: it needs a customer id (for example CUST-0042) or a filter the tools support.';
}
