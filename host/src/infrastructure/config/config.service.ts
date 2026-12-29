/**
 * Fail-fast configuration engine.
 *
 * - parseEnv: pure validation + mapping into a deeply frozen AppConfig.
 * - loadConfig: reads .env, validates, and on failure logs a structured Pino
 *   fatal line and exits(1), so a misconfigured container never joins the
 *   load balancer pool.
 * - dumpSafeConfig: a copy of the config that is safe to log.
 *
 * Only server.ts calls loadConfig(); every other module receives the parts of
 * the config it needs.
 */
import dotenv from 'dotenv';
import { hostname } from 'node:os';
import { z } from 'zod';
import { gatewayAllowlist } from '../../domain/analytics/llmProviders.js';
import { resolveLlmEndpoint } from '../llm/llmProviderPresets.js';
import { createLogger, type Logger } from '../logging/logger.js';
import { createCredentialKeyring, parseCredentialKeys, type CredentialKeyring } from '../security/credentialKeyring.js';
import { DEFAULT_FAST_MCP_SERVER_URL, envSchema, type RawEnv } from './env.schema.js';

const toConfig = (env: RawEnv) => {
  const mcpServerUrl = env.FAST_MCP_SERVER_URL ?? env.MCP_SERVER_URL ?? DEFAULT_FAST_MCP_SERVER_URL;
  const llmEndpoint = resolveLlmEndpoint(env.LLM_PROVIDER, { model: env.LLM_MODEL, baseUrl: env.LLM_BASE_URL });
  return {
    server: {
      nodeEnv: env.NODE_ENV,
      isProduction: env.NODE_ENV === 'production',
      port: env.PORT,
      apiPrefix: env.API_PREFIX,
      trustProxy: env.TRUST_PROXY,
      corsOrigins: env.CORS_ORIGIN,
      requestTimeoutMs: env.REQUEST_TIMEOUT_MS,
      agentStreamTimeoutMs: env.AGENT_STREAM_TIMEOUT_MS,
      shutdownDrainTimeoutMs: env.SHUTDOWN_DRAIN_TIMEOUT_MS,
      instanceId: env.INSTANCE_ID ?? `${hostname()}:${process.pid}`,
      exposeInstanceId: env.EXPOSE_INSTANCE_ID,
      logLevel:
        env.LOG_LEVEL ?? (env.NODE_ENV === 'production' ? 'info' : env.NODE_ENV === 'test' ? 'silent' : 'debug'),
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
      refresh: { max: env.RATE_LIMIT_REFRESH_MAX, windowMs: env.RATE_LIMIT_REFRESH_WINDOW_MS },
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
    audit: {
      strict: env.AUDIT_STRICT ?? env.NODE_ENV === 'production',
    },
    maintenance: {
      tokenRetentionDays: env.TOKEN_RETENTION_DAYS,
      tokenCleanupIntervalMs: env.TOKEN_CLEANUP_INTERVAL_MS,
    },
    mcp: {
      serverUrl: mcpServerUrl,

      timeoutMs: env.MCP_TIMEOUT_MS,
      demoFallbackMode: env.DEMO_FALLBACK_MODE,
    },
    llm: {
      provider: env.LLM_PROVIDER,
      /** undefined only for providers that do not need one (ollama, local-rule). */
      apiKey: env.LLM_API_KEY,
      model: llmEndpoint.model,
      /** undefined for 'local-rule'. */
      baseUrl: llmEndpoint.baseUrl,
      timeoutMs: env.LLM_TIMEOUT_MS,
      maxAgentSteps: env.MAX_AGENT_STEPS,
      maxPromptTokens: env.MAX_PROMPT_TOKENS,
      maxConcurrentQueriesPerUser: env.MAX_CONCURRENT_QUERIES_PER_USER,
      /**
       * Keyring for admin-saved provider keys (LLM_CREDENTIALS_KEYS); undefined when
       * unset (storage "not_configured"). The key bytes are not enumerable and the
       * safe dump masks the whole entry.
       */
      credentialKeyring: credentialKeyringFrom(env.LLM_CREDENTIALS_KEYS),
      /** Gateway host names an anthropic configuration may name (built-ins plus LLM_GATEWAY_ALLOWED_HOSTS). */
      gatewayAllowedHosts: gatewayAllowlist(env.LLM_GATEWAY_ALLOWED_HOSTS),
    },
  };
};

/** The schema has already validated the value, so parsing cannot fail here. */
const credentialKeyringFrom = (raw: string | undefined): CredentialKeyring | undefined => {
  if (raw === undefined) return undefined;
  const parsed = parseCredentialKeys(raw);
  return parsed.ok ? createCredentialKeyring(parsed.entries) : undefined;
};

/** Functions (e.g. the keyring's keyFor) pass through unchanged. */
export type DeepReadonly<T> = T extends (...args: never[]) => unknown
  ? T
  : T extends readonly (infer U)[]
  ? readonly DeepReadonly<U>[]
  : T extends object
    ? { readonly [K in keyof T]: DeepReadonly<T[K]> }
    : T;

export type AppConfig = DeepReadonly<ReturnType<typeof toConfig>>;

export const deepFreeze = <T>(value: T): DeepReadonly<T> => {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value as DeepReadonly<T>;
};

export interface ConfigIssue {
  readonly key: string;
  readonly message: string;
}

export type ParseEnvResult =
  | { readonly success: true; readonly config: AppConfig }
  | { readonly success: false; readonly report: string; readonly issues: readonly ConfigIssue[] };

/** Pure: validate an env map. Issue messages never include the raw values. */
export function parseEnv(source: Readonly<Record<string, string | undefined>>): ParseEnvResult {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    return {
      success: false,
      report: z.prettifyError(parsed.error),
      issues: parsed.error.issues.map((issue) => ({
        key: issue.path.map(String).join('.') || '(root)',
        message: issue.message,
      })),
    };
  }
  return { success: true, config: deepFreeze(toConfig(parsed.data)) };
}

