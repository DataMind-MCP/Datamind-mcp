import jwt from 'jsonwebtoken';
import { Writable } from 'node:stream';
import type { HealthIndicator } from '../src/application/ports/health.port.js';
import type { RateLimitStore } from '../src/application/ports/rateLimit.port.js';
import type { AnalyticsAgent } from '../src/application/ports/agent.port.js';
import { AnalyticsQueryService } from '../src/application/services/analyticsQuery.service.js';
import { HealthService } from '../src/application/services/health.service.js';
import { createApp } from '../src/app.js';
import { JwtService } from '../src/infrastructure/security/jwt.service.js';
import { parseEnv, type AppConfig } from '../src/infrastructure/config/env.js';
import { InflightTracker } from '../src/infrastructure/lifecycle/inflightTracker.js';
import { createLogger } from '../src/infrastructure/logging/logger.js';
import { MemorySlidingWindowStore } from '../src/infrastructure/rateLimit/memorySlidingWindow.store.js';
import type { Role } from '../src/domain/policies/rbac.policy.js';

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
}

export function buildTestApp(options: TestAppOptions = {}) {
  const config = testConfig(options.env);
  const healthService = new HealthService(options.indicators ?? [indicator('postgres', true, true)], 500);
  const store = options.store ?? new MemorySlidingWindowStore();
  const inflight = new InflightTracker();
  const app = createApp({
    config,
    logger: silentLogger(),
    rateLimitStore: store,
    healthService,
    tokenVerifier: jwtServiceFor(config),
    analyticsQueryService: new AnalyticsQueryService({ maxPromptTokens: config.llm.maxPromptTokens }, options.agent),
    inflight,
  });
  return { app, config, healthService, store, inflight };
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
