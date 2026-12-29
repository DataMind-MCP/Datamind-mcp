import jwt from 'jsonwebtoken';
import { Writable } from 'node:stream';
import type { HealthIndicator } from '../src/application/ports/health.port.js';
import type { RateLimitStore } from '../src/application/ports/rateLimit.port.js';
import type { AnalyticsAgent, AgentRunResult } from '../src/application/ports/agent.port.js';
import { AnalyticsInfoService } from '../src/application/services/analyticsInfo.service.js';
import { AnalyticsQueryService } from '../src/application/services/analyticsQuery.service.js';
import { HealthService } from '../src/application/services/health.service.js';
import { createApp } from '../src/app.js';
import { JwtService } from '../src/infrastructure/security/jwt.service.js';
import { parseEnv, type AppConfig } from '../src/infrastructure/config/env.js';
import { InflightTracker } from '../src/infrastructure/lifecycle/inflightTracker.js';
import { createLogger } from '../src/infrastructure/logging/logger.js';
import { MemorySlidingWindowStore } from '../src/infrastructure/rateLimit/memorySlidingWindow.store.js';
import type { Role } from '../src/domain/policies/rbac.policy.js';
import type { AuthClock } from '../src/application/use-cases/auth.types.js';
import { LoginUseCase } from '../src/application/use-cases/login.use-case.js';
import { LogoutUseCase } from '../src/application/use-cases/logout.use-case.js';
import { RefreshTokenUseCase } from '../src/application/use-cases/refresh-token.use-case.js';
import type { Logger } from '../src/infrastructure/logging/logger.js';
import { Argon2PasswordHasher } from '../src/infrastructure/security/password-hasher.js';
import { timingSafeCompare } from '../src/infrastructure/security/security.utils.js';
import { hashToken } from '../src/infrastructure/security/token-hash.util.js';
import { InMemoryTokenRepository, InMemoryUserRepository } from './fakes/inMemoryRepositories.js';
import {
  InMemoryAuditRepository,
  InMemoryQuerySessionRepository,
  InMemoryTraceRepository,
} from './fakes/inMemoryAgentStores.js';
import { SessionTraceRecorder } from '../src/application/services/sessionTrace.js';
import { AdminUsersService } from '../src/application/services/adminUsers.service.js';
import { DashboardService } from '../src/application/services/dashboard.service.js';
import type { DashboardDataSource } from '../src/application/ports/dashboardData.port.js';
import { DemoDashboardData } from '../src/infrastructure/internal/demoDashboardData.js';
import { AnalyticsAgentOrchestrator, type RunLlm } from '../src/application/orchestrator/AnalyticsAgentOrchestrator.js';
import { ActiveLlmResolver } from '../src/application/services/activeLlmResolver.js';
import { AiProviderAdminService } from '../src/application/services/aiProviderAdmin.service.js';
import type { AiProviderAdapters } from '../src/application/ports/aiProviders.port.js';
import type { ILLMService } from '../src/domain/interfaces/ILLMService.js';
import { PROVIDER_ADAPTERS, REGISTRY_ENTRIES } from '../src/infrastructure/llm/providers/providerRegistry.js';
import type { CredentialKeyring } from '../src/infrastructure/security/credentialKeyring.js';
import { createCredentialSealer } from '../src/infrastructure/security/credentialSealer.js';
import { InMemoryAdminAuditRepository, InMemoryLlmProviderConfigRepository } from './fakes/inMemoryLlmProviderStores.js';
import { LocalRuleLLMAdapter } from '../src/infrastructure/llm/LocalRuleLLMAdapter.js';
import { MockMcpClient } from '../src/infrastructure/mcp/MockMcpClient.js';
import { validateToolArguments } from '../src/infrastructure/security/injection-guard.js';
import { hostPrivacyFilter } from '../src/infrastructure/security/security.utils.js';
import { SseStreamRegistry } from '../src/presentation/http/sseStream.js';

export const ACCESS_SECRET = 'test-access-secret-0123456789abcdefghij';

export const BASE_ENV: Record<string, string> = {
  NODE_ENV: 'test',
  PORT: '4000',
  API_PREFIX: '/api/v1',
  TRUST_PROXY: '1',
  CORS_ORIGIN: 'http://localhost:5173',
  INSTANCE_ID: 'test-instance-1',
  DATABASE_URL: 'postgresql://user:pass@localhost:5432/datamind',
  REDIS_URL: 'redis://localhost:6379',
  JWT_ACCESS_SECRET: ACCESS_SECRET,
  JWT_REFRESH_SECRET: 'test-refresh-secret-abcdefghij0123456789',
  MCP_SERVER_URL: 'http://localhost:8000',
  LLM_API_KEY: 'sk-test-key',
};

