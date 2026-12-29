/**
 * P7-04: deterministic fault matrix for the agent loop (LLM, MCP, database-backed
 * tool, invalid parameters, empty results, step limit, recovery, audit outage).
 *
 * No network and no real clocks beyond short fake delays. Each row names the
 * fault, the expected visible outcome (run fails with a code, or the model is
 * told and the run recovers) and what is traced and audited.
 */
import { AnalyticsAgentOrchestrator, type AnalyticsAgentDependencies } from '../src/application/orchestrator/AnalyticsAgentOrchestrator.js';
import type { AgentRunRequest } from '../src/application/ports/agent.port.js';
import { AnalyticsQueryService } from '../src/application/services/analyticsQuery.service.js';
import type { McpToolArguments } from '../src/domain/analytics/analytics.schemas.js';
import {
  AgentMaxStepsExceededError,
  AuditUnavailableError,
  InvalidToolResultError,
  LlmNotAvailableError,
  LlmTimeoutError,
  LlmUpstreamError,
  McpTimeoutError,
  McpToolExecutionError,
  McpUpstreamUnavailableError,
} from '../src/domain/errors/AppError.js';
import type { ILLMService, LlmStepRequest, LlmStepResult } from '../src/domain/interfaces/ILLMService.js';
import type { IMcpClient, McpCallContext, McpToolExecution } from '../src/domain/interfaces/IMcpClient.js';
import { allowedToolsFor, type McpToolName, type Role } from '../src/domain/policies/rbac.policy.js';
import { MockMcpClient } from '../src/infrastructure/mcp/MockMcpClient.js';
import { validateToolArguments } from '../src/infrastructure/security/injection-guard.js';
import { hostPrivacyFilter } from '../src/infrastructure/security/security.utils.js';
import { InMemoryAuditRepository, InMemoryQuerySessionRepository } from './fakes/inMemoryAgentStores.js';
import { silentLogger } from './helpers.js';

const ZERO = { promptTokens: 0, completionTokens: 0 };

/** MCP double over the real mock data. `fault` decides, per call, whether to fail or to change the result. */
class FaultyMcp implements IMcpClient {
  readonly demoFallbackMode = true;
  readonly executed: McpToolName[] = [];
  healthy = true;
  private readonly inner = new MockMcpClient({ latencyMs: 0 });
  constructor(private readonly fault: (tool: McpToolName, attempt: number) => Promise<unknown> | undefined = () => undefined) {}
  discoverTools(context: McpCallContext) {
    return this.inner.discoverTools(context);
  }
  async executeTool<T extends McpToolName>(tool: T, args: McpToolArguments[T], context: McpCallContext): Promise<McpToolExecution<T>> {
    this.executed.push(tool);
    const replaced = await this.fault(tool, this.executed.filter((t) => t === tool).length);
    const execution = await this.inner.executeTool(tool, args, context);
    return replaced === undefined ? execution : { ...execution, result: replaced as McpToolExecution<T>['result'] };
  }
  readResource: IMcpClient['readResource'] = (uri, context) => this.inner.readResource(uri, context);
  isHealthy = () => Promise.resolve(this.healthy);
}

/** Audit store that is down: every write fails. */
class DownAudit extends InMemoryAuditRepository {
  override async logExecution(): Promise<void> {
    throw new Error('audit store down');
  }
}

const toolStep = (name: string, args: Record<string, unknown>): LlmStepResult => ({ type: 'tool_calls', calls: [{ id: `c-${name}`, name, arguments: args }] });

/** Model double: one scripted result per call number (the last one repeats). */
const scripted = (steps: Array<LlmStepResult | Error>): ILLMService & { requests: LlmStepRequest[] } => {
  const llm = {
    provider: 'openai' as const,
    model: 'scripted-fault',
    requests: [] as LlmStepRequest[],
    async nextStep(request: LlmStepRequest) {
      llm.requests.push({ ...request, messages: [...request.messages] });
      const step = steps[Math.min(llm.requests.length - 1, steps.length - 1)] as LlmStepResult | Error;
      if (step instanceof Error) throw step;
      return { result: step, usage: ZERO };
    },
  };
  return llm;
};

