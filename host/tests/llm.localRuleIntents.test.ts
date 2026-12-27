/**
 * local-rule intents: the capability answer, data-gap explanations, segment
 * comparison and diagnosed outcomes instead of one fixed "no data" sentence.
 */
import { describe, expect, it } from '@jest/globals';
import { selectPrimaryVisuals } from '../src/domain/analytics/deterministicVisuals.js';
import type { LlmMessage, LlmStepRequest } from '../src/domain/interfaces/ILLMService.js';
import type { McpToolDescriptor } from '../src/domain/interfaces/IMcpClient.js';
import { allowedToolsFor, type McpToolName } from '../src/domain/policies/rbac.policy.js';
import { LocalRuleLLMAdapter } from '../src/infrastructure/llm/LocalRuleLLMAdapter.js';
import { detectIntent } from '../src/infrastructure/llm/localRuleIntents.js';

const descriptor = (name: McpToolName): McpToolDescriptor => ({ name, description: name, inputSchema: { type: 'object' }, readOnly: true });
const request = (messages: LlmMessage[], tools: readonly McpToolName[]): LlmStepRequest => ({
  messages,
  tools: tools.map(descriptor),
  traceId: 'trace-1',
  signal: new AbortController().signal,
});
const ask = (prompt: string): LlmMessage[] => [
  { role: 'system', content: 'system' },
  { role: 'user', content: prompt },
];

const metrics = (planTier: string, customers: number) => ({
  filters: { plan_tier: planTier },
  date_range: null,
  limit: 1,
  summary: {
    customers,
    total_monthly_spend: customers * 100,
    avg_monthly_spend: customers === 0 ? null : 100,
    avg_usage_score: customers === 0 ? null : 42.5,
    by_status: { active: customers, at_risk: 0, churned: 0 },
  },
  customers: [],
});

describe('detectIntent', () => {
  it.each([
    ['What can you do?', 'capabilities'],
    ['what else can you do', 'capabilities'],
    ['help', 'capabilities'],
    ['What was our revenue last month?', 'revenue_history'],
    ['Show customers with increasing support requests', 'support_trend'],
    ['Which customers have reduced their activity?', 'activity_trend'],
    ['Compare activity between Starter and Enterprise customers', 'compare'],
  ])('%s -> %s', (prompt, kind) => {
    expect(detectIntent(prompt)?.kind).toBe(kind);
  });

  it('leaves ordinary data questions to the keyword router', () => {
    expect(detectIntent('Which customers have high churn probability?')).toBeUndefined();
    expect(detectIntent('Explain how churn risk is calculated')).toBeUndefined();
    expect(detectIntent('Show growth plan customers in europe')).toBeUndefined();
  });

  it('names every compared segment, capped at four', () => {
    expect(detectIntent('Compare starter vs growth vs enterprise')).toEqual({
      kind: 'compare',
      field: 'plan_tier',
      values: ['starter', 'growth', 'enterprise'],
      mentionsActivity: false,
    });
  });
});

