/**
 * ADMIN data-source management (External Data Sources Extension, REST 1.2.0
 * `admin.dataSources.*`).
 *
 * D9 rule 1 (amended 2026-12-27): the password arrives in the body of one ADMIN
 * request, is relayed once to Python (`seal`) and is dropped; the Host stores
 * only the sealed form it cannot decrypt. Every mutation checks that the
 * database guard triggers are intact (fail closed) and writes one
 * admin_audit_events row with ids, a fixed action, outcome and code only.
 * Errors carry fixed codes; nothing from a source, a driver or Python's message
 * text reaches a client.
 */
import { randomUUID } from 'node:crypto';
import type { Principal } from '../../domain/entities/principal.js';
import {
  ConflictError,
  ForbiddenRoleError,
  MappingInvalidError,
  NotFoundError,
  SemanticValidationError,
  SourceActiveError,
  SourceCheckFailedError,
  SourceStorageUnavailableError,
} from '../../domain/errors/AppError.js';
import type { AdminAuditAction, AdminAuditOutcome, IAdminAuditRepository } from '../../domain/interfaces/IAdminAuditRepository.js';
import type {
  ConnectionVersionRecord,
  IDataSourceRepository,
  MappingVersionRecord,
  SourceDetailRecord,
  SourceRecord,
} from '../../domain/interfaces/IDataSourceRepository.js';
import {
  CONCEPTS,
  type ConnectionSettings,
  type DataSourceDetail,
  type DataSourceListData,
  type DataSourceSummary,
  type DiscoveryItem,
  type DiscoverySnapshot,
  type DiscoverySummary,
  type EgressPolicy,
  type HealthState,
  type Inspection,
  type MappingDocument,
  type MappingVersion,
  type PreviewData,
  type Probe,
  type SourceGrants,
  type ValidationReport,
} from '../../domain/rest/dataSources.schemas.js';
import type { LoggerPort } from '../ports/logger.port.js';
import type { GatewayContext, SourceGateway } from '../ports/sourceGateway.port.js';

export interface DataSourceAdminContext {
  readonly traceId: string;
  readonly signal?: AbortSignal;
}

export interface InternalDatabaseStatus {
  readonly hostDatabase: HealthState;
  readonly businessPostgres: HealthState;
  readonly mongodb: HealthState;
}

export interface DataSourceAdminDeps {
  readonly repository: IDataSourceRepository;
  readonly gateway: SourceGateway;
  readonly audit: IAdminAuditRepository;
  readonly logger: LoggerPort;
  /** The internal stores' health for the Data Sources list (system.status components). */
  readonly internalStatus: (principal: Principal, context: DataSourceAdminContext) => Promise<InternalDatabaseStatus>;
  /** Called after a source is disabled, removed or re-activated (drops cached selections). */
  readonly onSourceChanged?: (sourceId: string) => void;
  readonly newId?: () => string;
  readonly protectionCacheMs?: number;
}

const UNKNOWN_HEALTH: HealthState = { status: 'unknown', latencyMs: null, checkedAt: null, lastUpAt: null };
const DEFAULT_GRANTS: SourceGrants = { roles: ['ADMIN'], userIds: [] };
const NO_EGRESS: EgressPolicy = { allowedCidrs: [], loopbackForTests: false, mongodbHostnames: false };

const iso = (d: Date | null) => (d === null ? null : d.toISOString());

/** Health from the latest inspection of the current connection version. */
function inspectionHealth(inspection: Inspection | null): HealthState {
  if (!inspection) return UNKNOWN_HEALTH;
  const up = inspection.status === 'ok';
  return {
    status: up ? 'up' : 'down',
    latencyMs: inspection.latencyMs,
    checkedAt: inspection.checkedAt,
    lastUpAt: up ? inspection.checkedAt : null,
  };
}

const sameTarget = (a: ConnectionSettings, b: ConnectionSettings): boolean => {
  if (a.engine !== b.engine) return false;
  if (a.engine === 'mongodb' && b.engine === 'mongodb') return a.database === b.database && a.hosts.join(',') === b.hosts.join(',');
  if (a.engine !== 'mongodb' && b.engine !== 'mongodb') return a.host === b.host && a.database === b.database && a.port === b.port;
  return false;
};