const makeAgent = (overrides: Partial<AnalyticsAgentDependencies> & Pick<AnalyticsAgentDependencies, 'llm' | 'mcp'>, audit: InMemoryAuditRepository = new InMemoryAuditRepository()) => {
  const agent = new AnalyticsAgentOrchestrator({
    audit,
    guard: validateToolArguments,
    privacy: hostPrivacyFilter,
    logger: silentLogger(),
    maxSteps: 4,
    mcpTimeoutMs: 5_000,
    ...overrides,
  });
  return { agent, audit };
};

const request = (role: Role, prompt: string): AgentRunRequest => ({
  principal: { userId: `${role.toLowerCase()}-1`, role },
  query: { prompt },
  allowedTools: allowedToolsFor(role),
  traceId: 'trace-fault',
  signal: new AbortController().signal,
  deadlineAt: Date.now() + 10_000,
});

const FINAL: LlmStepResult = { type: 'final', summary: 'Done.' };
const ANALYST: Role = 'DATA_ANALYST';

describe('P7-04 MCP tool faults that the model is told about (the run recovers)', () => {
  it.each([
    ['tool execution failed (database error behind the tool)', () => new McpToolExecutionError('analyze_metric', { reason: 'db_error' }), 'error', 'MCP_TOOL_EXECUTION_FAILED'],
    ['tool timed out', () => new McpTimeoutError('mcp.analyze_metric', 5_000), 'timeout', 'MCP_UPSTREAM_TIMEOUT'],
    ['tool result outside the contract', () => new InvalidToolResultError('analyze_metric'), 'error', 'INVALID_TOOL_RESULT'],
  ])('%s -> traced and audited, model sees the error, run completes', async (_label, make, status, code) => {
    const mcp = new FaultyMcp((tool) => (tool === 'analyze_metric' ? Promise.reject(make()) : undefined));
    const llm = scripted([toolStep('analyze_metric', { metric: 'customer_count' }), FINAL]);
    const { agent, audit } = makeAgent({ llm, mcp });
    const response = await agent.run(request(ANALYST, 'how many customers'));
    expect(response.executionTrace.map((s) => [s.tool, s.status])).toEqual([['analyze_metric', status]]);
    expect(audit.rows.map((r) => r.status)).toEqual([status]);
    const toolMessage = llm.requests[1]?.messages.find((m) => m.role === 'tool');
    expect(String(toolMessage?.content)).toContain(code);
    expect(String(toolMessage?.content)).not.toMatch(/db_error|stack|postgres/i);
  });

  it('a failed call followed by a successful retry: both traced, final answer produced (recovery)', async () => {
    const mcp = new FaultyMcp((tool, attempt) => (tool === 'analyze_metric' && attempt === 1 ? Promise.reject(new McpToolExecutionError('analyze_metric')) : undefined));
    const llm = scripted([toolStep('analyze_metric', { metric: 'customer_count' }), toolStep('analyze_metric', { metric: 'customer_count' }), FINAL]);
    const { agent } = makeAgent({ llm, mcp });
    const response = await agent.run(request(ANALYST, 'how many customers'));
    expect(response.executionTrace.map((s) => s.status)).toEqual(['error', 'success']);
    expect(mcp.executed).toEqual(['analyze_metric', 'analyze_metric']);
  });
});

