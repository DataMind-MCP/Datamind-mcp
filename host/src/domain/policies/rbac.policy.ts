/**
 * Role-based access control for MCP tools.
 *
 * Deny by default: a role can call a tool only if it is listed explicitly.
 * The Python server enforces its own guardrails too; this is the first gate.
 */
import { ForbiddenRoleError } from '../errors/AppError.js';

export const ROLES = ['ADMIN', 'DATA_ANALYST', 'VIEWER'] as const;
export type Role = (typeof ROLES)[number];

export const MCP_TOOLS = [
  'get_customer_metrics',
  'search_activity_logs',
  'predict_churn',
  'retrieve_domain_context',
  'describe_data_source',
  'analyze_metric',
] as const;
export type McpToolName = (typeof MCP_TOOLS)[number];

/** The tools of MCP 1.2.0, whose schemas stay byte-identical in 1.3.0. */
export const LEGACY_MCP_TOOLS = MCP_TOOLS.slice(0, 4) as readonly McpToolName[];

/**
 * Tools a run bound to an external source may use (MCP 1.3.0 section 5): the
 * semantic tools and the curated definitions. predict_churn never scores
 * external data (D3 amendment).
 */
export const EXTERNAL_SOURCE_TOOLS: readonly McpToolName[] = ['describe_data_source', 'analyze_metric', 'retrieve_domain_context'];

/**
 * P9-21: the original data tools, added for a bound source only when its
 * mapping and data satisfy Legacy_Profile (checked by Python at validation and
 * again at every load). They then read that source, never the internal stores.
 */
export const LEGACY_PROFILE_TOOLS: readonly McpToolName[] = ['get_customer_metrics', 'search_activity_logs'];

/** The tools of a bound run, in contract order. */
export const toolsForBinding = (legacyProfile: boolean): readonly McpToolName[] =>
  MCP_TOOLS.filter((tool) => EXTERNAL_SOURCE_TOOLS.includes(tool) || (legacyProfile && LEGACY_PROFILE_TOOLS.includes(tool)));

const TOOL_PERMISSIONS: Readonly<Record<Role, ReadonlySet<McpToolName>>> = Object.freeze({
  // Full analytical access; admin-only operations (user management, etc.) live elsewhere.
  ADMIN: new Set<McpToolName>(MCP_TOOLS),
  // Analysts need raw activity and predictions to investigate churn.
  DATA_ANALYST: new Set<McpToolName>(MCP_TOOLS),
  // Viewers see aggregated, PII-masked metrics and documentation only:
  // no per-user behavioural logs, no model inference.
  VIEWER: new Set<McpToolName>(['get_customer_metrics', 'retrieve_domain_context', 'describe_data_source', 'analyze_metric']),
});

export const isRole = (value: unknown): value is Role =>
  typeof value === 'string' && (ROLES as readonly string[]).includes(value);

export const isMcpToolName = (value: unknown): value is McpToolName =>
  typeof value === 'string' && (MCP_TOOLS as readonly string[]).includes(value);

export const canRoleExecuteTool = (role: Role, tool: string): boolean =>
  isMcpToolName(tool) && TOOL_PERMISSIONS[role].has(tool);

/** Throws ForbiddenRoleError unless `role` may call `tool` (unknown tools are always denied). */
export function assertCanInvokeTool(role: Role, tool: string): asserts tool is McpToolName {
  if (!canRoleExecuteTool(role, tool)) {
    throw new ForbiddenRoleError(`Role ${role} is not allowed to invoke tool '${tool}'`);
  }
}

export const allowedToolsFor = (role: Role): McpToolName[] =>
  MCP_TOOLS.filter((tool) => TOOL_PERMISSIONS[role].has(tool));
