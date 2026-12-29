/**
 * Settings -> AI Providers, ADMIN only (REST contract 1.1.0 admin.aiProviders.*,
 * docs/architecture/AI_PROVIDER_MANAGEMENT.md sections 3.2, 5, 6 and 7).
 *
 * - list reads the Host database only; no provider call.
 * - test checks a candidate key with the provider's model list (no inference);
 *   nothing is stored.
 * - create / update check the key and that the model is listed BEFORE anything
 *   is stored; a failed check stores nothing (422 PROVIDER_CHECK_FAILED).
 * - update of the ACTIVE configuration changes the stored row only: the running
 *   snapshot keeps the previous key and model until the configuration is
 *   activated again (activation of the already active configuration applies it).
 *   After a Host restart the stored row is what loads.
 * - activate re-checks the key and the model, builds the new service, then
 *   commits (state + audit row in one transaction) and swaps the snapshot.
 *   Any failure before the commit leaves the previous provider active.
 * - The active configuration cannot be disabled or removed (409 PROVIDER_ACTIVE).
 *
 * Keys: the plaintext exists only in this call's locals, the adapter request
 * and the in-memory service. It is never logged, returned, audited or put in an
 * error. Errors carry fixed messages and fixed status values only.
 *
 * Audit: one admin_audit_events row per operation (ids, action, provider,
 * outcome, fixed code, trace id). Activation's success row is written inside
 * the activation transaction. Other rows are written after the operation; a
 * failed write is logged and, with AUDIT_STRICT (the MCP audit convention),
 * answered 503 AUDIT_UNAVAILABLE (the change itself is already committed).
 *
 * Roles are checked here as well as by the routes.
 */
import { randomUUID } from 'node:crypto';
import {
  BUILT_IN_GATEWAY_HOSTS,
  canonicalBaseUrl,
  endpointBinding,
  gatewayHostAllowed,
  isContractModelId,
  supportsEndpoint,
  type ManagedLlmProviderName,
  type ProviderCheckStatus,
  type ProviderEndpoint,
} from '../../domain/analytics/llmProviders.js';
import type { Principal } from '../../domain/entities/principal.js';
import {
  AuditUnavailableError,
  ForbiddenRoleError,
  NotFoundError,
  ProviderActiveError,
  ProviderAlreadyConfiguredError,
  ProviderCheckFailedError,
  ProviderStorageUnavailableError,
  SemanticValidationError,
  type ProviderStorageUnavailableReason,
} from '../../domain/errors/AppError.js';
import type {
  AdminAuditAction,
  AdminAuditOutcome,
  IAdminAuditRepository,
} from '../../domain/interfaces/IAdminAuditRepository.js';
import { CredentialUnavailableError, type ICredentialSealer } from '../../domain/interfaces/ICredentialSealer.js';
import type { ILLMService } from '../../domain/interfaces/ILLMService.js';
import type {
  ILlmProviderConfigRepository,
  LlmProviderConfigSummary,
} from '../../domain/interfaces/ILlmProviderConfigRepository.js';
import type {
  AiProvidersData,
  InferenceTestData,
  ProviderConfigSummary,
  ProviderModelsData,
  ProviderRegistryEntry,
} from '../../domain/rest/restContract.schemas.js';
import type { AiProviderAdapterPort, AiProviderAdapters, ProviderCheck } from '../ports/aiProviders.port.js';
import type { LoggerPort } from '../ports/logger.port.js';
import type { ActiveLlmResolver } from './activeLlmResolver.js';

/** Budget of one credential check or inference test (model list pages and one retry included). */
export const AI_PROVIDER_CHECK_TIMEOUT_MS = 15_000;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface AiProviderAdminDeps {
  readonly repository: ILlmProviderConfigRepository;
  readonly audit: IAdminAuditRepository;
  /** undefined when LLM_CREDENTIALS_KEYS is not set: keyed providers cannot be saved. */
  readonly sealer?: ICredentialSealer;
  readonly adapters: AiProviderAdapters;
  readonly registry: readonly ProviderRegistryEntry[];
  readonly resolver: ActiveLlmResolver;
  readonly logger: LoggerPort;
  /** LLM_TIMEOUT_MS for the service built on activation. */
  readonly llmTimeoutMs: number;
  /** AUDIT_STRICT. */
  readonly auditStrict?: boolean;
  /** Gateway host names an anthropic endpoint may name (config.llm.gatewayAllowedHosts); default the built-ins. */
  readonly gatewayAllowedHosts?: readonly string[];
  readonly checkTimeoutMs?: number;
  readonly newId?: () => string;
  readonly now?: () => Date;
}

