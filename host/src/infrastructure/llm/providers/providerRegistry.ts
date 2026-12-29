/**
 * The managed provider registry, in MANAGED_LLM_PROVIDERS order. Adding a
 * provider = one adapter class + one entry here (and the contract enums).
 */
import {
  MANAGED_LLM_PROVIDERS,
  type ManagedLlmProviderName,
} from '../../../domain/analytics/llmProviders.js';
import { AnthropicProvider } from './AnthropicProvider.js';
import { GeminiProvider } from './GeminiProvider.js';
import { GroqProvider } from './GroqProvider.js';
import { LocalRuleProvider } from './LocalRuleProvider.js';
import { OpenAIProvider } from './OpenAIProvider.js';
import type { ProviderAdapter, ProviderDependencies } from './providerAdapter.js';
import { XAIProvider } from './XAIProvider.js';

export function createProviderAdapters(deps: ProviderDependencies = {}): Readonly<Record<ManagedLlmProviderName, ProviderAdapter>> {
  return Object.freeze({
    xai: new XAIProvider(deps),
    anthropic: new AnthropicProvider(deps),
    openai: new OpenAIProvider(deps),
    gemini: new GeminiProvider(deps),
    groq: new GroqProvider(deps),
    'local-rule': new LocalRuleProvider(deps.now),
  });
}

/** Production adapters (global fetch, resolved per call). */
export const PROVIDER_ADAPTERS: Readonly<Record<ManagedLlmProviderName, ProviderAdapter>> = createProviderAdapters();

export interface ProviderRegistryEntry {
  readonly provider: ManagedLlmProviderName;
  readonly label: string;
  readonly requiresKey: boolean;
  /** Shown next to the inference-test button; null when the test costs nothing. */
  readonly inferenceTestCostNote: string | null;
}

export const REGISTRY_ENTRIES: readonly ProviderRegistryEntry[] = Object.freeze(
  MANAGED_LLM_PROVIDERS.map((provider): ProviderRegistryEntry => {
    const adapter = PROVIDER_ADAPTERS[provider];
    return Object.freeze({
      provider,
      label: adapter.label,
      requiresKey: adapter.requiresKey,
      inferenceTestCostNote: adapter.requiresKey
        ? `Sends one short prompt to ${adapter.label}. The provider may charge for it.`
        : null,
    });
  }),
);
