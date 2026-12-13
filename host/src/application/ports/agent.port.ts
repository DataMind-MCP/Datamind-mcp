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
  /** Aborted when the client disconnects or the request times out. */
  readonly signal: AbortSignal;
}

/**
 * The agent returns the canonical final shape directly; there is no second
 * result type to map. Build it with composeAnalyticsResponse().
 */
export type AgentRunResult = StructuredAnalyticsResponse;

/** LLM + MCP orchestration loop. */
export interface AnalyticsAgent {
  run(request: AgentRunRequest): Promise<AgentRunResult>;
}
