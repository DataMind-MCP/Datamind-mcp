/**
 * The one globally active LLM (docs/architecture/AI_PROVIDER_MANAGEMENT.md section 6).
 *
 * Holds the active snapshot { provider, modelId, service, source, configId,
 * revision, activatedAt }. A question takes the snapshot once, when it starts
 * (AnalyticsAgentOrchestrator), and keeps it to the end, so a switch never
 * changes a running question.
 *
 * current() for every new run:
 *   - reads llm_provider_state (one primary-key read), at most once per
 *     `cacheMs` (default 1 s), so other Host instances follow a switch quickly;
 *   - same revision as the held snapshot -> the held snapshot;
 *   - new revision -> reload: activeConfigId null = the LLM_PROVIDER environment
 *     service (unchanged behaviour); otherwise decrypt the stored key (AAD
 *     configId + provider) and adapter.createService(key, modelId).
 *   Concurrent reloads share one promise (single flight).
 *
 * When the active configuration cannot be loaded (no master key, unknown key
 * version, decryption failure, missing or unusable configuration) current()
 * throws LlmNotAvailableError (503 LLM_NOT_AVAILABLE, details.reason). There is
 * NO silent fallback to local-rule or to the environment provider; status()
 * reports configured=false. The failure is cached for its revision (it is
 * deterministic) and logged once with its reason code.
 *
 * If the state read itself fails (database down) and a snapshot is already
 * held, the held snapshot keeps serving (logged); with nothing held the
 * database error propagates.
 *
 * swap() installs the snapshot built by an activation right after its commit;
 * a reload that read an older revision can never overwrite a newer snapshot.
 */
import {
  endpointBinding,
  type LlmProviderName,
  type ManagedLlmProviderName,
  type ProviderEndpoint,
} from '../../domain/analytics/llmProviders.js';
import { LlmNotAvailableError, type LlmUnavailableReason } from '../../domain/errors/AppError.js';
import { CredentialUnavailableError, type ICredentialSealer } from '../../domain/interfaces/ICredentialSealer.js';
import type { ILLMService } from '../../domain/interfaces/ILLMService.js';
import type {
  ILlmProviderConfigRepository,
  LlmProviderStateView,
} from '../../domain/interfaces/ILlmProviderConfigRepository.js';
import type { AiProviderAdapters } from '../ports/aiProviders.port.js';
import type { LoggerPort } from '../ports/logger.port.js';

export const DEFAULT_ACTIVE_LLM_CACHE_MS = 1_000;

export interface LlmSnapshot {
  readonly provider: LlmProviderName;
  readonly modelId: string;
  readonly service: ILLMService;
  readonly source: 'admin' | 'environment';
  /** null for the environment provider. */
  readonly configId: string | null;
  readonly revision: number;
  readonly activatedAt: Date | null;
}

export interface LlmUnavailableState {
  readonly reason: LlmUnavailableReason;
  /** The configured admin provider, when its row could be read. */
  readonly provider: ManagedLlmProviderName | null;
  readonly modelId: string | null;
  readonly configId: string;
  readonly revision: number;
  readonly activatedAt: Date | null;
}

export type ActiveLlmState =
  | { readonly ok: true; readonly snapshot: LlmSnapshot }
  | { readonly ok: false; readonly unavailable: LlmUnavailableState };

/** `system.status.llm` and capabilities. */
export interface LlmStatusView {
  readonly provider: LlmProviderName;
  readonly model: string | null;
  readonly configured: boolean;
}

/** The configuration fields a snapshot is built from. */
export interface LlmConfigRef {
  readonly id: string;
  readonly provider: ManagedLlmProviderName;
  readonly modelId: string;
  /** Custom gateway (anthropic only); null/absent = the provider's own API. */
  readonly endpoint?: ProviderEndpoint | null;
}

export interface ActiveLlmResolverDeps {
  readonly repository: Pick<ILlmProviderConfigRepository, 'getActiveState' | 'findById' | 'getSealedKey'>;
  /** undefined when LLM_CREDENTIALS_KEYS is not set (storage not configured). */
  readonly sealer?: ICredentialSealer;
  readonly adapters: AiProviderAdapters;
  /** The LLM_PROVIDER service built at startup by LLMProviderFactory. */
  readonly environment: ILLMService;
  /** LLM_TIMEOUT_MS for services built from admin configurations. */
  readonly timeoutMs: number;
  readonly logger: LoggerPort;
  readonly cacheMs?: number;
  readonly now?: () => number;
}

const revisionOf = (state: ActiveLlmState): number => (state.ok ? state.snapshot.revision : state.unavailable.revision);

export class ActiveLlmResolver {
  private held: ActiveLlmState | undefined;
  private checkedAt = Number.NEGATIVE_INFINITY;
  private inflight: Promise<ActiveLlmState> | undefined;
  private readonly now: () => number;
  private readonly cacheMs: number;

  constructor(private readonly deps: ActiveLlmResolverDeps) {
    this.now = deps.now ?? Date.now;
    this.cacheMs = deps.cacheMs ?? DEFAULT_ACTIVE_LLM_CACHE_MS;
  }

  /** true when admin-saved keys can be sealed and opened (LLM_CREDENTIALS_KEYS set). */
  get storageReady(): boolean {
    return this.deps.sealer !== undefined;
  }

