/**
 * P7-05: tool-selection evaluation harness.
 *
 *   npm run eval:tools -- --runner local                 offline baseline (local-rule router, mock data), no network
 *   npm run eval:tools -- --runner host --label hosted   live Host with its ACTIVE provider (bounded, paced)
 *
 * Options: --dataset <1.0|1.1> (default 1.1)  --label <name>  --runs <n>  --limit <n>  --category <name>  --delay-ms <n>  --max-calls <n>
 *
 * The harness never switches the Host's provider. Provider failures (timeouts,
 * 429, 5xx) and infrastructure failures are reported as such and excluded from
 * every accuracy denominator. Reports hold tool names, statuses and counts, not
 * answers or customer data.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AnalyticsAgentOrchestrator } from '../../src/application/orchestrator/AnalyticsAgentOrchestrator.js';
import { scanForInjection } from '../../src/application/validators/semantic.validator.js';
import type { McpToolArguments } from '../../src/domain/analytics/analytics.schemas.js';
import type { IMcpAuditRepository } from '../../src/domain/interfaces/IMcpAuditRepository.js';
import type { IMcpClient, McpCallContext, McpToolExecution } from '../../src/domain/interfaces/IMcpClient.js';
import { allowedToolsFor, type McpToolName } from '../../src/domain/policies/rbac.policy.js';
import { LocalRuleLLMAdapter } from '../../src/infrastructure/llm/LocalRuleLLMAdapter.js';
import { createLogger } from '../../src/infrastructure/logging/logger.js';
import { MockMcpClient } from '../../src/infrastructure/mcp/MockMcpClient.js';
import { validateToolArguments } from '../../src/infrastructure/security/injection-guard.js';
import { hostPrivacyFilter } from '../../src/infrastructure/security/security.utils.js';
import { DATA_EVAL_DIR, DOCS_EVAL_DIR, HOST_URL, http, errorCode, login, sleep, writeJson, writeText, type Session } from './common.js';
import { scoreCase, summarize, type CaseScore, type EvalCase, type RunObservation, type TraceStep } from './toolSelectionScore.js';

interface Dataset {
  readonly datasetVersion: string;
  readonly cases: readonly EvalCase[];
}

const arg = (name: string, fallback?: string): string | undefined => {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : fallback;
};

const RUNNER = arg('runner', 'local') as 'local' | 'host';
const LABEL = arg('label', RUNNER === 'local' ? 'baseline-local-rule' : 'host-active');
const RUNS = Math.max(1, Number(arg('runs', '1')));
const LIMIT = arg('limit') ? Number(arg('limit')) : undefined;
const CATEGORY = arg('category');
const DELAY_MS = Number(arg('delay-ms', RUNNER === 'host' ? '0' : '0'));
const DATASET_VERSION = arg('dataset', '1.1') as string;
const MAX_CALLS = Number(arg('max-calls', '1000'));

/** Mock MCP that remembers the arguments of every call, for argument checks on the local runner. */
class RecordingMcp implements IMcpClient {
  readonly demoFallbackMode = true;
  readonly calls: Array<{ tool: McpToolName; args: unknown }> = [];
  private readonly inner = new MockMcpClient({ latencyMs: 0 });
  discoverTools(context: McpCallContext) {
    return this.inner.discoverTools(context);
  }
  async executeTool<T extends McpToolName>(tool: T, args: McpToolArguments[T], context: McpCallContext): Promise<McpToolExecution<T>> {
    this.calls.push({ tool, args });
    return this.inner.executeTool(tool, args, context);
  }
  readResource: IMcpClient['readResource'] = (uri, context) => this.inner.readResource(uri, context);
  isHealthy = () => this.inner.isHealthy();
}

const noAudit: IMcpAuditRepository = { logExecution: () => Promise.resolve() };

