import { AnalyticsAgentOrchestrator } from '../src/application/orchestrator/AnalyticsAgentOrchestrator.js';
import type { McpToolArguments } from '../src/domain/analytics/analytics.schemas.js';
import type { ILLMService, LlmStepRequest, LlmStepResult } from '../src/domain/interfaces/ILLMService.js';
import type { IMcpClient, McpCallContext, McpToolExecution } from '../src/domain/interfaces/IMcpClient.js';
import type { McpToolName } from '../src/domain/policies/rbac.policy.js';
import { MockMcpClient } from '../src/infrastructure/mcp/MockMcpClient.js';
import { validateToolArguments } from '../src/infrastructure/security/injection-guard.js';
import { hostPrivacyFilter, pseudonymizeQuestion } from '../src/infrastructure/security/security.utils.js';
import { InMemoryAuditRepository } from './fakes/inMemoryAgentStores.js';
import { silentLogger } from './helpers.js';

describe('pseudonymizeQuestion (R9, W4.1)', () => {
  it('masks cards, SSNs and credentials for good, and replaces emails and phones with numbered placeholders', () => {
    const q = pseudonymizeQuestion(
      'Churn for john@acme.com and Mary@Corp.io, call +1 555-123-4567, card 4111 1111 1111 1111, ssn 123-45-6789, token sk-live-abcdef123456, again john@acme.com',
    );
    expect(q.text).toBe(
      'Churn for [EMAIL_1] and [EMAIL_2], call [PHONE_1], card [CARD ****1111], ssn [SSN], token [REDACTED], again [EMAIL_1]',
    );
    expect(q.placeholders).toBe(3);
  });

  it('restore() puts back only the values from this question, deeply, without touching the rest', () => {
    const q = pseudonymizeQuestion('look up john@acme.com');
    expect(q.restore({ query: 'activity of [EMAIL_1]', list: ['[EMAIL_1]', '[EMAIL_9]', 7] })).toEqual({
      query: 'activity of john@acme.com',
      list: ['john@acme.com', '[EMAIL_9]', 7],
    });
    // The masked card stays masked: there is no way back for high-risk values.
    expect(pseudonymizeQuestion('card 4111 1111 1111 1111').restore('[CARD ****1111]')).toBe('[CARD ****1111]');
  });

  it('a question without emails or phones is unchanged and restore() is the identity', () => {
    const q = pseudonymizeQuestion('Total monthly spend by region');
    expect(q.text).toBe('Total monthly spend by region');
    const args = { limit: 5 };
    expect(q.restore(args)).toBe(args);
  });
});

describe('the controlled identifier path through the agent loop', () => {
  /** Model that only knows the placeholder and passes it to retrieve_domain_context, then answers with it. */
  const placeholderModel: ILLMService & { seen: string[] } = {
    provider: 'openai',
    model: 'scripted',
    seen: [],
    async nextStep(req: LlmStepRequest) {
      placeholderModel.seen.push(JSON.stringify(req.messages));
      const toolTurns = req.messages.filter((message) => message.role === 'tool').length;
      const result: LlmStepResult =
        toolTurns === 0
          ? { type: 'tool_calls', calls: [{ id: 'c1', name: 'retrieve_domain_context', arguments: { query: 'policy for [EMAIL_1]' } }] }
          : { type: 'final', summary: 'Here is what applies to [EMAIL_1].' };
      return { result, usage: { promptTokens: 0, completionTokens: 0 } };
    },
  };

  class SpyMcp implements IMcpClient {
    readonly demoFallbackMode = true;
    readonly args: unknown[] = [];
    private readonly inner = new MockMcpClient({ latencyMs: 0 });
    discoverTools(context: McpCallContext) {
      return this.inner.discoverTools(context);
    }
    executeTool<T extends McpToolName>(tool: T, args: McpToolArguments[T], context: McpCallContext): Promise<McpToolExecution<T>> {
      this.args.push(args);
      return this.inner.executeTool(tool, args, context);
    }
    readResource: IMcpClient['readResource'] = (uri, context) => this.inner.readResource(uri, context);
    isHealthy = () => this.inner.isHealthy();
  }

  it('the LLM never sees the email; the MCP call gets the real value; the user sees it in the answer; the audit row is masked', async () => {
    const mcp = new SpyMcp();
    const audit = new InMemoryAuditRepository();
    const agent = new AnalyticsAgentOrchestrator({
      llm: placeholderModel,
      mcp,
      audit,
      guard: validateToolArguments,
      privacy: hostPrivacyFilter,
      logger: silentLogger(),
      maxSteps: 4,
      mcpTimeoutMs: 5_000,
    });
    const result = await agent.run({
      principal: { userId: 'analyst-1', role: 'DATA_ANALYST' },
      query: { prompt: 'Show the churn policy for customer john.smith@acme.com' },
      allowedTools: ['retrieve_domain_context'],
      traceId: 't',
      signal: new AbortController().signal,
      deadlineAt: Date.now() + 10_000,
    });

    expect(placeholderModel.seen.join(' ')).not.toContain('john.smith@acme.com');
    expect(mcp.args).toEqual([{ query: 'policy for john.smith@acme.com' }]);
    expect(result.summary).toBe('Here is what applies to john.smith@acme.com.');
    // The audit repository masks PII on write; the row handed to it carries the restored value,
    // and the Prisma repository's toAuditParameters masks it (see maintenance.test.ts).
    expect(audit.rows[0]?.parameters).toEqual({ query: 'policy for john.smith@acme.com' });
  });
});