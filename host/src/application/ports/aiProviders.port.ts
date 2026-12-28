/**
 * What the application layer needs from an AI provider adapter
 * (infrastructure/llm/providers/providerAdapter.ts implements it structurally).
 *
 * listModels and testInference never throw for provider failures; they return
 * a fixed status. They throw the caller's abort reason when the caller cancels.
 * `diagnostic` is redacted context for server logs only, never for a client.
 */
import type { ManagedLlmProviderName, ProviderCheckStatus, ProviderEndpoint } from '../../domain/analytics/llmProviders.js';
import type { ILLMService } from '../../domain/interfaces/ILLMService.js';

export interface ProviderModel {
  readonly id: string;
  readonly label?: string;
}

export interface ProviderCheck {
  readonly status: ProviderCheckStatus;
  readonly models: readonly ProviderModel[];
  readonly diagnostic?: Readonly<Record<string, unknown>>;
}

export interface ProviderInferenceProbe {
  readonly status: ProviderCheckStatus;
  readonly modelId: string;
  readonly latencyMs: number;
  readonly usage?: { readonly inputTokens: number; readonly outputTokens: number };
  readonly diagnostic?: Readonly<Record<string, unknown>>;
}

export interface ProviderCallOptions {
  readonly signal: AbortSignal;
  readonly timeoutMs: number;
  /** The configuration's custom gateway (anthropic only); absent = the provider's own API. */
  readonly endpoint?: ProviderEndpoint;
}

export interface AiProviderAdapterPort {
  readonly id: ManagedLlmProviderName;
  readonly label: string;
  readonly requiresKey: boolean;
  listModels(apiKey: string | undefined, opts: ProviderCallOptions): Promise<ProviderCheck>;
  testInference(apiKey: string | undefined, modelId: string, opts: ProviderCallOptions): Promise<ProviderInferenceProbe>;
  createService(apiKey: string | undefined, modelId: string, options: { readonly timeoutMs: number; readonly endpoint?: ProviderEndpoint }): ILLMService;
}

export type AiProviderAdapters = Readonly<Record<ManagedLlmProviderName, AiProviderAdapterPort>>;
