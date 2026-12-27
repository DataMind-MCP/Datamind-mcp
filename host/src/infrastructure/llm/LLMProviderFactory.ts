/**
 * Picks the ILLMService for the configured LLM_PROVIDER:
 *   local-rule                                  -> LocalRuleLLMAdapter (offline, no model)
 *   openai | groq | openrouter | ollama | gemini -> OpenAICompatibleLLMAdapter
 *
 * Config validation already guarantees a key for hosted providers; the checks
 * here make a wiring mistake fail at startup rather than on the first query.
 */
import { requiresApiKey, type EnvLlmProviderName } from '../../domain/analytics/llmProviders.js';
import type { ILLMService } from '../../domain/interfaces/ILLMService.js';
import { LocalRuleLLMAdapter } from './LocalRuleLLMAdapter.js';
import { OpenAICompatibleLLMAdapter } from './OpenAICompatibleLLMAdapter.js';

/** The resolved `config.llm` section (see config.service.ts). */
export interface LlmSettings {
  /** Environment path only (ENV_LLM_PROVIDERS); admin-managed providers get their own adapters. */
  readonly provider: EnvLlmProviderName;
  readonly apiKey?: string | undefined;
  readonly model: string;
  readonly baseUrl?: string | undefined;
  readonly timeoutMs: number;
}

export interface LlmFactoryDependencies {
  /** Injected in tests. */
  readonly fetch?: typeof fetch;
}

export class LLMProviderFactory {
  static create(settings: LlmSettings, dependencies: LlmFactoryDependencies = {}): ILLMService {
    if (settings.provider === 'local-rule') return new LocalRuleLLMAdapter();

    if (!settings.baseUrl) throw new Error(`No base URL resolved for LLM provider '${settings.provider}'`);
    if (requiresApiKey(settings.provider) && !settings.apiKey) {
      throw new Error(`LLM provider '${settings.provider}' needs LLM_API_KEY`);
    }
    return new OpenAICompatibleLLMAdapter({
      provider: settings.provider,
      baseUrl: settings.baseUrl,
      model: settings.model,
      apiKey: settings.apiKey,
      timeoutMs: settings.timeoutMs,
      ...(dependencies.fetch ? { fetch: dependencies.fetch } : {}),
    });
  }
}
