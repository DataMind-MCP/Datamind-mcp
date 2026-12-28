import type { AgentEvent } from '../../domain/analytics/agentEvents.js';
import type { Principal } from '../../domain/entities/principal.js';
import {
  AgentDeadlineExceededError,
  ConcurrentQueryLimitError,
  ForbiddenRoleError,
  SourceUnavailableError,
  isAppError,
} from '../../domain/errors/AppError.js';
import type { IQuerySessionRepository, QuerySessionOutcome } from '../../domain/interfaces/IQuerySessionRepository.js';
import {
  allowedToolsFor,
  assertCanInvokeTool,
  toolsForBinding,
  type McpToolName,
} from '../../domain/policies/rbac.policy.js';
import type { AnalyticsQueryInput } from '../dto/analyticsQuery.dto.js';
import type { AgentRunResult, AnalyticsAgent, RunDataSource } from '../ports/agent.port.js';
import type { BoundSource, DataSourceRoutingService } from './dataSourceRouting.service.js';
import type { LoggerPort } from '../ports/logger.port.js';
import type { SessionTraceRecorder } from './sessionTrace.js';
import { validateAnalyticsQuery, type SemanticLimits } from '../validators/semantic.validator.js';

export interface AnalyticsQueryLimits extends SemanticLimits {
  /** AGENT_STREAM_TIMEOUT_MS: overall budget for one question. */
  readonly agentTimeoutMs: number;
  /** MAX_CONCURRENT_QUERIES_PER_USER (per process). Default 2. */
  readonly maxConcurrentPerUser?: number;
}

export interface AnalyticsQueryServiceDependencies {
  readonly limits: AnalyticsQueryLimits;
  /** Always wired: demo mode (mock MCP) or live mode (real MCP). There is no 501 path. */
  readonly agent: AnalyticsAgent;
  /** Session tracking (running -> completed/failed/aborted). Optional in tests. */
  readonly sessions?: IQuerySessionRepository;
  /** P6-06: stores the observable trace of each session. Optional in tests. */
  readonly traces?: SessionTraceRecorder;
  readonly logger?: LoggerPort;
  readonly now?: () => number;
  /** External Data Sources Extension: grant checks and loading (absent = internal only). */
  readonly sources?: Pick<DataSourceRoutingService, 'bind'>;
}

/** Everything checked and recorded before any response byte is sent. */
export interface PreparedAnalyticsQuery {
  readonly principal: Principal;
  readonly query: AnalyticsQueryInput;
  readonly allowedTools: readonly McpToolName[];
  readonly traceId: string;
  readonly sessionId?: string;
  /** Overall deadline (epoch ms), fixed when the request was accepted. */
  readonly deadlineAt: number;
  /** The external source of this run (absent = internal). */
  readonly dataSource?: RunDataSource;
}

export interface RunContext {
  /** Aborted on client disconnect or shutdown. */
  readonly signal: AbortSignal;
  readonly onEvent?: (event: AgentEvent) => void;
}

/**
 * Use case: answer a natural-language analytics question.
 *
 * prepare(): semantic + security validation -> RBAC tool resolution (gatekeeper 2)
 *            -> session 'running'. Any failure here is a normal JSON error, because
 *            the stream has not started yet.
 * run():     the agent under ONE overall deadline; the session ends 'completed',
 *            'failed' (errors, deadline) or 'aborted' (client disconnect, shutdown).
 */
export class AnalyticsQueryService {
  private readonly now: () => number;
  /** Runs in flight per user id (released when run() ends or prepare() fails). */
  private readonly running = new Map<string, number>();

  constructor(private readonly deps: AnalyticsQueryServiceDependencies) {
    this.now = deps.now ?? Date.now;
  }

  resolveTools(principal: Principal, requested: readonly McpToolName[] | undefined): McpToolName[] {
    if (!requested || requested.length === 0) {
      const allowed = allowedToolsFor(principal.role);
      if (allowed.length === 0) throw new ForbiddenRoleError('Your role cannot invoke any MCP tools');
      return allowed;
    }
    for (const tool of requested) assertCanInvokeTool(principal.role, tool);
    return [...new Set(requested)];
  }

  async prepare(
    principal: Principal,
    query: AnalyticsQueryInput,
    context: { readonly traceId: string; readonly signal?: AbortSignal },
  ): Promise<PreparedAnalyticsQuery> {
    validateAnalyticsQuery(query, this.deps.limits);
    const external = query.dataSourceId !== undefined && query.dataSourceId !== 'internal';
    const roleTools = this.resolveTools(principal, query.tools);
    // An external run uses the semantic tools, plus the original data tools only
    // for a Legacy_Profile source (MCP 1.3.0 section 5, P9-21). Checked once
    // before the load (no possible tool: refuse early) and again after it.
    const forBinding = (legacy: boolean) => {
      const tools = toolsForBinding(legacy);
      return roleTools.filter((tool) => tools.includes(tool));
    };
    if (external && forBinding(true).length === 0) throw new ForbiddenRoleError('No tool is available for this data source');
    // One user cannot hold more than N agent runs (LLM + MCP work) at a time.
    this.acquire(principal.userId);
    try {
      // Live mode: an unhealthy MCP server is a JSON 503 here, before the stream opens.
      await this.deps.agent.assertReady?.(context.signal ?? new AbortController().signal);
      // Authorise and load the source before any LLM or tool call (D1).
      let dataSource: BoundSource | undefined;
      if (external) {
        if (!this.deps.sources) throw new SourceUnavailableError('not_configured');
        dataSource = await this.deps.sources.bind(principal, query.dataSourceId as string, {
          traceId: context.traceId,
          ...(context.signal ? { signal: context.signal } : {}),
        });
      }
      const allowedTools = dataSource ? forBinding(dataSource.legacyProfile === true) : roleTools;
      if (allowedTools.length === 0) throw new ForbiddenRoleError('No tool is available for this data source');
      const deadlineAt = this.now() + this.deps.limits.agentTimeoutMs;
      // The repository masks the question; the raw text is never stored.
      const session = await this.deps.sessions?.start({
        userId: principal.userId,
        title: query.prompt,
        ...(dataSource
          ? {
              dataSource: {
                id: dataSource.claim.id,
                connectionVersion: dataSource.connectionVersion,
                mappingVersion: dataSource.mappingVersion,
                asOf: new Date(dataSource.asOf),
              },
            }
          : {}),
      });
      return {
        principal,
        query,
        allowedTools,
        traceId: context.traceId,
        deadlineAt,
        ...(session ? { sessionId: session.id } : {}),
        ...(dataSource ? { dataSource } : {}),
      };
    } catch (error) {
      this.release(principal.userId);
      throw error;
    }
  }