describe('P7-04 faults that end the run with an error code', () => {
  it('MCP server unavailable mid-call -> MCP_UNAVAILABLE, nothing hidden as an answer', async () => {
    const mcp = new FaultyMcp(() => Promise.reject(new McpUpstreamUnavailableError()));
    const { agent, audit } = makeAgent({ llm: scripted([toolStep('analyze_metric', { metric: 'customer_count' }), FINAL]), mcp });
    await expect(agent.run(request(ANALYST, 'count'))).rejects.toMatchObject({ code: 'MCP_UNAVAILABLE', statusCode: 503 });
    expect(audit.rows.map((r) => r.status)).toEqual(['error']);
  });

  it('a non-operational bug inside the MCP client is not reported to the model as a tool error', async () => {
    const mcp = new FaultyMcp(() => Promise.reject(new TypeError('boom')));
    const { agent } = makeAgent({ llm: scripted([toolStep('analyze_metric', { metric: 'customer_count' }), FINAL]), mcp });
    await expect(agent.run(request(ANALYST, 'count'))).rejects.toBeInstanceOf(TypeError);
  });

  it.each([
    ['LLM timeout', () => new LlmTimeoutError('openai', 30_000), 'LLM_UPSTREAM_TIMEOUT', 504],
    ['LLM provider error (HTTP 500)', () => new LlmUpstreamError('openai', { reason: 'http_error', status: 500 }), 'LLM_UPSTREAM_ERROR', 502],
    ['LLM rate limited (HTTP 429)', () => new LlmUpstreamError('openai', { reason: 'http_error', status: 429, retryAfterMs: 1_000 }), 'LLM_UPSTREAM_ERROR', 502],
    ['LLM returned invalid JSON', () => new LlmUpstreamError('openai', { reason: 'invalid_json' }), 'LLM_UPSTREAM_ERROR', 502],
    ['LLM returned an empty completion', () => new LlmUpstreamError('openai', { reason: 'empty_completion' }), 'LLM_UPSTREAM_ERROR', 502],
    ['LLM not configured', () => new LlmNotAvailableError('config_missing'), 'LLM_NOT_AVAILABLE', 503],
  ])('%s -> %s (%i) with no tool executed', async (_label, make, code, status) => {
    const mcp = new FaultyMcp();
    const { agent } = makeAgent({ llm: scripted([make()]), mcp });
    await expect(agent.run(request(ANALYST, 'count'))).rejects.toMatchObject({ code, statusCode: status });
    expect(mcp.executed).toEqual([]);
  });

  it('LLM fails after one successful tool call: the error code is returned, the executed call stays audited', async () => {
    const mcp = new FaultyMcp();
    const { agent, audit } = makeAgent({ llm: scripted([toolStep('analyze_metric', { metric: 'customer_count' }), new LlmTimeoutError('openai', 30_000)]), mcp });
    await expect(agent.run(request(ANALYST, 'count'))).rejects.toMatchObject({ code: 'LLM_UPSTREAM_TIMEOUT' });
    expect(audit.rows.map((r) => r.status)).toEqual(['success']);
  });

  it('the model never reaches a final answer -> AGENT_MAX_STEPS_EXCEEDED after exactly maxSteps model calls', async () => {
    const llm = scripted([toolStep('retrieve_domain_context', { query: 'churn' })]);
    const { agent } = makeAgent({ llm, mcp: new FaultyMcp(), maxSteps: 3 });
    await expect(agent.run(request(ANALYST, 'loop'))).rejects.toBeInstanceOf(AgentMaxStepsExceededError);
    expect(llm.requests).toHaveLength(3);
  });

  it('AUDIT_STRICT with an audit outage: the run ends before the result reaches the model', async () => {
    const mcp = new FaultyMcp();
    const llm = scripted([toolStep('analyze_metric', { metric: 'customer_count' }), FINAL]);
    const { agent } = makeAgent({ llm, mcp, auditStrict: true }, new DownAudit());
    await expect(agent.run(request(ANALYST, 'count'))).rejects.toBeInstanceOf(AuditUnavailableError);
    expect(llm.requests).toHaveLength(1);
  });

  it('without AUDIT_STRICT an audit outage does not stop the run', async () => {
    const llm = scripted([toolStep('analyze_metric', { metric: 'customer_count' }), FINAL]);
    const { agent } = makeAgent({ llm, mcp: new FaultyMcp(), auditStrict: false }, new DownAudit());
    const response = await agent.run(request(ANALYST, 'count'));
    expect(response.executionTrace.map((s) => s.status)).toEqual(['success']);
  });

  it('assertReady reports an unhealthy MCP server as 503 before any model call', async () => {
    const mcp = new FaultyMcp();
    mcp.healthy = false;
    const llm = scripted([FINAL]);
    const { agent } = makeAgent({ llm, mcp });
    await expect(agent.assertReady?.(new AbortController().signal)).rejects.toMatchObject({ code: 'MCP_UNAVAILABLE', statusCode: 503 });
    expect(llm.requests).toHaveLength(0);
  });
});