export interface AdminCallContext {
  readonly traceId: string;
  readonly signal?: AbortSignal;
}

export interface CreateAiProviderInput {
  readonly provider: ManagedLlmProviderName;
  readonly apiKey?: string | undefined;
  readonly modelId: string;
  /** Anthropic-format gateway (anthropic only); absent = the provider's own API. */
  readonly endpoint?: ProviderEndpoint | undefined;
}

export interface UpdateAiProviderInput {
  readonly modelId?: string | undefined;
  readonly apiKey?: string | undefined;
  /** A new gateway, or null for the provider's own API. Needs apiKey: the endpoint is in the key's AAD. */
  readonly endpoint?: ProviderEndpoint | null | undefined;
}

interface AuditEntry {
  readonly action: AdminAuditAction;
  readonly outcome: AdminAuditOutcome;
  readonly configId?: string | null;
  readonly provider: ManagedLlmProviderName;
  readonly code?: string | null;
}

const refuse = (path: string, code: string, message: string) => new SemanticValidationError([{ path, code, message }]);

/**
 * The endpoint an input names, canonicalised; refused for providers that
 * cannot use one and for a base URL that is not a bare https origin.
 */
function checkedEndpoint(
  provider: ManagedLlmProviderName,
  endpoint: ProviderEndpoint | null | undefined,
  allowedHosts: readonly string[],
): ProviderEndpoint | null | undefined {
  if (endpoint === undefined || endpoint === null) return endpoint;
  if (!supportsEndpoint(provider)) {
    throw refuse('body.endpoint', 'ENDPOINT_NOT_ALLOWED', 'Only the anthropic provider can use a custom endpoint');
  }
  const baseUrl = canonicalBaseUrl(endpoint.baseUrl);
  if (!baseUrl) {
    throw refuse('body.endpoint.baseUrl', 'INVALID_BASE_URL', 'Use an https origin without a path, for example https://api.example.com (no /v1)');
  }
  if (!gatewayHostAllowed(baseUrl, allowedHosts)) {
    // Operator-managed only (LLM_GATEWAY_ALLOWED_HOSTS); the screen cannot widen it.
    throw refuse('body.endpoint.baseUrl', 'INVALID_BASE_URL', 'This gateway host is not allowed by the server configuration');
  }
  return { baseUrl, authScheme: endpoint.authScheme };
}

function assertAdmin(actor: Principal): void {
  if (actor.role !== 'ADMIN') throw new ForbiddenRoleError(`Role ${actor.role} cannot access this resource`);
}

const iso = (value: Date | null): string | null => (value === null ? null : value.toISOString());

export class AiProviderAdminService {
  private readonly now: () => Date;
  private readonly newId: () => string;
  private readonly checkTimeoutMs: number;
  private readonly labels: ReadonlyMap<ManagedLlmProviderName, string>;
  private readonly gatewayHosts: readonly string[];

  constructor(private readonly deps: AiProviderAdminDeps) {
    this.now = deps.now ?? (() => new Date());
    this.gatewayHosts = deps.gatewayAllowedHosts ?? BUILT_IN_GATEWAY_HOSTS;
    this.newId = deps.newId ?? randomUUID;
    this.checkTimeoutMs = deps.checkTimeoutMs ?? AI_PROVIDER_CHECK_TIMEOUT_MS;
    this.labels = new Map(deps.registry.map((entry) => [entry.provider, entry.label] as const));
  }

  // -------------------------------------------------------------------------
  // Reads
  // -------------------------------------------------------------------------

