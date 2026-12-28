/**
 * Composition root + process lifecycle.
 *
 * The only file that reads the environment, opens connections and listens.
 */
import { DataSourceAdminService } from './application/services/dataSourceAdmin.service.js';
import { DataSourceRoutingService } from './application/services/dataSourceRouting.service.js';
import { dataSourceGuardsIndicator } from './infrastructure/database/dataSourceGuards.indicator.js';
import { LocalRuleLLMAdapter } from './infrastructure/llm/LocalRuleLLMAdapter.js';
import { SourceGatewayClient } from './infrastructure/internal/sourceGatewayClient.js';
import { PrismaDataSourceRepository } from './repository/dataSource.repository.js';
import { DATA_SOURCE_ROUTE_BUDGET_MS } from './app.js';
import { createServer, type Server } from 'node:http';
import { AnalyticsInfoService } from './application/services/analyticsInfo.service.js';
import { AnalyticsQueryService } from './application/services/analyticsQuery.service.js';
import { MAX_QUESTION_CHARS } from './presentation/validators/schemas/analyticsQuery.schema.js';
import { HealthService } from './application/services/health.service.js';
import { createApp } from './app.js';
import { JwtService } from './infrastructure/security/jwt.service.js';
import { closeRedis, connectRedisInBackground, createRedisClient, isRedisReady, redisHealthIndicator } from './infrastructure/cache/redis.js';
import { dumpSafeConfig, loadConfig } from './infrastructure/config/env.js';
import { closePostgres, createPostgresPool, postgresHealthIndicator } from './infrastructure/database/postgres.js';
import { InflightTracker } from './infrastructure/lifecycle/inflightTracker.js';
import { isDatabaseUnavailableError } from './infrastructure/database/dbErrors.js';
import { installProcessSafetyNet } from './infrastructure/lifecycle/processSafetyNet.js';
import { createLogger } from './infrastructure/logging/logger.js';
import { mcpHealthIndicator } from './infrastructure/mcp/mcpHealth.indicator.js';
import { MemorySlidingWindowStore } from './infrastructure/rateLimit/memorySlidingWindow.store.js';
import { RedisSlidingWindowStore } from './infrastructure/rateLimit/redisSlidingWindow.store.js';
import { ResilientRateLimitStore } from './infrastructure/rateLimit/resilient.store.js';
import { PRISMA_POOL_LIMITS, PrismaService } from './repository/prisma.service.js';
import { PrismaTokenRepository } from './repository/token.repository.js';
import { PrismaUserRepository } from './repository/user.repository.js';
import { LoginUseCase } from './application/use-cases/login.use-case.js';
import { LogoutUseCase } from './application/use-cases/logout.use-case.js';
import { RefreshTokenUseCase } from './application/use-cases/refresh-token.use-case.js';
import { Argon2PasswordHasher } from './infrastructure/security/password-hasher.js';
import { timingSafeCompare } from './infrastructure/security/security.utils.js';
import { hashToken } from './infrastructure/security/token-hash.util.js';
import { CleanupExpiredTokensUseCase } from './application/use-cases/cleanup-tokens.use-case.js';
import { startRecurringJob, type RecurringJob } from './infrastructure/jobs/recurringJob.js';
import { InternalTokenService } from './infrastructure/security/internal-token.service.js';
import { AnalyticsAgentOrchestrator } from './application/orchestrator/AnalyticsAgentOrchestrator.js';
import { LLMProviderFactory } from './infrastructure/llm/LLMProviderFactory.js';
import { MockMcpClient } from './infrastructure/mcp/MockMcpClient.js';
import { StreamableHttpMcpClient } from './infrastructure/mcp/StreamableHttpMcpClient.js';
import type { IMcpClient } from './domain/interfaces/IMcpClient.js';
import { validateToolArguments } from './infrastructure/security/injection-guard.js';
import { hostPrivacyFilter } from './infrastructure/security/security.utils.js';
import { SseStreamRegistry } from './presentation/http/sseStream.js';
import { PrismaMcpAuditRepository } from './repository/mcpAudit.repository.js';
import { PrismaQuerySessionTraceRepository } from './repository/querySessionTrace.repository.js';
import { SessionTraceRecorder } from './application/services/sessionTrace.js';
import { AdminUsersService } from './application/services/adminUsers.service.js';
import { DashboardService } from './application/services/dashboard.service.js';
import { MCP_CONTRACT_VERSION } from './domain/analytics/analytics.schemas.js';
import { DemoDashboardData } from './infrastructure/internal/demoDashboardData.js';
import { InternalRestClient, internalBaseUrl } from './infrastructure/internal/internalRestClient.js';
import { PrismaQuerySessionRepository } from './repository/querySession.repository.js';
import { ActiveLlmResolver } from './application/services/activeLlmResolver.js';
import { AiProviderAdminService } from './application/services/aiProviderAdmin.service.js';
import { createGatewayFetch } from './infrastructure/llm/gatewayEgress.js';
import { createProviderAdapters, REGISTRY_ENTRIES } from './infrastructure/llm/providers/providerRegistry.js';
import { createCredentialSealer } from './infrastructure/security/credentialSealer.js';
import { PrismaAdminAuditRepository } from './repository/adminAudit.repository.js';
import { PrismaLlmProviderConfigRepository } from './repository/llmProviderConfig.repository.js';

