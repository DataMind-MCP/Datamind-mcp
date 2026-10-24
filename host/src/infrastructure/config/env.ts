/**
 * Fail-fast configuration.
 *
 * `parseEnv` is pure (used by tests). `loadConfig` reads .env, validates, and
 * terminates the process with a readable report if anything is wrong, so a
 * misconfigured container never joins the load balancer pool.
 *
 * Only server.ts (the composition root) calls loadConfig(); every other module
 * receives the parts of the config it needs. That keeps modules testable.
 */
import dotenv from 'dotenv';
import { hostname } from 'node:os';
import { z } from 'zod';

const DURATION_RE = /^\d+(ms|s|m|h|d)$/;

const intFromEnv = (min: number, max: number) => z.coerce.number().int().min(min).max(max);

const corsOrigins = z
  .string()
  .trim()
  .min(1)
  .transform((value) => value.split(',').map((origin) => origin.trim()).filter(Boolean))
  .pipe(z.array(z.union([z.literal('*'), z.url({ protocol: /^https?$/ })])).min(1));

const envSchema = z
  .object({
    // ---- Server ----
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: intFromEnv(1, 65535).default(4000),
    API_PREFIX: z
      .string()
      .regex(/^\/[a-z0-9/_-]*[a-z0-9]$/i, 'API_PREFIX must look like /api/v1')
      .default('/api/v1'),
    // Number of reverse-proxy hops to trust (1 = one Nginx/ALB in front).
    // Never `true`: that would trust a client-supplied X-Forwarded-For.
    TRUST_PROXY: intFromEnv(0, 10).default(1),
    CORS_ORIGIN: corsOrigins,
    REQUEST_TIMEOUT_MS: intFromEnv(1_000, 300_000).default(60_000),
    SHUTDOWN_DRAIN_TIMEOUT_MS: intFromEnv(1_000, 60_000).default(10_000),
    INSTANCE_ID: z.string().trim().min(1).max(128).optional(),
    EXPOSE_INSTANCE_ID: z.stringbool().default(true),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).optional(),

    // ---- Data stores ----
    DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/, error: 'DATABASE_URL must be a postgres:// URL' }),
    REDIS_URL: z.url({ protocol: /^rediss?$/, error: 'REDIS_URL must be a redis:// or rediss:// URL' }),

    // ---- JWT ----
    JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET must be at least 32 characters'),
    JWT_REFRESH_SECRET: z.string().min(32, 'JWT_REFRESH_SECRET must be at least 32 characters'),
    JWT_ACCESS_EXPIRES_IN: z.string().regex(DURATION_RE, 'Use a duration like 15m').default('15m'),
    JWT_REFRESH_EXPIRES_IN: z.string().regex(DURATION_RE, 'Use a duration like 7d').default('7d'),
    // Host -> FastMCP service-to-service HMAC key. Required (and distinct) in production.
    INTERNAL_SERVICE_SECRET: z.string().min(32, 'INTERNAL_SERVICE_SECRET must be at least 32 characters').optional(),
    JWT_ISSUER: z.string().min(1).default('datamind-host'),
    JWT_AUDIENCE: z.string().min(1).default('datamind-api'),

    // ---- Rate limiting (sliding window) ----
    RATE_LIMIT_GLOBAL_MAX: intFromEnv(1, 1_000_000).default(1000),
    RATE_LIMIT_GLOBAL_WINDOW_MS: intFromEnv(1_000, 3_600_000).default(60_000),
    RATE_LIMIT_AUTH_MAX: intFromEnv(1, 1_000).default(5),
    RATE_LIMIT_AUTH_WINDOW_MS: intFromEnv(1_000, 86_400_000).default(900_000),
    RATE_LIMIT_USER_WINDOW_MS: intFromEnv(1_000, 3_600_000).default(60_000),
    RATE_LIMIT_USER_ADMIN_MAX: intFromEnv(1, 10_000).default(30),
    RATE_LIMIT_USER_ANALYST_MAX: intFromEnv(1, 10_000).default(10),
    RATE_LIMIT_USER_VIEWER_MAX: intFromEnv(1, 10_000).default(5),

    // ---- Maintenance ----
    // Days an expired refresh token row is kept (forensics) before deletion.
    TOKEN_RETENTION_DAYS: intFromEnv(0, 365).default(30),
    // How often the cleanup job runs; 0 disables it (e.g. when an external cron is used).
    TOKEN_CLEANUP_INTERVAL_MS: intFromEnv(0, 7 * 86_400_000).default(6 * 3_600_000),

    // ---- MCP ----
    MCP_SERVER_URL: z.url({ protocol: /^https?$/, error: 'MCP_SERVER_URL must be an http(s) URL' }),
    MCP_HEALTH_PATH: z.string().startsWith('/').default('/health'),
    MCP_TIMEOUT_MS: intFromEnv(100, 120_000).default(5000),
    // stringbool: "false" -> false. (z.coerce.boolean would turn "false" into true.)
    DEMO_FALLBACK_MODE: z.stringbool().default(false),

    // ---- LLM / agent ----
    LLM_PROVIDER: z.enum(['openai', 'gemini', 'groq']).default('openai'),
    LLM_API_KEY: z.string().min(1, 'LLM_API_KEY is required'),
    LLM_TIMEOUT_MS: intFromEnv(1_000, 120_000).default(15_000),
    MAX_AGENT_STEPS: intFromEnv(1, 6).default(4),
    MAX_PROMPT_TOKENS: intFromEnv(50, 32_000).default(1000),
  })
  .superRefine((env, ctx) => {
    if (env.JWT_ACCESS_SECRET === env.JWT_REFRESH_SECRET) {
      ctx.addIssue({
        code: 'custom',
        path: ['JWT_REFRESH_SECRET'],
        message: 'JWT_REFRESH_SECRET must differ from JWT_ACCESS_SECRET',
      });
    }
    if (env.INTERNAL_SERVICE_SECRET !== undefined &&
      [env.JWT_ACCESS_SECRET, env.JWT_REFRESH_SECRET].includes(env.INTERNAL_SERVICE_SECRET)) {
      ctx.addIssue({
        code: 'custom',
        path: ['INTERNAL_SERVICE_SECRET'],
        message: 'INTERNAL_SERVICE_SECRET must differ from the JWT secrets',
      });
    }
    if (env.NODE_ENV === 'production' && env.INTERNAL_SERVICE_SECRET === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['INTERNAL_SERVICE_SECRET'],
        message: 'INTERNAL_SERVICE_SECRET is required in production (the JWT_ACCESS_SECRET fallback is dev-only)',
      });
    }
    if (env.NODE_ENV === 'production' && env.CORS_ORIGIN.includes('*')) {
      ctx.addIssue({
        code: 'custom',
        path: ['CORS_ORIGIN'],
        message: 'CORS_ORIGIN cannot be "*" in production; list explicit origins',
      });
    }
  });

