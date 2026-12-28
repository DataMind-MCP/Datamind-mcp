/**
 * Express application factory. Pure wiring: no I/O, no listen(), no globals,
 * so tests can build an app with in-memory doubles.
 *
 * Middleware order is deliberate:
 *  1. trace + instance id + access log + request context (everything is traceable)
 *  2. security headers and CORS (applied even to rejected/rate-limited responses)
 *  3. health probes (never rate limited: a flood must not make the LB evict
 *     healthy instances)
 *  4. global rate limit BEFORE body parsing (floods are dropped without parsing bodies)
 *  5. body parsing with a hard 15kb cap, cookies, parameter-pollution guard,
 *     SQL/NoSQL injection guard
 *  6. routes, 404, single error handler
 */
import cookieParser from 'cookie-parser';
import cors, { type CorsOptions } from 'cors';
import express, { type Express, type RequestHandler } from 'express';
import helmet from 'helmet';
import hpp from 'hpp';
import type { AnalyticsInfoService } from './application/services/analyticsInfo.service.js';
import type { AnalyticsQueryService } from './application/services/analyticsQuery.service.js';
import type { HealthService } from './application/services/health.service.js';
import type { RateLimitStore } from './application/ports/rateLimit.port.js';
import type { AccessTokenVerifier } from './application/ports/auth.port.js';
import type { AppConfig } from './infrastructure/config/env.js';
import type { InflightTracker } from './infrastructure/lifecycle/inflightTracker.js';
import type { Logger } from './infrastructure/logging/logger.js';
import { authenticate } from './presentation/middlewares/authenticate.middleware.js';
import { correlationIdMiddleware, CORRELATION_HEADER } from './presentation/middlewares/correlationId.middleware.js';
import { globalErrorHandler, notFoundHandler } from './presentation/middlewares/errorHandler.middleware.js';
import { injectionGuard } from './presentation/middlewares/injectionGuard.middleware.js';
import { instanceIdMiddleware, INSTANCE_HEADER } from './presentation/middlewares/instanceId.middleware.js';
import { globalRateLimiter, ipRateLimiter, userRateLimiter } from './presentation/middlewares/rateLimiter.middleware.js';
import { requestContextMiddleware } from './presentation/middlewares/requestContext.middleware.js';
import { requestLoggerMiddleware } from './presentation/middlewares/requestLogger.middleware.js';
import { ANALYTICS_QUERY_PATH, analyticsQueryRoutes } from './presentation/routes/v1/analyticsQuery.routes.js';
import type { SseStreamRegistry } from './presentation/http/sseStream.js';
import { authRoutes } from './presentation/routes/v1/auth.routes.js';
import { createAuthController } from './presentation/controllers/auth.controller.js';
import type { LoginUseCase } from './application/use-cases/login.use-case.js';
import type { LogoutUseCase } from './application/use-cases/logout.use-case.js';
import type { RefreshTokenUseCase } from './application/use-cases/refresh-token.use-case.js';
import type { IUserRepository } from './domain/interfaces/IUserRepository.js';
import { healthRoutes } from './presentation/routes/health.routes.js';
import type { AdminUsersService } from './application/services/adminUsers.service.js';
import { createAdminUsersController } from './presentation/controllers/adminUsers.controller.js';
import { adminUsersRoutes } from './presentation/routes/v1/adminUsers.routes.js';
import type { DashboardService } from './application/services/dashboard.service.js';
import { createDashboardController } from './presentation/controllers/dashboard.controller.js';
import { dashboardRoutes } from './presentation/routes/v1/dashboard.routes.js';
import { AI_PROVIDER_CHECK_TIMEOUT_MS, type AiProviderAdminService } from './application/services/aiProviderAdmin.service.js';
import { createAiProvidersController } from './presentation/controllers/aiProviders.controller.js';
import { AI_PROVIDERS_PATH, aiProvidersRoutes } from './presentation/routes/v1/aiProviders.routes.js';
import type { DataSourceAdminService } from './application/services/dataSourceAdmin.service.js';
import type { DataSourceRoutingService } from './application/services/dataSourceRouting.service.js';
import { createDataSourcesController } from './presentation/controllers/dataSources.controller.js';
import { DATA_SOURCES_PATH, dataSourcesRoutes } from './presentation/routes/v1/dataSources.routes.js';