describe('LocalRuleLLMAdapter intents', () => {
  const llm = new LocalRuleLLMAdapter();

  it('answers "What can you do?" without calling a tool, from the tools the role may use', async () => {
    const analyst = await llm.nextStep(request(ask('What can you do?'), allowedToolsFor('DATA_ANALYST')));
    expect(analyst.result.type).toBe('final');
    const text = analyst.result.type === 'final' ? analyst.result.summary : '';
    expect(text).toContain('not from a language model');
    expect(text).toContain('churn prediction');
    expect(text).toContain('activity-log analysis');
    expect(text).toContain('Compare Starter and Enterprise');
    expect(text).toContain('cannot report revenue per month');
    expect(text).not.toContain('No data was returned');

    const viewer = await llm.nextStep(request(ask('What can you do?'), allowedToolsFor('VIEWER')));
    const viewerText = viewer.result.type === 'final' ? viewer.result.summary : '';
    expect(viewerText).not.toContain('activity-log analysis');
    expect(viewerText).toContain('Not available for your role: search activity logs, predict churn.');
  });

  it('explains which data is missing for revenue history and trends, with no figures and no tool call', async () => {
    for (const prompt of ['What was our revenue last month?', 'Show customers with increasing support requests', 'Which customers have reduced their activity?']) {
      const { result } = await llm.nextStep(request(ask(prompt), allowedToolsFor('DATA_ANALYST')));
      expect(result.type).toBe('final');
      const text = result.type === 'final' ? result.summary : '';
      expect(text).toMatch(/not available/i);
      // No figures (customer ids such as CUST-0042 are identifiers, not figures).
      expect(text.replace(/\b[A-Z]{2,16}-\d+\b/g, '')).not.toMatch(/\d/);
    }
  });

  it('compares segments with one filtered metrics call each, then summarises every segment', async () => {
    const prompt = 'Compare activity between Starter and Enterprise customers';
    const first = await llm.nextStep(request(ask(prompt), allowedToolsFor('DATA_ANALYST')));
    expect(first.result).toEqual({
      type: 'tool_calls',
      calls: [
        { id: 'local-1-1', name: 'get_customer_metrics', arguments: { filter_params: { plan_tier: 'starter' }, limit: 1 } },
        { id: 'local-1-2', name: 'get_customer_metrics', arguments: { filter_params: { plan_tier: 'enterprise' }, limit: 1 } },
      ],
    });
    const calls = first.result.type === 'tool_calls' ? first.result.calls : [];
    const messages: LlmMessage[] = [
      ...ask(prompt),
      { role: 'assistant', content: '', toolCalls: calls },
      { role: 'tool', toolCallId: 'local-1-1', content: JSON.stringify(metrics('starter', 12)) },
      { role: 'tool', toolCallId: 'local-1-2', content: JSON.stringify(metrics('enterprise', 0)) },
    ];
    const second = await llm.nextStep(request(messages, allowedToolsFor('DATA_ANALYST')));
    const text = second.result.type === 'final' ? second.result.summary : '';
    expect(text).toContain('Starter: 12 customers, average monthly spend 100, average usage score 42.5');
    expect(text).toContain('Enterprise: no customers matched.');
    expect(text).toContain('Activity event counts per segment are not available');

    const visuals = selectPrimaryVisuals([
      { tool: 'get_customer_metrics', output: metrics('starter', 12) },
      { tool: 'get_customer_metrics', output: metrics('enterprise', 0) },
    ]);
    expect(visuals.tableData?.rows.map((row) => [row['segment'], row['customers']])).toEqual([
      ['starter', 12],
      ['enterprise', 0],
    ]);
  });

  it('reports a failed tool call by its code instead of dropping it', async () => {
    const prompt = 'Show enterprise customers';
    const first = await llm.nextStep(request(ask(prompt), allowedToolsFor('DATA_ANALYST')));
    const calls = first.result.type === 'tool_calls' ? first.result.calls : [];
    expect(calls.map((call) => call.name)).toEqual(['get_customer_metrics']);
    const messages: LlmMessage[] = [
      ...ask(prompt),
      { role: 'assistant', content: '', toolCalls: calls },
      { role: 'tool', toolCallId: calls[0]?.id ?? '', content: JSON.stringify({ error: { code: 'TOOL_TIMEOUT', message: 'late' } }) },
    ];
    const { result } = await llm.nextStep(request(messages, allowedToolsFor('DATA_ANALYST')));
    expect(result.type === 'final' ? result.summary : '').toBe(
      'The get customer metrics call failed (TOOL_TIMEOUT), so its data is not included.',
    );
  });

  it('says "No customers matched" for an empty result, never a bare "no data"', async () => {
    const prompt = 'Show enterprise customers';
    const first = await llm.nextStep(request(ask(prompt), allowedToolsFor('DATA_ANALYST')));
    const calls = first.result.type === 'tool_calls' ? first.result.calls : [];
    const empty = { ...metrics('enterprise', 0), limit: 10 };
    const messages: LlmMessage[] = [
      ...ask(prompt),
      { role: 'assistant', content: '', toolCalls: calls },
      { role: 'tool', toolCallId: calls[0]?.id ?? '', content: JSON.stringify(empty) },
    ];
    const { result } = await llm.nextStep(request(messages, allowedToolsFor('DATA_ANALYST')));
    expect(result.type === 'final' ? result.summary : '').toBe('No customers matched (enterprise).');
  });
});