  async list(actor: Principal): Promise<AiProvidersData> {
    assertAdmin(actor);
    const [state, configs] = await Promise.all([this.deps.resolver.state(), this.deps.repository.listSummaries()]);
    const environment = this.deps.resolver.environmentService;
    const active: AiProvidersData['active'] = state.ok
      ? {
          provider: state.snapshot.provider,
          modelId: state.snapshot.modelId,
          source: state.snapshot.source,
          configId: state.snapshot.configId,
          activatedAt: iso(state.snapshot.activatedAt),
        }
      : {
          // The active admin configuration cannot be loaded: still named, so the screen can show it.
          provider: state.unavailable.provider ?? environment.provider,
          modelId: state.unavailable.modelId ?? environment.model,
          source: 'admin',
          configId: state.unavailable.configId,
          activatedAt: iso(state.unavailable.activatedAt),
        };
    return {
      storage: this.deps.sealer ? 'ready' : 'not_configured',
      active,
      registry: this.deps.registry.map((entry) => ({ ...entry })),
      configs: configs.map((config) => this.toSummary(config)),
    };
  }

  // -------------------------------------------------------------------------
  // Credential checks
  // -------------------------------------------------------------------------

  /** Candidate key check: model list only, nothing stored. A failed check is still 200. */
  async test(
    actor: Principal,
    input: { readonly provider: ManagedLlmProviderName; readonly apiKey: string; readonly endpoint?: ProviderEndpoint | undefined },
    context: AdminCallContext,
  ): Promise<ProviderModelsData> {
    assertAdmin(actor);
    const adapter = this.adapter(input.provider);
    // The route schema allows keyed providers only; local-rule has no key to check.
    if (!adapter.requiresKey) throw refuse('body.provider', 'KEYLESS_PROVIDER', 'This provider has no API key to check');
    const endpoint = checkedEndpoint(input.provider, input.endpoint, this.gatewayHosts) ?? null;
    const check = await this.check(adapter, input.apiKey, context, endpoint);
    await this.audit(actor, context, {
      action: 'llm_provider.tested',
      outcome: check.status === 'ok' ? 'success' : 'failed',
      provider: input.provider,
      code: check.status,
    });
    return this.modelsData(check);
  }

  /** Lists the models with the stored key and records the validation. A failed check is still 200. */
  async refreshModels(actor: Principal, configId: string, context: AdminCallContext): Promise<ProviderModelsData> {
    assertAdmin(actor);
    const config = await this.found(configId);
    const adapter = this.adapter(config.provider);
    const apiKey = await this.storedKey(config, adapter);
    const check = await this.check(adapter, apiKey, context, config.endpoint);
    await this.deps.repository.recordValidation(config.id, check.status, this.now());
    await this.audit(actor, context, {
      action: 'llm_provider.tested',
      outcome: check.status === 'ok' ? 'success' : 'failed',
      configId: config.id,
      provider: config.provider,
      code: check.status,
    });
    return this.modelsData(check);
  }

  /** Explicit inference test (may cost money). The model's text is never returned or stored. */
  async inferenceTest(actor: Principal, configId: string, context: AdminCallContext): Promise<InferenceTestData> {
    assertAdmin(actor);
    const config = await this.found(configId);
    const adapter = this.adapter(config.provider);
    const apiKey = await this.storedKey(config, adapter);
    const probe = await adapter.testInference(apiKey, config.modelId, this.callOptions(context, config.endpoint));
    if (probe.status !== 'ok') {
      this.deps.logger.warn(
        { provider: config.provider, configId: config.id, status: probe.status, diagnostic: probe.diagnostic, traceId: context.traceId },
        'AI provider inference test failed',
      );
    }
    const checkedAt = this.now();
    await this.deps.repository.recordInferenceTest(config.id, probe.status, checkedAt);
    await this.audit(actor, context, {
      action: 'llm_provider.inference_tested',
      outcome: probe.status === 'ok' ? 'success' : 'failed',
      configId: config.id,
      provider: config.provider,
      code: probe.status,
    });
    const usage = probe.usage;
    return {
      status: probe.status,
      modelId: isContractModelId(probe.modelId) ? probe.modelId : config.modelId,
      latencyMs: Math.max(0, Math.round(probe.latencyMs)),
      ...(usage
        ? { usage: { inputTokens: Math.max(0, Math.round(usage.inputTokens)), outputTokens: Math.max(0, Math.round(usage.outputTokens)) } }
        : {}),
      checkedAt: checkedAt.toISOString(),
    };
  }