/** Minimal valid canonical agent result (what a fake agent returns). */
export const agentResult = (summary: string): AgentRunResult => ({
  summary,
  tableData: null,
  chartConfig: null,
  executionTrace: [],
  meta: { demoFallbackMode: true, llmProvider: 'local-rule' },
});

export function testConfig(overrides: Record<string, string> = {}): AppConfig {
  const result = parseEnv({ ...BASE_ENV, ...overrides });
  if (!result.success) throw new Error(result.report);
  return result.config;
}

export const silentLogger = () =>
  createLogger({ level: 'silent', service: 'test', instanceId: 'test', nodeEnv: 'test' });

/** Captures log lines as parsed JSON objects. */
export function captureLogger() {
  const lines: Record<string, unknown>[] = [];
  const destination = new Writable({
    write(chunk: Buffer, _enc, done) {
      for (const line of chunk.toString().split('\n').filter(Boolean)) lines.push(JSON.parse(line));
      done();
    },
  });
  const logger = createLogger({ level: 'info', service: 'test', instanceId: 'test', nodeEnv: 'test', destination });
  return { logger, lines };
}

export const indicator = (name: string, critical: boolean, healthy: boolean): HealthIndicator => ({
  name,
  critical,
  check: async () => {
    if (!healthy) throw new Error(`${name} down`);
  },
});

export interface TestAppOptions {
  readonly env?: Record<string, string>;
  readonly indicators?: readonly HealthIndicator[];
  readonly store?: RateLimitStore;
  readonly agent?: AnalyticsAgent;
  readonly sessions?: InMemoryQuerySessionRepository;
  readonly traces?: InMemoryTraceRepository;
  /** P6-05 data source; default the demo fixtures (offline). */
  readonly dataSource?: DashboardDataSource;
  /** External Data Sources Extension admin service (in-memory fakes in tests). */
  readonly dataSources?: import('../src/application/services/dataSourceAdmin.service.js').DataSourceAdminService;
  /** External Data Sources Extension: per-session routing and source names. */
  readonly routing?: import('../src/application/services/dataSourceRouting.service.js').DataSourceRoutingService;
  readonly sourceName?: (id: string) => Promise<string | null>;
  readonly hasher?: Argon2PasswordHasher;
  readonly clock?: AuthClock;
  readonly logger?: Logger;
  /** Admin-managed AI providers. Default: no keyring, the real adapters (never called), env = local-rule. */
  readonly aiProviders?: {
    readonly keyring?: CredentialKeyring;
    readonly adapters?: AiProviderAdapters;
    readonly repository?: InMemoryLlmProviderConfigRepository;
    readonly audit?: InMemoryAdminAuditRepository;
    readonly environment?: ILLMService;
    readonly cacheMs?: number;
    readonly auditStrict?: boolean;
  };
}

/** Low-cost argon2 for speed; production parameters are tested in security.test.ts. */
export const FAST_HASHER = new Argon2PasswordHasher({ memoryCost: 4096, timeCost: 1, parallelism: 1 });