/** Static mapping checks against the discovery (Python repeats them with data checks). */
export function staticMappingIssues(mapping: MappingDocument, items: readonly DiscoveryItem[]): string[] {
  const codes: string[] = [];
  const key = (schema: string | null, name: string) => `${schema ?? ''}.${name}`;
  const relations = new Map(items.map((item) => [key(item.relation.schema, item.relation.name), item]));
  for (const concept of CONCEPTS) {
    const def = mapping.concepts[concept];
    if (!def) continue;
    const item = relations.get(key(def.relation.schema, def.relation.name));
    if (!item) {
      codes.push('unknown_relation');
      continue;
    }
    const paths = new Set(item.fields.map((f) => f.path));
    const known = (path: string) => paths.has(path) || item.kind === 'collection' && [...paths].some((p) => p.startsWith(`${path}.`));
    if (!known(def.primaryKey)) codes.push('missing_primary_key');
    for (const field of Object.values(def.fields)) {
      if (field && 'path' in field && !known(field.path)) codes.push('unknown_field');
    }
    const link = def.relationships?.customer?.path;
    if (concept !== 'customer' && link === undefined) codes.push('missing_required_field');
    if (link !== undefined && !known(link)) codes.push('unknown_field');
  }
  if (mapping.asOf.policy === 'mapped_field' && mapping.asOf.field) {
    const [concept, field] = mapping.asOf.field.split('.') as [keyof MappingDocument['concepts'], string];
    const fields = mapping.concepts[concept]?.fields as Record<string, unknown> | undefined;
    if (!fields || !(field in fields)) codes.push('missing_required_field');
  }
  for (const ts of mapping.asOf.timestampFields) {
    const [concept, field] = ts.split('.') as [keyof MappingDocument['concepts'], string];
    const fields = mapping.concepts[concept]?.fields as Record<string, unknown> | undefined;
    if (!fields || !(field in fields)) codes.push('missing_required_field');
  }
  return codes;
}

export class DataSourceAdminService {
  private readonly newId: () => string;
  private protection: { readonly ok: boolean; readonly at: number } | null = null;

  constructor(private readonly deps: DataSourceAdminDeps) {
    this.newId = deps.newId ?? randomUUID;
  }

  // ---- helpers ---------------------------------------------------------------

  private assertAdmin(actor: Principal): void {
    if (actor.role !== 'ADMIN') throw new ForbiddenRoleError();
  }

  private gatewayContext(actor: Principal, ctx: DataSourceAdminContext): GatewayContext {
    return { traceId: ctx.traceId, actorId: actor.userId, ...(ctx.signal ? { signal: ctx.signal } : {}) };
  }

  /** Fail closed when a guard trigger is missing or disabled (cached briefly). */
  private async assertProtected(): Promise<void> {
    const now = Date.now();
    const ttl = this.deps.protectionCacheMs ?? 30_000;
    if (!this.protection || now - this.protection.at > ttl) {
      let ok = false;
      try {
        ok = await this.deps.repository.protectionIntact();
      } catch (error) {
        this.deps.logger.warn({ err: error }, 'data source guard check failed');
      }
      this.protection = { ok, at: now };
    }
    if (!this.protection.ok) throw new SourceStorageUnavailableError({ reason: 'audit_protection' });
  }

  private async audit(
    actor: Principal,
    ctx: DataSourceAdminContext,
    action: AdminAuditAction,
    outcome: AdminAuditOutcome,
    sourceId: string | null,
    code?: string,
  ): Promise<void> {
    try {
      await this.deps.audit.record({
        actorId: actor.userId,
        action,
        targetType: 'data_source',
        targetId: sourceId,
        provider: null,
        outcome,
        code: code ?? null,
        traceId: ctx.traceId,
      });
    } catch (error) {
      this.deps.logger.error({ err: error, traceId: ctx.traceId, action }, 'admin audit write failed');
    }
  }

  private async requireDetail(id: string): Promise<SourceDetailRecord> {
    const detail = await this.deps.repository.detail(id);
    if (!detail) throw new NotFoundError('Data source not found');
    return detail;
  }

  private requireSealed(detail: SourceDetailRecord): ConnectionVersionRecord & { readonly sealed: NonNullable<ConnectionVersionRecord['sealed']> } {
    const current = detail.current;
    if (!current || !current.sealed) throw new SourceCheckFailedError('auth_failed');
    return current as ConnectionVersionRecord & { readonly sealed: NonNullable<ConnectionVersionRecord['sealed']> };
  }

