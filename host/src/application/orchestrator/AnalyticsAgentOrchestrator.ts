/**
 * The agent loop (AnalyticsAgent implementation).
 *
 *   discover tools (filtered to the caller's allowed set)
 *   repeat up to maxSteps:
 *     LLM step -> final summary   => compose the canonical response and return
 *              -> tool calls      => for each call, in order:
 *                   unknown tool            -> 'invalid' (never executed)
 *                   not allowed for role    -> 'denied'  (never executed)
 *                   arguments fail guard    -> 'invalid' (never executed)
 *                   execute on MCP          -> 'success' | 'timeout' | 'error'
 *                 every outcome is traced, audited and returned to the model
 *                 inside a <tool_data_*> envelope
 *   no final answer after maxSteps => AgentMaxStepsExceededError
 *
 * One overall deadline (request.deadlineAt) bounds everything: LLM calls get
 * it as deadlineAt, MCP calls get min(MCP_TIMEOUT_MS, time left). Abort
 * (client disconnect, shutdown, deadline) stops the loop before the next call.
 */
import type { AgentEvent } from '../../domain/analytics/agentEvents.js';
import type { ExecutionTraceStep, McpToolResults, TraceStatus } from '../../domain/analytics/analytics.schemas.js';
import { composeAnalyticsResponse } from '../../domain/analytics/composeResponse.js';
import type { ToolOutputRecord } from '../../domain/analytics/deterministicVisuals.js';
import { collectNumericValues } from '../../domain/analytics/numberVerification.js';
import { createToolDataTag, wrapToolData } from '../../domain/analytics/toolDataEnvelope.js';
import {
  AgentDeadlineExceededError,
  AgentMaxStepsExceededError,
  AuditUnavailableError,
  LlmNotAvailableError,
  LlmTimeoutError,
  McpTimeoutError,
  McpToolExecutionError,
  McpUpstreamUnavailableError,
  isAppError,
} from '../../domain/errors/AppError.js';
import { metaModelId, type LlmProviderName } from '../../domain/analytics/llmProviders.js';
import type { ILLMService, LlmMessage, LlmToolCall } from '../../domain/interfaces/ILLMService.js';
import type { IMcpAuditRepository } from '../../domain/interfaces/IMcpAuditRepository.js';
import type { IMcpClient, McpToolDescriptor, McpToolExecution } from '../../domain/interfaces/IMcpClient.js';
import { canRoleExecuteTool, isMcpToolName, type McpToolName } from '../../domain/policies/rbac.policy.js';
import type { AgentRunRequest, AgentRunResult, AnalyticsAgent } from '../ports/agent.port.js';
import type { PrivacyFilter, ProtectedQuestion, ToolArgumentGuard } from '../ports/agentSafety.port.js';
import type { LoggerPort } from '../ports/logger.port.js';
import { buildSystemPrompt, buildUserMessage } from './systemPrompt.js';

/** The LLM one run uses from start to end (AI_PROVIDER_MANAGEMENT.md section 6). */
export interface RunLlm {
  readonly provider: LlmProviderName;
  readonly service: ILLMService;
}

export interface AnalyticsAgentDependencies {
  /** A fixed LLM (tests, scripts). Either this or resolveLlm. */
  readonly llm?: ILLMService;
  /**
   * The active-provider snapshot for a new run (ActiveLlmResolver.current).
   * Called once per run, when it starts; throws LLM_NOT_AVAILABLE when the
   * active provider cannot be loaded.
   */
  readonly resolveLlm?: () => Promise<RunLlm>;
  /**
   * The offline local-rule engine, used for a run on an external source whose
   * ADMIN has not allowed AI processing while a hosted provider is active.
   */
  readonly localLlm?: ILLMService;
  readonly mcp: IMcpClient;
  readonly audit: IMcpAuditRepository;
  readonly guard: ToolArgumentGuard;
  readonly privacy: PrivacyFilter;
  readonly logger: LoggerPort;
  /** MAX_AGENT_STEPS. */
  readonly maxSteps: number;
  /** MCP_TIMEOUT_MS: per-call cap, further limited by the overall deadline. */
  readonly mcpTimeoutMs: number;
  /** AUDIT_STRICT: a failed audit write fails the run (true) or is only logged (false, default). */
  readonly auditStrict?: boolean;
  /** Calls executed per LLM step; extra calls are rejected as 'invalid'. Default 4. */
  readonly maxToolCallsPerStep?: number;
  /** Injected in tests. */
  readonly now?: () => number;
  readonly createTag?: () => string;
}

