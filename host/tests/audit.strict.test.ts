import request from 'supertest';
import { AnalyticsAgentOrchestrator } from '../src/application/orchestrator/AnalyticsAgentOrchestrator.js';
import { AnalyticsQueryService } from '../src/application/services/analyticsQuery.service.js';
import { AuditUnavailableError } from '../src/domain/errors/AppError.js';
import type { IMcpAuditRepository } from '../src/domain/interfaces/IMcpAuditRepository.js';
import { parseEnv } from '../src/infrastructure/config/env.js';
import { LocalRuleLLMAdapter } from '../src/infrastructure/llm/LocalRuleLLMAdapter.js';
import { MockMcpClient } from '../src/infrastructure/mcp/MockMcpClient.js';
import { validateToolArguments } from '../src/infrastructure/security/injection-guard.js';
import { hostPrivacyFilter } from '../src/infrastructure/security/security.utils.js';
import { InMemoryQuerySessionRepository } from './fakes/inMemoryAgentStores.js';
import { BASE_ENV, buildTestApp, signAccessToken } from './helpers.js';

const brokenAudit: IMcpAuditRepository = {
  logExecution: async () => {
    throw Object.assign(new Error("Can't reach database server at db.internal:5432"), { code: 'P1001' });
  },
};

function setup(auditStrict: boolean) {
  const llm = new LocalRuleLLMAdapter();
  const nextStep = jest.spyOn(llm, 'nextStep');
  const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn() };
  const agent = new AnalyticsAgentOrchestrator({
    llm,
    mcp: new MockMcpClient({ latencyMs: 0 }),
    audit: brokenAudit,
    guard: validateToolArguments,
    privacy: hostPrivacyFilter,
    logger,
    maxSteps: 4,
    mcpTimeoutMs: 5_000,
    auditStrict,
  });
  return { agent, nextStep, logger };
}

const principal = { userId: 'analyst-1', role: 'DATA_ANALYST' as const };

describe('AUDIT_STRICT: what happens when the audit log cannot be written', () => {
  it('strict (fail closed): the tool result is withheld from the model, the run fails 503 AUDIT_UNAVAILABLE, session failed', async () => {
    const { agent, nextStep, logger } = setup(true);
    const sessions = new InMemoryQuerySessionRepository();
    const service = new AnalyticsQueryService({ limits: { maxPromptTokens: 1_000, agentTimeoutMs: 10_000 }, agent, sessions });

    const error = await service
      .execute(principal, { prompt: 'Total monthly spend by region' }, { traceId: 't', signal: new AbortController().signal })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AuditUnavailableError);
    expect(error).toMatchObject({ statusCode: 503, code: 'AUDIT_UNAVAILABLE' });
    // Only the first model step ran: the unaudited result never went back to the model.
    expect(nextStep).toHaveBeenCalledTimes(1);
    expect(sessions.all()[0]).toMatchObject({ status: 'failed', errorCode: 'AUDIT_UNAVAILABLE' });
    expect(logger.error).toHaveBeenCalledWith(expect.objectContaining({ strict: true }), 'audit write failed');
  });

  it('strict over HTTP: a clean JSON 503 with no database details', async () => {
    const { app } = buildTestApp({ agent: setup(true).agent });
    const res = await request(app).post('/api/v1/analytics/query').auth(signAccessToken('a-1', 'DATA_ANALYST'), { type: 'bearer' }).send({ prompt: 'churn by region' });
    expect(res.status).toBe(503);
    expect(res.body.error).toEqual({ code: 'AUDIT_UNAVAILABLE', message: 'The request could not be recorded in the audit log; please retry' });
    expect(JSON.stringify(res.body)).not.toMatch(/db\.internal|P1001/);
  });

  it('not strict (fail open): the question completes and the failure is logged at error level', async () => {
    const { agent, logger } = setup(false);
    const result = await agent.run({
      principal,
      query: { prompt: 'Total monthly spend by region' },
      allowedTools: ['get_customer_metrics', 'retrieve_domain_context'],
      traceId: 't',
      signal: new AbortController().signal,
      deadlineAt: Date.now() + 10_000,
    });
    expect(result.executionTrace.map((step) => step.status)).toEqual(['success']);
    expect(logger.error).toHaveBeenCalledWith(expect.objectContaining({ strict: false, tool: 'get_customer_metrics' }), 'audit write failed');
  });

  it.each([
    [{ NODE_ENV: 'production', CORS_ORIGIN: 'https://app.example.com', INTERNAL_SERVICE_SECRET: 'internal-service-secret-0123456789abcdef' }, true],
    [{ NODE_ENV: 'development' }, false],
    [{ NODE_ENV: 'test' }, false],
    [{ NODE_ENV: 'development', AUDIT_STRICT: 'true' }, true],
    [{ NODE_ENV: 'production', CORS_ORIGIN: 'https://app.example.com', INTERNAL_SERVICE_SECRET: 'internal-service-secret-0123456789abcdef', AUDIT_STRICT: 'false' }, false],
  ])('config %j -> audit.strict = %s', (env, strict) => {
    const result = parseEnv({ ...BASE_ENV, ...env });
    if (!result.success) throw new Error(result.report);
    expect(result.config.audit.strict).toBe(strict);
  });
});