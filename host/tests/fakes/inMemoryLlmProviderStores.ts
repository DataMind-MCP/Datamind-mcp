/**
 * In-memory ILlmProviderConfigRepository and IAdminAuditRepository with the
 * semantics of the Prisma ones: one configuration per provider, summaries
 * without key material, the active configuration cannot be disabled or
 * deleted, activate() switches + bumps the revision + writes the audit row
 * atomically (synchronously, after one tick), audit rows validated by the
 * same toAdminAuditRow as the database repository.
 */
import type { ManagedLlmProviderName, ProviderCheckStatus, ProviderEndpoint } from '../../src/domain/analytics/llmProviders.js';
import type { AdminAuditEventInput, IAdminAuditRepository } from '../../src/domain/interfaces/IAdminAuditRepository.js';
import type {
  ActivateInput,
  ActivateOutcome,
  CreateConfigOutcome,
  CreateLlmProviderConfigInput,
  DeleteConfigOutcome,
  GuardedConfigChange,
  ILlmProviderConfigRepository,
  LlmProviderConfigSummary,
  LlmProviderStateView,
  ResealFn,
  ResealResult,
  SealedKey,
  StoredSealedKey,
} from '../../src/domain/interfaces/ILlmProviderConfigRepository.js';
import { toAdminAuditRow } from '../../src/repository/adminAudit.repository.js';

const tick = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

interface Row {
  id: string;
  provider: ManagedLlmProviderName;
  modelId: string;
  endpoint: ProviderEndpoint | null;
  enabled: boolean;
  sealed: SealedKey | null;
  lastValidatedAt: Date | null;
  lastValidationStatus: ProviderCheckStatus | null;
  lastInferenceTestAt: Date | null;
  lastInferenceStatus: ProviderCheckStatus | null;
  createdAt: Date;
  updatedAt: Date;
}

const copySealed = (sealed: SealedKey): SealedKey => ({
  ciphertext: new Uint8Array(sealed.ciphertext),
  nonce: new Uint8Array(sealed.nonce),
  tag: new Uint8Array(sealed.tag),
  keyVersion: sealed.keyVersion,
});

export class InMemoryAdminAuditRepository implements IAdminAuditRepository {
  readonly rows: ReturnType<typeof toAdminAuditRow>[] = [];
  fail = false;

  async record(event: AdminAuditEventInput): Promise<void> {
    await tick();
    if (this.fail) throw new Error('audit store down');
    this.rows.push(toAdminAuditRow(event));
  }
}

export class InMemoryLlmProviderConfigRepository implements ILlmProviderConfigRepository {
  readonly rows = new Map<string, Row>();
  state: { activeConfigId: string | null; revision: number; activatedById: string | null; activatedAt: Date | null } = {
    activeConfigId: null,
    revision: 0,
    activatedById: null,
    activatedAt: null,
  };
  /** Counts getActiveState() calls (the per-run primary-key read). */
  stateReads = 0;

  constructor(private readonly audit?: InMemoryAdminAuditRepository) {}

