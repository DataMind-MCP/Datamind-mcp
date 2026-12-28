/**
 * Shared skeleton for the providers that need an API key: the never-throw
 * contract of listModels / testInference, the missing-key short cut (no
 * network call), timing, and the classification of failures. Subclasses only
 * describe their wire format.
 */
import type { KeyedManagedLlmProviderName, ProviderEndpoint } from '../../../domain/analytics/llmProviders.js';
import type { ILLMService } from '../../../domain/interfaces/ILLMService.js';
import { BUILT_IN_GATEWAY_FETCH } from '../gatewayEgress.js';
import { extractErrorCode, extractErrorText } from '../OpenAICompatibleLLMAdapter.js';
import {
  checkStatusOfError,
  classifyStatus,
  DEFAULT_MANAGED_MAX_RETRIES,
  diagnosticOf,
  isValidModelId,
  sortModels,
  throwIfCallerAborted,
  type InferenceProbeResult,
  type ModelInfo,
  type ProviderAdapter,
  type ProviderCallOptions,
  type ProviderCheckResult,
  type ProviderDependencies,
  type ProviderServiceOptions,
} from './providerAdapter.js';
import { ProviderTransport, type ClassifiedProviderError } from './providerTransport.js';

export interface ProbeOutcome {
  /** Model id the provider reported (raw, sanitized by the base). */
  readonly reportedModel?: string | null | undefined;
  readonly usage?: { readonly inputTokens: number; readonly outputTokens: number };
}

export interface CallContext {
  readonly transport: ProviderTransport;
  readonly apiKey: string;
  readonly signal: AbortSignal;
  readonly timeoutMs: number;
  /** One deadline for the whole operation (all pages, all retries). */
  readonly deadlineAt: number;
  /** Custom gateway of the configuration (anthropic only). */
  readonly endpoint?: ProviderEndpoint;
}

export abstract class KeyedProviderBase implements ProviderAdapter {
  abstract readonly id: KeyedManagedLlmProviderName;
  abstract readonly label: string;
  readonly requiresKey = true;
  protected readonly fetchImpl: typeof fetch;
  protected readonly now: () => number;

  constructor(protected readonly deps: ProviderDependencies = {}) {
    // Resolved per call, so a fetch installed after construction (or a test spy) is used.
    this.fetchImpl = deps.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.now = deps.now ?? Date.now;
  }

  async listModels(apiKey: string | undefined, opts: ProviderCallOptions): Promise<ProviderCheckResult> {
    throwIfCallerAborted(opts.signal);
    if (!apiKey) return { status: 'auth_failed', models: [], diagnostic: { reason: 'missing_key' } };
    const context = this.context(apiKey, opts, this.fetchFor(opts.endpoint));
    try {
      const models = await this.fetchModels(context);
      return { status: 'ok', models: sortModels(models) };
    } catch (error) {
      throwIfCallerAborted(opts.signal);
      return { status: checkStatusOfError(error), models: [], diagnostic: diagnosticOf(error) };
    }
  }

  async testInference(apiKey: string | undefined, modelId: string, opts: ProviderCallOptions): Promise<InferenceProbeResult> {
    throwIfCallerAborted(opts.signal);
    const started = this.now();
    const elapsed = (): number => Math.max(0, this.now() - started);
    if (!apiKey) return { status: 'auth_failed', modelId, latencyMs: 0, diagnostic: { reason: 'missing_key' } };
    if (!this.acceptsModelId(modelId)) {
      return { status: 'model_unavailable', modelId, latencyMs: 0, diagnostic: { reason: 'invalid_model_id' } };
    }
    const context = this.context(apiKey, opts, this.fetchFor(opts.endpoint));
    try {
      const outcome = await this.probe(context, modelId);
      const reported = isValidModelId(outcome.reportedModel) ? outcome.reportedModel : modelId;
      return { status: 'ok', modelId: reported, latencyMs: elapsed(), ...(outcome.usage ? { usage: outcome.usage } : {}) };
    } catch (error) {
      throwIfCallerAborted(opts.signal);
      return { status: checkStatusOfError(error), modelId, latencyMs: elapsed(), diagnostic: diagnosticOf(error) };
    }
  }

  abstract createService(apiKey: string | undefined, modelId: string, options: ProviderServiceOptions): ILLMService;

  /**
   * A custom gateway is reached only through the guarded gateway fetch
   * (allowlist, DNS and peer checks, no redirects); constant provider URLs use
   * the plain fetch.
   */
  protected fetchFor(endpoint: ProviderEndpoint | undefined): typeof fetch {
    return endpoint ? (this.deps.gatewayFetch ?? BUILT_IN_GATEWAY_FETCH) : this.fetchImpl;
  }

  /** Model ids this provider can address safely (Gemini puts the id in the URL path). */
  protected acceptsModelId(modelId: string): boolean {
    return isValidModelId(modelId);
  }

  protected abstract fetchModels(context: CallContext): Promise<readonly ModelInfo[]>;
  protected abstract probe(context: CallContext, modelId: string): Promise<ProbeOutcome>;

  /** OpenAI-style error bodies: {"error":{"message","code"|"type"}}. Overridden per provider. */
  protected classifyError(httpStatus: number, body: string): ClassifiedProviderError {
    const message = extractErrorText(body);
    const code = extractErrorCode(body);
    return { status: classifyStatus(httpStatus, `${code ?? ''} ${message}`), message, ...(code === undefined ? {} : { code }) };
  }

  protected transport(apiKey: string, fetchImpl: typeof fetch, maxRetries = DEFAULT_MANAGED_MAX_RETRIES): ProviderTransport {
    return new ProviderTransport({
      provider: this.id,
      apiKey,
      fetch: fetchImpl,
      now: this.now,
      random: this.deps.random,
      retryBackoffMs: this.deps.retryBackoffMs ?? 250,
      maxRetries,
      classifyError: (status, body) => this.classifyError(status, body),
    });
  }

  private context(apiKey: string, opts: ProviderCallOptions, fetchImpl: typeof fetch): CallContext {
    if (!Number.isFinite(opts.timeoutMs) || opts.timeoutMs <= 0) throw new RangeError('timeoutMs must be positive');
    return {
      transport: this.transport(apiKey, fetchImpl),
      apiKey,
      signal: opts.signal,
      timeoutMs: opts.timeoutMs,
      deadlineAt: this.now() + opts.timeoutMs,
      ...(opts.endpoint ? { endpoint: opts.endpoint } : {}),
    };
  }
}