  private summary(source: SourceRecord, current: ConnectionVersionRecord | null, mapping: MappingVersionRecord | null): DataSourceSummary {
    return {
      id: source.id,
      name: source.name,
      engine: source.engine,
      status: source.status,
      currentConnectionVersion: source.currentConnectionVersion,
      currentMappingVersion: source.currentMappingVersion,
      health: inspectionHealth(current?.inspection ?? null),
      capabilities: mapping ? [...mapping.capabilities] : [],
      legacyProfile: mapping?.legacyProfile ?? false,
      createdAt: source.createdAt.toISOString(),
      updatedAt: source.updatedAt.toISOString(),
      disabledAt: iso(source.disabledAt),
      aiProcessing: source.allowAiProcessing,
    };
  }

  private toDetail(detail: SourceDetailRecord): DataSourceDetail {
    const current = detail.current;
    if (!current) throw new NotFoundError('Data source not found');
    const mapping = detail.mappingVersions.find((m) => m.version === detail.source.currentMappingVersion) ?? null;
    return {
      ...this.summary(detail.source, current, mapping),
      settings: current.settings,
      inspection: current.inspection,
      connectionVersions: detail.connectionVersions.map((v) => ({
        version: v.version,
        createdAt: v.createdAt.toISOString(),
        inspectionStatus: v.inspection?.status ?? null,
      })),
      mappingVersions: detail.mappingVersions.map((m) => ({
        version: m.version,
        connectionVersion: m.connectionVersion,
        validatedAt: iso(m.validatedAt),
        testedAt: iso(m.testedAt),
        legacyProfile: m.legacyProfile,
      })),
      grants: detail.grants,
    };
  }

  private async freshDetail(id: string): Promise<DataSourceDetail> {
    return this.toDetail(await this.requireDetail(id));
  }

  // ---- reads -----------------------------------------------------------------

  async list(actor: Principal, ctx: DataSourceAdminContext): Promise<DataSourceListData> {
    this.assertAdmin(actor);
    const [sources, internal, egress] = await Promise.all([
      this.deps.repository.list(),
      this.deps.internalStatus(actor, ctx).catch((): InternalDatabaseStatus => ({
        hostDatabase: UNKNOWN_HEALTH,
        businessPostgres: UNKNOWN_HEALTH,
        mongodb: UNKNOWN_HEALTH,
      })),
      this.deps.gateway
        .health(this.gatewayContext(actor, ctx))
        .then((h) => h.egress)
        .catch((error: unknown) => {
          this.deps.logger.warn({ err: error, traceId: ctx.traceId }, 'source egress policy unavailable');
          return NO_EGRESS;
        }),
    ]);
    const summaries: DataSourceSummary[] = [];
    for (const source of sources.slice(0, 100)) {
      const detail = await this.deps.repository.detail(source.id);
      if (!detail) continue;
      const mapping = detail.mappingVersions.find((m) => m.version === source.currentMappingVersion) ?? null;
      summaries.push(this.summary(source, detail.current, mapping));
    }
    return {
      internal: {
        databases: [
          { component: 'hostDatabase', database: 'datamind_host', health: internal.hostDatabase },
          { component: 'businessPostgres', database: 'datamind_business', health: internal.businessPostgres },
          { component: 'mongodb', database: 'datamind_activity', health: internal.mongodb },
        ],
      },
      sources: summaries,
      egress,
    };
  }

  async detail(actor: Principal, id: string): Promise<DataSourceDetail> {
    this.assertAdmin(actor);
    return this.freshDetail(id);
  }

  // ---- registry and credentials (stage 2) -----------------------------------

  async create(
    actor: Principal,
    body: { readonly name: string; readonly settings: ConnectionSettings; readonly password: string },
    ctx: DataSourceAdminContext,
  ): Promise<DataSourceDetail> {
    this.assertAdmin(actor);
    await this.assertProtected();
    const id = this.newId();
    const result = await this.deps.gateway.seal(
      { sourceId: id, connectionVersion: 1, settings: body.settings, password: body.password },
      this.gatewayContext(actor, ctx),
    );
    if (!result.sealed || result.inspection.status !== 'ok') {
      await this.audit(actor, ctx, 'data_source.created', 'refused', null, result.inspection.status);
      throw new SourceCheckFailedError(result.inspection.status);
    }
    const created = await this.deps.repository.create({
      id,
      name: body.name,
      settings: body.settings,
      sealed: result.sealed,
      inspection: result.inspection,
      actorId: actor.userId,
      grants: DEFAULT_GRANTS,
    });
    if (created === 'already_exists') {
      await this.audit(actor, ctx, 'data_source.created', 'refused', null, 'RESOURCE_ALREADY_EXISTS');
      throw new ConflictError('A data source with this name already exists');
    }
    await this.audit(actor, ctx, 'data_source.created', 'success', id, 'ok');
    return this.freshDetail(id);
  }

