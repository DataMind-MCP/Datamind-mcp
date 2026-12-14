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
  type CustomerMetricsResult,
  type DomainContextResult,
  type PredictChurnResult,
} from '../../domain/analytics/analytics.schemas.js';
import { unwrapToolData } from '../../domain/analytics/toolDataEnvelope.js';
import type { ILLMService, LlmMessage, LlmStepRequest, LlmStepResult, LlmToolCall, LlmUsage } from '../../domain/interfaces/ILLMService.js';
import { isMcpToolName, type McpToolName } from '../../domain/policies/rbac.policy.js';
import {
  BaselineKeywordRouter,
  extractCustomerFilters,
  extractEntityIds,
  inferDomainTopic,
  type RouteDecision,
} from './BaselineKeywordRouter.js';
import { LOCAL_RULE_MODEL } from './llmProviderPresets.js';

const ZERO_USAGE: LlmUsage = Object.freeze({ promptTokens: 0, completionTokens: 0 });
/** Customers taken from get_customer_metrics for a follow-up churn prediction. */
const CHURN_FOLLOW_UP_IDS = 10;
const METRICS_LIMIT = 10;

interface ToolResults {
  get_customer_metrics?: CustomerMetricsResult;
  search_activity_logs?: ActivityLogsResult;
  predict_churn?: PredictChurnResult;
  retrieve_domain_context?: DomainContextResult;
}

/** What happened since the last user message: which tools were called, and their parsed results. */
interface Progress {
  readonly called: ReadonlySet<McpToolName>;
  readonly results: ToolResults;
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
    const route = this.router.route(prompt, offered);
    const progress = readProgress(request.messages);

    const calls = nextCalls(route, progress, prompt);
    const result: LlmStepResult =
      calls.length > 0 ? { type: 'tool_calls', calls } : { type: 'final', summary: summarize(route, progress.results) };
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
  for (const message of recent) {
    const tool = message.role === 'tool' && message.toolCallId ? toolById.get(message.toolCallId) : undefined;
    if (!tool) continue;
    // The agent wraps tool output in a <tool_data_*> envelope; plain JSON is accepted too.
    const parsed = unwrapToolData(message.content)?.data ?? parseJson(message.content);
    // Failed calls (error payloads) do not parse and are simply not used.
    const valid = TOOL_RESULT_SCHEMAS[tool].safeParse(parsed);
    if (valid.success) (results as Record<McpToolName, unknown>)[tool] = valid.data;
  }
  return { called: new Set(toolById.values()), results, step };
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

function summarize(route: RouteDecision, results: ToolResults): string {
  const parts: string[] = [];

  const metrics = results.get_customer_metrics;
  if (metrics) {
    const { summary } = metrics;
    const filters = Object.values(metrics.filters).map(label);
    parts.push(
      `Found ${summary.customers} customers${filters.length ? ` (${filters.join(', ')})` : ''} with total monthly spend of ` +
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

  const context = results.retrieve_domain_context?.matches[0];
  if (context) parts.push(`${context.title}: ${context.content}`);

  if (route.excluded.length) {
    parts.push(`Not available for your role: ${route.excluded.map(label).join(', ')}.`);
  }
  return parts.length ? parts.join(' ') : 'No data was returned for this question.';
}