  /** Runs currently in flight for this user (for tests and diagnostics). */
  runningFor(userId: string): number {
    return this.running.get(userId) ?? 0;
  }

  private acquire(userId: string): void {
    const limit = this.deps.limits.maxConcurrentPerUser ?? 2;
    const current = this.running.get(userId) ?? 0;
    if (current >= limit) throw new ConcurrentQueryLimitError(limit);
    this.running.set(userId, current + 1);
  }

  private release(userId: string): void {
    const current = this.running.get(userId) ?? 0;
    if (current <= 1) this.running.delete(userId);
    else this.running.set(userId, current - 1);
  }

  async run(prepared: PreparedAnalyticsQuery, context: RunContext): Promise<AgentRunResult> {
    const { agent } = this.deps;
    const timeoutMs = this.deps.limits.agentTimeoutMs;
    const deadline = new AbortController();
    const timer = setTimeout(
      () => deadline.abort(new AgentDeadlineExceededError(timeoutMs)),
      Math.max(0, prepared.deadlineAt - this.now()),
    );
    timer.unref();

    // One observer for both response modes: the stored trace sees exactly the
    // events the SSE stream sends (JSON mode has no stream, the trace still records).
    const trace =
      prepared.sessionId && this.deps.traces ? this.deps.traces.open(prepared.sessionId, prepared.traceId) : undefined;
    const listener = context.onEvent;
    const onEvent =
      trace || listener
        ? (event: AgentEvent) => {
            trace?.record(event);
            listener?.(event);
          }
        : undefined;

    try {
      const result = await agent.run({
        ...prepared,
        signal: AbortSignal.any([context.signal, deadline.signal]),
        ...(onEvent ? { onEvent } : {}),
      });
      await trace?.end({ type: 'completed' });
      await this.finish(prepared, { status: 'completed' });
      return result;
    } catch (error) {
      const outcome = classifyFailure(error, context.signal);
      await trace?.end({
        type: 'error',
        status: failureHttpStatus(error, context.signal),
        code: outcome.errorCode ?? 'INTERNAL_SERVER_ERROR',
      });
      await this.finish(prepared, outcome);
      throw error;
    } finally {
      clearTimeout(timer);
      this.release(prepared.principal.userId);
    }
  }

  /** JSON mode: prepare + run in one call. */
  async execute(
    principal: Principal,
    query: AnalyticsQueryInput,
    context: { readonly traceId: string; readonly signal: AbortSignal },
  ): Promise<AgentRunResult> {
    return this.run(await this.prepare(principal, query, context), { signal: context.signal });
  }

  private async finish(prepared: PreparedAnalyticsQuery, outcome: QuerySessionOutcome): Promise<void> {
    if (!prepared.sessionId || !this.deps.sessions) return;
    try {
      await this.deps.sessions.finish(prepared.sessionId, outcome);
    } catch (error) {
      this.deps.logger?.error({ err: error, traceId: prepared.traceId, outcome }, 'query session update failed');
    }
  }
}

/**
 * HTTP status recorded on the trace's error marker: the AppError's status;
 * 499 when the caller went away without an AppError reason; otherwise 500.
 */
export function failureHttpStatus(error: unknown, callerSignal: AbortSignal): number {
  if (error instanceof AgentDeadlineExceededError) return error.statusCode;
  if (callerSignal.aborted) {
    const reason: unknown = callerSignal.reason;
    return isAppError(reason) ? reason.statusCode : 499;
  }
  return isAppError(error) ? error.statusCode : 500;
}

/** Deadline -> failed; caller went away (disconnect, shutdown) -> aborted; anything else -> failed. */
export function classifyFailure(error: unknown, callerSignal: AbortSignal): QuerySessionOutcome {
  if (error instanceof AgentDeadlineExceededError) return { status: 'failed', errorCode: error.code };
  if (callerSignal.aborted) {
    const reason: unknown = callerSignal.reason;
    return { status: 'aborted', errorCode: isAppError(reason) ? reason.code : 'CLIENT_DISCONNECTED' };
  }
  return { status: 'failed', errorCode: isAppError(error) ? error.code : 'INTERNAL_SERVER_ERROR' };
}