  async addConnectionVersion(
    actor: Principal,
    id: string,
    body: { readonly settings?: ConnectionSettings; readonly password?: string },
    ctx: DataSourceAdminContext,
  ): Promise<DataSourceDetail> {
    this.assertAdmin(actor);
    await this.assertProtected();
    const detail = await this.requireDetail(id);
    const current = detail.current;
    const settings = body.settings ?? current?.settings;
    if (!settings) throw new NotFoundError('Data source not found');
    if (settings.engine !== detail.source.engine) {
      throw new SemanticValidationError([{ path: 'body.settings.engine', code: 'engine', message: 'The engine of a source cannot change' }]);
    }
    if (body.password === undefined) {
      // The sealed credential is bound to its connection version (AAD), so a
      // new version always needs the credential once more.
      throw new SemanticValidationError([{ path: 'body.password', code: 'required', message: 'Enter the password for the new connection version' }]);
    }
    const next = Math.max(0, ...detail.connectionVersions.map((v) => v.version)) + 1;
    const result = await this.deps.gateway.seal(
      { sourceId: id, connectionVersion: next, settings, password: body.password },
      this.gatewayContext(actor, ctx),
    );
    if (!result.sealed || result.inspection.status !== 'ok') {
      await this.audit(actor, ctx, 'data_source.connection_version_created', 'refused', id, result.inspection.status);
      throw new SourceCheckFailedError(result.inspection.status);
    }
    if (detail.source.status === 'active' && current && !sameTarget(current.settings, settings)) {
      // A different database needs a new discovery and mapping before it serves questions.
      await this.deps.repository.setStatus(id, 'draft');
    }
    const version = await this.deps.repository.addConnectionVersion(id, {
      settings,
      sealed: result.sealed,
      inspection: result.inspection,
      actorId: actor.userId,
    });
    if (version === 'not_found') throw new NotFoundError('Data source not found');
    if (detail.source.status === 'active' && current && sameTarget(current.settings, settings) && detail.source.currentMappingVersion) {
      await this.deps.repository.activate(id, version, detail.source.currentMappingVersion);
    }
    this.deps.onSourceChanged?.(id);
    await this.deps.gateway.retire(id, this.gatewayContext(actor, ctx)).catch(() => undefined);
    await this.audit(actor, ctx, 'data_source.connection_version_created', 'success', id, 'ok');
    return this.freshDetail(id);
  }

  async test(actor: Principal, id: string, ctx: DataSourceAdminContext): Promise<Inspection> {
    this.assertAdmin(actor);
    await this.assertProtected();
    const detail = await this.requireDetail(id);
    const current = this.requireSealed(detail);
    const inspection = await this.deps.gateway.inspect(
      { sourceId: id, connectionVersion: current.version, settings: current.settings, sealed: current.sealed },
      this.gatewayContext(actor, ctx),
    );
    await this.deps.repository.recordInspection(id, current.version, inspection);
    await this.audit(actor, ctx, 'data_source.tested', inspection.status === 'ok' ? 'success' : 'failed', id, inspection.status);
    return inspection;
  }

  async disable(actor: Principal, id: string, ctx: DataSourceAdminContext): Promise<DataSourceDetail> {
    this.assertAdmin(actor);
    await this.assertProtected();
    const result = await this.deps.repository.setStatus(id, 'disabled');
    if (result === 'not_found') throw new NotFoundError('Data source not found');
    this.deps.onSourceChanged?.(id);
    await this.deps.gateway.retire(id, this.gatewayContext(actor, ctx)).catch((error: unknown) => {
      this.deps.logger.warn({ err: error, traceId: ctx.traceId }, 'source retire failed; the source stays refused by the Host');
    });
    await this.audit(actor, ctx, 'data_source.disabled', 'success', id);
    return this.freshDetail(id);
  }

