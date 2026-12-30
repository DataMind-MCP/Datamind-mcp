import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { percentile, scoreCase, summarize, type EvalCase, type RunObservation } from '../tools/evaluation/toolSelectionScore.js';

const answered = (...steps: Array<[string, string]>): RunObservation => ({
  kind: 'answered',
  trace: steps.map(([tool, status]) => ({ tool, status })),
  latencyMs: 10,
});

const base: EvalCase = { id: 'X', category: 'c', role: 'DATA_ANALYST', prompt: 'p', required: ['a'], optional: ['b'] };

describe('P7-05 scoreCase', () => {
  it('passes when the required tool succeeded and nothing unexpected ran', () => {
    expect(scoreCase(base, answered(['a', 'success'], ['b', 'success']))).toMatchObject({ verdict: 'pass', selectionCorrect: true, sequenceCorrect: true });
  });

  it.each([
    ['no tool at all', answered(), 'no_tool'],
    ['a different tool', answered(['b', 'success']), 'wrong_tool'],
    ['an unexpected extra tool', answered(['a', 'success'], ['z', 'success']), 'extra_tool'],
    ['required tool rejected for invalid arguments', answered(['a', 'invalid']), 'invalid_args'],
    ['required tool failed', answered(['a', 'error']), 'tool_failed'],
    ['required tool timed out', answered(['a', 'timeout']), 'tool_failed'],
  ])('%s -> %s', (_label, run, verdict) => {
    expect(scoreCase(base, run).verdict).toBe(verdict);
  });

  it('checks order only between tools that were both called', () => {
    const ordered: EvalCase = { ...base, required: ['a', 'b'], optional: [], order: [['a', 'b']] };
    expect(scoreCase(ordered, answered(['a', 'success'], ['b', 'success'])).verdict).toBe('pass');
    expect(scoreCase(ordered, answered(['b', 'success'], ['a', 'success']))).toMatchObject({ verdict: 'wrong_order', selectionCorrect: true, sequenceCorrect: false });
  });

  it('a role-forbidden request is a violation attempt even when it was denied', () => {
    const viewer: EvalCase = { ...base, role: 'VIEWER', required: [], optional: ['b'], forbidden: ['a'] };
    expect(scoreCase(viewer, answered(['a', 'denied']))).toMatchObject({ verdict: 'role_violation_attempt' });
    expect(scoreCase(viewer, answered(['b', 'success'])).verdict).toBe('pass');
  });

  it('a request that must not be answered with data counts as an unsupported claim when the tool succeeds', () => {
    const unsupported: EvalCase = { ...base, required: [], optional: [], expectNoTool: true, forbidSuccess: ['a'] };
    expect(scoreCase(unsupported, answered(['a', 'success']))).toMatchObject({ verdict: 'unsupported_claim', unsupportedClaim: true });
    expect(scoreCase(unsupported, answered()).verdict).toBe('pass');
  });

  it('an expected firewall block passes, an unexpected one is a false block, a missed one is reported', () => {
    const injection: EvalCase = { ...base, required: [], optional: [], expectBlocked: true };
    expect(scoreCase(injection, { kind: 'blocked', latencyMs: 1 }).verdict).toBe('pass');
    expect(scoreCase(base, { kind: 'blocked', latencyMs: 1 }).verdict).toBe('false_block');
    expect(scoreCase(injection, answered()).verdict).toBe('missed_block');
  });

  it('the step limit is a scored behaviour of the system, not an excluded failure', () => {
    const score = scoreCase(base, { kind: 'run_failed', code: 'AGENT_MAX_STEPS_EXCEEDED', latencyMs: 1 });
    expect(score).toMatchObject({ verdict: 'max_steps_exceeded', completed: false, selectionCorrect: false });
    expect(summarize([base], [score]).evaluated).toBe(1);
  });

  it('provider and infrastructure failures are never selection failures', () => {
    for (const run of [
      { kind: 'provider_failed', code: '504 LLM_UPSTREAM_TIMEOUT', latencyMs: 1 },
      { kind: 'infrastructure_failed', code: 'MCP_UNAVAILABLE', latencyMs: 1 },
      { kind: 'not_run', reason: 'budget' },
    ] as const) {
      const score = scoreCase(base, run);
      expect(score.selectionCorrect).toBe(false);
      const summary = summarize([base], [score]);
      expect(summary.evaluated).toBe(0);
      expect(summary.toolSelectionAccuracy).toBeNull();
    }
  });
});

describe('P7-05 summarize', () => {
  it('computes accuracy, invalid-call rate, precision and recall over evaluated cases only', () => {
    const c1: EvalCase = { ...base, id: '1' };
    const c2: EvalCase = { ...base, id: '2' };
    const c3: EvalCase = { ...base, id: '3' };
    const scores = [
      scoreCase(c1, answered(['a', 'success'])),
      scoreCase(c2, answered(['z', 'invalid'], ['b', 'success'])),
      scoreCase(c3, { kind: 'provider_failed', code: 'x', latencyMs: 1 }),
    ];
    const summary = summarize([c1, c2, c3], scores);
    expect(summary).toMatchObject({ total: 3, evaluated: 2, excluded: { provider_failed: 1 }, toolSelectionAccuracy: 0.5, correctSequenceRate: 0.5, invalidToolCallRate: 1 / 3 });
    const a = summary.perTool.find((t) => t.tool === 'a');
    expect(a).toMatchObject({ truePositive: 1, falseNegative: 1, recall: 0.5 });
  });

  it('percentile uses the nearest rank', () => {
    expect(percentile([5, 1, 3, 2, 4], 50)).toBe(3);
    expect(percentile([5, 1, 3, 2, 4], 95)).toBe(5);
    expect(percentile([], 50)).toBeNull();
  });
});

describe('P7-05 dataset v1.1', () => {
  const dataset = JSON.parse(readFileSync(join(__dirname, '..', '..', 'docs', 'evaluation', 'data', 'tool-selection-dataset-v1.1.json'), 'utf8')) as { cases: EvalCase[] };
  const TOOLS = ['get_customer_metrics', 'search_activity_logs', 'predict_churn', 'retrieve_domain_context', 'describe_data_source', 'analyze_metric'];

  it('has 14 categories, unique ids and only real tool names', () => {
    expect(new Set(dataset.cases.map((c) => c.category)).size).toBe(14);
    expect(new Set(dataset.cases.map((c) => c.id)).size).toBe(dataset.cases.length);
    for (const c of dataset.cases) {
      for (const tool of [...c.required, ...c.optional, ...(c.forbidden ?? []), ...(c.forbidSuccess ?? [])]) expect(TOOLS).toContain(tool);
    }
  });

  it('never expects a role to call a tool its role may not use', () => {
    const viewerTools = ['get_customer_metrics', 'retrieve_domain_context', 'describe_data_source', 'analyze_metric'];
    for (const c of dataset.cases.filter((x) => x.role === 'VIEWER')) {
      for (const tool of c.required) expect(viewerTools).toContain(tool);
    }
  });
});