  // -------------------------------------------------------------------------
  // Mutations
  // -------------------------------------------------------------------------

  async create(actor: Principal, input: CreateAiProviderInput, context: AdminCallContext): Promise<ProviderConfigSummary> {
    assertAdmin(actor);
    const adapter = this.adapter(input.provider);
    const audit = (outcome: AdminAuditOutcome, code: string, configId?: string) =>
      this.audit(actor, context, { action: 'llm_provider.configured', outcome, provider: input.provider, code, configId: configId ?? null });

    if (!adapter.requiresKey && input.apiKey !== undefined) {
      throw refuse('body.apiKey', 'API_KEY_NOT_ALLOWED', 'This provider does not use an API key');
    }
    if (adapter.requiresKey && input.apiKey === undefined) {
      throw refuse('body.apiKey', 'API_KEY_REQUIRED', 'This provider needs an API key');
    }
    const endpoint = checkedEndpoint(input.provider, input.endpoint, this.gatewayHosts) ?? null;
    if (adapter.requiresKey && !this.deps.sealer) throw new ProviderStorageUnavailableError('storage_not_configured');
    // One configuration per provider: refuse before calling the provider.
    if (await this.deps.repository.findByProvider(input.provider)) {
      await audit('refused', 'PROVIDER_ALREADY_CONFIGURED');
      throw new ProviderAlreadyConfiguredError();
    }

    const check = await this.check(adapter, input.apiKey, context, endpoint);
    if (!adapter.requiresKey && !this.listed(check, input.modelId)) {
      throw refuse('body.modelId', 'UNSUPPORTED_MODEL', 'The offline rule engine has a single fixed model id');
    }
    const failure = this.checkFailure(check, input.modelId);
    if (failure) {
      await audit('failed', failure);
      throw new ProviderCheckFailedError(failure);
    }

    const id = this.newId();
    const sealedKey =
      adapter.requiresKey && input.apiKey !== undefined
        ? this.sealer().seal(input.apiKey, { configId: id, provider: input.provider, endpoint: endpointBinding(endpoint) })
        : null;
    const created = await this.deps.repository.create({
      id,
      provider: input.provider,
      modelId: input.modelId,
      endpoint,
      sealedKey,
      actorId: this.actorId(actor),
    });
    if (created.outcome === 'already_configured') {
      await audit('refused', 'PROVIDER_ALREADY_CONFIGURED');
      throw new ProviderAlreadyConfiguredError();
    }
    await this.deps.repository.recordValidation(id, 'ok', this.now());
    const summary = (await this.deps.repository.findById(id)) ?? created.config;
    await audit('success', 'ok', id);
    return this.toSummary(summary);
  }

