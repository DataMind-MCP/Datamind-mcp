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

export const JSON_BODY_LIMIT = '15kb';
/** Backstop on the agent route, after its own AGENT_STREAM_TIMEOUT_MS deadline. */
export const AGENT_ROUTE_GRACE_MS = 5_000;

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
    methods: ['GET', 'POST', 'OPTIONS'],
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
  app.use(
    requestContextMiddleware({
      inflight: deps.inflight,
      timeoutMs: server.requestTimeoutMs,
      // The agent route is exempt from REQUEST_TIMEOUT_MS: it runs under AGENT_STREAM_TIMEOUT_MS.
      timeoutFor: (req) =>
        req.method === 'POST' && req.path === agentRoute ? server.agentStreamTimeoutMs + AGENT_ROUTE_GRACE_MS : undefined,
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

  api.use(express.json({ limit: JSON_BODY_LIMIT, strict: true, type: 'application/json' }));
  api.use(cookieParser());
  api.use(hpp());
  api.use(injectionGuard());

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
    }),
  );

  api.use(dashboardRoutes({ authenticate: requireAuth, controller: createDashboardController(deps.dashboardService) }));

  api.use(
    '/admin',
    adminUsersRoutes({ authenticate: requireAuth, controller: createAdminUsersController(deps.adminUsersService) }),
  );

  app.use(server.apiPrefix, api);
  app.use(notFoundHandler);
  app.use(globalErrorHandler(JSON_BODY_LIMIT, !server.isProduction));

  return app;
}
