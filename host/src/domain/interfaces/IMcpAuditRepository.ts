export interface McpToolExecutionLog {
  readonly userId: string;
  readonly toolName: string;
  /** Validated tool arguments. Implementations mask PII before persisting. */
  readonly parameters: unknown;
  readonly executionDurationMs: number;
  readonly isSuccess: boolean;
  readonly errorMessage?: string;
  readonly traceId: string;
}

/** Append-only audit trail of every MCP tool call (who, what, how long, outcome). */
export interface IMcpAuditRepository {
  logExecution(data: McpToolExecutionLog): Promise<void>;
}
