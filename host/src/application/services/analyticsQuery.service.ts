import type { Principal } from '../../domain/entities/principal.js';
import { ForbiddenRoleError, NotImplementedError } from '../../domain/errors/AppError.js';
import { allowedToolsFor, assertCanInvokeTool, type McpToolName } from '../../domain/policies/rbac.policy.js';
import type { AnalyticsQueryInput } from '../dto/analyticsQuery.dto.js';
import type { AnalyticsAgent, AgentRunResult } from '../ports/agent.port.js';
import { validateAnalyticsQuery, type SemanticLimits } from '../validators/semantic.validator.js';

/**
 * Use case: answer a natural-language analytics question.
 *
 * Pipeline: semantic + security validation -> RBAC tool resolution -> agent.
 * The agent (LLM + MCP client loop) is injected and arrives in Phase 3.
 */
export class AnalyticsQueryService {
  constructor(
    private readonly limits: SemanticLimits,
    private readonly agent: AnalyticsAgent | undefined,
  ) {}

  resolveTools(principal: Principal, requested: readonly McpToolName[] | undefined): McpToolName[] {
    if (!requested || requested.length === 0) {
      const allowed = allowedToolsFor(principal.role);
      if (allowed.length === 0) throw new ForbiddenRoleError('Your role cannot invoke any MCP tools');
      return allowed;
    }
    for (const tool of requested) assertCanInvokeTool(principal.role, tool);
    return [...new Set(requested)];
  }

  async execute(
    principal: Principal,
    query: AnalyticsQueryInput,
    context: { readonly traceId: string; readonly signal: AbortSignal },
  ): Promise<AgentRunResult> {
    validateAnalyticsQuery(query, this.limits);
    const allowedTools = this.resolveTools(principal, query.tools);

    if (!this.agent) {
      throw new NotImplementedError('The analytics agent is not enabled yet', { allowedTools });
    }
    return this.agent.run({ principal, query, allowedTools, traceId: context.traceId, signal: context.signal });
  }
}
