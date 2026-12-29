/**
 * Fake AI provider adapters (AiProviderAdapterPort) for the admin and runtime
 * tests. No network: the credential check accepts the keys in `validKeys`,
 * the services answer from a script and can be held inside nextStep() to
 * simulate a question that is still running.
 */
import {
  MANAGED_LLM_PROVIDERS,
  type ManagedLlmProviderName,
  type ProviderCheckStatus,
  type ProviderEndpoint,
} from '../../src/domain/analytics/llmProviders.js';
import { LlmUpstreamError } from '../../src/domain/errors/AppError.js';
import type { ILLMService, LlmStepOutput, LlmStepRequest } from '../../src/domain/interfaces/ILLMService.js';
import type {
  AiProviderAdapterPort,
  AiProviderAdapters,
  ProviderCallOptions,
  ProviderCheck,
  ProviderInferenceProbe,
} from '../../src/application/ports/aiProviders.port.js';
import { LocalRuleProvider } from '../../src/infrastructure/llm/providers/LocalRuleProvider.js';
import { REGISTRY_ENTRIES } from '../../src/infrastructure/llm/providers/providerRegistry.js';

/** A promise the test resolves to let held nextStep() calls finish. */
export class Gate {
  private release!: () => void;
  readonly opened: Promise<void> = new Promise((resolve) => {
    this.release = resolve;
  });
  /** Calls currently held. */
  waiting = 0;
  open(): void {
    this.release();
  }
}

export class FakeLlmService implements ILLMService {
  calls = 0;
  constructor(
    readonly provider: ManagedLlmProviderName,
    readonly model: string,
    readonly apiKey: string | undefined,
    private readonly adapter: FakeProviderAdapter,
  ) {}

  async nextStep(request: LlmStepRequest): Promise<LlmStepOutput> {
    this.calls += 1;
    const gate = this.adapter.gate;
    if (gate) {
      gate.waiting += 1;
      await gate.opened;
      gate.waiting -= 1;
    }
    if (request.signal.aborted) throw request.signal.reason;
    if (this.adapter.failQuestionsWith) {
      const checkStatus = this.adapter.failQuestionsWith;
      throw new LlmUpstreamError(this.provider, {
        reason: 'http_error',
        status: checkStatus === 'auth_failed' ? 401 : checkStatus === 'rate_limited' ? 429 : 503,
        checkStatus,
        // What a real provider might echo; the adapters redact it, and it stays in meta (logs) anyway.
        upstreamMessage: 'Incorrect API key provided: [REDACTED]',
      });
    }
    return {
      result: { type: 'final', summary: `Answered by ${this.provider}` },
      usage: { promptTokens: 1, completionTokens: 1 },
      ...(this.adapter.reportedModel ? { reportedModel: this.adapter.reportedModel } : {}),
    };
  }
}

export class FakeProviderAdapter implements AiProviderAdapterPort {
  readonly label: string;
  readonly requiresKey = true;
  /** Keys the provider accepts. */
  readonly validKeys = new Set<string>();
  models: string[];
  /** Forces the credential check status (e.g. 'rate_limited'). */
  forceStatus: ProviderCheckStatus | undefined;
  inferenceStatus: ProviderCheckStatus = 'ok';
  reportedModel: string | undefined;
  gate: Gate | undefined;
  failQuestionsWith: ProviderCheckStatus | undefined;
  readonly listModelsKeys: (string | undefined)[] = [];
  readonly inferenceKeys: (string | undefined)[] = [];
  /** The endpoint each call received (listModels, testInference, createService), in order. */
  readonly endpoints: { readonly op: string; readonly endpoint: ProviderEndpoint | undefined }[] = [];
  readonly services: FakeLlmService[] = [];

  constructor(readonly id: ManagedLlmProviderName, models: string[] = [`${id}-model-1`, `${id}-model-2`]) {
    this.label = REGISTRY_ENTRIES.find((entry) => entry.provider === id)?.label ?? id;
    this.models = models;
  }

  private status(apiKey: string | undefined): ProviderCheckStatus {
    if (this.forceStatus) return this.forceStatus;
    return apiKey !== undefined && this.validKeys.has(apiKey) ? 'ok' : 'auth_failed';
  }

  async listModels(apiKey: string | undefined, opts: ProviderCallOptions): Promise<ProviderCheck> {
    if (opts.signal.aborted) throw opts.signal.reason;
    this.listModelsKeys.push(apiKey);
    this.endpoints.push({ op: 'listModels', endpoint: opts.endpoint });
    const status = this.status(apiKey);
    return status === 'ok'
      ? { status, models: this.models.map((id) => ({ id, label: id.toUpperCase() })) }
      : { status, models: [], diagnostic: { code: 'LLM_UPSTREAM_ERROR', status: 401, reason: 'http_error' } };
  }

  async testInference(apiKey: string | undefined, modelId: string, opts: ProviderCallOptions): Promise<ProviderInferenceProbe> {
    if (opts.signal.aborted) throw opts.signal.reason;
    this.inferenceKeys.push(apiKey);
    this.endpoints.push({ op: 'testInference', endpoint: opts.endpoint });
    const status = this.status(apiKey) === 'ok' ? this.inferenceStatus : this.status(apiKey);
    return status === 'ok'
      ? { status, modelId: this.reportedModel ?? modelId, latencyMs: 12.4, usage: { inputTokens: 9, outputTokens: 1 } }
      : { status, modelId, latencyMs: 3 };
  }

  createService(apiKey: string | undefined, modelId: string, options?: { readonly endpoint?: ProviderEndpoint }): ILLMService {
    if (!apiKey) throw new Error('needs a key');
    this.endpoints.push({ op: 'createService', endpoint: options?.endpoint });
    const service = new FakeLlmService(this.id, modelId, apiKey, this);
    this.services.push(service);
    return service;
  }
}

export type FakeAdapters = Readonly<Record<Exclude<ManagedLlmProviderName, 'local-rule'>, FakeProviderAdapter>>;

/** Fake keyed adapters plus the real (offline) local-rule adapter. */
export function fakeAdapters(): { adapters: AiProviderAdapters; fakes: FakeAdapters } {
  const fakes = Object.fromEntries(
    MANAGED_LLM_PROVIDERS.filter((id) => id !== 'local-rule').map((id) => [id, new FakeProviderAdapter(id)]),
  ) as unknown as FakeAdapters;
  return { adapters: { ...fakes, 'local-rule': new LocalRuleProvider() }, fakes };
}