type RawEnv = z.infer<typeof envSchema>;

const toConfig = (env: RawEnv) => ({
  server: {
    nodeEnv: env.NODE_ENV,
    isProduction: env.NODE_ENV === 'production',
    port: env.PORT,
    apiPrefix: env.API_PREFIX,
    trustProxy: env.TRUST_PROXY,
    corsOrigins: env.CORS_ORIGIN,
    requestTimeoutMs: env.REQUEST_TIMEOUT_MS,
    shutdownDrainTimeoutMs: env.SHUTDOWN_DRAIN_TIMEOUT_MS,
    instanceId: env.INSTANCE_ID ?? `${hostname()}:${process.pid}`,
    exposeInstanceId: env.EXPOSE_INSTANCE_ID,
    logLevel: env.LOG_LEVEL ?? (env.NODE_ENV === 'production' ? 'info' : env.NODE_ENV === 'test' ? 'silent' : 'debug'),
  },
  database: { url: env.DATABASE_URL },
  redis: { url: env.REDIS_URL },
  jwt: {
    accessSecret: env.JWT_ACCESS_SECRET,
    refreshSecret: env.JWT_REFRESH_SECRET,
    accessExpiresIn: env.JWT_ACCESS_EXPIRES_IN,
    refreshExpiresIn: env.JWT_REFRESH_EXPIRES_IN,
    issuer: env.JWT_ISSUER,
    audience: env.JWT_AUDIENCE,
  },
  rateLimit: {
    global: { max: env.RATE_LIMIT_GLOBAL_MAX, windowMs: env.RATE_LIMIT_GLOBAL_WINDOW_MS },
    auth: { max: env.RATE_LIMIT_AUTH_MAX, windowMs: env.RATE_LIMIT_AUTH_WINDOW_MS },
    user: {
      windowMs: env.RATE_LIMIT_USER_WINDOW_MS,
      maxByRole: {
        ADMIN: env.RATE_LIMIT_USER_ADMIN_MAX,
        DATA_ANALYST: env.RATE_LIMIT_USER_ANALYST_MAX,
        VIEWER: env.RATE_LIMIT_USER_VIEWER_MAX,
      },
    },
  },
  internal: {
    serviceSecret: env.INTERNAL_SERVICE_SECRET ?? env.JWT_ACCESS_SECRET,
    usingFallbackSecret: env.INTERNAL_SERVICE_SECRET === undefined,
  },
  maintenance: {
    tokenRetentionDays: env.TOKEN_RETENTION_DAYS,
    tokenCleanupIntervalMs: env.TOKEN_CLEANUP_INTERVAL_MS,
  },
  mcp: {
    serverUrl: env.MCP_SERVER_URL,
    healthUrl: new URL(env.MCP_HEALTH_PATH, env.MCP_SERVER_URL).toString(),
    timeoutMs: env.MCP_TIMEOUT_MS,
    demoFallbackMode: env.DEMO_FALLBACK_MODE,
  },
  llm: {
    provider: env.LLM_PROVIDER,
    apiKey: env.LLM_API_KEY,
    timeoutMs: env.LLM_TIMEOUT_MS,
    maxAgentSteps: env.MAX_AGENT_STEPS,
    maxPromptTokens: env.MAX_PROMPT_TOKENS,
  },
});

