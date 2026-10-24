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
] as const;
export type McpToolName = (typeof MCP_TOOLS)[number];

const TOOL_PERMISSIONS: Readonly<Record<Role, ReadonlySet<McpToolName>>> = Object.freeze({
  // Full analytical access; admin-only operations (user management, etc.) live elsewhere.
  ADMIN: new Set<McpToolName>(MCP_TOOLS),
  // Analysts need raw activity and predictions to investigate churn.
  DATA_ANALYST: new Set<McpToolName>([
    'get_customer_metrics',
    'search_activity_logs',
    'predict_churn',
    'retrieve_domain_context',
  ]),
  // Viewers see aggregated, PII-masked metrics and documentation only:
  // no per-user behavioural logs, no model inference.
  VIEWER: new Set<McpToolName>(['get_customer_metrics', 'retrieve_domain_context']),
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
