/**
 * LLM providers the host can be configured with (LLM_PROVIDER).
 *
 * Every hosted provider is reached through one OpenAI-compatible adapter;
 * 'local-rule' is the offline, deterministic baseline (no model at all).
 * The provider name is reported honestly in every response's `meta`.
 */
export const LLM_PROVIDERS = ['openai', 'groq', 'openrouter', 'ollama', 'gemini', 'local-rule'] as const;
export type LlmProviderName = (typeof LLM_PROVIDERS)[number];

/** Providers that work without LLM_API_KEY: a local Ollama server and the rule engine. */
export const KEYLESS_LLM_PROVIDERS: ReadonlySet<LlmProviderName> = new Set<LlmProviderName>(['ollama', 'local-rule']);

export const requiresApiKey = (provider: LlmProviderName): boolean => !KEYLESS_LLM_PROVIDERS.has(provider);

export const isLlmProviderName = (value: unknown): value is LlmProviderName =>
  typeof value === 'string' && (LLM_PROVIDERS as readonly string[]).includes(value);