export function buildTestApp(options: TestAppOptions = {}) {
  const config = testConfig(options.env);
  const logger = options.logger ?? silentLogger();
  const healthService = new HealthService(options.indicators ?? [indicator('postgres', true, true)], 500);
  const store = options.store ?? new MemorySlidingWindowStore();
  const inflight = new InflightTracker();
  const users = new InMemoryUserRepository();
  const tokens = new InMemoryTokenRepository();
  const hasher = options.hasher ?? FAST_HASHER;
  const tokenService = jwtServiceFor(config);
  const sessions = options.sessions ?? new InMemoryQuerySessionRepository();
  const streams = new SseStreamRegistry();
  const audit = new InMemoryAuditRepository();
  const traces = options.traces ?? new InMemoryTraceRepository();
  const ai = options.aiProviders ?? {};
  const aiAudit = ai.audit ?? new InMemoryAdminAuditRepository();
  const aiRepository = ai.repository ?? new InMemoryLlmProviderConfigRepository(aiAudit);
  const sealer = ai.keyring ? createCredentialSealer(ai.keyring) : undefined;
  const adapters = ai.adapters ?? PROVIDER_ADAPTERS;
  const llmResolver = new ActiveLlmResolver({
    repository: aiRepository,
    ...(sealer ? { sealer } : {}),
    adapters,
    environment: ai.environment ?? new LocalRuleLLMAdapter(),
    timeoutMs: config.llm.timeoutMs,
    logger,
    ...(ai.cacheMs === undefined ? {} : { cacheMs: ai.cacheMs }),
  });
  const aiProvidersService = new AiProviderAdminService({
    repository: aiRepository,
    audit: aiAudit,
    ...(sealer ? { sealer } : {}),
    adapters,
    registry: REGISTRY_ENTRIES,
    resolver: llmResolver,
    logger,
    llmTimeoutMs: config.llm.timeoutMs,
    auditStrict: ai.auditStrict ?? false,
  });
  const analyticsQueryService = new AnalyticsQueryService({
    limits: {
      maxPromptTokens: config.llm.maxPromptTokens,
      agentTimeoutMs: config.server.agentStreamTimeoutMs,
      maxConcurrentPerUser: config.llm.maxConcurrentQueriesPerUser,
    },
    // Default: the real agent in demo mode (offline rule engine + mock MCP data), as server.ts wires it.
    agent: options.agent ?? demoAgent(audit, logger, () => llmResolver.current()),
    sessions,
    traces: new SessionTraceRecorder(traces, logger),
    logger,
    ...(options.routing ? { sources: options.routing } : {}),
  });
  const app = createApp({
    config,
    logger,
    rateLimitStore: store,
    healthService,
    tokenVerifier: tokenService,
    analyticsQueryService,
    analyticsInfoService: new AnalyticsInfoService(
      {
        mode: 'demo',
        llmProvider: 'local-rule',
        llmStatus: () => llmResolver.status(),
        maxQuestionChars: 8_000,
        maxQuestionTokens: config.llm.maxPromptTokens,
        maxAgentSteps: config.llm.maxAgentSteps,
        streamTimeoutMs: config.server.agentStreamTimeoutMs,
      },
      sessions,
      { audit, traces },
      options.sourceName,
    ),
    adminUsersService: new AdminUsersService({ users, tokens, hasher, logger }),
    dashboardService: new DashboardService({
      source: options.dataSource ?? new DemoDashboardData(),
      readiness: () => healthService.readiness(),
      settings: { contractVersion: '1.1.0', llm: { provider: 'local-rule', model: null, configured: true } },
      llmStatus: () => llmResolver.status(),
      logger,
    }),
    aiProvidersService,
    ...(options.dataSources ? { dataSourcesService: options.dataSources } : {}),
    ...(options.routing ? { dataSourceRouting: options.routing } : {}),
    auth: {
      login: new LoginUseCase({ users, tokens, hasher, tokenService, hashToken, logger }),
      refresh: new RefreshTokenUseCase({
        users,
        tokens,
        tokenService,
        hashToken,
        timingSafeCompare,
        logger,
        ...(options.clock ? { clock: options.clock } : {}),
      }),
      logout: new LogoutUseCase({ tokens, tokenService, hashToken, logger }),
      users,
    },
    inflight,
    streams,
  });

  /** Seed a user directly into the in-memory repository. */
  const addUser = async (email: string, password: string, role: Role, isActive = true) => {
    const user = await users.create({ email, passwordHash: await hasher.hash(password), role });
    return isActive ? user : ((await users.updateStatus(user.id, false)) ?? user);
  };

  return {
    app,
    config,
    healthService,
    store,
    inflight,
    users,
    tokens,
    tokenService,
    addUser,
    sessions,
    streams,
    audit,
    traces,
    analyticsQueryService,
    llmResolver,
    aiRepository,
    aiAudit,
    aiProvidersService,
  };
}

/**
 * The orchestrator with mock MCP data (no network, deterministic): the offline
 * rule engine, or the active-provider snapshot when `resolveLlm` is given.
 */
export function demoAgent(
  audit = new InMemoryAuditRepository(),
  logger: Logger = silentLogger(),
  resolveLlm?: () => Promise<RunLlm>,
): AnalyticsAgentOrchestrator {
  return new AnalyticsAgentOrchestrator({
    ...(resolveLlm ? { resolveLlm } : { llm: new LocalRuleLLMAdapter() }),
    mcp: new MockMcpClient({ latencyMs: 0 }),
    audit,
    guard: validateToolArguments,
    privacy: hostPrivacyFilter,
    logger,
    maxSteps: 4,
    mcpTimeoutMs: 5_000,
  });
}

export const jwtServiceFor = (config: AppConfig): JwtService =>
  new JwtService({
    accessSecret: config.jwt.accessSecret,
    refreshSecret: config.jwt.refreshSecret,
    accessExpiresIn: config.jwt.accessExpiresIn,
    refreshExpiresIn: config.jwt.refreshExpiresIn,
    issuer: config.jwt.issuer,
    audience: config.jwt.audience,
  });

/** Hand-signed access token, so tests can forge invalid variants. */
export function signAccessToken(userId: string, role: Role, overrides: jwt.SignOptions = {}, extra: object = {}): string {
  return jwt.sign({ role, email: `${userId}@example.com`, type: 'access', ...extra }, ACCESS_SECRET, {
    algorithm: 'HS256',
    subject: userId,
    issuer: 'datamind-host',
    audience: 'datamind-api',
    expiresIn: '5m',
    ...overrides,
  });
}