export interface LoadConfigOptions {
  /** Defaults to process.env (after .env is loaded). */
  readonly source?: Readonly<Record<string, string | undefined>>;
  /** Load .env from the working directory first (default true when source is not given). */
  readonly loadDotenv?: boolean;
  /** Logger for the failure report; defaults to a bootstrap Pino logger on stdout. */
  readonly logger?: Pick<Logger, 'fatal'>;
  /** Injected in tests. */
  readonly exit?: (code: number) => never;
}

let cached: AppConfig | undefined;

/** Validate once; on any error log a structured fatal line and exit(1). */
export function loadConfig(options: LoadConfigOptions = {}): AppConfig {
  const usingProcessEnv = options.source === undefined;
  if (usingProcessEnv && cached) return cached;
  if (options.loadDotenv ?? usingProcessEnv) dotenv.config({ quiet: true });

  const source = options.source ?? process.env;
  const result = parseEnv(source);
  if (!result.success) {
    // The real logger is configured from the config, so a bootstrap logger reports this.
    const logger =
      options.logger ??
      createLogger({
        level: 'fatal',
        service: 'datamind-host',
        instanceId: `${hostname()}:${process.pid}`,
        nodeEnv: source['NODE_ENV'] ?? 'unknown',
      });
    logger.fatal(
      { event: 'config_validation_failed', issueCount: result.issues.length, issues: result.issues },
      'Invalid environment configuration',
    );
    return (options.exit ?? process.exit)(1);
  }
  if (usingProcessEnv) cached = result.config;
  return result.config;
}

// ---------------------------------------------------------------------------
// Safe dump
// ---------------------------------------------------------------------------

export const MASK = '******';
/** Matches secret-bearing keys: accessSecret, serviceSecret, apiKey, password, token... */
const SECRET_KEY_RE = /(secret|password|passwd|apikey|api_key|token|credential|privatekey)/i;

/** Mask the password (and only the password) inside a connection URL. */
export function maskConnectionUrl(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return value;
  }
  if (!url.password) return value;
  url.password = MASK;
  // URL encodes "*" as-is, so the result reads postgres://user:******@host:5432/db
  return url.toString();
}

const maskValue = (key: string, value: unknown): unknown => {
  // A secret-named object (the credential keyring) is masked whole, never walked.
  if (value !== null && typeof value === 'object' && SECRET_KEY_RE.test(key)) return MASK;
  if (typeof value === 'function') return undefined;
  if (typeof value === 'string') {
    if (SECRET_KEY_RE.test(key)) return value.length === 0 ? '' : MASK;
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) return maskConnectionUrl(value);
    return value;
  }
  if (Array.isArray(value)) return value.map((item) => maskValue(key, item));
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, maskValue(k, v)]));
  }
  return value;
};

/**
 * Copy of the config safe for logs and debug endpoints: secret-named keys
 * become "******" and connection URLs keep everything except the password.
 * The input is not modified.
 */
export function dumpSafeConfig(config: AppConfig): Record<string, unknown> {
  return maskValue('', config) as Record<string, unknown>;
}
