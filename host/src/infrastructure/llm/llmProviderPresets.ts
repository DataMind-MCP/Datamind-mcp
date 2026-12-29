/**
 * Per-provider defaults for the OpenAI-compatible adapter. LLM_BASE_URL and
 * LLM_MODEL override them. Model ids change often: check the provider's model
 * page before a demo and pin LLM_MODEL in .env.
 *
 * Defaults checked against the provider docs in December 2026:
 * - OpenAI: gpt-6-luna (cost-efficient tier). Chat Completions only allows
 *   function calling with reasoning_effort "none" on this family.
 * - Groq: openai/gpt-oss-120b (production tier; the Llama 3.x defaults were retired).
 * - OpenRouter: openai/gpt-oss-120b.
 * - Gemini: gemini-4-hydrogen through Google's OpenAI-compatible endpoint.
 * - Ollama: llama3.1 (any local model with tool support works).
 */
import type { EnvLlmProviderName } from '../../domain/analytics/llmProviders.js';

/**
 * Providers with an OpenAI-compatible environment preset. 'xai' and 'anthropic'
 * are excluded on purpose (no preset, no default model): they are not
 * selectable through LLM_PROVIDER (see ENV_LLM_PROVIDERS).
 */
export type HostedLlmProvider = Exclude<EnvLlmProviderName, 'local-rule'>;

export interface LlmProviderPreset {
  /** Base URL including the API version; the adapter appends /chat/completions. */
  readonly baseUrl: string;
  readonly defaultModel: string;
  /** Newer OpenAI-style APIs name the output cap max_completion_tokens. */
  readonly maxTokensField: 'max_completion_tokens' | 'max_tokens';
  /** undefined = not sent (some reasoning models reject a temperature). */
  readonly temperature?: number;
  /** Provider-specific request fields. */
  readonly extraBody: Readonly<Record<string, unknown>>;
}

export const LLM_PROVIDER_PRESETS: Readonly<Record<HostedLlmProvider, LlmProviderPreset>> = Object.freeze({
  openai: {
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-6-luna',
    maxTokensField: 'max_completion_tokens',
    extraBody: { reasoning_effort: 'none' },
  },
  groq: {
    baseUrl: 'https://api.groq.com/openai/v1',
    defaultModel: 'openai/gpt-oss-120b',
    maxTokensField: 'max_completion_tokens',
    temperature: 0,
    extraBody: {},
  },
  openrouter: {
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'openai/gpt-oss-120b',
    maxTokensField: 'max_tokens',
    temperature: 0,
    extraBody: {},
  },
  ollama: {
    baseUrl: 'http://localhost:11434/v1',
    defaultModel: 'llama3.1',
    maxTokensField: 'max_tokens',
    temperature: 0,
    extraBody: {},
  },
  gemini: {
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    defaultModel: 'gemini-4-hydrogen',
    maxTokensField: 'max_tokens',
    temperature: 0,
    extraBody: {},
  },
});

/** Reported as the model name by the offline rule engine. */
export const LOCAL_RULE_MODEL = 'baseline-keyword-router-v1';

export interface ResolvedLlmEndpoint {
  readonly model: string;
  /** undefined for 'local-rule' (no network). */
  readonly baseUrl: string | undefined;
}

/** Apply LLM_MODEL / LLM_BASE_URL overrides on top of the provider preset. */
export function resolveLlmEndpoint(
  provider: EnvLlmProviderName,
  overrides: { readonly model?: string | undefined; readonly baseUrl?: string | undefined },
): ResolvedLlmEndpoint {
  if (provider === 'local-rule') return { model: LOCAL_RULE_MODEL, baseUrl: undefined };
  const preset = LLM_PROVIDER_PRESETS[provider];
  return {
    model: overrides.model ?? preset.defaultModel,
    baseUrl: (overrides.baseUrl ?? preset.baseUrl).replace(/\/+$/, ''),
  };
}
