/**
 * Environment schema. Pure: no I/O, no process access.
 *
 * Zod issue messages never contain the offending values, so a validation
 * report can be logged without leaking secrets.
 */
import { z } from 'zod';
import { ENV_LLM_PROVIDERS, gatewayAllowlist, requiresApiKey } from '../../domain/analytics/llmProviders.js';
import { CREDENTIAL_KEYS_ENV, parseCredentialKeys, reusesOtherSecret } from '../security/credentialKeyring.js';

const DURATION_RE = /^\d+(ms|s|m|h|d)$/;

/** Streamable HTTP endpoint of the FastMCP server (the older /sse transport is not supported). */
export const DEFAULT_FAST_MCP_SERVER_URL = 'http://localhost:8000/mcp';

const intFromEnv = (min: number, max: number) => z.coerce.number().int().min(min).max(max);

const corsOrigins = z
  .string()
  .trim()
  .min(1)
  .transform((value) => value.split(',').map((origin) => origin.trim()).filter(Boolean))
  .pipe(z.array(z.union([z.literal('*'), z.url({ protocol: /^https?$/ })])).min(1));

const httpUrl = (name: string) => z.url({ protocol: /^https?$/, error: `${name} must be an http(s) URL` });

// Environment path only: 'xai' and 'anthropic' are configured by an ADMIN, not through LLM_PROVIDER.
const llmProvider = z.enum(ENV_LLM_PROVIDERS);
const llmApiKey = z.string().min(1, 'LLM_API_KEY must not be empty');
/** Just the fields the API-key rule needs, so that rule can run even when other keys are invalid. */
const llmKeyFields = z.object({ LLM_PROVIDER: llmProvider.default('openai'), LLM_API_KEY: llmApiKey.optional() });

/**
 * Template values such as "<your-llm-api-key>" (from .env.example), "changeme" or "xxxx".
 * Real keys are long random strings, so these patterns do not match them.
 */