  async enable(actor: Principal, id: string, ctx: DataSourceAdminContext): Promise<DataSourceDetail> {
    this.assertAdmin(actor);
    await this.assertProtected();
    const detail = await this.requireDetail(id);
    const current = this.requireSealed(detail);
    const inspection = await this.deps.gateway.inspect(
      { sourceId: id, connectionVersion: current.version, settings: current.settings, sealed: current.sealed },
      this.gatewayContext(actor, ctx),
    );
    await this.deps.repository.recordInspection(id, current.version, inspection);
    if (inspection.status !== 'ok') {
      await this.audit(actor, ctx, 'data_source.enabled', 'refused', id, inspection.status);
      throw new SourceCheckFailedError(inspection.status);
    }
    const next = detail.source.currentMappingVersion !== null ? 'active' : 'draft';
    await this.deps.repository.setStatus(id, next);
    this.deps.onSourceChanged?.(id);
    await this.audit(actor, ctx, 'data_source.enabled', 'success', id);
    return this.freshDetail(id);
  }

  async remove(actor: Principal, id: string, ctx: DataSourceAdminContext): Promise<void> {
    this.assertAdmin(actor);
    await this.assertProtected();
    const result = await this.deps.repository.remove(id);
    if (result === 'not_found') throw new NotFoundError('Data source not found');
    if (result === 'active') {
      await this.audit(actor, ctx, 'data_source.removed', 'refused', id, 'SOURCE_ACTIVE');
      throw new SourceActiveError();
    }
    this.deps.onSourceChanged?.(id);
    await this.deps.gateway.retire(id, this.gatewayContext(actor, ctx)).catch(() => undefined);
    await this.audit(actor, ctx, 'data_source.removed', 'success', id);
  }

  async setGrants(actor: Principal, id: string, grants: SourceGrants, ctx: DataSourceAdminContext): Promise<SourceGrants> {
    this.assertAdmin(actor);
    await this.assertProtected();
    const result = await this.deps.repository.setGrants(id, grants, actor.userId);
    if (result === 'not_found') throw new NotFoundError('Data source not found');
    if (result === 'unknown_user') {
      throw new SemanticValidationError([{ path: 'body.userIds', code: 'unknown', message: 'Every user id must belong to an existing user' }]);
    }
    this.deps.onSourceChanged?.(id);
    await this.audit(actor, ctx, 'data_source.grants_changed', 'success', id);
    return result;
  }

  async setAiProcessing(actor: Principal, id: string, allow: boolean, ctx: DataSourceAdminContext): Promise<DataSourceDetail> {
    this.assertAdmin(actor);
    await this.assertProtected();
    const result = await this.deps.repository.setAiProcessing(id, allow);
    if (result === 'not_found') throw new NotFoundError('Data source not found');
    this.deps.onSourceChanged?.(id);
    await this.audit(actor, ctx, 'data_source.ai_processing_changed', 'success', id, allow ? 'allowed' : 'not_allowed');
    return this.freshDetail(id);
  }

  /** Master-key rotation helper (operator script): reseal every stored credential. */
  async resealAll(actor: Principal, ctx: DataSourceAdminContext): Promise<{ readonly resealed: number; readonly unknown: number }> {
    this.assertAdmin(actor);
    await this.assertProtected();
    const items = await this.deps.repository.sealedItems();
    if (items.length === 0) return { resealed: 0, unknown: 0 };
    const result = await this.deps.gateway.reseal(items, this.gatewayContext(actor, ctx));
    const resealed = await this.deps.repository.reseal(result.items);
    return { resealed, unknown: result.unknownKeyVersions.length };
  }

  // ---- discovery (stage 3) -----------------------------------------------------

  async discover(actor: Principal, id: string, ctx: DataSourceAdminContext): Promise<DiscoverySummary> {
    this.assertAdmin(actor);
    await this.assertProtected();
    const detail = await this.requireDetail(id);
    const current = this.requireSealed(detail);
    const result = await this.deps.gateway.discover(
      { sourceId: id, connectionVersion: current.version, settings: current.settings, sealed: current.sealed },
      this.gatewayContext(actor, ctx),
    );
    const record = await this.deps.repository.addDiscovery({
      id: this.newId(),
      sourceId: id,
      connectionVersion: current.version,
      partial: result.partial,
      items: result.items,
      actorId: actor.userId,
    });
    await this.audit(actor, ctx, 'data_source.discovered', 'success', id, result.partial ? 'partial' : 'ok');
    return {
      id: record.id,
      connectionVersion: record.connectionVersion,
      partial: record.partial,
      relations: record.items.length,
      fields: record.items.reduce((n, item) => n + item.fields.length, 0),
      createdAt: record.createdAt.toISOString(),
    };
  }

