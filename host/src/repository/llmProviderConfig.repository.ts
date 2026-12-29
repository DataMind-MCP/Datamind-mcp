/**
 * Admin-managed AI provider configurations and the active-provider singleton
 * (docs/architecture/AI_PROVIDER_MANAGEMENT.md sections 4 and 6).
 *
 * Key material: summaries select no key column; the sealed key (ciphertext,
 * nonce, tag, key version) is read only by getSealedKey and resealAll.
 *
 * Locking: every method that depends on "which configuration is active" locks
 * the llm_provider_state row first and the configuration row second, always in
 * that order, so concurrent activations, disables and deletes queue instead of
 * deadlocking. ON DELETE RESTRICT on active_config_id is the second line of defence.
 */
import {
  canonicalBaseUrl,
  isLlmProviderName,
  MANAGED_LLM_PROVIDERS,
  PROVIDER_AUTH_SCHEMES,
  PROVIDER_CHECK_STATUSES,
  type ManagedLlmProviderName,
  type ProviderAuthScheme,
  type ProviderCheckStatus,
  type ProviderEndpoint,
} from '../domain/analytics/llmProviders.js';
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
} from '../domain/interfaces/ILlmProviderConfigRepository.js';
import { toAdminAuditRow } from './adminAudit.repository.js';
import type { Prisma } from './generated/prisma/client.js';
import type { PrismaClient } from './prisma.service.js';

const STATE_ID = 1;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isUuid = (value: string): boolean => UUID_RE.test(value);

/** Every column a summary needs, and no key column. */
const SUMMARY_SELECT = {
  id: true,
  provider: true,
  modelId: true,
  baseUrl: true,
  authScheme: true,
  enabled: true,
  lastValidatedAt: true,
  lastValidationStatus: true,
  lastInferenceTestAt: true,
  lastInferenceStatus: true,
  createdAt: true,
  updatedAt: true,
} as const satisfies Prisma.LlmProviderConfigSelect;

const SEALED_SELECT = {
  id: true,
  provider: true,
  baseUrl: true,
  authScheme: true,
  keyCiphertext: true,
  keyNonce: true,
  keyTag: true,
  keyVersion: true,
} as const satisfies Prisma.LlmProviderConfigSelect;

type SummaryRow = Prisma.LlmProviderConfigGetPayload<{ select: typeof SUMMARY_SELECT }>;
type SealedRow = Prisma.LlmProviderConfigGetPayload<{ select: typeof SEALED_SELECT }>;

const isManaged = (value: string): value is ManagedLlmProviderName =>
  isLlmProviderName(value) && (MANAGED_LLM_PROVIDERS as readonly string[]).includes(value);
const checkStatus = (value: string | null): ProviderCheckStatus | null =>
  value !== null && (PROVIDER_CHECK_STATUSES as readonly string[]).includes(value) ? (value as ProviderCheckStatus) : null;

/** The provider CHECK constraint guarantees a managed provider; anything else is a corrupt row. */
const managedProvider = (value: string): ManagedLlmProviderName => {
  if (!isManaged(value)) throw new Error('llm_provider_configs row has an unknown provider');
  return value;
};

