import type { TraceStatus } from '../analytics/analytics.schemas.js';

export interface McpToolExecutionLog {
  readonly userId: string;
  /** As requested by the model; may name a tool that does not exist (status 'invalid'). */
  readonly toolName: string;
  /** Validated tool arguments, or the raw rejected ones. Implementations mask PII before persisting. */
  readonly parameters: unknown;
  readonly executionDurationMs: number;
  readonly isSuccess: boolean;
  /**
   * Outcome: success | error | timeout | denied (RBAC) | invalid (unknown tool
   * or arguments outside the contract). Defaults to success/error from isSuccess.
   */
  readonly status?: TraceStatus;
  /** Error code or short message. Implementations mask and bound it. */
  readonly errorMessage?: string;
  readonly traceId: string;
  /** The QuerySession this call belongs to, when there is one. */
  readonly sessionId?: string;
}

/** One audited call of a session, as the session detail shows it (never the parameters). */
export interface SessionToolCall {
  readonly tool: string;
  readonly status: TraceStatus;
  readonly durationMs: number;
  readonly at: Date;
}

/** Tool calls returned per session (REST contract `toolCalls.maxItems`). */
export const MAX_SESSION_TOOL_CALLS = 50;

/** Append-only audit trail of every tool call the LLM asked for: executed, denied or rejected. */
export interface IMcpAuditRepository {
  logExecution(data: McpToolExecutionLog): Promise<void>;
}

/** Read side of the audit trail, for the session detail (P6-06). */
export interface IMcpAuditReader {
  /** The session's calls, oldest first, at most MAX_SESSION_TOOL_CALLS. */
  listForSession(sessionId: string): Promise<readonly SessionToolCall[]>;
}
