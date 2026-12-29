/**
 * LLM provider identities (MCP contract 1.2.0, `meta.llmProvider`).
 *
 * LLM_PROVIDERS is every identity an answer may report. 'local-rule' is the
 * offline, deterministic baseline (no model at all) and stays last.
 * The provider name is reported honestly in every response's `meta`.
 *
 * ENV_LLM_PROVIDERS is the subset selectable through LLM_PROVIDER today: the
 * providers served by the OpenAI-compatible adapter plus 'local-rule'. 'xai'
 * and 'anthropic' are deliberately not in it: they get their own adapters and
 * are configured by an ADMIN (docs/architecture/AI_PROVIDER_MANAGEMENT.md), so
 * there is no environment preset with an invented default model for them.
 */
export const LLM_PROVIDERS = ['openai', 'groq', 'openrouter', 'ollama', 'gemini', 'xai', 'anthropic', 'local-rule'] as const;
export type LlmProviderName = (typeof LLM_PROVIDERS)[number];

/** Providers accepted by the LLM_PROVIDER environment setting. */
export const ENV_LLM_PROVIDERS = ['openai', 'groq', 'openrouter', 'ollama', 'gemini', 'local-rule'] as const satisfies readonly LlmProviderName[];
export type EnvLlmProviderName = (typeof ENV_LLM_PROVIDERS)[number];

/**
 * Providers an ADMIN can configure in Settings -> AI Providers (REST contract
 * 1.1.0 `$defs.ManagedProvider`). openrouter and ollama stay environment-only.
 */
export const MANAGED_LLM_PROVIDERS = ['xai', 'anthropic', 'openai', 'gemini', 'groq', 'local-rule'] as const satisfies readonly LlmProviderName[];
export type ManagedLlmProviderName = (typeof MANAGED_LLM_PROVIDERS)[number];

/** Managed providers that store an API key (every one except the offline rule engine). */
export const KEYED_MANAGED_LLM_PROVIDERS = ['xai', 'anthropic', 'openai', 'gemini', 'groq'] as const satisfies readonly ManagedLlmProviderName[];
export type KeyedManagedLlmProviderName = (typeof KEYED_MANAGED_LLM_PROVIDERS)[number];

/** Outcome of a credential check or inference test (REST `$defs.ProviderCheckStatus`). Fixed values only. */
export const PROVIDER_CHECK_STATUSES = [
  'ok',
  'auth_failed',
  'model_unavailable',
  'rate_limited',
  'timeout',
  'unavailable',
  'bad_response',
  'error',
] as const;
export type ProviderCheckStatus = (typeof PROVIDER_CHECK_STATUSES)[number];

/** Model ids (MCP `meta.modelId`, REST `$defs.ModelId`, LLM_MODEL): 1-200 characters of this set. */
export const MODEL_ID_PATTERN = /^[\w.:/@+-]+$/;
export const MAX_MODEL_ID_CHARS = 200;

export const isContractModelId = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= MAX_MODEL_ID_CHARS && MODEL_ID_PATTERN.test(value);

/**
 * MCP 1.2.0 `meta.modelId`: the model the provider reported for the latest
 * step, otherwise the configured one; undefined when neither has the
 * contract's shape (the field is optional).
 */
export const metaModelId = (reported: unknown, configured: unknown): string | undefined =>
  isContractModelId(reported) ? reported : isContractModelId(configured) ? configured : undefined;

/** Providers that work without an API key: a local Ollama server and the rule engine. */
export const KEYLESS_LLM_PROVIDERS: ReadonlySet<LlmProviderName> = new Set<LlmProviderName>(['ollama', 'local-rule']);

export const requiresApiKey = (provider: LlmProviderName): boolean => !KEYLESS_LLM_PROVIDERS.has(provider);

export const isLlmProviderName = (value: unknown): value is LlmProviderName =>
  typeof value === 'string' && (LLM_PROVIDERS as readonly string[]).includes(value);

// ---------------------------------------------------------------------------
// Custom endpoint of an admin-managed configuration (REST 1.2.0 $defs.ProviderEndpoint)
// ---------------------------------------------------------------------------

/**
 * Providers whose configuration may name a gateway instead of the provider's
 * own API: Anthropic-format gateways (for example FableAI) speak the same
 * Messages API at {baseUrl}/v1/messages and {baseUrl}/v1/models.
 */