const toSummary = (row: SummaryRow, activeConfigId: string | null): LlmProviderConfigSummary => {
  const provider = managedProvider(row.provider);
  return {
    id: row.id,
    provider,
    modelId: row.modelId,
    endpoint: endpointOf(row),
    // llm_key_parts: every provider except local-rule stores all four key parts.
    keyConfigured: provider !== 'local-rule',
    enabled: row.enabled,
    active: row.id === activeConfigId,
    lastValidatedAt: row.lastValidatedAt,
    lastValidationStatus: checkStatus(row.lastValidationStatus),
    lastInferenceTestAt: row.lastInferenceTestAt,
    lastInferenceStatus: checkStatus(row.lastInferenceStatus),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
};

const toSealed = (row: SealedRow): StoredSealedKey | undefined => {
  if (row.keyCiphertext === null || row.keyNonce === null || row.keyTag === null || row.keyVersion === null) return undefined;
  return {
    id: row.id,
    provider: managedProvider(row.provider),
    endpoint: endpointOf(row),
    sealed: { ciphertext: row.keyCiphertext, nonce: row.keyNonce, tag: row.keyTag, keyVersion: row.keyVersion },
  };
};

const isAuthScheme = (value: string): value is ProviderAuthScheme => (PROVIDER_AUTH_SCHEMES as readonly string[]).includes(value);

/** The llm_endpoint_parts check keeps both columns set or both NULL; anything else is a corrupt row. */
const endpointOf = (row: { readonly baseUrl: string | null; readonly authScheme: string | null }): ProviderEndpoint | null => {
  if (row.baseUrl === null && row.authScheme === null) return null;
  const baseUrl = canonicalBaseUrl(row.baseUrl);
  if (!baseUrl || row.authScheme === null || !isAuthScheme(row.authScheme)) {
    throw new Error('llm_provider_configs row has an invalid endpoint');
  }
  return { baseUrl, authScheme: row.authScheme };
};

const endpointColumns = (endpoint: ProviderEndpoint | null) => ({
  baseUrl: endpoint?.baseUrl ?? null,
  authScheme: endpoint?.authScheme ?? null,
});

/** Prisma accepts Uint8Array<ArrayBuffer>; copy so callers cannot mutate what is written. */
const bytes = (value: Uint8Array): Uint8Array<ArrayBuffer> => new Uint8Array(value);
const keyColumns = (sealed: SealedKey) => ({
  keyCiphertext: bytes(sealed.ciphertext),
  keyNonce: bytes(sealed.nonce),
  keyTag: bytes(sealed.tag),
  keyVersion: sealed.keyVersion,
});

const prismaCode = (error: unknown): string | undefined =>
  typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string' ? error.code : undefined;

type Tx = Prisma.TransactionClient;

/** Locks the singleton state row and returns the active configuration id. */
const lockState = async (tx: Tx): Promise<string | null> => {
  const rows = await tx.$queryRaw<{ active_config_id: string | null }[]>`
    SELECT active_config_id FROM llm_provider_state WHERE id = ${STATE_ID} FOR UPDATE`;
  const [row] = rows;
  if (!row) throw new Error('llm_provider_state row is missing (migration not applied)');
  return row.active_config_id;
};

const lockConfig = async (tx: Tx, id: string): Promise<{ enabled: boolean; provider: string } | undefined> => {
  const rows = await tx.$queryRaw<{ enabled: boolean; provider: string }[]>`
    SELECT enabled, provider FROM llm_provider_configs WHERE id = ${id}::uuid FOR UPDATE`;
  return rows[0];
};

export class PrismaLlmProviderConfigRepository implements ILlmProviderConfigRepository {
  constructor(private readonly prisma: PrismaClient) {}

  private async activeConfigId(): Promise<string | null> {
    const state = await this.prisma.llmProviderState.findUnique({ where: { id: STATE_ID }, select: { activeConfigId: true } });
    return state?.activeConfigId ?? null;
  }

  async listSummaries(): Promise<readonly LlmProviderConfigSummary[]> {
    const [rows, active] = await Promise.all([
      this.prisma.llmProviderConfig.findMany({ select: SUMMARY_SELECT, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] }),
      this.activeConfigId(),
    ]);
    return rows.map((row) => toSummary(row, active));
  }

  async findById(id: string): Promise<LlmProviderConfigSummary | undefined> {
    if (!isUuid(id)) return undefined;
    const row = await this.prisma.llmProviderConfig.findUnique({ where: { id }, select: SUMMARY_SELECT });
    return row ? toSummary(row, await this.activeConfigId()) : undefined;
  }

  async findByProvider(provider: ManagedLlmProviderName): Promise<LlmProviderConfigSummary | undefined> {
    const row = await this.prisma.llmProviderConfig.findUnique({ where: { provider }, select: SUMMARY_SELECT });
    return row ? toSummary(row, await this.activeConfigId()) : undefined;
  }

  async create(input: CreateLlmProviderConfigInput): Promise<CreateConfigOutcome> {
    try {
      const row = await this.prisma.llmProviderConfig.create({
        data: {
          id: input.id,
          provider: input.provider,
          modelId: input.modelId,
          ...endpointColumns(input.endpoint ?? null),
          ...(input.sealedKey ? keyColumns(input.sealedKey) : {}),
          createdById: input.actorId,
          updatedById: input.actorId,
        },
        select: SUMMARY_SELECT,
      });
      return { outcome: 'created', config: toSummary(row, await this.activeConfigId()) };
    } catch (error) {
      // P2002: unique violation on provider (one configuration per provider).
      if (prismaCode(error) === 'P2002') return { outcome: 'already_configured' };
      throw error;
    }
  }

  private async updateSummary(id: string, data: Prisma.LlmProviderConfigUncheckedUpdateManyInput): Promise<LlmProviderConfigSummary | undefined> {
    if (!isUuid(id)) return undefined;
    const { count } = await this.prisma.llmProviderConfig.updateMany({ where: { id }, data });
    return count === 0 ? undefined : this.findById(id);
  }

  updateModel(id: string, modelId: string, actorId: string | null): Promise<LlmProviderConfigSummary | undefined> {
    return this.updateSummary(id, { modelId, updatedById: actorId });
  }

  replaceSealedKey(
    id: string,
    sealedKey: SealedKey,
    actorId: string | null,
    endpoint?: ProviderEndpoint | null,
  ): Promise<LlmProviderConfigSummary | undefined> {
    // One UPDATE: the key and the endpoint in its AAD never disagree on disk.
    return this.updateSummary(id, {
      ...keyColumns(sealedKey),
      ...(endpoint === undefined ? {} : endpointColumns(endpoint)),
      updatedById: actorId,
    });
  }

  async recordValidation(id: string, status: ProviderCheckStatus, at: Date): Promise<void> {
    if (!isUuid(id)) return;
    await this.prisma.llmProviderConfig.updateMany({ where: { id }, data: { lastValidatedAt: at, lastValidationStatus: status } });
  }

  async recordInferenceTest(id: string, status: ProviderCheckStatus, at: Date): Promise<void> {
    if (!isUuid(id)) return;
    await this.prisma.llmProviderConfig.updateMany({ where: { id }, data: { lastInferenceTestAt: at, lastInferenceStatus: status } });
  }

  async setEnabled(id: string, enabled: boolean, actorId: string | null): Promise<GuardedConfigChange> {
    if (!isUuid(id)) return { outcome: 'not_found' };
    return this.prisma.$transaction(async (tx) => {
      const active = await lockState(tx);
      const config = await lockConfig(tx, id);
      if (!config) return { outcome: 'not_found' } as const;
      if (!enabled && active === id) return { outcome: 'active' } as const;
      const row = await tx.llmProviderConfig.update({ where: { id }, data: { enabled, updatedById: actorId }, select: SUMMARY_SELECT });
      return { outcome: 'updated', config: toSummary(row, active) } as const;
    });
  }

  async delete(id: string): Promise<DeleteConfigOutcome> {
    if (!isUuid(id)) return 'not_found';
    return this.prisma.$transaction(async (tx) => {
      const active = await lockState(tx);
      if (active === id) return 'active' as const;
      const { count } = await tx.llmProviderConfig.deleteMany({ where: { id } });
      return count === 0 ? ('not_found' as const) : ('deleted' as const);
    });
  }

  async getSealedKey(id: string): Promise<StoredSealedKey | undefined> {
    if (!isUuid(id)) return undefined;
    const row = await this.prisma.llmProviderConfig.findUnique({ where: { id }, select: SEALED_SELECT });
    return row ? toSealed(row) : undefined;
  }

  async getActiveState(): Promise<LlmProviderStateView> {
    const state = await this.prisma.llmProviderState.findUnique({ where: { id: STATE_ID } });
    if (!state) throw new Error('llm_provider_state row is missing (migration not applied)');
    return {
      activeConfigId: state.activeConfigId,
      revision: state.revision,
      activatedById: state.activatedById,
      activatedAt: state.activatedAt,
    };
  }

  async activate(input: ActivateInput): Promise<ActivateOutcome> {
    if (!isUuid(input.configId)) return { outcome: 'not_found' };
    return this.prisma.$transaction(async (tx) => {
      await lockState(tx);
      const config = await lockConfig(tx, input.configId);
      if (!config) return { outcome: 'not_found' } as const;
      if (!config.enabled) return { outcome: 'disabled' } as const;
      // Validate the audit row before writing anything.
      const auditRow = toAdminAuditRow({
        actorId: input.actorId,
        action: 'llm_provider.activated',
        targetType: 'llm_provider',
        targetId: input.configId,
        provider: managedProvider(config.provider),
        outcome: 'success',
        traceId: input.traceId,
      });
      const state = await tx.llmProviderState.update({
        where: { id: STATE_ID },
        data: { activeConfigId: input.configId, revision: { increment: 1 }, activatedById: input.actorId, activatedAt: new Date() },
        select: { revision: true },
      });
      await tx.adminAuditEvent.create({ data: auditRow });
      return { outcome: 'activated', revision: state.revision } as const;
    });
  }

  async resealAll(reseal: ResealFn): Promise<ResealResult> {
    return this.prisma.$transaction(
      async (tx) => {
        // Lock every keyed row so nothing replaces a key while the rotation runs.
        const ids = await tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM llm_provider_configs WHERE key_ciphertext IS NOT NULL ORDER BY id FOR UPDATE`;
        const rows = await tx.llmProviderConfig.findMany({
          where: { id: { in: ids.map((row) => row.id) } },
          select: SEALED_SELECT,
          orderBy: { id: 'asc' },
        });
        const skippedIds: string[] = [];
        let resealed = 0;
        for (const row of rows) {
          const stored = toSealed(row);
          const next = stored ? reseal(stored) : null;
          if (!next) {
            skippedIds.push(row.id);
            continue;
          }
          await tx.llmProviderConfig.update({ where: { id: row.id }, data: keyColumns(next) });
          resealed += 1;
        }
        return { total: rows.length, resealed, skippedIds };
      },
      { timeout: 60_000 },
    );
  }
}