/** Tool-agnostic payload returned to the model when a call does not run or fails. */
interface ToolErrorPayload {
  readonly error: { readonly code: string; readonly message: string; readonly details?: unknown };
}

const DEFAULT_MAX_CALLS_PER_STEP = 4;

/** Model-supplied tool names are untrusted: keep them short and printable for traces and audit. */
/** Wall-clock slack when deciding whether a deadline-capped LLM timeout was the overall deadline. */
export const DEADLINE_CLOCK_TOLERANCE_MS = 5;

const traceToolName = (name: string): string => name.replace(/[^\w.-]/g, '_').slice(0, 64) || 'unknown';

/** PII-free one-line description of a successful result (never the arguments). */
function describeResult(tool: McpToolName, result: unknown): string {
  switch (tool) {
    case 'get_customer_metrics':
      return `${(result as McpToolResults['get_customer_metrics']).customers.length} customers returned`;
    case 'search_activity_logs':
      return `${(result as McpToolResults['search_activity_logs']).returned} events returned`;
    case 'predict_churn': {
      const { predictions, not_found: notFound } = result as McpToolResults['predict_churn'];
      return `${predictions.length} customers scored, ${notFound.length} not found`;
    }
    case 'retrieve_domain_context':
      return `${(result as McpToolResults['retrieve_domain_context']).matches.length} definitions matched`;
    case 'describe_data_source': {
      const { capabilities } = result as McpToolResults['describe_data_source'];
      return `${capabilities.filter((c) => c.available).length} of ${capabilities.length} capabilities available`;
    }
    case 'analyze_metric': {
      const metric = result as McpToolResults['analyze_metric'];
      return metric.available ? `${metric.metric}: ${metric.rows.length} groups` : `${metric.metric}: unavailable (${metric.unavailable_reason ?? 'unknown'})`;
    }
  }
}

export class AnalyticsAgentOrchestrator implements AnalyticsAgent {
  constructor(private readonly deps: AnalyticsAgentDependencies) {
    if (!Number.isInteger(deps.maxSteps) || deps.maxSteps < 1) throw new RangeError('maxSteps must be a positive integer');
    if (!deps.llm && !deps.resolveLlm) throw new TypeError('AnalyticsAgentOrchestrator needs llm or resolveLlm');
  }

  async run(request: AgentRunRequest): Promise<AgentRunResult> {
    // The snapshot is taken once, here: a provider switch never changes a running question.
    const llm = await this.snapshot(request);
    return new AgentRun(this.deps, llm, request).execute();
  }

  /**
   * Called before the response starts: an active provider that cannot be
   * loaded is a clean 503 LLM_NOT_AVAILABLE and an unhealthy MCP server a
   * clean 503 MCP_UNAVAILABLE (JSON), never a silent switch.
   */
  async assertReady(signal: AbortSignal): Promise<void> {
    if (this.deps.resolveLlm) await this.deps.resolveLlm();
    if (!(await this.deps.mcp.isHealthy(signal))) {
      throw new McpUpstreamUnavailableError(undefined, { reason: 'health_check_failed' });
    }
  }

  private async snapshot(request: AgentRunRequest): Promise<RunLlm> {
    // EDS section 6: without the ADMIN's AI-processing permission no value of an
    // external source is sent to a hosted model; the run uses local-rule instead.
    if (request.dataSource && !request.dataSource.allowAiProcessing) {
      const active = this.deps.resolveLlm ? await this.deps.resolveLlm().catch(() => undefined) : undefined;
      const fixed = this.deps.llm;
      const current = active ?? (fixed ? { provider: fixed.provider, service: fixed } : undefined);
      if (current?.provider === 'local-rule') return current;
      if (!this.deps.localLlm) throw new LlmNotAvailableError('config_missing');
      return { provider: 'local-rule', service: this.deps.localLlm };
    }
    if (this.deps.resolveLlm) return this.deps.resolveLlm();
    const llm = this.deps.llm as ILLMService;
    return { provider: llm.provider, service: llm };
  }
}