const PLACEHOLDER_KEY_RE = /^<[^>]*>$|^(x+|change[-_]?me|replace[-_]?me|placeholder|todo|dummy|none|null)$|your[-_ ]?(llm[-_ ]?)?(api[-_ ]?)?key/i;
export const looksLikePlaceholderKey = (key: string): boolean => PLACEHOLDER_KEY_RE.test(key.trim());

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);
const isLoopbackUrl = (value: string): boolean => LOOPBACK_HOSTS.has(new URL(value).hostname);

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
    // Refresh has its own bucket (REST contract tier 'refresh'), so a refresh loop
    // cannot lock a user out of logging in and vice versa.
    RATE_LIMIT_REFRESH_MAX: intFromEnv(1, 10_000).default(30),
    RATE_LIMIT_REFRESH_WINDOW_MS: intFromEnv(1_000, 86_400_000).default(900_000),
    RATE_LIMIT_USER_WINDOW_MS: intFromEnv(1_000, 3_600_000).default(60_000),
    RATE_LIMIT_USER_ADMIN_MAX: intFromEnv(1, 10_000).default(30),
    RATE_LIMIT_USER_ANALYST_MAX: intFromEnv(1, 10_000).default(10),
    RATE_LIMIT_USER_VIEWER_MAX: intFromEnv(1, 10_000).default(5),

    // ---- Audit ----
    // true = a failed audit write fails the analytics run (fail closed). Default: true in production, false otherwise.
    AUDIT_STRICT: z.stringbool().optional(),

    // ---- Maintenance ----
    TOKEN_RETENTION_DAYS: intFromEnv(0, 365).default(30),
    TOKEN_CLEANUP_INTERVAL_MS: intFromEnv(0, 7 * 86_400_000).default(6 * 3_600_000),

    // ---- MCP ----
    /** Canonical name. Defaults to DEFAULT_FAST_MCP_SERVER_URL when neither name is set. */
    FAST_MCP_SERVER_URL: httpUrl('FAST_MCP_SERVER_URL').optional(),
    /** Legacy name, still accepted. FAST_MCP_SERVER_URL wins; both set and different is an error. */
    MCP_SERVER_URL: httpUrl('MCP_SERVER_URL').optional(),

    MCP_TIMEOUT_MS: intFromEnv(100, 120_000).default(5000),
    // stringbool: "false" -> false. (z.coerce.boolean would turn "false" into true.)
    DEMO_FALLBACK_MODE: z.stringbool().default(false),

    // ---- LLM / agent ----
    // Hosted providers share one OpenAI-compatible adapter; 'local-rule' is the offline baseline.
    LLM_PROVIDER: llmProvider.default('openai'),
    // Required for hosted providers; optional for 'ollama' and 'local-rule' (rule below).
    LLM_API_KEY: llmApiKey.optional(),
    // Overrides for the provider preset (infrastructure/llm/llmProviderPresets.ts).
    LLM_MODEL: z
      .string()
      .trim()
      .min(1)
      .max(200)
      .regex(/^[\w.:/@+-]+$/, 'LLM_MODEL may contain letters, digits and . : / @ + - _ only')
      .optional(),
    LLM_BASE_URL: httpUrl('LLM_BASE_URL').optional(),
    LLM_TIMEOUT_MS: intFromEnv(1_000, 120_000).default(15_000),
    MAX_AGENT_STEPS: intFromEnv(1, 6).default(4),
    MAX_PROMPT_TOKENS: intFromEnv(50, 32_000).default(1000),
    // Agent runs one user may have in flight at once, per process (streams and JSON alike).
    MAX_CONCURRENT_QUERIES_PER_USER: intFromEnv(1, 20).default(2),
    // Host-only keyring for admin-saved LLM provider keys (AES-256-GCM at rest):
    // `<keyVersion>:<base64 of 32 bytes>`, comma-separated, first = current.
    // Unset = the admin screen cannot save keyed providers; LLM_PROVIDER keeps working.
    LLM_CREDENTIALS_KEYS: z
      .string()
      .trim()
      .min(1, `${CREDENTIAL_KEYS_ENV} must not be empty when set`)
      .superRefine((value, ctx) => {
        const parsed = parseCredentialKeys(value);
        if (!parsed.ok) ctx.addIssue({ code: 'custom', message: parsed.message });
      })
      .optional(),
    // Extra Anthropic-format gateway host names an ADMIN may configure: comma-separated,
    // exact match, operator-managed only (built in: api.anthropic.com, api.fableaiapi.com).
    LLM_GATEWAY_ALLOWED_HOSTS: z
      .string()
      .trim()
      .max(2_000)
      .superRefine((value, ctx) => {
        try {
          gatewayAllowlist(value);
        } catch (error) {
          ctx.addIssue({ code: 'custom', message: error instanceof Error ? error.message : 'invalid host list' });
        }
      })
      .optional(),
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
    if (env.LLM_CREDENTIALS_KEYS !== undefined) {
      const parsed = parseCredentialKeys(env.LLM_CREDENTIALS_KEYS);
      const others = [env.JWT_ACCESS_SECRET, env.JWT_REFRESH_SECRET, env.INTERNAL_SERVICE_SECRET];
      if (parsed.ok && reusesOtherSecret(env.LLM_CREDENTIALS_KEYS, parsed.entries, others)) {
        issue(CREDENTIAL_KEYS_ENV, `${CREDENTIAL_KEYS_ENV} must differ from JWT_ACCESS_SECRET, JWT_REFRESH_SECRET and INTERNAL_SERVICE_SECRET`);
      }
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
    // The key travels in the Authorization header: never over plain HTTP to a remote host.
    if (
      env.LLM_API_KEY !== undefined &&
      env.LLM_BASE_URL?.startsWith('http://') &&
      !isLoopbackUrl(env.LLM_BASE_URL)
    ) {
      issue('LLM_BASE_URL', 'LLM_BASE_URL must use https when LLM_API_KEY is set (http is allowed for localhost only)');
    }
  })
  // Separate from superRefine (which only runs on an otherwise valid env), so a
  // missing key is reported together with every other problem.
  .refine((env) => !requiresApiKey(env.LLM_PROVIDER) || env.LLM_API_KEY !== undefined, {
    path: ['LLM_API_KEY'],
    message: 'LLM_API_KEY is required for hosted LLM providers (optional only for ollama and local-rule)',
    when: (payload) => llmKeyFields.safeParse(payload.value).success,
  })
  .refine((env) => !requiresApiKey(env.LLM_PROVIDER) || env.LLM_API_KEY === undefined || !looksLikePlaceholderKey(env.LLM_API_KEY), {
    path: ['LLM_API_KEY'],
    message: 'LLM_API_KEY is still a placeholder; set a real key, or set LLM_PROVIDER=local-rule to run offline',
    when: (payload) => llmKeyFields.safeParse(payload.value).success,
  });

export type RawEnv = z.infer<typeof envSchema>;