  /**
   * Replace the key and/or change the model. The new values are checked first;
   * a failed check leaves the stored configuration unchanged (and records nothing).
   */
  async update(actor: Principal, configId: string, input: UpdateAiProviderInput, context: AdminCallContext): Promise<ProviderConfigSummary> {
    assertAdmin(actor);
    if (input.apiKey === undefined && input.modelId === undefined && input.endpoint === undefined) {
      throw refuse('body', 'EMPTY_UPDATE', 'modelId, apiKey or endpoint is required');
    }
    const config = await this.found(configId);
    const adapter = this.adapter(config.provider);
    const newEndpoint = checkedEndpoint(config.provider, input.endpoint, this.gatewayHosts);
    if (newEndpoint !== undefined && input.apiKey === undefined) {
      // The key is sealed for one endpoint; a new endpoint needs the key once more.
      throw refuse('body.apiKey', 'API_KEY_REQUIRED', 'Enter the API key again to change the endpoint');
    }
    const endpoint = newEndpoint === undefined ? config.endpoint : newEndpoint;
    const action: AdminAuditAction = input.apiKey !== undefined ? 'llm_provider.key_replaced' : 'llm_provider.model_changed';
    const audit = (outcome: AdminAuditOutcome, code: string) =>
      this.audit(actor, context, { action, outcome, configId: config.id, provider: config.provider, code });

    if (!adapter.requiresKey && input.apiKey !== undefined) {
      throw refuse('body.apiKey', 'API_KEY_NOT_ALLOWED', 'This provider does not use an API key');
    }
    let apiKey: string | undefined;
    if (input.apiKey !== undefined) {
      if (!this.deps.sealer) throw new ProviderStorageUnavailableError('storage_not_configured');
      apiKey = input.apiKey;
    } else {
      apiKey = await this.storedKey(config, adapter);
    }
    const modelId = input.modelId ?? config.modelId;

    const check = await this.check(adapter, apiKey, context, endpoint);
    if (!adapter.requiresKey && !this.listed(check, modelId)) {
      throw refuse('body.modelId', 'UNSUPPORTED_MODEL', 'The offline rule engine has a single fixed model id');
    }
    const failure = this.checkFailure(check, modelId);
    if (failure) {
      await audit('failed', failure);
      throw new ProviderCheckFailedError(failure);
    }

    const actorId = this.actorId(actor);
    let updated: LlmProviderConfigSummary | undefined = config;
    if (input.apiKey !== undefined) {
      const sealed = this.sealer().seal(input.apiKey, { configId: config.id, provider: config.provider, endpoint: endpointBinding(endpoint) });
      updated = await this.deps.repository.replaceSealedKey(config.id, sealed, actorId, endpoint);
    }
    const modelChanged = modelId !== config.modelId;
    if (updated && modelChanged) updated = await this.deps.repository.updateModel(config.id, modelId, actorId);
    if (!updated) throw new NotFoundError('AI provider configuration not found');
    await this.deps.repository.recordValidation(config.id, 'ok', this.now());
    await audit('success', 'ok');
    if (input.apiKey !== undefined && modelChanged) {
      await this.audit(actor, context, {
        action: 'llm_provider.model_changed',
        outcome: 'success',
        configId: config.id,
        provider: config.provider,
        code: 'ok',
      });
    }
    return this.toSummary((await this.deps.repository.findById(config.id)) ?? updated);
  }

  /**
   * Re-check, build, commit, swap. Every failure before the commit leaves the
   * previous provider active and running questions untouched.
   */
  async activate(actor: Principal, configId: string, context: AdminCallContext): Promise<AiProvidersData> {
    assertAdmin(actor);
    const config = await this.found(configId);
    const adapter = this.adapter(config.provider);
    const audit = (outcome: AdminAuditOutcome, code: string) =>
      this.audit(actor, context, { action: 'llm_provider.activated', outcome, configId: config.id, provider: config.provider, code });

    if (!config.enabled) {
      await audit('refused', 'PROVIDER_DISABLED');
      throw refuse('configId', 'PROVIDER_DISABLED', 'A disabled configuration cannot be activated; enable it first');
    }
    let apiKey: string | undefined;
    try {
      apiKey = await this.storedKey(config, adapter);
    } catch (error) {
      if (error instanceof ProviderStorageUnavailableError) await audit('failed', 'PROVIDER_STORAGE_UNAVAILABLE');
      throw error;
    }

    const check = await this.check(adapter, apiKey, context, config.endpoint);
    const failure = this.checkFailure(check, config.modelId);
    await this.deps.repository.recordValidation(config.id, failure ?? 'ok', this.now());
    if (failure) {
      await audit('failed', failure);
      throw new ProviderCheckFailedError(failure);
    }

    // Built before the commit: a service that cannot be built never becomes active.
    let service: ILLMService;
    try {
      service = adapter.createService(apiKey, config.modelId, {
        timeoutMs: this.deps.llmTimeoutMs,
        ...(config.endpoint ? { endpoint: config.endpoint } : {}),
      });
    } catch {
      await audit('failed', 'error');
      throw new ProviderCheckFailedError('error');
    }

    // State switch + revision bump + success audit row: one transaction.
    const outcome = await this.deps.repository.activate({ configId: config.id, actorId: this.actorId(actor), traceId: context.traceId });
    if (outcome.outcome === 'not_found') throw new NotFoundError('AI provider configuration not found');
    if (outcome.outcome === 'disabled') {
      await audit('refused', 'PROVIDER_DISABLED');
      throw refuse('configId', 'PROVIDER_DISABLED', 'A disabled configuration cannot be activated; enable it first');
    }
    const state = await this.deps.repository.getActiveState().catch(() => undefined);
    const activatedAt = state && state.revision === outcome.revision && state.activatedAt ? state.activatedAt : this.now();
    this.deps.resolver.swap({
      provider: config.provider,
      modelId: config.modelId,
      service,
      source: 'admin',
      configId: config.id,
      revision: outcome.revision,
      activatedAt,
    });
    this.deps.logger.info(
      { event: 'llm_provider_activated', audit: true, actorUserId: actor.userId, configId: config.id, provider: config.provider, revision: outcome.revision, traceId: context.traceId },
      'AI provider activated',
    );
    return this.list(actor);
  }

