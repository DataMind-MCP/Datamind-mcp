/**
 * How often does the figure check flag a LEGITIMATELY derived number, and how
 * often does it accept an INVENTED one? Each sentence is the final summary of
 * a scripted model that first called get_customer_metrics (enterprise) and
 * predict_churn on the same 5 customers, over the real mock data.
 */
import { AnalyticsAgentOrchestrator } from '../src/application/orchestrator/AnalyticsAgentOrchestrator.js';
import type { ILLMService, LlmStepRequest, LlmStepResult } from '../src/domain/interfaces/ILLMService.js';
import { collectDerivedValues } from '../src/domain/analytics/numberVerification.js';
import { MockMcpClient } from '../src/infrastructure/mcp/MockMcpClient.js';
import { validateToolArguments } from '../src/infrastructure/security/injection-guard.js';
import { hostPrivacyFilter } from '../src/infrastructure/security/security.utils.js';
import { InMemoryAuditRepository } from './fakes/inMemoryAgentStores.js';
import { silentLogger } from './helpers.js';

const IDS = ['CUST-0001', 'CUST-0002', 'CUST-0006', 'CUST-0007', 'CUST-0011'];

/** Scripted model: metrics, then churn for the same ids, then the given summary. */
const scripted = (summary: string): ILLMService => ({
  provider: 'openai',
  model: 'scripted',
  async nextStep(req: LlmStepRequest) {
    const steps = req.messages.filter((message) => message.role === 'assistant').length;
    const result: LlmStepResult =
      steps === 0
        ? { type: 'tool_calls', calls: [{ id: 'm', name: 'get_customer_metrics', arguments: { filter_params: { plan_tier: 'enterprise' } } }] }
        : steps === 1
          ? { type: 'tool_calls', calls: [{ id: 'p', name: 'predict_churn', arguments: { customer_ids: IDS } }] }
          : { type: 'final', summary };
    return { result, usage: { promptTokens: 0, completionTokens: 0 } };
  },
});

async function check(summary: string): Promise<boolean> {
  const agent = new AnalyticsAgentOrchestrator({
    llm: scripted(summary),
    mcp: new MockMcpClient({ latencyMs: 0 }),
    audit: new InMemoryAuditRepository(),
    guard: validateToolArguments,
    privacy: hostPrivacyFilter,
    logger: silentLogger(),
    maxSteps: 4,
    mcpTimeoutMs: 5_000,
  });
  const result = await agent.run({
    principal: { userId: 'a', role: 'DATA_ANALYST' },
    query: { prompt: 'Which enterprise customers will churn?' },
    allowedTools: ['get_customer_metrics', 'predict_churn'],
    traceId: 't',
    signal: new AbortController().signal,
    deadlineAt: Date.now() + 10_000,
  });
  return !result.summary.includes('[unverified]');
}

/** Each contains exactly one figure that is NOT in the data but follows from values in one tool result. */
export const LEGIT_DERIVED: readonly (readonly [string, string])[] = [
  ['share of a status breakdown (3 of 5)', '60% of the enterprise customers are at risk.'],
  ['share of a status breakdown (2 of 5)', '40% of them are active.'],
  ['difference within a breakdown (3 - 2)', 'At-risk accounts outnumber active ones by 1.'],
  ['count of a category in rows (high risk)', 'Two scored customers are high risk, which is 40% of them.'],
  ['share of predicted churners (3 of 5)', '60% of the scored customers are predicted to churn.'],
  ['column mean (churn probability)', 'The average churn probability is __MEAN__.'],
  ['column range (max - min monthly spend)', 'Monthly spend varies by 4,700 between the largest and smallest account.'],
  ['column sum (seats)', 'Together these accounts have 500 seats.'],
];