const SERVICE = 'datamind-host';

// ALB idle timeout is 60s, Nginx keepalive_timeout is typically 60-75s.
// The app must keep idle sockets open LONGER than the proxy, otherwise the proxy
// reuses a socket Node just closed and the client gets a random 502.
const KEEP_ALIVE_TIMEOUT_MS = 65_000;
// Must exceed keepAliveTimeout (Node requirement); also caps slow header delivery (Slowloris).
const HEADERS_TIMEOUT_MS = 66_000;
// Extra time on top of the drain window for closing Redis/Postgres before forcing exit.
const CLEANUP_GRACE_MS = 5_000;

function main(): void {
  const config = loadConfig();
  const logger = createLogger({
    level: config.server.logLevel,
    service: SERVICE,
    instanceId: config.server.instanceId,
    nodeEnv: config.server.nodeEnv,
  });

  logger.debug({ config: dumpSafeConfig(config) }, 'configuration loaded');

  // ---- Infrastructure ----
  const redis = createRedisClient({ url: config.redis.url, logger, connectionName: `${SERVICE}:${config.server.instanceId}` });
  connectRedisInBackground(redis, logger);
  const pgPool = createPostgresPool({
    url: config.database.url,
    logger,
    applicationName: SERVICE,
    ...PRISMA_POOL_LIMITS,
  });
  // Shares pgPool, so the readiness probe checks the connections Prisma uses.
  const prisma = PrismaService.create(pgPool);

  const memoryStore = new MemorySlidingWindowStore();
  const rateLimitStore = new ResilientRateLimitStore(
    new RedisSlidingWindowStore(redis),
    memoryStore,
    () => isRedisReady(redis),
    logger,
  );

  // Host -> FastMCP service tokens: minted fresh for every MCP HTTP request (60 s TTL).
  const internalTokens = new InternalTokenService(config.internal.serviceSecret);
  if (config.internal.usingFallbackSecret) {
    logger.warn('INTERNAL_SERVICE_SECRET not set; falling back to JWT_ACCESS_SECRET (development only)');
  }

  // ---- MCP mode (decision: no silent fallback between modes) ----
  // demo: built-in mock data, every response says meta.demoFallbackMode: true.
  // live: the real server over Streamable HTTP; if it is down, queries get 503 MCP_UNAVAILABLE.
  const mcpMode = config.mcp.demoFallbackMode ? 'demo' : 'live';
  const mcp: IMcpClient = config.mcp.demoFallbackMode
    ? new MockMcpClient()
    : new StreamableHttpMcpClient({
        url: config.mcp.serverUrl,
        // dms (MCP 1.3.0) only on per-call user requests of a run bound to an external source.
        issueToken: (subject, role, dms) => internalTokens.generateInternalMcpToken(subject, role, dms),
        timeoutMs: config.mcp.timeoutMs,
        logger,
      });

  const dataSourceRepository = new PrismaDataSourceRepository(prisma.client);
  const healthService = new HealthService(
    [
      postgresHealthIndicator(pgPool),
      // Redis down = degraded (per-instance limits), not unready.
      redisHealthIndicator(redis, false),
      // The MCP backend in use is critical in both modes (the mock is always up).
      mcpHealthIndicator(mcp, true),
      // External Data Sources Extension: the append-only guard triggers (degraded when missing).
      dataSourceGuardsIndicator(dataSourceRepository),
    ],
    undefined,
    { mcpMode },
  );

  const jwtService = new JwtService({
    accessSecret: config.jwt.accessSecret,
    refreshSecret: config.jwt.refreshSecret,
    accessExpiresIn: config.jwt.accessExpiresIn,
    refreshExpiresIn: config.jwt.refreshExpiresIn,
    issuer: config.jwt.issuer,
    audience: config.jwt.audience,
  });

  const users = new PrismaUserRepository(prisma.client);
  const tokens = new PrismaTokenRepository(prisma.client);
  const hasher = new Argon2PasswordHasher();
  // Compute the dummy hash now so the first unknown-user login is not measurably faster.
  hasher.warmUp().catch((error: unknown) => logger.error({ err: error }, 'argon2 warm-up failed'));


  // Refresh-token retention cleanup (idempotent; safe on every instance).
  const cleanupTokens = new CleanupExpiredTokensUseCase({
    tokens,
    logger,
    retentionDays: config.maintenance.tokenRetentionDays,
    isDatabaseUnavailable: isDatabaseUnavailableError,
  });
  const cleanupJob: RecurringJob | undefined =
    config.maintenance.tokenCleanupIntervalMs > 0
      ? startRecurringJob({
          name: 'refresh-token-cleanup',
          intervalMs: config.maintenance.tokenCleanupIntervalMs,
          run: () => cleanupTokens.execute(),
          logger,
        })
      : undefined;

  // ---- Analytics agent ----
  // Built at startup so a bad LLM configuration fails here, not on the first question.
  const llm = LLMProviderFactory.create(config.llm);
  // Admin-managed AI providers (AI_PROVIDER_MANAGEMENT.md): the active configuration wins
  // over LLM_PROVIDER; with none active the environment service above is used.
  const llmConfigs = new PrismaLlmProviderConfigRepository(prisma.client);
  const keyring = config.llm.credentialKeyring;
  const sealer = keyring ? createCredentialSealer(keyring) : undefined;
  // Custom gateways (anthropic) only through the guarded fetch with the operator allowlist.
  const providerAdapters = createProviderAdapters({
    gatewayFetch: createGatewayFetch({ allowedHosts: config.llm.gatewayAllowedHosts }),
  });
  const llmResolver = new ActiveLlmResolver({
    repository: llmConfigs,
    ...(sealer ? { sealer } : {}),
    adapters: providerAdapters,
    environment: llm,
    timeoutMs: config.llm.timeoutMs,
    logger,
  });
  // Initial load in the background; a failed load is logged with its reason code and the
  // server still starts (questions then answer 503 LLM_NOT_AVAILABLE, never another provider).
  llmResolver
    .initialize()
    .then((state) =>
      logger.info(
        state.ok
          ? { llmProvider: state.snapshot.provider, llmModel: state.snapshot.modelId, source: state.snapshot.source, revision: state.snapshot.revision }
          : { llmProvider: state.unavailable.provider, reason: state.unavailable.reason, revision: state.unavailable.revision },
        state.ok ? 'active AI provider loaded' : 'active AI provider not available',
      ),
    )
    .catch((error: unknown) => logger.error({ err: error }, 'active AI provider state could not be read at startup'));
  if (!keyring) logger.info('LLM_CREDENTIALS_KEYS not set; admin AI provider key storage is not configured');
  const sessions = new PrismaQuerySessionRepository(prisma.client);
  const audit = new PrismaMcpAuditRepository(prisma.client);
  // P6-06: the observable trace of every session (additive table query_session_events).
  const traces = new PrismaQuerySessionTraceRepository(prisma.client);
  const agent = new AnalyticsAgentOrchestrator({
    resolveLlm: () => llmResolver.current(),
    // EDS section 6: external sources without AI-processing permission run on local-rule.
    localLlm: new LocalRuleLLMAdapter(),
    mcp,
    audit,
    guard: validateToolArguments,
    privacy: hostPrivacyFilter,
    logger,
    maxSteps: config.llm.maxAgentSteps,
    mcpTimeoutMs: config.mcp.timeoutMs,
    auditStrict: config.audit.strict,
  });
  logger.info(
    { environmentLlmProvider: llm.provider, environmentLlmModel: llm.model, mcpMode, mcpUrl: mcpMode === 'live' ? config.mcp.serverUrl : undefined },
    'analytics agent configured',
  );
  const streams = new SseStreamRegistry();

  const inflight = new InflightTracker();
  // P6-05: one data source, chosen by DEMO_FALLBACK_MODE; demo fixtures are never mixed with live data.
  const dashboardService = new DashboardService({
    source: config.mcp.demoFallbackMode
      ? new DemoDashboardData()
      : new InternalRestClient({
          baseUrl: internalBaseUrl(config.mcp.serverUrl),
          issueToken: (subject, role) => internalTokens.generateInternalMcpToken(subject, role),
          timeoutMs: config.mcp.timeoutMs,
          logger,
        }),
    readiness: () => healthService.readiness(),
    settings: {
      contractVersion: MCP_CONTRACT_VERSION,
      llm: { provider: llm.provider, model: llm.model ?? null, configured: true },
    },
    llmStatus: () => llmResolver.status(),
    logger,
  });

  // External Data Sources Extension: the Host registry plus the Python source
  // API. The Host never holds DATA_SOURCE_MASTER_KEYS; Python seals credentials.
  const sourceGateway = new SourceGatewayClient({
    baseUrl: internalBaseUrl(config.mcp.serverUrl),
    issueToken: (subject, role) => internalTokens.generateInternalMcpToken(subject, role),
    timeoutMs: DATA_SOURCE_ROUTE_BUDGET_MS - 5_000,
    logger,
  });
  // Per-session routing: grant checks, the source snapshot and loading into Python.
  const dataSourceRouting = new DataSourceRoutingService({ repository: dataSourceRepository, gateway: sourceGateway, logger });
  const dataSourcesService = new DataSourceAdminService({
    repository: dataSourceRepository,
    gateway: sourceGateway,
    audit: new PrismaAdminAuditRepository(prisma.client),
    logger,
    internalStatus: async (principal, context) => {
      const status = await dashboardService.systemStatus(principal, context);
      return {
        hostDatabase: status.components.hostDatabase,
        businessPostgres: status.components.businessPostgres,
        mongodb: status.components.mongodb,
      };
    },
  });
  const app = createApp({
    config,
    logger,
    rateLimitStore,
    healthService,
    tokenVerifier: jwtService,
    analyticsQueryService: new AnalyticsQueryService({
      limits: {
        maxPromptTokens: config.llm.maxPromptTokens,
        agentTimeoutMs: config.server.agentStreamTimeoutMs,
        maxConcurrentPerUser: config.llm.maxConcurrentQueriesPerUser,
      },
      agent,
      sessions,
      traces: new SessionTraceRecorder(traces, logger),
      logger,
      sources: dataSourceRouting,
    }),
    analyticsInfoService: new AnalyticsInfoService(
      {
        mode: mcpMode,
        llmProvider: llm.provider,
        llmStatus: () => llmResolver.status(),
        maxQuestionChars: MAX_QUESTION_CHARS,
        maxQuestionTokens: config.llm.maxPromptTokens,
        maxAgentSteps: config.llm.maxAgentSteps,
        streamTimeoutMs: config.server.agentStreamTimeoutMs,
      },
      sessions,
      { audit, traces },
      async (id) => (await dataSourceRepository.find(id))?.name ?? null,
    ),
    adminUsersService: new AdminUsersService({ users, tokens, hasher, logger }),
    aiProvidersService: new AiProviderAdminService({
      repository: llmConfigs,
      audit: new PrismaAdminAuditRepository(prisma.client),
      ...(sealer ? { sealer } : {}),
      adapters: providerAdapters,
      registry: REGISTRY_ENTRIES,
      resolver: llmResolver,
      logger,
      llmTimeoutMs: config.llm.timeoutMs,
      auditStrict: config.audit.strict,
      gatewayAllowedHosts: config.llm.gatewayAllowedHosts,
    }),
    dashboardService,
    dataSourcesService,
    dataSourceRouting,
    auth: {
      login: new LoginUseCase({ users, tokens, hasher, tokenService: jwtService, hashToken, logger }),
      refresh: new RefreshTokenUseCase({ users, tokens, tokenService: jwtService, hashToken, timingSafeCompare, logger }),
      logout: new LogoutUseCase({ tokens, tokenService: jwtService, hashToken, logger }),
      users,
    },
    inflight,
    streams,
  });

  // ---- HTTP server ----
  const server = createServer(app);
  server.keepAliveTimeout = KEEP_ALIVE_TIMEOUT_MS;
  server.headersTimeout = HEADERS_TIMEOUT_MS;
  // Hard cap for the full request (headers + body); the app enforces its own budget earlier.
  server.requestTimeout = config.server.requestTimeoutMs + 5_000;
  server.maxHeadersCount = 100;

  server.on('error', (error: NodeJS.ErrnoException) => {
    logger.fatal({ err: error }, 'http server error');
    process.exit(1);
  });

  server.listen(config.server.port, () => {
    logger.info(
      { port: config.server.port, apiPrefix: config.server.apiPrefix, trustProxy: config.server.trustProxy },
      'datamind host listening',
    );
  });

  // ---- Graceful shutdown ----
  // Runs once (the safety net guarantees it); exits with getExitCode() at the end.
  const runShutdown = async (reason: string, getExitCode: () => number): Promise<void> => {
    const drainMs = config.server.shutdownDrainTimeoutMs;
    logger.info({ reason, inflight: inflight.inflight, drainMs }, 'shutdown started');

    // Safety net: if anything below hangs, exit anyway.
    const force = setTimeout(() => {
      logger.fatal({ inflight: inflight.inflight }, 'shutdown timed out; forcing exit');
      process.exit(1);
    }, drainMs + CLEANUP_GRACE_MS);
    force.unref();

    // 1. Readiness flips to 503 and responses carry `Connection: close`.
    healthService.markDraining();
    // Open analytics streams outlive the drain window: end each with `event: error` (503) now,
    // which also aborts the agent runs behind them (sessions end 'aborted').
    const closedStreams = streams.closeAll();
    if (closedStreams > 0) logger.info({ closedStreams }, 'open analytics streams ended for shutdown');
    // Stop scheduling maintenance; an in-flight run finishes before the DB closes (step 4).
    const jobStopped = cleanupJob?.stop() ?? Promise.resolve();

    // 2. Stop accepting new connections; drop idle keep-alive sockets.
    const closed = closeServer(server);
    server.closeIdleConnections();

    // 3. Let in-flight LLM/MCP requests finish, bounded by the drain window.
    const drained = await inflight.drain(drainMs);
    if (!drained) logger.warn({ inflight: inflight.inflight }, 'drain window expired; closing remaining connections');
    server.closeAllConnections();
    await closed;

    // 4. Close shared resources.
    await jobStopped.catch(() => undefined);
    // Prisma first (it releases its pool clients), then the shared pool itself.
    const results = await Promise.allSettled([
      closeRedis(redis),
      prisma.disconnect().finally(() => closePostgres(pgPool)),
      // Ends the MCP session (DELETE) and the connection; streams were already closed above.
      mcp.close?.() ?? Promise.resolve(),
    ]);
    memoryStore.dispose();
    for (const result of results) {
      if (result.status === 'rejected') logger.warn({ err: result.reason }, 'resource close failed');
    }

    const exitCode = getExitCode();
    logger.info({ exitCode }, 'shutdown complete');
    logger.flush();
    process.exit(exitCode);
  };

  // SIGTERM/SIGINT -> exit 0; uncaughtException/unhandledRejection -> fatal log, drain, exit 1.
  installProcessSafetyNet({ process, logger, runShutdown });
}

function closeServer(server: Server): Promise<void> {
  return new Promise((resolve) => {
    server.close(() => resolve());
  });
}

try {
  main();
} catch (error) {
  // The logger may not exist yet (it is built from config), so write to stderr directly.
  process.stderr.write(`startup failed: ${error instanceof Error ? error.stack : String(error)}\n`);
  process.exit(1);
}