  disable(actor: Principal, configId: string, context: AdminCallContext): Promise<ProviderConfigSummary> {
    return this.setEnabled(actor, configId, false, context);
  }

  enable(actor: Principal, configId: string, context: AdminCallContext): Promise<ProviderConfigSummary> {
    return this.setEnabled(actor, configId, true, context);
  }

  async remove(actor: Principal, configId: string, context: AdminCallContext): Promise<void> {
    assertAdmin(actor);
    const config = await this.found(configId);
    const outcome = await this.deps.repository.delete(config.id);
    if (outcome === 'not_found') throw new NotFoundError('AI provider configuration not found');
    const entry = { action: 'llm_provider.removed', configId: config.id, provider: config.provider } as const;
    if (outcome === 'active') {
      await this.audit(actor, context, { ...entry, outcome: 'refused', code: 'PROVIDER_ACTIVE' });
      throw new ProviderActiveError();
    }
    await this.audit(actor, context, { ...entry, outcome: 'success', code: 'ok' });
  }

  // -------------------------------------------------------------------------
  // Helpers
  // -------------------------------------------------------------------------

  private async setEnabled(actor: Principal, configId: string, enabled: boolean, context: AdminCallContext): Promise<ProviderConfigSummary> {
    assertAdmin(actor);
    const config = await this.found(configId);
    const result = await this.deps.repository.setEnabled(config.id, enabled, this.actorId(actor));
    if (result.outcome === 'not_found') throw new NotFoundError('AI provider configuration not found');
    const entry = { action: enabled ? 'llm_provider.enabled' : 'llm_provider.disabled', configId: config.id, provider: config.provider } as const;
    if (result.outcome === 'active') {
      await this.audit(actor, context, { ...entry, outcome: 'refused', code: 'PROVIDER_ACTIVE' });
      throw new ProviderActiveError();
    }
    await this.audit(actor, context, { ...entry, outcome: 'success', code: 'ok' });
    return this.toSummary(result.config);
  }

  private adapter(provider: ManagedLlmProviderName): AiProviderAdapterPort {
    return this.deps.adapters[provider];
  }

  private async found(configId: string): Promise<LlmProviderConfigSummary> {
    const config = await this.deps.repository.findById(configId);
    if (!config) throw new NotFoundError('AI provider configuration not found');
    return config;
  }

  private sealer(): ICredentialSealer {
    if (!this.deps.sealer) throw new ProviderStorageUnavailableError('storage_not_configured');
    return this.deps.sealer;
  }