export const JSON_BODY_LIMIT = '15kb';
/** admin.dataSources.* bodies carry mapping documents (value maps), so they get a larger cap. */
export const DATA_SOURCE_BODY_LIMIT = '128kb';
/** Source checks contact an external database through Python (connect timeout up to 60 s). */
export const DATA_SOURCE_ROUTE_BUDGET_MS = 75_000;
/** Backstop on the agent route, after its own AGENT_STREAM_TIMEOUT_MS deadline. */
export const AGENT_ROUTE_GRACE_MS = 5_000;
/** AI-provider admin routes: at least one provider check (15 s) plus this, so the check reports its own timeout. */
export const AI_PROVIDER_ROUTE_GRACE_MS = 5_000;
/**
 * Body values not pattern-scanned by the injection guard: passwords, the prompt
 * (own firewall) and AI provider keys (opaque secrets, sealed and never put in
 * a query). Keys themselves are still checked everywhere.
 */
export const INJECTION_SCAN_SKIP_KEYS: readonly string[] = ['password', 'prompt', 'apiKey'];

export interface AppDependencies {
  readonly config: AppConfig;
  readonly logger: Logger;
  readonly rateLimitStore: RateLimitStore;
  readonly healthService: HealthService;
  readonly tokenVerifier: AccessTokenVerifier;
  readonly analyticsQueryService: AnalyticsQueryService;
  readonly analyticsInfoService: AnalyticsInfoService;
  /** P6-07 user administration (ADMIN only). */
  readonly adminUsersService: AdminUsersService;
  /** P6-05 overview, customers, churn and system status (live or demo, never both). */
  readonly dashboardService: DashboardService;
  /** REST 1.1.0 Settings -> AI Providers (ADMIN only). */
  readonly aiProvidersService: AiProviderAdminService;
  /** REST 1.2.0 Data Sources (ADMIN only); absent in tests that do not need it. */
  readonly dataSourcesService?: DataSourceAdminService;
  /** REST 1.2.0 analytics.dataSources: selectable sources (absent: internal only). */
  readonly dataSourceRouting?: Pick<DataSourceRoutingService, 'selectable'>;
  readonly auth: {
    readonly login: LoginUseCase;
    readonly refresh: RefreshTokenUseCase;
    readonly logout: LogoutUseCase;
    readonly users: IUserRepository;
  };
  readonly inflight: InflightTracker;
  /** Open SSE streams, ended with `event: error` on shutdown. */
  readonly streams: SseStreamRegistry;
}

function corsOptions(origins: readonly string[]): CorsOptions {
  const wildcard = origins.includes('*');
  const allowed = new Set(origins);
  return {
    // Exact-match allow-list; a reflected or regex origin would be a CSRF/credential leak.
    origin: wildcard ? '*' : (origin, callback) => callback(null, origin === undefined || allowed.has(origin)),
    // Credentials (refresh cookie) are only possible with explicit origins.
    credentials: !wildcard,
    // PATCH and DELETE: admin.aiProviders.update and admin.aiProviders.remove (REST 1.1.0).
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    // Accept is listed explicitly for the SSE request (Accept: text/event-stream).
    allowedHeaders: ['Authorization', 'Content-Type', 'Accept', CORRELATION_HEADER],
    exposedHeaders: [
      CORRELATION_HEADER,
      INSTANCE_HEADER,
      'Retry-After',
      'X-RateLimit-Limit',
      'X-RateLimit-Remaining',
      'X-RateLimit-Reset',
    ],
    maxAge: 600,
  };
}

