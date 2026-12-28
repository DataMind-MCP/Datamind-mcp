/**
 * In-memory doubles for the External Data Sources Extension: the registry
 * repository (same contract as PrismaDataSourceRepository, including the
 * append-only rules the triggers enforce) and a fake Python source gateway.
 */
import { randomUUID } from 'node:crypto';
import type { GatewayContext, SealedRef, SourceGateway } from '../../src/application/ports/sourceGateway.port.js';
import { SourceStorageUnavailableError } from '../../src/domain/errors/AppError.js';
import type {
  ConnectionVersionRecord,
  DiscoveryRecord,
  IDataSourceRepository,
  MappingVersionRecord,
  NewSourceInput,
  SealedItem,
  SourceDetailRecord,
  SourceRecord,
} from '../../src/domain/interfaces/IDataSourceRepository.js';
import type {
  Capability,
  ConnectionSettings,
  DiscoveryItem,
  HealthState,
  Inspection,
  MappingDocument,
  PreviewData,
  Probe,
  SealedSecret,
  SourceGrants,
  ValidationReport,
} from '../../src/domain/rest/dataSources.schemas.js';

type MutableSource = { -readonly [K in keyof SourceRecord]: SourceRecord[K] };

export class InMemoryDataSourceRepository implements IDataSourceRepository {
  readonly sources = new Map<string, MutableSource>();
  readonly versions = new Map<string, ConnectionVersionRecord[]>();
  readonly discoveries = new Map<string, DiscoveryRecord>();
  readonly mappings = new Map<string, MappingVersionRecord[]>();
  readonly grants = new Map<string, SourceGrants>();
  readonly deleted = new Set<string>();
  intact = true;
  now = () => new Date();

  private live(id: string): MutableSource | undefined {
    const s = this.sources.get(id);
    return s && s.status !== 'deleted' ? s : undefined;
  }

  async list() {
    return [...this.sources.values()].filter((s) => s.status !== 'deleted').map((s) => ({ ...s }));
  }

  async find(id: string) {
    const s = this.live(id);
    return s ? { ...s } : null;
  }

  async detail(id: string): Promise<SourceDetailRecord | null> {
    const s = this.live(id);
    if (!s) return null;
    const versions = this.versions.get(id) ?? [];
    return {
      source: { ...s },
      current: versions.find((v) => v.version === s.currentConnectionVersion) ?? null,
      connectionVersions: versions.map((v) => ({ version: v.version, createdAt: v.createdAt, inspection: v.inspection })),
      mappingVersions: [...(this.mappings.get(id) ?? [])],
      grants: this.grants.get(id) ?? { roles: [], userIds: [] },
    };
  }

  async connectionVersion(id: string, version: number) {
    return (this.versions.get(id) ?? []).find((v) => v.version === version) ?? null;
  }

  async create(input: NewSourceInput): Promise<SourceRecord | 'already_exists'> {
    if ([...this.sources.values()].some((s) => s.name === input.name)) return 'already_exists';
    const at = this.now();
    const source: MutableSource = {
      id: input.id,
      name: input.name,
      engine: input.settings.engine,
      status: 'draft',
      currentConnectionVersion: 1,
      currentMappingVersion: null,
      allowAiProcessing: false,
      createdAt: at,
      updatedAt: at,
      disabledAt: null,
    };
    this.sources.set(input.id, source);
    this.versions.set(input.id, [
      { sourceId: input.id, version: 1, settings: input.settings, sealed: input.sealed, inspection: input.inspection, createdAt: at },
    ]);
    this.grants.set(input.id, input.grants);
    return { ...source };
  }

  async addConnectionVersion(
    id: string,
    input: { readonly settings: ConnectionSettings; readonly sealed: SealedSecret; readonly inspection: Inspection; readonly actorId: string },
  ): Promise<number | 'not_found'> {
    const s = this.live(id);
    if (!s) return 'not_found';
    const list = this.versions.get(id) ?? [];
    const next = Math.max(0, ...list.map((v) => v.version)) + 1;
    const purged = list.map((v) => (v.version === s.currentConnectionVersion ? { ...v, sealed: null } : v));
    purged.push({ sourceId: id, version: next, settings: input.settings, sealed: input.sealed, inspection: input.inspection, createdAt: this.now() });
    this.versions.set(id, purged);
    s.currentConnectionVersion = next;
    s.updatedAt = this.now();
    return next;
  }

  async recordInspection(id: string, version: number, inspection: Inspection) {
    const list = this.versions.get(id) ?? [];
    this.versions.set(
      id,
      list.map((v) => (v.version === version ? { ...v, inspection } : v)),
    );
  }