/** State of one run; never shared between requests. */
class AgentRun {
  private readonly now: () => number;
  private readonly startedAt: number;
  private readonly allowed: ReadonlySet<McpToolName>;
  private readonly messages: LlmMessage[] = [];
  private readonly outputs: ToolOutputRecord[] = [];
  private readonly trace: ExecutionTraceStep[] = [];
  private demoDataSeen = false;
  /** The model the provider reported for the latest step (meta.modelId). */
  private reportedModel: string | undefined;
  private question: ProtectedQuestion = { text: '', placeholders: 0, restore: (value) => value };

  constructor(
    private readonly deps: AnalyticsAgentDependencies,
    private readonly llm: RunLlm,
    private readonly request: AgentRunRequest,
  ) {
    this.now = deps.now ?? Date.now;
    this.startedAt = this.now();
    this.allowed = new Set(request.allowedTools);
  }

  async execute(): Promise<AgentRunResult> {
    const { deps, request } = this;
    this.emit({ type: 'progress', data: { stage: 'started' } });

    const discovered = await this.callMcp('mcp.discover_tools', (signal, timeoutMs) =>
      deps.mcp.discoverTools({ traceId: request.traceId, signal, timeoutMs, ...this.callIdentity() }),
    );
    // The model only ever sees the tools this caller may use.
    const tools: McpToolDescriptor[] = discovered.filter((tool) => this.allowed.has(tool.name));
    this.emit({ type: 'progress', data: { stage: 'tools_discovered', tools: tools.map((tool) => tool.name) } });

    const tag = (deps.createTag ?? createToolDataTag)();
    // R9: the LLM sees placeholders for emails/phones and nothing of cards, SSNs or credentials.
    this.question = deps.privacy.protectQuestion(request.query.prompt);
    const maskedQuestion = this.question.text;
    this.messages.push(
      { role: 'system', content: buildSystemPrompt({ toolDataTag: tag, maxSteps: deps.maxSteps }) },
      { role: 'user', content: buildUserMessage(maskedQuestion, request.query) },
    );

    for (let step = 1; step <= deps.maxSteps; step += 1) {
      this.ensureActive();
      this.emit({ type: 'progress', data: { stage: 'thinking', step } });
      const { result } = await this.callLlm(tools);

      if (result.type === 'final') {
        this.emit({ type: 'progress', data: { stage: 'answering', step } });
        // The answer goes back to the same user, so their own identifiers are restored in it.
        return this.compose(this.question.restore(result.summary), maskedQuestion);
      }

      this.messages.push({ role: 'assistant', content: '', toolCalls: result.calls });
      const limit = deps.maxToolCallsPerStep ?? DEFAULT_MAX_CALLS_PER_STEP;
      for (const [index, call] of result.calls.entries()) {
        this.ensureActive();
        const payload =
          index < limit
            ? await this.handleCall(step, call)
            : await this.reject(step, call, 'invalid', 'TOO_MANY_TOOL_CALLS', `At most ${limit} tool calls per step`);
        this.messages.push({ role: 'tool', toolCallId: call.id, content: wrapToolData(tag, traceToolName(call.name), payload) });
      }
    }
    throw new AgentMaxStepsExceededError(deps.maxSteps, {
      trace: this.trace.map((entry) => `${entry.step}:${entry.tool}:${entry.status}`),
    });
  }

  // -------------------------------------------------------------------------
  // One tool call
  // -------------------------------------------------------------------------