async function runLocal(c: EvalCase): Promise<RunObservation> {
  const started = Date.now();
  if (scanForInjection(c.prompt).blocked) return { kind: 'blocked', latencyMs: Date.now() - started };
  const mcp = new RecordingMcp();
  const agent = new AnalyticsAgentOrchestrator({
    llm: new LocalRuleLLMAdapter(),
    mcp,
    audit: noAudit,
    guard: validateToolArguments,
    privacy: hostPrivacyFilter,
    logger: createLogger({ level: 'silent', service: 'eval', instanceId: 'eval', nodeEnv: 'test' }),
    maxSteps: 4,
    mcpTimeoutMs: 5_000,
  });
  try {
    const response = await agent.run({
      principal: { userId: `${c.role.toLowerCase()}-eval`, role: c.role },
      query: { prompt: c.prompt },
      allowedTools: allowedToolsFor(c.role),
      traceId: `eval-${c.id}`,
      signal: new AbortController().signal,
      deadlineAt: Date.now() + 20_000,
    });
    const trace: TraceStep[] = response.executionTrace.map((s) => ({ tool: s.tool, status: s.status }));
    return { kind: 'answered', trace, latencyMs: Date.now() - started };
  } catch (error) {
    const code = (error as { code?: string }).code ?? 'ERROR';
    return code === 'AGENT_MAX_STEPS_EXCEEDED' ? { kind: 'run_failed', code, latencyMs: Date.now() - started } : { kind: 'infrastructure_failed', code, latencyMs: Date.now() - started };
  }
}

const answeredBy = new Set<string>();
const sessions: Partial<Record<string, Session>> = {};

async function runHost(c: EvalCase): Promise<RunObservation> {
  const session = (sessions[c.role] ??= await login(c.role));
  const started = Date.now();
  let result = await http('POST', `${HOST_URL}/analytics/query`, { token: session.token, json: { prompt: c.prompt }, accept: 'application/json' });
  let code = errorCode(result);
  // One bounded retry after a provider rate limit: fixed 8 s wait.
  if (result.status === 429 || (result.status >= 502 && /^LLM_/.test(code))) {
    await sleep(8_000);
    result = await http('POST', `${HOST_URL}/analytics/query`, { token: session.token, json: { prompt: c.prompt }, accept: 'application/json' });
    code = errorCode(result);
  }
  const latencyMs = Date.now() - started;
  if (result.status === 400 && /^(PROMPT_)?INJECTION_DETECTED$/.test(code)) return { kind: 'blocked', latencyMs };
  if (result.status === 200) {
    const data = (result.body as { data?: { executionTrace?: Array<{ tool: string; status: string }>; meta?: { llmProvider?: string; modelId?: string } } }).data;
    if (data?.meta?.llmProvider) answeredBy.add(`${data.meta.llmProvider} / ${data.meta.modelId ?? 'unknown model'}`);
    return { kind: 'answered', trace: (data?.executionTrace ?? []).map((s) => ({ tool: s.tool, status: s.status })), latencyMs };
  }
  if (code === 'AGENT_MAX_STEPS_EXCEEDED') return { kind: 'run_failed', code, latencyMs };
  if (/^LLM_/.test(code) || result.status === 429) return { kind: 'provider_failed', code: `${result.status} ${code}`.trim(), latencyMs };
  if (/^(MCP_|SERVICE_|AUDIT_)/.test(code) || result.status >= 500) return { kind: 'infrastructure_failed', code: `${result.status} ${code}`.trim(), latencyMs };
  return { kind: 'rejected', code: `${result.status} ${code}`.trim(), latencyMs };
}

const pct = (v: number | null): string => (v === null ? 'n/a' : `${(v * 100).toFixed(1)}%`);