  async discovery(actor: Principal, id: string, discoveryId: string): Promise<DiscoverySnapshot> {
    this.assertAdmin(actor);
    await this.requireDetail(id);
    const record = await this.deps.repository.discovery(id, discoveryId);
    if (!record) throw new NotFoundError('Discovery not found');
    return {
      id: record.id,
      connectionVersion: record.connectionVersion,
      partial: record.partial,
      relations: record.items.length,
      fields: record.items.reduce((n, item) => n + item.fields.length, 0),
      createdAt: record.createdAt.toISOString(),
      items: [...record.items],
    };
  }

  async preview(
    actor: Principal,
    id: string,
    body: { readonly discoveryId: string; readonly relation: { readonly schema: string | null; readonly name: string }; readonly limit: number },
    ctx: DataSourceAdminContext,
  ): Promise<PreviewData> {
    this.assertAdmin(actor);
    const detail = await this.requireDetail(id);
    const current = this.requireSealed(detail);
    const discovery = await this.deps.repository.discovery(id, body.discoveryId);
    if (!discovery) throw new NotFoundError('Discovery not found');
    const item = discovery.items.find((i) => i.relation.name === body.relation.name && i.relation.schema === body.relation.schema);
    if (!item) throw new NotFoundError('Relation not found in the discovery');
    const data = await this.deps.gateway.preview(
      {
        sourceId: id,
        connectionVersion: current.version,
        settings: current.settings,
        sealed: current.sealed,
        relation: item.relation,
        fields: item.fields.map((f) => f.path),
        limit: Math.min(10, body.limit),
      },
      this.gatewayContext(actor, ctx),
    );
    await this.audit(actor, ctx, 'data_source.previewed', 'success', id);
    return data;
  }

  // ---- mapping (stage 4) -------------------------------------------------------

  private toMappingVersion(m: MappingVersionRecord): MappingVersion {
    return {
      version: m.version,
      connectionVersion: m.connectionVersion,
      discoveryId: m.discoveryId,
      mapping: m.mapping,
      validation: m.validation,
      capabilities: [...m.capabilities],
      legacyProfile: m.legacyProfile,
      validatedAt: iso(m.validatedAt),
      testedAt: iso(m.testedAt),
      createdAt: m.createdAt.toISOString(),
    };
  }

  async createMapping(
    actor: Principal,
    id: string,
    body: { readonly discoveryId: string; readonly mapping: MappingDocument },
    ctx: DataSourceAdminContext,
  ): Promise<MappingVersion> {
    this.assertAdmin(actor);
    await this.assertProtected();
    await this.requireDetail(id);
    const discovery = await this.deps.repository.discovery(id, body.discoveryId);
    if (!discovery) throw new NotFoundError('Discovery not found');
    const issues = staticMappingIssues(body.mapping, discovery.items);
    if (issues.length > 0) {
      await this.audit(actor, ctx, 'data_source.mapping_version_created', 'refused', id, 'MAPPING_INVALID');
      throw new MappingInvalidError(issues);
    }
    const record = await this.deps.repository.addMappingVersion({
      sourceId: id,
      connectionVersion: discovery.connectionVersion,
      discoveryId: discovery.id,
      mapping: body.mapping,
      actorId: actor.userId,
    });
    await this.audit(actor, ctx, 'data_source.mapping_version_created', 'success', id);
    return this.toMappingVersion(record);
  }

  private async mappingContext(id: string, version: number) {
    const detail = await this.requireDetail(id);
    const current = this.requireSealed(detail);
    const mapping = await this.deps.repository.mappingVersion(id, version);
    if (!mapping) throw new NotFoundError('Mapping version not found');
    return { detail, current, mapping };
  }

