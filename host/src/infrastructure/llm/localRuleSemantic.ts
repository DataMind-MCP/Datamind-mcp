/**
 * local-rule over the semantic tools (External Data Sources Extension, EDS
 * section 6): when a run is bound to an external source, the original tools are
 * not offered and the offline engine answers with analyze_metric and
 * describe_data_source instead. This keeps local analytics available for a
 * source whose ADMIN has not allowed AI processing: no value leaves the Host
 * for a hosted model, and every number in the summary comes from a tool result.
 */
import type { AnalyzeMetricArgs, AnalyzeMetricResult, DescribeDataSourceResult } from '../../domain/analytics/analytics.schemas.js';
import type { LlmStepResult } from '../../domain/interfaces/ILLMService.js';

const formatNumber = (value: number): string => value.toLocaleString('en-US', { maximumFractionDigits: 2 });
const label = (value: string): string => value.replace(/_/g, ' ');

const has = (text: string, words: readonly string[]): boolean => words.some((word) => text.includes(word));

/** The analyze_metric arguments a question asks for, or undefined (then describe_data_source). */
export function semanticArgs(prompt: string): AnalyzeMetricArgs | undefined {
  const text = prompt.toLowerCase();
  const byPeriod = has(text, ['month', 'monthly', 'trend', 'over time', 'per week', 'weekly', 'quarter', 'daily', 'history']);
  const period = has(text, ['quarter']) ? 'quarter' : has(text, ['week']) ? 'week' : has(text, ['daily', 'per day']) ? 'day' : 'month';
  const dimension = has(text, ['tier', 'plan', 'starter', 'enterprise', 'growth'])
    ? 'plan_tier'
    : has(text, ['region'])
      ? 'region'
      : has(text, ['industry', 'industries'])
        ? 'industry'
        : has(text, ['status'])
          ? 'status'
          : undefined;
  const grouping = (): Pick<AnalyzeMetricArgs, 'group_by' | 'period'> =>
    byPeriod ? { group_by: 'period', period } : dimension ? { group_by: dimension } : {};
  if (has(text, ['revenue', 'income', 'sales'])) return { metric: 'revenue', ...grouping() };
  if (has(text, ['mrr', 'recurring revenue'])) return { metric: 'mrr', ...(dimension ? { group_by: dimension } : {}) };
  if (has(text, ['support', 'ticket'])) return { metric: 'support_tickets', ...grouping() };
  if (has(text, ['transaction', 'payment', 'invoice'])) return { metric: 'transaction_count', ...grouping() };
  if (has(text, ['activity', 'event', 'login', 'engagement'])) return { metric: 'event_count', ...(byPeriod ? { group_by: 'period', period } : { group_by: 'event_type' }) };
  if (has(text, ['churned', 'lost customers'])) return { metric: 'churned_customers', ...(dimension ? { group_by: dimension } : {}) };
  if (has(text, ['active customers'])) return { metric: 'active_customers', ...(dimension ? { group_by: dimension } : {}) };
  if (has(text, ['customer', 'account', 'client', 'compare', 'segment', 'how many'])) {
    return { metric: 'customer_count', ...(dimension ? { group_by: dimension } : {}) };
  }
  return undefined;
}

const REASONS: Readonly<Record<string, string>> = {
  capability_unavailable: 'this data source does not provide the data this analysis needs',
  unsupported_grouping: 'this data source cannot group the metric that way',
  unsupported_filter: 'this data source cannot apply that filter',
  outside_history: 'the requested period is outside the history this data source covers',
};

export function metricSummary(result: AnalyzeMetricResult): string {
  const name = label(result.metric);
  if (!result.available) {
    const missing = result.missing.length ? ` Missing: ${result.missing.map(label).join(', ')}.` : '';
    return `The ${name} cannot be answered: ${REASONS[result.unavailable_reason ?? ''] ?? 'it is not available'}. Nothing was estimated.${missing}`;
  }
  const unit = result.currency ? ` ${result.currency}` : '';
  const parts: string[] = [];
  if (result.rows.length > 0 && result.group_by) {
    const shown = result.rows.slice(0, 8).map((row) => `${label(row.key)} ${formatNumber(row.value)}`);
    parts.push(`${name[0]?.toUpperCase() ?? ''}${name.slice(1)} by ${label(result.group_by)}: ${shown.join(', ')}${result.rows.length > 8 ? ', …' : ''}.`);
  }
  if (result.total) {
    const title = `${name[0]?.toUpperCase() ?? ''}${name.slice(1)}`;
    parts.push(parts.length > 0 ? `Total: ${formatNumber(result.total.value)}${unit}.` : `${title}: ${formatNumber(result.total.value)}${unit}.`);
  }
  if (result.coverage.excluded > 0) parts.push(`${formatNumber(result.coverage.excluded)} records were excluded (unmapped or invalid values).`);
  parts.push(`As of ${result.as_of}.`);
  return parts.join(' ');
}

export function describeSummary(result: DescribeDataSourceResult): string {
  const available = result.capabilities.filter((c) => c.available).map((c) => label(c.id.replace('.', ' ')));
  const history = result.source.history;
  return [
    `This data source supports: ${available.length ? available.join(', ') : 'no analyses yet'}.`,
    history.earliest || history.latest ? `History: ${history.earliest ?? 'start'} to ${history.latest ?? 'now'}.` : '',
    'Ask, for example, for revenue by month, customers by plan tier or transaction counts.',
  ]
    .filter(Boolean)
    .join(' ');
}

/** One step of the semantic plan: call a tool, or summarise what came back. */
export function semanticStep(
  prompt: string,
  called: ReadonlySet<string>,
  results: { readonly analyze_metric?: AnalyzeMetricResult; readonly describe_data_source?: DescribeDataSourceResult },
  failures: readonly { readonly tool: string; readonly code: string }[],
  step: number,
): LlmStepResult {
  const args = semanticArgs(prompt);
  const tool = args ? 'analyze_metric' : 'describe_data_source';
  if (!called.has(tool)) {
    return { type: 'tool_calls', calls: [{ id: `local-${step + 1}-1`, name: tool, arguments: args ?? {} }] };
  }
  const failed = failures.find((f) => f.tool === tool);
  if (failed) return { type: 'final', summary: `The ${label(tool)} call failed (${failed.code}), so no figures are shown.` };
  if (results.analyze_metric) return { type: 'final', summary: metricSummary(results.analyze_metric) };
  if (results.describe_data_source) return { type: 'final', summary: describeSummary(results.describe_data_source) };
  return { type: 'final', summary: 'No result came back for this question.' };
}