/** Figures a model might invent; none follows from the data by the rules above. */
export const INVENTED: readonly string[] = [
  'Churn rose by 42% this quarter.',
  'There are 17 enterprise customers at risk.',
  'At-risk spend is 12,345 per month.',
  'The average churn probability is 0.73.',
  'Retention fell 13% year over year.',
  'We expect 9 accounts to leave.',
  'Spend dropped by 2,750 last month.',
  'Usage fell 35% since signup.',
  'Expected revenue loss is 61,000.',
  'Support load grew 3.5 times.',
];

export interface Measurement {
  readonly legitAccepted: number;
  readonly legitTotal: number;
  readonly inventedAccepted: number;
  readonly inventedTotal: number;
  readonly legitFlagged: readonly string[];
  readonly inventedAcceptedList: readonly string[];
}

export async function measure(): Promise<Measurement> {
  const churn = await new MockMcpClient({ latencyMs: 0 }).executeTool('predict_churn', { customer_ids: IDS }, { traceId: 't', signal: new AbortController().signal });
  const probabilities = churn.result.predictions.map((p) => p.churn_probability);
  const mean = (probabilities.reduce((a, b) => a + b, 0) / probabilities.length).toFixed(2);

  const legitFlagged: string[] = [];
  for (const [label, sentence] of LEGIT_DERIVED) {
    if (!(await check(sentence.replace('__MEAN__', mean)))) legitFlagged.push(label);
  }
  const inventedAcceptedList: string[] = [];
  for (const sentence of INVENTED) if (await check(sentence)) inventedAcceptedList.push(sentence);
  return {
    legitAccepted: LEGIT_DERIVED.length - legitFlagged.length,
    legitTotal: LEGIT_DERIVED.length,
    inventedAccepted: inventedAcceptedList.length,
    inventedTotal: INVENTED.length,
    legitFlagged,
    inventedAcceptedList,
  };
}

describe('derived figures in summaries (W4.4)', () => {
  it('accepts every legitimately derived figure in the corpus', async () => {
    const m = await measure();
    expect(m.legitFlagged).toEqual([]);
    expect(m.legitAccepted).toBe(m.legitTotal);
  });

  it('still flags invented figures; the only ones accepted equal a raw value present in the data', async () => {
    const m = await measure();
    // Known limit of value matching (no units or context): 42 is CUST-0007.usage_score and 9 is
    // CUST-0002.support_tickets_90d in the demo data. Both were accepted before the derived rules too.
    expect(m.inventedAcceptedList).toEqual(['Churn rose by 42% this quarter.', 'We expect 9 accounts to leave.']);
  });
});

describe('collectDerivedValues rules', () => {
  it('derives shares, sums and differences inside one breakdown', () => {
    const values = collectDerivedValues({ by_status: { active: 2, at_risk: 3 } });
    expect(values).toEqual(expect.arrayContaining([5, 1, 40, 60, 0.4, 0.6]));
  });

  it('derives column sum, mean, min, max, range and category counts/shares from rows', () => {
    const rows = [
      { spend: 100, risk: 'high' },
      { spend: 300, risk: 'low' },
      { spend: 200, risk: 'high' },
    ];
    const values = collectDerivedValues(rows);
    expect(values).toEqual(expect.arrayContaining([600, 200, 100, 300, 2]));
    expect(values.some((v) => Math.abs(v - 66.6667) < 0.01)).toBe(true);
  });

  it('never combines unrelated numbers (no arbitrary pairwise arithmetic outside a breakdown)', () => {
    const values = collectDerivedValues({ limit: 20, summary: { customers: 7 }, model: 'v1' });
    for (const combined of [27, 13, 140, 35]) expect(values).not.toContain(combined);
  });

  it('only considers values from the same tool result', () => {
    const a = collectDerivedValues({ by_status: { active: 4, churned: 1 } });
    const b = collectDerivedValues({ by_status: { at_risk: 6, active: 2 } });
    // 4 + 6 = 10 would need two different results.
    expect([...a, ...b]).not.toContain(10);
  });
});