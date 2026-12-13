/**
 * Environment schema. Pure: no I/O, no process access.
 *
 * Zod issue messages never contain the offending values, so a validation
 * report can be logged without leaking secrets.
 */
import { z } from 'zod';

const DURATION_RE = /^\d+(ms|s|m|h|d)$/;

export const DEFAULT_FAST_MCP_SERVER_URL = 'http://localhost:8000';

const intFromEnv = (min: number, max: number) => z.coerce.number().int().min(min).max(max);

const corsOrigins = z
  .string()
  .trim()
  .min(1)
  .transform((value) => value.split(',').map((origin) => origin.trim()).filter(Boolean))
  .pipe(z.array(z.union([z.literal('*'), z.url({ protocol: /^https?$/ })])).min(1));

const httpUrl = (name: string) => z.url({ protocol: /^https?$/, error: `${name} must be an http(s) URL` });

export const envSchema = z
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
    REQUEST_TIMEOUT_MS: intFromEnv(1_000, 300_000).default(15_000),
    // Budget for streamed multi-step agent runs; that route uses it instead of REQUEST_TIMEOUT_MS.
    AGENT_STREAM_TIMEOUT_MS: intFromEnv(1_000, 600_000).default(90_000),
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
    TOKEN_RETENTION_DAYS: intFromEnv(0, 365).default(30),
    TOKEN_CLEANUP_INTERVAL_MS: intFromEnv(0, 7 * 86_400_000).default(6 * 3_600_000),

    // ---- MCP ----
    /** Canonical name. Defaults to DEFAULT_FAST_MCP_SERVER_URL when neither name is set. */
    FAST_MCP_SERVER_URL: httpUrl('FAST_MCP_SERVER_URL').optional(),
    /** Legacy name, still accepted. FAST_MCP_SERVER_URL wins; both set and different is an error. */
    MCP_SERVER_URL: httpUrl('MCP_SERVER_URL').optional(),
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
    const issue = (path: string, message: string) => ctx.addIssue({ code: 'custom', path: [path], message });

    if (env.JWT_ACCESS_SECRET === env.JWT_REFRESH_SECRET) {
      issue('JWT_REFRESH_SECRET', 'JWT_REFRESH_SECRET must differ from JWT_ACCESS_SECRET');
    }
    if (
      env.INTERNAL_SERVICE_SECRET !== undefined &&
      [env.JWT_ACCESS_SECRET, env.JWT_REFRESH_SECRET].includes(env.INTERNAL_SERVICE_SECRET)
    ) {
      issue('INTERNAL_SERVICE_SECRET', 'INTERNAL_SERVICE_SECRET must differ from the JWT secrets');
    }
    if (env.NODE_ENV === 'production' && env.INTERNAL_SERVICE_SECRET === undefined) {
      issue(
        'INTERNAL_SERVICE_SECRET',
        'INTERNAL_SERVICE_SECRET is required in production (the JWT_ACCESS_SECRET fallback is dev-only)',
      );
    }
    if (env.NODE_ENV === 'production' && env.CORS_ORIGIN.includes('*')) {
      issue('CORS_ORIGIN', 'CORS_ORIGIN cannot be "*" in production; list explicit origins');
    }
    if (env.AGENT_STREAM_TIMEOUT_MS < env.REQUEST_TIMEOUT_MS) {
      issue('AGENT_STREAM_TIMEOUT_MS', 'AGENT_STREAM_TIMEOUT_MS must be at least REQUEST_TIMEOUT_MS');
    }
    if (env.FAST_MCP_SERVER_URL && env.MCP_SERVER_URL && env.FAST_MCP_SERVER_URL !== env.MCP_SERVER_URL) {
      issue('MCP_SERVER_URL', 'MCP_SERVER_URL (legacy) conflicts with FAST_MCP_SERVER_URL; set only one');
    }
  });

export type RawEnv = z.infer<typeof envSchema>;