export function createApp(deps: AppDependencies): Express {
  const { config, logger, rateLimitStore: store } = deps;
  const { server, rateLimit } = config;
  const app = express();

  // Trust exactly N proxy hops so req.ip = the real client, not the LB.
  // A number (not `true`) prevents clients from spoofing X-Forwarded-For.
  app.set('trust proxy', server.trustProxy);
  app.disable('x-powered-by');
  app.set('etag', false);
  app.set('json escape', true);

  app.use(correlationIdMiddleware);
  app.use(instanceIdMiddleware(server.instanceId, server.exposeInstanceId));
  app.use(requestLoggerMiddleware(logger));
  const agentRoute = `${server.apiPrefix}${ANALYTICS_QUERY_PATH}`;
  const aiProvidersRoute = `${server.apiPrefix}${AI_PROVIDERS_PATH}`;
  const dataSourcesRoute = `${server.apiPrefix}${DATA_SOURCES_PATH}`;
  const aiProvidersBudgetMs = Math.max(server.requestTimeoutMs, AI_PROVIDER_CHECK_TIMEOUT_MS + AI_PROVIDER_ROUTE_GRACE_MS);
  app.use(
    requestContextMiddleware({
      inflight: deps.inflight,
      timeoutMs: server.requestTimeoutMs,
      // The agent route is exempt from REQUEST_TIMEOUT_MS: it runs under AGENT_STREAM_TIMEOUT_MS.
      // AI-provider admin routes call the provider (up to 15 s per check).
      timeoutFor: (req) => {
        if (req.method === 'POST' && req.path === agentRoute) return server.agentStreamTimeoutMs + AGENT_ROUTE_GRACE_MS;
        if (req.path.startsWith(aiProvidersRoute)) return aiProvidersBudgetMs;
        if (req.path.startsWith(dataSourcesRoute)) return Math.max(server.requestTimeoutMs, DATA_SOURCE_ROUTE_BUDGET_MS);
        return undefined;
      },
      isDraining: () => deps.healthService.isDraining(),
    }),
  );

  app.use(
    helmet({
      // JSON-only API: nothing may be loaded or framed.
      contentSecurityPolicy: { directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } },
      crossOriginResourcePolicy: { policy: 'same-site' },
      hsts: server.isProduction ? { maxAge: 31_536_000, includeSubDomains: true } : false,
    }),
  );
  app.use(cors(corsOptions(server.corsOrigins)));

  const api = express.Router();
  api.use('/health', healthRoutes(deps.healthService));

  api.use(globalRateLimiter({ store, logger, ...rateLimit.global }));

  // body-parser skips a body that is already parsed, so this route-specific cap wins.
  api.use(DATA_SOURCES_PATH, express.json({ limit: DATA_SOURCE_BODY_LIMIT, strict: true, type: 'application/json' }));
  api.use(express.json({ limit: JSON_BODY_LIMIT, strict: true, type: 'application/json' }));
  api.use(cookieParser());
  api.use(hpp());
  api.use(injectionGuard({ skipValueScanKeys: INJECTION_SCAN_SKIP_KEYS }));

  const ipLimiter: RequestHandler = ipRateLimiter({ store, logger, name: 'auth', ...rateLimit.auth });
  const refreshLimiter: RequestHandler = ipRateLimiter({ store, logger, name: 'refresh', ...rateLimit.refresh });
  const userLimiter: RequestHandler = userRateLimiter({ store, logger, ...rateLimit.user });

  const requireAuth = authenticate(deps.tokenVerifier);
  const authController = createAuthController({
    ...deps.auth,
    isProduction: server.isProduction,
    cookiePath: `${server.apiPrefix}/auth`,
  });

  api.use('/auth', authRoutes({ ipLimiter, refreshLimiter, authenticate: requireAuth, controller: authController }));
  api.use(
    '/analytics',
    analyticsQueryRoutes({
      authenticate: requireAuth,
      userLimiter,
      service: deps.analyticsQueryService,
      info: deps.analyticsInfoService,
      streams: deps.streams,
      ...(deps.dataSourceRouting ? { sources: deps.dataSourceRouting } : {}),
    }),
  );

  api.use(dashboardRoutes({ authenticate: requireAuth, controller: createDashboardController(deps.dashboardService) }));

  api.use(
    '/admin',
    adminUsersRoutes({ authenticate: requireAuth, controller: createAdminUsersController(deps.adminUsersService) }),
  );
  api.use(
    '/admin',
    aiProvidersRoutes({ authenticate: requireAuth, controller: createAiProvidersController(deps.aiProvidersService) }),
  );

  if (deps.dataSourcesService) {
    api.use(
      '/admin',
      dataSourcesRoutes({ authenticate: requireAuth, controller: createDataSourcesController(deps.dataSourcesService) }),
    );
  }
  app.use(server.apiPrefix, api);
  app.use(notFoundHandler);
  app.use(globalErrorHandler(JSON_BODY_LIMIT, !server.isProduction));

  return app;
}