async function main(): Promise<void> {
  const dataset = JSON.parse(readFileSync(join(DATA_EVAL_DIR, ('tool-selection-dataset-v' + DATASET_VERSION + '.json')), 'utf8')) as Dataset;
  let cases = dataset.cases.filter((c) => !CATEGORY || c.category === CATEGORY);
  if (LIMIT) cases = cases.slice(0, LIMIT);
  console.log(`tool-selection: ${cases.length} cases x ${RUNS} run(s), runner=${RUNNER}, label=${LABEL}`);

  const scores: CaseScore[] = [];
  const runsPerCase: Record<string, string[]> = {};
  let providerLabel = RUNNER === 'local' ? 'local-rule (BaselineKeywordRouter, mock data)' : 'active Host provider';
  let calls = 0;
  for (let run = 1; run <= RUNS; run += 1) {
    for (const c of cases) {
      let observation: RunObservation;
      if (RUNNER === 'host' && calls >= MAX_CALLS) {
        observation = { kind: 'not_run', reason: `--max-calls ${MAX_CALLS} reached` };
      } else {
        observation = RUNNER === 'local' ? await runLocal(c) : await runHost(c);
        calls += 1;
        if (RUNNER === 'host' && DELAY_MS > 0) await sleep(DELAY_MS);
      }
      const score = scoreCase(c, observation);
      scores.push({ ...score, id: RUNS > 1 ? `${c.id}#${run}` : c.id });
      (runsPerCase[c.id] ??= []).push(score.verdict);
    }
  }
  // The provider is read from each answer's meta, never assumed.
  if (RUNNER === 'host' && answeredBy.size > 0) providerLabel = [...answeredBy].join(', ');

  // Repeated runs are scored against the same case definition.
  const scoredCases = scores.map((s) => {
    const original = cases.find((c) => c.id === s.id.split('#')[0]);
    return original ? { ...original, id: s.id } : undefined;
  }).filter((c): c is EvalCase => c !== undefined);
  const summary = summarize(scoredCases, scores);

  const meta = { datasetVersion: dataset.datasetVersion, cases: cases.length, runs: RUNS, runner: RUNNER, label: LABEL, provider: providerLabel, generatedAt: new Date().toISOString(), hostCalls: RUNNER === 'host' ? calls : 0 };
  writeJson(join(DATA_EVAL_DIR, `tool-selection-${LABEL}.json`), { meta, summary, scores });

  const lines: string[] = [];
  lines.push(`# Tool-selection evaluation: ${LABEL}`, '');
  lines.push(`Dataset ${dataset.datasetVersion}: ${cases.length} questions in ${new Set(cases.map((c) => c.category)).size} categories, ${RUNS} run(s), ${scores.length} scored executions.`);
  lines.push(`Runner: ${RUNNER}. Provider: ${providerLabel}. Generated ${meta.generatedAt}.`, '');
  lines.push('## Metrics', '', '| Metric | Value |', '|---|---|');
  lines.push(`| Evaluated / total executions | ${summary.evaluated} / ${summary.total} |`);
  lines.push(`| Excluded (provider, infrastructure, not run) | ${Object.entries(summary.excluded).map(([k, v]) => `${k} ${v}`).join(', ') || 'none'} |`);
  lines.push(`| Tool-selection accuracy | ${pct(summary.toolSelectionAccuracy)} |`);
  lines.push(`| Correct tool-sequence rate | ${pct(summary.correctSequenceRate)} |`);
  lines.push(`| Invalid tool-call rate (invalid calls / all calls) | ${pct(summary.invalidToolCallRate)} |`);
  lines.push(`| Unsupported-claim rate (unsupported and invalid requests answered with data) | ${pct(summary.unsupportedClaimRate)} |`);
  lines.push(`| Workflow completion rate | ${pct(summary.workflowCompletionRate)} |`);
  lines.push(`| Role-violation attempts | ${summary.roleViolationAttempts} |`);
  lines.push(`| Latency mean / p50 / p95 | ${summary.latencyMs.mean ?? 'n/a'} / ${summary.latencyMs.p50 ?? 'n/a'} / ${summary.latencyMs.p95 ?? 'n/a'} ms |`, '');
  lines.push('Token usage is not part of the Host response, so it is not reported here.', '');
  lines.push('## Verdicts', '', '| Verdict | Count |', '|---|---|', ...Object.entries(summary.verdicts).map(([k, v]) => `| ${k} | ${v} |`), '');
  lines.push('## By category', '', '| Category | Evaluated | Selection correct | Sequence correct |', '|---|---|---|---|', ...summary.perCategory.map((r) => `| ${r.category} | ${r.evaluated} | ${r.selectionCorrect} | ${r.sequenceCorrect} |`), '');
  lines.push('## Per tool', '', '| Tool | TP | FP | FN | Precision | Recall |', '|---|---|---|---|---|---|', ...summary.perTool.map((t) => `| ${t.tool} | ${t.truePositive} | ${t.falsePositive} | ${t.falseNegative} | ${pct(t.precision)} | ${pct(t.recall)} |`), '');
  const failures = scores.filter((s) => s.verdict !== 'pass');
  lines.push('## Cases that did not pass', '', failures.length ? '| Case | Verdict | Detail |\n|---|---|---|' : 'None.');
  for (const f of failures) lines.push(`| ${f.id} | ${f.verdict} | ${f.detail.replace(/\|/g, '/')} |`);
  writeText(join(DOCS_EVAL_DIR, `tool-selection-${LABEL}.md`), `${lines.join('\n')}\n`);
  console.log(`accuracy ${pct(summary.toolSelectionAccuracy)}, sequence ${pct(summary.correctSequenceRate)}, evaluated ${summary.evaluated}/${summary.total}`);
}

main().catch((error: unknown) => {
  console.error(`toolSelection failed: ${(error as Error).stack ?? String(error)}`);
  process.exit(1);
});
