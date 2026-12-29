import type { AgentEvent } from '../../domain/analytics/agentEvents.js';
import type { StructuredAnalyticsResponse } from '../../domain/analytics/analytics.schemas.js';
import type { Principal } from '../../domain/entities/principal.js';
import type { McpSourceClaim } from '../../domain/interfaces/IMcpClient.js';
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
  /** The external source of the run (absent = internal), snapshotted at run start. */
  readonly dataSource?: RunDataSource;
}

/**
 * Snapshot of an external source for one run (EDS D1, D8). The claim is sent
 * as `dms` on every per-call MCP request of the run; a later activation only
 * affects new runs. `label` and `id` never reach the LLM; they label the answer.
 */
export interface RunDataSource {
  readonly claim: McpSourceClaim;
  readonly label: string;
  readonly asOf: string;
  /** ADMIN permission to send this source's values to a hosted LLM (default false). */
  readonly allowAiProcessing: boolean;
  /** Re-pushes the sealed source to Python after SOURCE_NOT_LOADED (one retry). */
  readonly reload: (signal: AbortSignal) => Promise<void>;
  /**
   * P9-21: Legacy_Profile of the snapshotted mapping version, true only when the
   * stored validation and this run's load both reported it. Optional: absent = false.
   */
  readonly legacyProfile?: boolean;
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
