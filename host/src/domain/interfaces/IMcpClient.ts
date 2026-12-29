/**
 * Contract between the host and the Python FastMCP server (transport side).
 *
 * Tool argument and result shapes live in ../analytics/analytics.schemas.ts,
 * the single source of truth that is also exported to
 * docs/contracts/mcp-tool-contract.json for the Python teammate.
 */
import type { McpToolArguments, McpToolName, McpToolResults } from '../analytics/analytics.schemas.js';
import type { Principal } from '../entities/principal.js';

export type { McpToolArguments, McpToolName, McpToolResults };

// ---------------------------------------------------------------------------
// Resources
// ---------------------------------------------------------------------------

export const MCP_RESOURCE_URIS = {
  postgresSchema: 'datamind://schema/postgresql',
  mongoSchema: 'datamind://schema/mongodb',
  churnModelMetadata: 'datamind://models/churn/metadata',
} as const;
export type McpResourceUri = (typeof MCP_RESOURCE_URIS)[keyof typeof MCP_RESOURCE_URIS];

export interface McpResourceContent {
  readonly uri: McpResourceUri;
  readonly mimeType: string;
  readonly text: string;
}

// ---------------------------------------------------------------------------
// Client
// ---------------------------------------------------------------------------

export interface McpToolDescriptor {
  readonly name: McpToolName;
  readonly description: string;
  /** JSON Schema as advertised by the server (used to build LLM tool definitions). */
  readonly inputSchema: Readonly<Record<string, unknown>>;
  readonly readOnly: boolean;
}

export interface McpCallContext {
  readonly traceId: string;
  readonly signal: AbortSignal;
  /** Per-call budget; defaults to MCP_TIMEOUT_MS. */
  readonly timeoutMs?: number;
  /**
   * The end user the call is made for. The live client puts sub + role into the
   * internal service token, so the MCP server can re-check RBAC. Absent for
   * Host-level calls (discovery, health), which use the Host's own identity.
   */
  readonly principal?: Principal;
  /**
   * MCP 1.3.0 `dms`: the external source of the run, set by the Host from an
   * authorised, persisted session selection. Sent only on per-call requests
   * (never on connection-level requests); absent = the internal stores.
   */
  readonly dataSource?: McpSourceClaim;
}

/** `{id, cv, mv}`: source id, connection version and mapping version. */
export interface McpSourceClaim {
  readonly id: string;
  readonly cv: number;
  readonly mv: number;
}

/** The fixed TOOL_FAILED message of an unknown binding (MCP 1.3.0): load and retry once. */
export const SOURCE_NOT_LOADED_MESSAGE = 'The data source is not loaded';

export interface McpToolExecution<T extends McpToolName> {
  readonly tool: T;
  /** Validated against the tool's result schema. */
  readonly result: McpToolResults[T];
  readonly durationMs: number;
  /** true = canned sample data from the mock client, never live data. */
  readonly demoFallbackMode: boolean;
}

export interface IMcpClient {
  /** true for the mock client: every result it returns is sample data. */
  readonly demoFallbackMode: boolean;
  /** Releases connections (graceful shutdown). Safe to call more than once. */
  close?(): Promise<void>;
  /** Tools the server advertises, filtered to the known whitelist. */
  discoverTools(context: McpCallContext): Promise<readonly McpToolDescriptor[]>;
  /** Arguments must already be validated by the tool-argument guard. */
  executeTool<T extends McpToolName>(
    tool: T,
    args: McpToolArguments[T],
    context: McpCallContext,
  ): Promise<McpToolExecution<T>>;
  readResource(uri: McpResourceUri, context: McpCallContext): Promise<McpResourceContent>;
  isHealthy(signal?: AbortSignal): Promise<boolean>;
}