  async setStatus(id: string, status: 'disabled' | 'draft' | 'active' | 'deleted') {
    const s = this.live(id);
    if (!s) return 'not_found' as const;
    s.status = status;
    s.disabledAt = status === 'disabled' ? this.now() : null;
    s.updatedAt = this.now();
    return { ...s };
  }

  async remove(id: string) {
    const s = this.live(id);
    if (!s) return 'not_found' as const;
    if (s.status === 'active') return 'active' as const;
    this.versions.set(
      id,
      (this.versions.get(id) ?? []).map((v) => ({ ...v, sealed: null })),
    );
    this.grants.delete(id);
    s.status = 'deleted';
    return 'removed' as const;
  }

  async setGrants(id: string, grants: SourceGrants) {
    if (!this.live(id)) return 'not_found' as const;
    if (grants.userIds.some((u) => u.startsWith('ffffffff'))) return 'unknown_user' as const;
    this.grants.set(id, grants);
    return grants;
  }

  async setAiProcessing(id: string, allow: boolean) {
    const s = this.live(id);
    if (!s) return 'not_found' as const;
    s.allowAiProcessing = allow;
    return { ...s };
  }

  async addDiscovery(input: {
    readonly id: string;
    readonly sourceId: string;
    readonly connectionVersion: number;
    readonly partial: boolean;
    readonly items: readonly DiscoveryItem[];
  }): Promise<DiscoveryRecord> {
    const record: DiscoveryRecord = { ...input, createdAt: this.now() };
    this.discoveries.set(input.id, record);
    return record;
  }

  async discovery(sourceId: string, discoveryId: string) {
    const d = this.discoveries.get(discoveryId);
    return d && d.sourceId === sourceId ? d : null;
  }

  async addMappingVersion(input: {
    readonly sourceId: string;
    readonly connectionVersion: number;
    readonly discoveryId: string;
    readonly mapping: MappingDocument;
  }): Promise<MappingVersionRecord> {
    const list = this.mappings.get(input.sourceId) ?? [];
    const record: MappingVersionRecord = {
      sourceId: input.sourceId,
      version: list.length + 1,
      connectionVersion: input.connectionVersion,
      discoveryId: input.discoveryId,
      mapping: input.mapping,
      validation: null,
      capabilities: [],
      legacyProfile: false,
      validatedAt: null,
      testedAt: null,
      createdAt: this.now(),
    };
    this.mappings.set(input.sourceId, [...list, record]);
    return record;
  }

  async mappingVersion(sourceId: string, version: number) {
    return (this.mappings.get(sourceId) ?? []).find((m) => m.version === version) ?? null;
  }

  async recordValidation(
    sourceId: string,
    version: number,
    input: { readonly validation?: ValidationReport; readonly capabilities?: readonly Capability[]; readonly legacyProfile?: boolean; readonly tested?: boolean },
  ) {
    if (this.sources.get(sourceId)?.currentMappingVersion === version) throw new Error('the current mapping version cannot change');
    this.mappings.set(
      sourceId,
      (this.mappings.get(sourceId) ?? []).map((m) =>
        m.version !== version
          ? m
          : {
              ...m,
              ...(input.validation ? { validation: input.validation, validatedAt: this.now() } : {}),
              ...(input.capabilities ? { capabilities: input.capabilities } : {}),
              ...(input.legacyProfile === undefined ? {} : { legacyProfile: input.legacyProfile }),
              ...(input.tested ? { testedAt: this.now() } : {}),
            },
      ),
    );
  }

  async activate(sourceId: string, connectionVersion: number, mappingVersion: number) {
    const s = this.live(sourceId);
    if (!s) return 'not_found' as const;
    s.status = 'active';
    s.currentConnectionVersion = connectionVersion;
    s.currentMappingVersion = mappingVersion;
    s.disabledAt = null;
    return { ...s };
  }

  async sealedItems(): Promise<readonly SealedItem[]> {
    return [...this.versions.values()].flat().flatMap((v) =>
      v.sealed ? [{ sourceId: v.sourceId, connectionVersion: v.version, engine: v.settings.engine, sealed: v.sealed }] : [],
    );
  }

  async reseal(items: readonly { readonly sourceId: string; readonly connectionVersion: number; readonly sealed: SealedSecret }[]) {
    let n = 0;
    for (const item of items) {
      const list = this.versions.get(item.sourceId) ?? [];
      this.versions.set(
        item.sourceId,
        list.map((v) => {
          if (v.version !== item.connectionVersion || !v.sealed) return v;
          n += 1;
          return { ...v, sealed: item.sealed };
        }),
      );
    }
    return n;
  }