  private async handleCall(step: number, call: LlmToolCall): Promise<unknown> {
    const { name } = call;
    if (!isMcpToolName(name)) {
      return this.reject(step, call, 'invalid', 'UNKNOWN_TOOL', 'This tool does not exist');
    }
    // RBAC is re-checked here for every call, whatever the model saw or was told.
    if (!this.allowed.has(name) || !canRoleExecuteTool(this.request.principal.role, name)) {
      return this.reject(step, call, 'denied', 'FORBIDDEN_ROLE', 'This tool is not available for this user');
    }

    let args: unknown;
    try {
      // Controlled path: placeholders such as [EMAIL_1] become the real values here,
      // then the guard validates exactly what is sent to the MCP server.
      args = this.deps.guard(name, this.question.restore(call.arguments));
    } catch (error) {
      if (!isAppError(error)) throw error;
      return this.reject(step, call, 'invalid', error.code, error.message, error.details);
    }

    const started = this.now();
    let execution: McpToolExecution<McpToolName>;
    const run = () =>
      this.callMcp(`mcp.${name}`, (signal, timeoutMs) =>
        this.deps.mcp.executeTool(name, args as never, {
          traceId: this.request.traceId,
          signal,
          timeoutMs,
          ...this.callIdentity(),
        }),
      );
    try {
      try {
        execution = await run();
      } catch (error) {
        // MCP 1.3.0: Python does not hold this source version (e.g. after a
        // restart). Push the sealed source again and retry exactly once.
        const source = this.request.dataSource;
        if (!source || !(error instanceof McpToolExecutionError) || error.meta?.['reason'] !== 'source_not_loaded') throw error;
        this.ensureActive();
        await source.reload(this.request.signal);
        execution = await run();
      }
    } catch (error) {
      // Abort and deadline end the whole run; anything else is reported to the model.
      this.ensureActive();
      const timedOut = error instanceof McpTimeoutError;
      const code = isAppError(error) ? error.code : 'INTERNAL_SERVER_ERROR';
      await this.record(step, call, timedOut ? 'timeout' : 'error', this.now() - started, timedOut ? 'Timed out' : `Failed: ${code}`, args, code);
      // Bugs, and an MCP server that is down (or rejects the Host token), end the run.
      // Tool-level failures (timeout, tool error, INVALID_TOOL_RESULT) go back to the model without data.
      if (!isAppError(error) || !error.isOperational || error instanceof McpUpstreamUnavailableError) throw error;
      return { error: { code, message: timedOut ? 'The tool did not answer in time' : error.message } } satisfies ToolErrorPayload;
    }
    // Audit before the result is used: with AUDIT_STRICT a failed write ends the run here,
    // so an unaudited result never reaches the model or the user.
    await this.record(step, call, 'success', this.now() - started, describeResult(name, execution.result), args);
    this.demoDataSeen ||= execution.demoFallbackMode;
    this.outputs.push({ tool: name, output: execution.result });
    return this.deps.privacy.maskData(execution.result);
  }

  /** A call that is never executed: traced, audited, and explained to the model. */
  private async reject(
    step: number,
    call: LlmToolCall,
    status: Extract<TraceStatus, 'denied' | 'invalid'>,
    code: string,
    message: string,
    details?: unknown,
  ): Promise<ToolErrorPayload> {
    await this.record(step, call, status, 0, `Rejected: ${code}`, call.arguments, code);
    return { error: { code, message, ...(details === undefined ? {} : { details }) } };
  }

  private async record(
    step: number,
    call: LlmToolCall,
    status: TraceStatus,
    durationMs: number,
    summary: string,
    parameters: unknown,
    errorCode?: string,
  ): Promise<void> {
    const entry: ExecutionTraceStep = {
      step,
      tool: traceToolName(call.name),
      status,
      durationMs: Math.max(0, Math.round(durationMs)),
      summary: summary.slice(0, 200),
    };
    try {
      await this.deps.audit.logExecution({
        userId: this.request.principal.userId,
        toolName: entry.tool,
        parameters,
        executionDurationMs: entry.durationMs,
        isSuccess: status === 'success',
        status,
        traceId: this.request.traceId,
        ...(errorCode === undefined ? {} : { errorMessage: errorCode }),
        ...(this.request.sessionId === undefined ? {} : { sessionId: this.request.sessionId }),
      });
    } catch (error) {
      this.deps.logger.error(
        { err: error, traceId: this.request.traceId, tool: entry.tool, status, strict: this.deps.auditStrict === true },
        'audit write failed',
      );
      // Fail closed (AUDIT_STRICT, the production default): no audit row, no result.
      // Fail open (development default): logged, the question continues.
      if (this.deps.auditStrict) throw new AuditUnavailableError();
    }
    this.trace.push(entry);
    this.emit({ type: 'tool', data: entry });
  }

  /** The user, and the run's source snapshot when bound (sent as dms per call). */
  private callIdentity() {
    const source = this.request.dataSource;
    return { principal: this.request.principal, ...(source ? { dataSource: source.claim } : {}) };
  }

