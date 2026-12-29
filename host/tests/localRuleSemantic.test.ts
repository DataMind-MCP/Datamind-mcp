/**
 * local-rule over the semantic tools (EDS section 6): question -> fixed
 * analyze_metric arguments, and summaries that only repeat tool figures.
 */
import { parseToolArguments, parseToolResult } from '../src/domain/analytics/analytics.schemas.js';
import { describeSummary, metricSummary, semanticArgs, semanticStep } from '../src/infrastructure/llm/localRuleSemantic.js';

const AS_OF = '2026-12-28T10:00:00Z';
const unavailable = parseToolResult('analyze_metric', {
  metric: 'mrr',
  unit: 'currency',
  currency: 'USD',
  group_by: null,
  period: null,
  date_range: null,
  available: false,
  unavailable_reason: 'capability_unavailable',
  missing: ['subscription.monthly_price'],
  rows: [],
  total: null,
  coverage: { considered: 0, excluded: 0, reasons: [] },
  as_of: AS_OF,
  capability: 'subscription.mrr',
});

describe('semanticArgs', () => {
  it.each([
    ['What was our revenue by month?', { metric: 'revenue', group_by: 'period', period: 'month' }],
    ['Revenue per quarter', { metric: 'revenue', group_by: 'period', period: 'quarter' }],
    ['How many customers per plan tier?', { metric: 'customer_count', group_by: 'plan_tier' }],
    ['Compare customers by region', { metric: 'customer_count', group_by: 'region' }],
    ['Support tickets over time', { metric: 'support_tickets', group_by: 'period', period: 'month' }],
    ['Activity by event', { metric: 'event_count', group_by: 'event_type' }],
    ['What is our MRR?', { metric: 'mrr' }],
    ['How many churned customers are there?', { metric: 'churned_customers' }],
  ])('%s', (prompt, expected) => {
    const args = semanticArgs(prompt);
    expect(args).toEqual(expected);
    // Always valid contract arguments.
    expect(() => parseToolArguments('analyze_metric', args)).not.toThrow();
  });

  it('falls back to describe_data_source when no metric is named', () => {
    expect(semanticArgs('Tell me about this data')).toBeUndefined();
    const step = semanticStep('Tell me about this data', new Set(), {}, [], 0);
    expect(step).toEqual({ type: 'tool_calls', calls: [{ id: 'local-1-1', name: 'describe_data_source', arguments: {} }] });
  });
});

describe('summaries', () => {
  it('an unavailable metric is stated with its reason and missing data, never estimated', () => {
    const text = metricSummary(unavailable);
    expect(text).toContain('does not provide the data');
    expect(text).toContain('Nothing was estimated');
    expect(text).toContain('subscription.monthly price');
    expect(text).not.toMatch(/\d{3,}/);
  });

  it('describe lists the available analyses and the history', () => {
    const result = parseToolResult('describe_data_source', {
      source: { kind: 'external', label: 'External source', as_of: AS_OF, as_of_policy: 'request_time', time_zone: 'UTC', history: { earliest: '2025-01-01', latest: null, max_range_days: 365 }, mapping_version: 2 },
      capabilities: [
        'customer.list',
        'customer.segment_compare',
        'revenue.by_period',
        'transaction.analysis',
        'subscription.mrr',
        'activity.trend',
        'support.trend',
        'churn.rule_bands',
        'churn.prediction',
        'data_quality',
      ].map((id) => ({ id, available: id === 'customer.list' || id === 'revenue.by_period', missing: [] })),
      concepts: [],
      data_quality: [],
    });
    expect(describeSummary(result)).toBe(
      'This data source supports: customer list, revenue by period. History: 2025-01-01 to now. Ask, for example, for revenue by month, customers by plan tier or transaction counts.',
    );
  });
});
