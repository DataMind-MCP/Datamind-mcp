import type { AgentEvent } from '../../domain/analytics/agentEvents.js';
import type { StructuredAnalyticsResponse } from '../../domain/analytics/analytics.schemas.js';
import type { Principal } from '../../domain/entities/principal.js';
import type { McpToolName } from '../../domain/policies/rbac.policy.js';
import type { AnalyticsQueryInput } from '../dto/analyticsQuery.dto.js';

export interface AgentRunRequest {
  readonly principal: Principal;
  readonly query: AnalyticsQueryInput;
  /** Tools the agent may use: requested tools ∩ tools allowed for the role. */
  readonly allowedTools: readonly McpToolName[];
  readonly traceId: string;
  /** Aborted on client disconnect, shutdown or when the overall deadline passes. */
  readonly signal: AbortSignal;
  /** Overall deadline for the whole run (epoch ms); every LLM/MCP call fits inside it. */
  readonly deadlineAt: number;
  /** QuerySession id, linked from every audit row. */
  readonly sessionId?: string;
  /** Progress callback (SSE). Must not throw. */
  readonly onEvent?: (event: AgentEvent) => void;
}

/**
 * The agent returns the canonical final shape directly; there is no second
 * result type to map. Build it with composeAnalyticsResponse().
 */
export type AgentRunResult = StructuredAnalyticsResponse;

/** LLM + MCP orchestration loop. */
export interface AnalyticsAgent {
  run(request: AgentRunRequest): Promise<AgentRunResult>;
  /** Throws (e.g. 503 MCP_UNAVAILABLE) when a run cannot start. Called before any byte is sent. */
  assertReady?(signal: AbortSignal): Promise<void>;
}
