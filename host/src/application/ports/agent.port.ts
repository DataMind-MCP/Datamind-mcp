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

export interface AgentRunResult {
  readonly answer: string;
  readonly toolCalls: readonly { readonly tool: McpToolName; readonly durationMs: number }[];
  readonly steps: number;
}

/** LLM + MCP orchestration loop (implemented in Phase 3). */
export interface AnalyticsAgent {
  run(request: AgentRunRequest): Promise<AgentRunResult>;
}