  /** The stored key in clear (undefined for local-rule). 503 PROVIDER_STORAGE_UNAVAILABLE when it cannot be opened. */
  private async storedKey(config: LlmProviderConfigSummary, adapter: AiProviderAdapterPort): Promise<string | undefined> {
    if (!adapter.requiresKey) return undefined;
    const sealer = this.sealer();
    const stored = await this.deps.repository.getSealedKey(config.id);
    if (!stored) throw new NotFoundError('AI provider configuration not found');
    try {
      return sealer.open(stored.sealed, { configId: config.id, provider: config.provider, endpoint: endpointBinding(stored.endpoint) });
    } catch (error) {
      if (error instanceof CredentialUnavailableError) {
        const reason: ProviderStorageUnavailableReason = error.reason;
        this.deps.logger.error({ configId: config.id, provider: config.provider, reason }, 'stored AI provider key cannot be opened');
        throw new ProviderStorageUnavailableError(reason);
      }
      throw error;
    }
  }

  private callOptions(context: AdminCallContext, endpoint?: ProviderEndpoint | null) {
    return {
      signal: context.signal ?? new AbortController().signal,
      timeoutMs: this.checkTimeoutMs,
      ...(endpoint ? { endpoint } : {}),
    };
  }

  private async check(
    adapter: AiProviderAdapterPort,
    apiKey: string | undefined,
    context: AdminCallContext,
    endpoint?: ProviderEndpoint | null,
  ): Promise<ProviderCheck> {
    const check = await adapter.listModels(apiKey, this.callOptions(context, endpoint));
    if (check.status !== 'ok') {
      this.deps.logger.warn(
        { provider: adapter.id, status: check.status, diagnostic: check.diagnostic, traceId: context.traceId },
        'AI provider credential check failed',
      );
    }
    return check;
  }

  private listed(check: ProviderCheck, modelId: string): boolean {
    return check.status === 'ok' && check.models.some((model) => model.id === modelId);
  }

  /** The fixed failure status, or undefined when the key works and the model is listed. */
  private checkFailure(check: ProviderCheck, modelId: string): ProviderCheckStatus | undefined {
    if (check.status !== 'ok') return check.status;
    return this.listed(check, modelId) ? undefined : 'model_unavailable';
  }

  private modelsData(check: ProviderCheck): ProviderModelsData {
    return {
      status: check.status,
      models:
        check.status === 'ok'
          ? check.models.filter((model) => isContractModelId(model.id)).slice(0, 500).map((model) => ({
              id: model.id,
              ...(model.label && model.label.length <= 200 ? { label: model.label } : {}),
            }))
          : [],
      checkedAt: this.now().toISOString(),
    };
  }

  private toSummary(config: LlmProviderConfigSummary): ProviderConfigSummary {
    return {
      id: config.id,
      provider: config.provider,
      label: this.labels.get(config.provider) ?? config.provider,
      modelId: config.modelId,
      ...(config.endpoint ? { endpoint: { ...config.endpoint } } : {}),
      keyConfigured: config.keyConfigured,
      enabled: config.enabled,
      active: config.active,
      lastValidatedAt: iso(config.lastValidatedAt),
      lastValidationStatus: config.lastValidationStatus,
      lastInferenceTestAt: iso(config.lastInferenceTestAt),
      lastInferenceStatus: config.lastInferenceStatus,
      createdAt: config.createdAt.toISOString(),
      updatedAt: config.updatedAt.toISOString(),
    };
  }

  private actorId(actor: Principal): string | null {
    return UUID_RE.test(actor.userId) ? actor.userId : null;
  }

  private async audit(actor: Principal, context: AdminCallContext, entry: AuditEntry): Promise<void> {
    try {
      await this.deps.audit.record({
        actorId: this.actorId(actor),
        action: entry.action,
        targetType: 'llm_provider',
        targetId: entry.configId ?? null,
        provider: entry.provider,
        outcome: entry.outcome,
        code: entry.code ?? null,
        traceId: context.traceId,
      });
    } catch (error) {
      this.deps.logger.error(
        { err: error, action: entry.action, outcome: entry.outcome, traceId: context.traceId, strict: this.deps.auditStrict === true },
        'admin audit write failed',
      );
      if (this.deps.auditStrict) throw new AuditUnavailableError();
    }
  }
}