  private summary(row: Row): LlmProviderConfigSummary {
    return {
      id: row.id,
      provider: row.provider,
      modelId: row.modelId,
      endpoint: row.endpoint ? { ...row.endpoint } : null,
      keyConfigured: row.provider !== 'local-rule',
      enabled: row.enabled,
      active: this.state.activeConfigId === row.id,
      lastValidatedAt: row.lastValidatedAt,
      lastValidationStatus: row.lastValidationStatus,
      lastInferenceTestAt: row.lastInferenceTestAt,
      lastInferenceStatus: row.lastInferenceStatus,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }

  async listSummaries(): Promise<readonly LlmProviderConfigSummary[]> {
    await tick();
    return [...this.rows.values()].map((row) => this.summary(row));
  }

  async findById(id: string): Promise<LlmProviderConfigSummary | undefined> {
    await tick();
    const row = this.rows.get(id);
    return row ? this.summary(row) : undefined;
  }

  async findByProvider(provider: ManagedLlmProviderName): Promise<LlmProviderConfigSummary | undefined> {
    await tick();
    const row = [...this.rows.values()].find((candidate) => candidate.provider === provider);
    return row ? this.summary(row) : undefined;
  }

  async create(input: CreateLlmProviderConfigInput): Promise<CreateConfigOutcome> {
    await tick();
    if ([...this.rows.values()].some((row) => row.provider === input.provider)) return { outcome: 'already_configured' };
    if ((input.provider === 'local-rule') !== (input.sealedKey === null)) throw new Error('llm_key_parts check violated');
    const now = new Date();
    const row: Row = {
      id: input.id,
      provider: input.provider,
      modelId: input.modelId,
      endpoint: input.endpoint ?? null,
      enabled: true,
      sealed: input.sealedKey ? copySealed(input.sealedKey) : null,
      lastValidatedAt: null,
      lastValidationStatus: null,
      lastInferenceTestAt: null,
      lastInferenceStatus: null,
      createdAt: now,
      updatedAt: now,
    };
    this.rows.set(row.id, row);
    return { outcome: 'created', config: this.summary(row) };
  }

  async updateModel(id: string, modelId: string): Promise<LlmProviderConfigSummary | undefined> {
    await tick();
    const row = this.rows.get(id);
    if (!row) return undefined;
    row.modelId = modelId;
    row.updatedAt = new Date();
    return this.summary(row);
  }

  async replaceSealedKey(
    id: string,
    sealedKey: SealedKey,
    _actorId?: string | null,
    endpoint?: ProviderEndpoint | null,
  ): Promise<LlmProviderConfigSummary | undefined> {
    await tick();
    const row = this.rows.get(id);
    if (!row) return undefined;
    row.sealed = copySealed(sealedKey);
    if (endpoint !== undefined) row.endpoint = endpoint;
    row.updatedAt = new Date();
    return this.summary(row);
  }

  async recordValidation(id: string, status: ProviderCheckStatus, at: Date): Promise<void> {
    await tick();
    const row = this.rows.get(id);
    if (row) Object.assign(row, { lastValidatedAt: at, lastValidationStatus: status });
  }

  async recordInferenceTest(id: string, status: ProviderCheckStatus, at: Date): Promise<void> {
    await tick();
    const row = this.rows.get(id);
    if (row) Object.assign(row, { lastInferenceTestAt: at, lastInferenceStatus: status });
  }

  async setEnabled(id: string, enabled: boolean): Promise<GuardedConfigChange> {
    await tick();
    const row = this.rows.get(id);
    if (!row) return { outcome: 'not_found' };
    if (!enabled && this.state.activeConfigId === id) return { outcome: 'active' };
    row.enabled = enabled;
    row.updatedAt = new Date();
    return { outcome: 'updated', config: this.summary(row) };
  }

  async delete(id: string): Promise<DeleteConfigOutcome> {
    await tick();
    if (this.state.activeConfigId === id) return 'active';
    return this.rows.delete(id) ? 'deleted' : 'not_found';
  }

  async getSealedKey(id: string): Promise<StoredSealedKey | undefined> {
    await tick();
    const row = this.rows.get(id);
    return row?.sealed ? { id: row.id, provider: row.provider, endpoint: row.endpoint, sealed: copySealed(row.sealed) } : undefined;
  }

  async getActiveState(): Promise<LlmProviderStateView> {
    await tick();
    this.stateReads += 1;
    return { ...this.state };
  }

  async activate(input: ActivateInput): Promise<ActivateOutcome> {
    await tick();
    const row = this.rows.get(input.configId);
    if (!row) return { outcome: 'not_found' };
    if (!row.enabled) return { outcome: 'disabled' };
    const auditRow = toAdminAuditRow({
      actorId: input.actorId,
      action: 'llm_provider.activated',
      targetType: 'llm_provider',
      targetId: input.configId,
      provider: row.provider,
      outcome: 'success',
      traceId: input.traceId,
    });
    this.state = { activeConfigId: row.id, revision: this.state.revision + 1, activatedById: input.actorId, activatedAt: new Date() };
    this.audit?.rows.push(auditRow);
    return { outcome: 'activated', revision: this.state.revision };
  }

  async resealAll(reseal: ResealFn): Promise<ResealResult> {
    await tick();
    const skippedIds: string[] = [];
    let resealed = 0;
    const keyed = [...this.rows.values()].filter((row) => row.sealed !== null);
    for (const row of keyed) {
      const next = reseal({ id: row.id, provider: row.provider, endpoint: row.endpoint, sealed: copySealed(row.sealed as SealedKey) });
      if (!next) {
        skippedIds.push(row.id);
        continue;
      }
      row.sealed = copySealed(next);
      resealed += 1;
    }
    return { total: keyed.length, resealed, skippedIds };
  }
}