  async validateMapping(actor: Principal, id: string, version: number, ctx: DataSourceAdminContext): Promise<ValidationReport> {
    this.assertAdmin(actor);
    await this.assertProtected();
    const { current, mapping, detail } = await this.mappingContext(id, version);
    const discovery = await this.deps.repository.discovery(id, mapping.discoveryId);
    if (!discovery) throw new NotFoundError('Discovery not found');
    const report = await this.deps.gateway.validate(
      { sourceId: id, connectionVersion: current.version, settings: current.settings, sealed: current.sealed, mapping: mapping.mapping, discovery: discovery.items },
      this.gatewayContext(actor, ctx),
    );
    if (detail.source.currentMappingVersion !== version) {
      await this.deps.repository.recordValidation(id, version, {
        validation: report,
        capabilities: report.capabilities.filter((c) => c.available).map((c) => c.id),
        legacyProfile: report.legacyProfile,
      });
    }
    await this.audit(actor, ctx, 'data_source.mapping_validated', report.blocking.length === 0 ? 'success' : 'failed', id);
    return report;
  }

  async testMapping(actor: Principal, id: string, version: number, ctx: DataSourceAdminContext): Promise<{ readonly probes: readonly Probe[] }> {
    this.assertAdmin(actor);
    await this.assertProtected();
    const { current, mapping, detail } = await this.mappingContext(id, version);
    const probes = await this.deps.gateway.probe(
      { sourceId: id, connectionVersion: current.version, settings: current.settings, sealed: current.sealed, mapping: mapping.mapping },
      this.gatewayContext(actor, ctx),
    );
    const failed = probes.some((p) => p.status === 'failed');
    if (detail.source.currentMappingVersion !== version && !failed) {
      await this.deps.repository.recordValidation(id, version, { tested: true });
    }
    await this.audit(actor, ctx, 'data_source.mapping_tested', failed ? 'failed' : 'success', id);
    return { probes };
  }

  async activate(
    actor: Principal,
    id: string,
    body: { readonly connectionVersion: number; readonly mappingVersion: number },
    ctx: DataSourceAdminContext,
  ): Promise<DataSourceDetail> {
    this.assertAdmin(actor);
    await this.assertProtected();
    const detail = await this.requireDetail(id);
    if (body.connectionVersion !== detail.source.currentConnectionVersion) {
      throw new SemanticValidationError([{ path: 'body.connectionVersion', code: 'current', message: 'Activate the current connection version' }]);
    }
    const connection = await this.deps.repository.connectionVersion(id, body.connectionVersion);
    const mapping = await this.deps.repository.mappingVersion(id, body.mappingVersion);
    if (!connection || !connection.sealed || !mapping) throw new NotFoundError('Version not found');
    const mappedFrom = await this.deps.repository.connectionVersion(id, mapping.connectionVersion);
    const problems: { path: string; code: string; message: string }[] = [];
    if (!mappedFrom || mapping.connectionVersion > connection.version || !sameTarget(mappedFrom.settings, connection.settings)) {
      problems.push({ path: 'body.mappingVersion', code: 'connection', message: 'The mapping was discovered on another database' });
    }
    if (!mapping.validation || mapping.validation.blocking.length > 0) {
      problems.push({ path: 'body.mappingVersion', code: 'validation', message: 'The mapping must pass validation without blocking issues' });
    }
    if (!mapping.testedAt) problems.push({ path: 'body.mappingVersion', code: 'probes', message: 'Run the capability test of the mapping first' });
    if (problems.length > 0) {
      await this.audit(actor, ctx, 'data_source.activated', 'refused', id, 'SEMANTIC_VALIDATION_ERROR');
      throw new SemanticValidationError(problems);
    }
    const inspection = await this.deps.gateway.inspect(
      { sourceId: id, connectionVersion: connection.version, settings: connection.settings, sealed: connection.sealed },
      this.gatewayContext(actor, ctx),
    );
    await this.deps.repository.recordInspection(id, connection.version, inspection);
    if (inspection.status !== 'ok') {
      await this.audit(actor, ctx, 'data_source.activated', 'refused', id, inspection.status);
      throw new SourceCheckFailedError(inspection.status);
    }
    const result = await this.deps.repository.activate(id, connection.version, mapping.version);
    if (result === 'not_found') throw new NotFoundError('Data source not found');
    this.deps.onSourceChanged?.(id);
    await this.audit(actor, ctx, 'data_source.activated', 'success', id);
    return this.freshDetail(id);
  }

  async mappingVersion(actor: Principal, id: string, version: number): Promise<MappingVersion> {
    this.assertAdmin(actor);
    const mapping = await this.deps.repository.mappingVersion(id, version);
    if (!mapping) throw new NotFoundError('Mapping version not found');
    return this.toMappingVersion(mapping);
  }
}