  async selectableFor(principal: { readonly userId: string; readonly role: string }) {
    const all = await this.list();
    if (principal.role === 'ADMIN') return all;
    return all.filter((s) => {
      const g = this.grants.get(s.id);
      return g !== undefined && (g.roles.includes(principal.role as 'ADMIN') || g.userIds.includes(principal.userId));
    });
  }

  async isGranted(sourceId: string, principal: { readonly userId: string; readonly role: string }) {
    if (principal.role === 'ADMIN') return true;
    const g = this.grants.get(sourceId);
    return g !== undefined && (g.roles.includes(principal.role as 'ADMIN') || g.userIds.includes(principal.userId));
  }

  async protectionIntact() {
    return this.intact;
  }
}

export const OK_INSPECTION: Inspection = {
  status: 'ok',
  reachable: true,
  readOnly: true,
  violations: [],
  tls: 'verify-full',
  latencyMs: 12,
  checkedAt: '2026-12-27T10:00:00.000Z',
};

export const fakeSealed = (n = 1): SealedSecret => ({
  ciphertext: Buffer.from(`sealed-${n}-${randomUUID()}`).toString('base64'),
  nonce: Buffer.alloc(12, n).toString('base64'),
  tag: Buffer.alloc(16, n).toString('base64'),
  keyVersion: 'v1',
});

/** Records every call (never the password value in assertions' output). */
export class FakeSourceGateway implements SourceGateway {
  readonly calls: { readonly op: string; readonly body: unknown; readonly context: GatewayContext }[] = [];
  inspection: Inspection = OK_INSPECTION;
  storage = true;
  discovery: { partial: boolean; items: DiscoveryItem[] } = { partial: false, items: [] };
  previewData: PreviewData = { columns: [], rows: [], masked: [], hidden: [] };
  report: ValidationReport = { blocking: [], warnings: [], unverified: [], capabilities: [], legacyProfile: false };
  probes: Probe[] = [];
  health_: { items: { sourceId: string; health: HealthState }[] } = { items: [] };
  failWith: Error | undefined;

  private record(op: string, body: unknown, context: GatewayContext) {
    this.calls.push({ op, body, context });
    if (this.failWith) throw this.failWith;
  }

  async seal(input: { readonly sourceId: string; readonly connectionVersion: number; readonly settings: ConnectionSettings; readonly password: string }, context: GatewayContext) {
    this.record('seal', input, context);
    if (!this.storage) throw new SourceStorageUnavailableError();
    return { inspection: this.inspection, sealed: this.inspection.status === 'ok' ? fakeSealed(input.connectionVersion) : null };
  }

  async inspect(ref: SealedRef, context: GatewayContext) {
    this.record('inspect', ref, context);
    return this.inspection;
  }

  async retire(sourceId: string, context: GatewayContext) {
    this.record('retire', { sourceId }, context);
  }

  async reseal(
    items: readonly { readonly sourceId: string; readonly connectionVersion: number; readonly sealed: SealedSecret }[],
    context: GatewayContext,
  ) {
    this.record('reseal', items, context);
    return { items: items.map((i) => ({ ...i, sealed: { ...fakeSealed(9), keyVersion: 'v2' } })), unknownKeyVersions: [] };
  }

  async health(context: GatewayContext) {
    this.record('health', undefined, context);
    return { ...this.health_, egress: { allowedCidrs: ['10.20.0.0/16'], loopbackForTests: false, mongodbHostnames: false } };
  }

  async discover(ref: SealedRef, context: GatewayContext) {
    this.record('discover', ref, context);
    return this.discovery;
  }

  async preview(ref: SealedRef & { readonly relation: unknown; readonly fields: readonly string[]; readonly limit: number }, context: GatewayContext) {
    this.record('preview', ref, context);
    return this.previewData;
  }

  async validate(ref: SealedRef, context: GatewayContext) {
    this.record('validate', ref, context);
    return this.report;
  }

  async probe(ref: SealedRef, context: GatewayContext) {
    this.record('probe', ref, context);
    return this.probes;
  }

  async load(ref: SealedRef & { readonly mappingVersion: number }, context: GatewayContext) {
    this.record('load', ref, context);
    return { capabilities: this.report.capabilities.filter((c) => c.available).map((c) => c.id), legacyProfile: this.legacy };
  }

  /** P9-21: what Python's fresh check at load reports. */
  legacy = false;
}
