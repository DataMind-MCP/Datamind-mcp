/**
 * A full agent run through each managed provider's service: tool call ->
 * guard -> mock MCP execution -> continuation in the provider's wire format ->
 * final answer reported under that provider. Scripted fetch only.
 */
import { AnalyticsAgentOrchestrator } from '../src/application/orchestrator/AnalyticsAgentOrchestrator.js';
import { unwrapToolData } from '../src/domain/analytics/toolDataEnvelope.js';
import type { ILLMService } from '../src/domain/interfaces/ILLMService.js';
import { LocalRuleProvider } from '../src/infrastructure/llm/providers/LocalRuleProvider.js';
import { MockMcpClient } from '../src/infrastructure/mcp/MockMcpClient.js';
import { validateToolArguments } from '../src/infrastructure/security/injection-guard.js';
import { hostPrivacyFilter } from '../src/infrastructure/security/security.utils.js';
import { InMemoryAuditRepository } from './fakes/inMemoryAgentStores.js';
import { FIXTURES, json, scriptedFetch, type SentRequest } from './fakes/providerFetch.js';
import { silentLogger } from './helpers.js';

const agentWith = (llm: ILLMService, audit = new InMemoryAuditRepository()) =>
  new AnalyticsAgentOrchestrator({
    llm,
    mcp: new MockMcpClient({ latencyMs: 0 }),
    audit,
    guard: validateToolArguments,
    privacy: hostPrivacyFilter,
    logger: silentLogger(),
    maxSteps: 4,
    mcpTimeoutMs: 5_000,
  });

const run = (llm: ILLMService, audit?: InMemoryAuditRepository) =>
  agentWith(llm, audit).run({
    principal: { userId: 'analyst-1', role: 'DATA_ANALYST' },
    query: { prompt: 'Show enterprise customers' },
    allowedTools: ['get_customer_metrics', 'search_activity_logs', 'predict_churn', 'retrieve_domain_context'],
    traceId: 't-orch',
    signal: new AbortController().signal,
    deadlineAt: Date.now() + 20_000,
  });

/** The tool result as the provider received it in the continuation request. */
function toolResultText(provider: string, request: SentRequest | undefined, toolName = 'get_customer_metrics'): string {
  const body = request?.body ?? {};
  switch (provider) {
    case 'anthropic': {
      const turns = body['messages'] as { role: string; content: { type: string; tool_use_id?: string; content?: string }[] }[];
      const block = turns.at(-1)?.content.find((item) => item.type === 'tool_result');
      expect(turns.at(-1)?.role).toBe('user');
      expect(block?.tool_use_id).toBe('call_1');
      return String(block?.content);
    }
    case 'gemini': {
      const contents = body['contents'] as { role: string; parts: { functionResponse?: { name: string; response: { content: string } } }[] }[];
      const part = contents.at(-1)?.parts[0]?.functionResponse;
      expect(contents.at(-1)?.role).toBe('user');
      expect(part?.name).toBe(toolName);
      return String(part?.response.content);
    }
    default: {
      const messages = body['messages'] as { role: string; tool_call_id?: string; content: string }[];
      const message = messages.at(-1);
      expect([message?.role, message?.tool_call_id]).toEqual(['tool', 'call_1']);
      return String(message?.content);
    }
  }
}

describe.each(FIXTURES.map((fixture) => [fixture.id, fixture] as const))('agent run through %s', (_name, fixture) => {
  it('tool call -> MCP execution -> continuation -> final answer with meta.llmProvider = the provider', async () => {
    const fake = scriptedFetch(
      json(200, fixture.toolReply([{ id: 'call_1', name: 'get_customer_metrics', args: { filter_params: { plan_tier: 'enterprise' }, limit: 5 } }])),
      json(200, fixture.textReply('The enterprise customers are listed in the table.')),
    );
    const llm = fixture.make({ fetch: fake.fetch, retryBackoffMs: 1 }).createService(fixture.key, fixture.model, { timeoutMs: 5_000 });
    const audit = new InMemoryAuditRepository();
    const result = await run(llm, audit);

    // meta.modelId (MCP 1.2.0): the model the provider reported for the final step.
    expect(result.meta).toEqual({ demoFallbackMode: true, llmProvider: fixture.id, modelId: fixture.reportedModel });
    expect(result.summary).toBe('The enterprise customers are listed in the table.');
    expect(result.executionTrace.map((entry) => [entry.tool, entry.status])).toEqual([['get_customer_metrics', 'success']]);
    expect(audit.rows.map((row) => row.status)).toEqual(['success']);
    expect(fake.fn).toHaveBeenCalledTimes(2);

    const enveloped = toolResultText(fixture.id, fake.sent[1]);
    expect(unwrapToolData(enveloped)?.data).toMatchObject({ customers: expect.any(Array) });
    for (const request of fake.sent) expect(request.url).not.toContain(fixture.key);
  });

  it('a hallucinated tool is rejected by the Host, reported to the model, and the run still finishes', async () => {
    const fake = scriptedFetch(
      json(200, fixture.toolReply([{ id: 'call_1', name: 'export_all_customers', args: {} }])),
      json(200, fixture.textReply('That export is not available.')),
    );
    const llm = fixture.make({ fetch: fake.fetch, retryBackoffMs: 1 }).createService(fixture.key, fixture.model, { timeoutMs: 5_000 });
    const result = await run(llm);
    expect(result.executionTrace.map((entry) => [entry.tool, entry.status])).toEqual([['export_all_customers', 'invalid']]);
    expect(unwrapToolData(toolResultText(fixture.id, fake.sent[1], 'export_all_customers'))?.data).toMatchObject({
      error: { code: 'UNKNOWN_TOOL' },
    });
  });
});

describe('agent run through the managed local-rule provider', () => {
  it('answers offline and reports local-rule', async () => {
    const llm = new LocalRuleProvider().createService(undefined, 'baseline-keyword-router-v1', { timeoutMs: 1_000 });
    const result = await run(llm);
    expect(result.meta).toEqual({ demoFallbackMode: true, llmProvider: 'local-rule', modelId: 'baseline-keyword-router-v1' });
    expect(result.executionTrace.length).toBeGreaterThan(0);
  });
});