export const ENDPOINT_CONFIGURABLE_PROVIDERS = ['anthropic'] as const satisfies readonly ManagedLlmProviderName[];

/** How the key is sent: Anthropic's `x-api-key` header, or `Authorization: Bearer`. */
export const PROVIDER_AUTH_SCHEMES = ['x-api-key', 'bearer'] as const;
export type ProviderAuthScheme = (typeof PROVIDER_AUTH_SCHEMES)[number];

export interface ProviderEndpoint {
  /** https origin only, without a path: the adapter appends /v1/... itself. */
  readonly baseUrl: string;
  readonly authScheme: ProviderAuthScheme;
}

export const MAX_BASE_URL_CHARS = 200;

/**
 * Gateways every deployment may use. Others are added only by the operator
 * (LLM_GATEWAY_ALLOWED_HOSTS), never through the admin screen.
 */
export const BUILT_IN_GATEWAY_HOSTS = ['api.anthropic.com', 'api.fableaiapi.com'] as const;
export const MAX_GATEWAY_ALLOWED_HOSTS = 20;
const DNS_LABEL = /^(?!-)[a-z0-9-]{1,63}(?<!-)$/;
/**
 * A lower-case DNS name with at least two labels, no trailing dot, and a last
 * label that is not all digits (so no IPv4 literal in any notation; IPv6
 * literals fail the label rule).
 */
export function isGatewayHostname(value: string): boolean {
  if (value.length === 0 || value.length > 253 || value !== value.toLowerCase()) return false;
  const labels = value.split('.');
  if (labels.length < 2 || !labels.every((label) => DNS_LABEL.test(label))) return false;
  return !/^\d+$/.test(labels[labels.length - 1] ?? '');
}
/**
 * A gateway base URL: https on the default port, a DNS host name (no IP
 * literal), no credentials, no path (not even /v1), no query and no fragment.
 * Returns the canonical origin, or undefined when the value is not acceptable.
 * Syntax only: whether the host may be used is gatewayHostAllowed(). The value
 * is never replaced by another URL.
 */
export function canonicalBaseUrl(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length === 0 || value.length > MAX_BASE_URL_CHARS) return undefined;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return undefined;
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.port !== '') return undefined;
  if (url.search || url.hash || value.includes('?') || value.includes('#') || value.includes('@')) return undefined;
  if (url.pathname !== '/' && url.pathname !== '') return undefined;
  if (!isGatewayHostname(url.hostname)) return undefined;
  return url.origin;
}
/** Host name of a canonical base URL (undefined when it is not one). */
export function gatewayHostOf(baseUrl: string): string | undefined {
  const canonical = canonicalBaseUrl(baseUrl);
  return canonical === undefined ? undefined : new URL(canonical).hostname;
}
/** Exact host-name match against the effective allowlist; no wildcards, no suffix match. */
export function gatewayHostAllowed(baseUrl: string, allowedHosts: readonly string[]): boolean {
  const host = gatewayHostOf(baseUrl);
  return host !== undefined && allowedHosts.includes(host);
}
/**
 * Effective allowlist: the built-in gateways plus the operator's comma-separated
 * host names. Throws on an entry that is not a plain DNS host name.
 */
export function gatewayAllowlist(operatorValue: string | undefined): readonly string[] {
  const extra = (operatorValue ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
  if (extra.length > MAX_GATEWAY_ALLOWED_HOSTS) {
    throw new RangeError(`LLM_GATEWAY_ALLOWED_HOSTS may list at most ${MAX_GATEWAY_ALLOWED_HOSTS} host names`);
  }
  for (const entry of extra) {
    if (!isGatewayHostname(entry)) {
      throw new RangeError('LLM_GATEWAY_ALLOWED_HOSTS must list lower-case DNS host names (no scheme, port, path or IP address)');
    }
  }
  return Object.freeze([...new Set<string>([...BUILT_IN_GATEWAY_HOSTS, ...extra])]);
}

export const supportsEndpoint = (provider: ManagedLlmProviderName): boolean =>
  (ENDPOINT_CONFIGURABLE_PROVIDERS as readonly string[]).includes(provider);

/** Canonical form bound into the sealed key's AAD: the key opens only for this endpoint. */
export const endpointBinding = (endpoint: ProviderEndpoint | null | undefined): string | undefined =>
  endpoint ? `${endpoint.baseUrl}|${endpoint.authScheme}` : undefined;