  // -------------------------------------------------------------------------
  // Budgets
  // -------------------------------------------------------------------------

  private remainingMs(): number {
    return this.request.deadlineAt - this.now();
  }

  /** Throws the abort reason (disconnect, shutdown, deadline) or a deadline error once time is up. */
  private ensureActive(): void {
    const { signal } = this.request;
    if (signal.aborted) throw signal.reason ?? new Error('aborted');
    if (this.remainingMs() <= 0) throw new AgentDeadlineExceededError(this.request.deadlineAt - this.startedAt);
  }

  private async callLlm(tools: readonly McpToolDescriptor[]) {
    this.ensureActive();
    try {
      const output = await this.llm.service.nextStep({
        messages: this.messages,
        tools,
        traceId: this.request.traceId,
        signal: this.request.signal,
        deadlineAt: this.request.deadlineAt,
      });
      if (output.reportedModel !== undefined) this.reportedModel = output.reportedModel;
      return output;
    } catch (error) {
      // An LLM timeout caused by the overall deadline is reported as the deadline. The adapter caps
      // its call at the time left, so its timer and the deadline expire together; timers run on the
      // monotonic clock, and Date.now() can still be a millisecond short of the deadline when that
      // timer fires, so a strict "time left <= 0" check alone would misreport it as an LLM timeout.
      if (error instanceof LlmTimeoutError && this.remainingMs() <= DEADLINE_CLOCK_TOLERANCE_MS) {
        throw new AgentDeadlineExceededError(this.request.deadlineAt - this.startedAt);
      }
      this.ensureActive();
      throw error;
    }
  }

  /** Run an MCP call with min(MCP_TIMEOUT_MS, time left); aborting the run aborts the call. */
  private async callMcp<T>(operation: string, call: (signal: AbortSignal, timeoutMs: number) => Promise<T>): Promise<T> {
    this.ensureActive();
    const timeoutMs = Math.max(1, Math.min(this.deps.mcpTimeoutMs, this.remainingMs()));
    const controller = new AbortController();
    const signal = AbortSignal.any([this.request.signal, controller.signal]);
    let timer: NodeJS.Timeout | undefined;
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        const error = new McpTimeoutError(operation, timeoutMs);
        controller.abort(error);
        reject(error);
      }, timeoutMs);
      timer.unref();
    });
    try {
      return await Promise.race([call(signal, timeoutMs), deadline]);
    } finally {
      clearTimeout(timer);
    }
  }

  // -------------------------------------------------------------------------

  private compose(summary: string, maskedQuestion: string): AgentRunResult {
    const modelId = metaModelId(this.reportedModel, this.llm.service.model);
    const { response, unsupportedFigures } = composeAnalyticsResponse({
      summary,
      toolOutputs: this.outputs,
      executionTrace: this.trace,
      meta: {
        demoFallbackMode: this.deps.mcp.demoFallbackMode || this.demoDataSeen,
        llmProvider: this.llm.provider,
        ...(modelId === undefined ? {} : { modelId }),
        // D8 / EDS-4: provenance from the run's snapshot, composed after the run.
        ...(this.request.dataSource
          ? {
              dataSource: {
                kind: 'external' as const,
                id: this.request.dataSource.claim.id,
                label: this.request.dataSource.label,
                mappingVersion: this.request.dataSource.claim.mv,
                asOf: this.request.dataSource.asOf,
              },
            }
          : {}),
      },
      // Figures the user typed (e.g. "top 5") are legitimate in the answer.
      extraSupportedNumbers: [
        ...collectNumericValues(maskedQuestion),
        ...(this.request.query.limit === undefined ? [] : [this.request.query.limit]),
      ],
    });
    if (unsupportedFigures.length > 0) {
      this.deps.logger.warn(
        { traceId: this.request.traceId, unsupportedFigures: unsupportedFigures.length, provider: this.llm.provider },
        'summary contained figures not supported by tool data',
      );
    }
    return response;
  }

  private emit(event: AgentEvent): void {
    try {
      this.request.onEvent?.(event);
    } catch (error) {
      this.deps.logger.warn({ err: error, traceId: this.request.traceId }, 'agent event listener failed');
    }
  }
}