type DeepReadonly<T> = T extends readonly (infer U)[]
  ? readonly DeepReadonly<U>[]
  : T extends object
    ? { readonly [K in keyof T]: DeepReadonly<T[K]> }
    : T;

export type AppConfig = DeepReadonly<ReturnType<typeof toConfig>>;

const deepFreeze = <T>(value: T): DeepReadonly<T> => {
  if (value !== null && typeof value === 'object') {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value as DeepReadonly<T>;
};

export type ParseEnvResult =
  | { readonly success: true; readonly config: AppConfig }
  | { readonly success: false; readonly report: string };

/** Pure: validate an env map. Zod issue messages never include the raw values. */
export function parseEnv(source: Readonly<Record<string, string | undefined>>): ParseEnvResult {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    return { success: false, report: z.prettifyError(parsed.error) };
  }
  return { success: true, config: deepFreeze(toConfig(parsed.data)) };
}

let cached: AppConfig | undefined;

/** Load .env + process.env once; on any error print the report and exit(1). */
export function loadConfig(): AppConfig {
  if (cached) return cached;
  dotenv.config({ quiet: true });
  const result = parseEnv(process.env);
  if (!result.success) {
    // The logger depends on config, so this one line goes straight to stderr as JSON.
    process.stderr.write(
      `${JSON.stringify({
        level: 'fatal',
        time: new Date().toISOString(),
        msg: 'Invalid environment configuration',
        issues: result.report,
      })}\n${result.report}\n`,
    );
    process.exit(1);
  }
  cached = result.config;
  return cached;
}