describe('P7-04 invalid parameters and empty results', () => {
  it.each([
    ['limit above the maximum', 'get_customer_metrics', { limit: 500 }],
    ['unknown metric', 'analyze_metric', { metric: 'revenue; DROP TABLE x' }],
    ['empty customer list', 'predict_churn', { customer_ids: [] }],
    ['missing required argument', 'search_activity_logs', {}],
  ])('%s -> rejected before MCP, traced invalid, model told, run recovers', async (_label, name, args) => {
    const mcp = new FaultyMcp();
    const llm = scripted([toolStep(name, args), FINAL]);
    const { agent, audit } = makeAgent({ llm, mcp });
    const response = await agent.run(request(ANALYST, 'bad parameters'));
    expect(mcp.executed).toEqual([]);
    expect(response.executionTrace.map((s) => s.status)).toEqual(['invalid']);
    expect(audit.rows.map((r) => r.status)).toEqual(['invalid']);
    expect(String(llm.requests[1]?.messages.find((m) => m.role === 'tool')?.content)).toMatch(/INVALID_TOOL_ARGUMENTS|INJECTION_DETECTED/);
  });

  it('an empty customer list is a successful result, not an error, and the run completes', async () => {
    const empty = { filters: {}, date_range: null, limit: 3, summary: { customers: 0, total_monthly_spend: 0, avg_monthly_spend: 0, avg_usage_score: 0, by_status: {} }, customers: [] };
    const mcp = new FaultyMcp((tool) => (tool === 'get_customer_metrics' ? Promise.resolve(empty) : undefined));
    const { agent } = makeAgent({ llm: scripted([toolStep('get_customer_metrics', { limit: 3 }), FINAL]), mcp });
    const response = await agent.run(request(ANALYST, 'list customers'));
    expect(response.executionTrace.map((s) => s.status)).toEqual(['success']);
  });
});

describe('P7-04 session status for failed runs (AnalyticsQueryService)', () => {
  it.each([
    ['LLM timeout', new LlmTimeoutError('openai', 30_000), 'LLM_UPSTREAM_TIMEOUT'],
    ['MCP unavailable', new McpUpstreamUnavailableError(), 'MCP_UNAVAILABLE'],
    ['max steps', new AgentMaxStepsExceededError(4), 'AGENT_MAX_STEPS_EXCEEDED'],
  ])('%s is stored as failed with its code', async (_label, thrown, code) => {
    const sessions = new InMemoryQuerySessionRepository();
    const svc = new AnalyticsQueryService({
      limits: { maxPromptTokens: 1_000, agentTimeoutMs: 10_000 },
      agent: { run: () => Promise.reject(thrown) },
      sessions,
      logger: silentLogger(),
    });
    await expect(svc.execute({ userId: 'analyst-1', role: ANALYST }, { prompt: 'q' }, { traceId: 't', signal: new AbortController().signal })).rejects.toBe(thrown);
    expect(sessions.all()[0]).toMatchObject({ status: 'failed', errorCode: code });
  });
});