  get environmentService(): ILLMService {
    return this.deps.environment;
  }

  /** The snapshot for a NEW run. Throws LlmNotAvailableError; never falls back. */
  async current(): Promise<LlmSnapshot> {
    const state = await this.state();
    if (state.ok) return state.snapshot;
    throw new LlmNotAvailableError(state.unavailable.reason);
  }

  /** The active state (snapshot or the reason it is unavailable). No provider call. */
  state(): Promise<ActiveLlmState> {
    if (this.held && this.now() - this.checkedAt < this.cacheMs) return Promise.resolve(this.held);
    return this.refresh();
  }

  async status(): Promise<LlmStatusView> {
    const state = await this.state();
    if (state.ok) return { provider: state.snapshot.provider, model: state.snapshot.modelId, configured: true };
    return { provider: state.unavailable.provider ?? this.deps.environment.provider, model: null, configured: false };
  }

  /** Startup load: always reads the state; a failed load is logged (reason code) and reported, never thrown. */
  async initialize(): Promise<ActiveLlmState> {
    this.checkedAt = Number.NEGATIVE_INFINITY;
    return this.refresh();
  }

  /** Installs the snapshot of a committed activation. An older revision never replaces a newer one. */
  swap(snapshot: LlmSnapshot): void {
    if (this.held && revisionOf(this.held) > snapshot.revision) return;
    this.held = { ok: true, snapshot };
    this.checkedAt = this.now();
  }

  /**
   * Decrypts the stored key and builds the service for a configuration.
   * Throws LlmNotAvailableError with the reason.
   */
  async buildService(config: LlmConfigRef): Promise<ILLMService> {
    const adapter = this.deps.adapters[config.provider];
    let apiKey: string | undefined;
    // The endpoint comes from the same sealed row the key is opened from.
    let endpoint: ProviderEndpoint | null = null;
    if (adapter.requiresKey) {
      const { sealer } = this.deps;
      if (!sealer) throw new LlmNotAvailableError('storage_not_configured');
      const stored = await this.deps.repository.getSealedKey(config.id);
      if (!stored) throw new LlmNotAvailableError('config_missing');
      endpoint = stored.endpoint;
      try {
        // The stored row's endpoint is in the AAD: a tampered base URL cannot open the key.
        apiKey = sealer.open(stored.sealed, {
          configId: config.id,
          provider: config.provider,
          endpoint: endpointBinding(stored.endpoint),
        });
      } catch (error) {
        if (error instanceof CredentialUnavailableError) throw new LlmNotAvailableError(error.reason);
        throw error;
      }
    }
    try {
      return adapter.createService(apiKey, config.modelId, {
        timeoutMs: this.deps.timeoutMs,
        ...(endpoint ? { endpoint } : {}),
      });
    } catch {
      // The adapter refused the stored configuration (e.g. a model id it cannot use).
      throw new LlmNotAvailableError('config_missing');
    }
  }

  private refresh(): Promise<ActiveLlmState> {
    if (!this.inflight) {
      this.inflight = this.reload().finally(() => {
        this.inflight = undefined;
      });
    }
    return this.inflight;
  }

  private async reload(): Promise<ActiveLlmState> {
    let state: LlmProviderStateView;
    try {
      state = await this.deps.repository.getActiveState();
    } catch (error) {
      if (!this.held) throw error;
      this.deps.logger.warn({ err: error }, 'active AI provider state unavailable; keeping the current snapshot');
      return this.held;
    }
    if (this.held && revisionOf(this.held) >= state.revision) {
      this.checkedAt = this.now();
      return this.held;
    }
    // A load that throws (database error) leaves the cache stale, so the next run reads the state again
    // instead of serving the previous revision for another cacheMs.
    const loaded = await this.load(state);
    // A swap() during the load may already hold this or a newer revision.
    if (!this.held || revisionOf(this.held) < revisionOf(loaded)) this.held = loaded;
    this.checkedAt = this.now();
    return this.held;
  }

  private async load(state: LlmProviderStateView): Promise<ActiveLlmState> {
    const { revision, activatedAt, activeConfigId } = state;
    if (activeConfigId === null) {
      const service = this.deps.environment;
      return {
        ok: true,
        snapshot: { provider: service.provider, modelId: service.model, service, source: 'environment', configId: null, revision, activatedAt: null },
      };
    }
    const config = await this.deps.repository.findById(activeConfigId);
    const unavailable = (reason: LlmUnavailableReason): ActiveLlmState => {
      this.deps.logger.error(
        { reason, configId: activeConfigId, provider: config?.provider ?? null, revision },
        'active AI provider could not be loaded; questions answer 503 LLM_NOT_AVAILABLE until an ADMIN fixes it',
      );
      return {
        ok: false,
        unavailable: {
          reason,
          provider: config?.provider ?? null,
          modelId: config?.modelId ?? null,
          configId: activeConfigId,
          revision,
          activatedAt,
        },
      };
    };
    if (!config) return unavailable('config_missing');
    try {
      const service = await this.buildService(config);
      return {
        ok: true,
        snapshot: { provider: config.provider, modelId: config.modelId, service, source: 'admin', configId: config.id, revision, activatedAt },
      };
    } catch (error) {
      if (error instanceof LlmNotAvailableError) return unavailable(error.reason);
      throw error;
    }
  }
}
