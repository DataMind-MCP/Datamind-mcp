/**
 * Prisma implementation of IDataSourceRepository (External Data Sources
 * Extension). Append-only rules are enforced by database triggers
 * (migration 20261228100000_eds_external_data_sources); this class only issues
 * the changes those triggers allow. Stored JSON is re-validated on read with the
 * REST mirrors, so a tampered row fails closed instead of reaching a client.
 */
import { randomUUID } from 'node:crypto';
import {
  connectionSettingsSchema,
  discoveryItemsSchema,
  inspectionSchema,
  mappingDocumentSchema,
  validationReportSchema,
  type Capability,
  type ConnectionSettings,
  type Inspection,
  type SealedSecret,
  type SourceEngine,
  type SourceGrants,
  type SourceStatus,
} from '../domain/rest/dataSources.schemas.js';
import type {
  ConnectionVersionRecord,
  DiscoveryRecord,
  IDataSourceRepository,
  MappingVersionRecord,
  NewSourceInput,
  SealedItem,
  SourceDetailRecord,
  SourceRecord,
} from '../domain/interfaces/IDataSourceRepository.js';
import type { Prisma } from './generated/prisma/client.js';
import type { PrismaClient } from './prisma.service.js';

const GUARD_TRIGGERS = [
  'admin_audit_events_append_only',
  'admin_audit_events_no_truncate',
  'data_source_connection_versions_guard',
  'data_source_connection_versions_no_truncate',
  'data_source_mapping_versions_guard',
  'data_source_mapping_versions_no_truncate',
  'data_source_discoveries_guard',
  'data_source_discoveries_no_truncate',
  'data_sources_guard',
  'data_sources_no_truncate',
  'query_sessions_source_guard',
] as const;

type SourceRow = {
  id: string;
  name: string;
  engine: string;
  status: string;
  currentConnectionVersion: number | null;
  currentMappingVersion: number | null;
  allowAiProcessing: boolean;
  createdAt: Date;
  updatedAt: Date;
  disabledAt: Date | null;
};

type VersionRow = {
  sourceId: string;
  version: number;
  settings: Prisma.JsonValue;
  sealedSecret: Uint8Array | null;
  secretNonce: Uint8Array | null;
  secretTag: Uint8Array | null;
  keyVersion: string | null;
  inspection: Prisma.JsonValue;
  createdAt: Date;
};

type MappingRow = {
  sourceId: string;
  version: number;
  connectionVersion: number;
  discoveryId: string;
  mapping: Prisma.JsonValue;
  validation: Prisma.JsonValue;
  capabilities: string[];
  legacyProfile: boolean;
  validatedAt: Date | null;
  testedAt: Date | null;
  createdAt: Date;
};

const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64');
const bytes = (text: string) => new Uint8Array(Buffer.from(text, 'base64'));

function toSource(row: SourceRow): SourceRecord {
  return {
    id: row.id,
    name: row.name,
    engine: row.engine as SourceEngine,
    status: row.status as SourceStatus,
    currentConnectionVersion: row.currentConnectionVersion,
    currentMappingVersion: row.currentMappingVersion,
    allowAiProcessing: row.allowAiProcessing,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    disabledAt: row.disabledAt,
  };
}

function toSealed(row: VersionRow): SealedSecret | null {
  if (!row.sealedSecret || !row.secretNonce || !row.secretTag || !row.keyVersion) return null;
  return { ciphertext: b64(row.sealedSecret), nonce: b64(row.secretNonce), tag: b64(row.secretTag), keyVersion: row.keyVersion };
}

const toInspection = (value: Prisma.JsonValue): Inspection | null => (value === null ? null : inspectionSchema.parse(value));

function toVersion(row: VersionRow): ConnectionVersionRecord {
  return {
    sourceId: row.sourceId,
    version: row.version,
    settings: connectionSettingsSchema.parse(row.settings),
    sealed: toSealed(row),
    inspection: toInspection(row.inspection),
    createdAt: row.createdAt,
  };
}

function toMapping(row: MappingRow): MappingVersionRecord {
  return {
    sourceId: row.sourceId,
    version: row.version,
    connectionVersion: row.connectionVersion,
    discoveryId: row.discoveryId,
    mapping: mappingDocumentSchema.parse(row.mapping),
    validation: row.validation === null ? null : validationReportSchema.parse(row.validation),
    capabilities: row.capabilities as Capability[],
    legacyProfile: row.legacyProfile,
    validatedAt: row.validatedAt,
    testedAt: row.testedAt,
    createdAt: row.createdAt,
  };
}

function sealedColumns(sealed: SealedSecret) {
  return {
    sealedSecret: bytes(sealed.ciphertext),
    secretNonce: bytes(sealed.nonce),
    secretTag: bytes(sealed.tag),
    keyVersion: sealed.keyVersion,
  };
}

const PURGED = { sealedSecret: null, secretNonce: null, secretTag: null, keyVersion: null };
const json = (value: unknown) => value as Prisma.InputJsonValue;
const prismaCode = (error: unknown) =>
  typeof error === 'object' && error !== null && 'code' in error ? String((error as { code: unknown }).code) : undefined;

export class PrismaDataSourceRepository implements IDataSourceRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async list(): Promise<readonly SourceRecord[]> {
    const rows = await this.prisma.dataSource.findMany({ where: { status: { not: 'deleted' } }, orderBy: { createdAt: 'asc' } });
    return rows.map(toSource);
  }

  async find(id: string): Promise<SourceRecord | null> {
    const row = await this.prisma.dataSource.findUnique({ where: { id } });
    return row && row.status !== 'deleted' ? toSource(row) : null;
  }

  async detail(id: string): Promise<SourceDetailRecord | null> {
    const row = await this.prisma.dataSource.findUnique({
      where: { id },
      include: {
        connectionVersions: { orderBy: { version: 'asc' } },
        mappingVersions: { orderBy: { version: 'asc' } },
        grants: true,
      },
    });
    if (!row || row.status === 'deleted') return null;
    const versions = row.connectionVersions as VersionRow[];
    const current = versions.find((v) => v.version === row.currentConnectionVersion) ?? versions.at(-1) ?? null;
    return {
      source: toSource(row),
      current: current ? toVersion(current) : null,
      connectionVersions: versions.slice(-200).map((v) => ({ version: v.version, createdAt: v.createdAt, inspection: toInspection(v.inspection) })),
      mappingVersions: (row.mappingVersions as MappingRow[]).slice(-200).map(toMapping),
      grants: {
        roles: row.grants.flatMap((g) => (g.role ? [g.role as 'ADMIN' | 'DATA_ANALYST' | 'VIEWER'] : [])),
        userIds: row.grants.flatMap((g) => (g.userId ? [g.userId] : [])),
      },
    };
  }

  async connectionVersion(id: string, version: number): Promise<ConnectionVersionRecord | null> {
    const row = await this.prisma.dataSourceConnectionVersion.findUnique({ where: { sourceId_version: { sourceId: id, version } } });
    return row ? toVersion(row as VersionRow) : null;
  }

  async create(input: NewSourceInput): Promise<SourceRecord | 'already_exists'> {
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        const created = await tx.dataSource.create({
          data: {
            id: input.id,
            name: input.name,
            engine: input.settings.engine,
            status: 'draft',
            currentConnectionVersion: 1,
            createdById: input.actorId,
          },
        });
        await tx.dataSourceConnectionVersion.create({
          data: {
            sourceId: input.id,
            version: 1,
            settings: json(input.settings),
            ...sealedColumns(input.sealed),
            inspection: json(input.inspection),
            inspectedAt: new Date(input.inspection.checkedAt),
            createdById: input.actorId,
          },
        });
        await this.writeGrants(tx, input.id, input.grants, input.actorId);
        return created;
      });
      return toSource(row);
    } catch (error) {
      if (prismaCode(error) === 'P2002') return 'already_exists';
      throw error;
    }
  }

  async addConnectionVersion(
    id: string,
    input: { readonly settings: ConnectionSettings; readonly sealed: SealedSecret; readonly inspection: Inspection; readonly actorId: string },
  ): Promise<number | 'not_found'> {
    return this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<{ current_connection_version: number | null; status: string }[]>`
        SELECT current_connection_version, status FROM data_sources WHERE id = ${id}::uuid FOR UPDATE`;
      const source = locked[0];
      if (!source || source.status === 'deleted') return 'not_found';
      const last = await tx.dataSourceConnectionVersion.aggregate({ where: { sourceId: id }, _max: { version: true } });
      const next = (last._max.version ?? 0) + 1;
      await tx.dataSourceConnectionVersion.create({
        data: {
          sourceId: id,
          version: next,
          settings: json(input.settings),
          ...sealedColumns(input.sealed),
          inspection: json(input.inspection),
          inspectedAt: new Date(input.inspection.checkedAt),
          createdById: input.actorId,
        },
      });
      await tx.dataSource.update({ where: { id }, data: { currentConnectionVersion: next } });
      if (source.current_connection_version !== null) {
        // Rotation: the replaced credential is purged (the version row stays as history).
        await tx.dataSourceConnectionVersion.updateMany({
          where: { sourceId: id, version: source.current_connection_version, NOT: { sealedSecret: null } },
          data: PURGED,
        });
      }
      return next;
    });
  }

  async recordInspection(id: string, version: number, inspection: Inspection): Promise<void> {
    await this.prisma.dataSourceConnectionVersion.update({
      where: { sourceId_version: { sourceId: id, version } },
      data: { inspection: json(inspection), inspectedAt: new Date(inspection.checkedAt) },
    });
  }

  async setStatus(id: string, status: 'disabled' | 'draft' | 'active' | 'deleted'): Promise<SourceRecord | 'not_found'> {
    const found = await this.find(id);
    if (!found) return 'not_found';
    const row = await this.prisma.dataSource.update({
      where: { id },
      data: { status, disabledAt: status === 'disabled' ? new Date() : null },
    });
    return toSource(row);
  }

  async remove(id: string): Promise<'removed' | 'not_found' | 'active'> {
    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<{ status: string }[]>`SELECT status FROM data_sources WHERE id = ${id}::uuid FOR UPDATE`;
      const status = rows[0]?.status;
      if (!status || status === 'deleted') return 'not_found';
      if (status === 'active') return 'active';
      await tx.dataSourceConnectionVersion.updateMany({ where: { sourceId: id, NOT: { sealedSecret: null } }, data: PURGED });
      await tx.dataSourceGrant.deleteMany({ where: { sourceId: id } });
      await tx.dataSource.update({ where: { id }, data: { status: 'deleted', deletedAt: new Date(), disabledAt: null } });
      return 'removed';
    });
  }

  private async writeGrants(tx: Prisma.TransactionClient, id: string, grants: SourceGrants, actorId: string): Promise<void> {
    await tx.dataSourceGrant.deleteMany({ where: { sourceId: id } });
    const rows = [
      ...grants.roles.map((role) => ({ id: randomUUID(), sourceId: id, role, userId: null, createdById: actorId })),
      ...grants.userIds.map((userId) => ({ id: randomUUID(), sourceId: id, role: null, userId, createdById: actorId })),
    ];
    if (rows.length > 0) await tx.dataSourceGrant.createMany({ data: rows });
  }

  async setGrants(id: string, grants: SourceGrants, actorId: string): Promise<SourceGrants | 'not_found' | 'unknown_user'> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const source = await tx.dataSource.findUnique({ where: { id } });
        if (!source || source.status === 'deleted') return 'not_found';
        if (grants.userIds.length > 0) {
          const known = await tx.user.count({ where: { id: { in: [...grants.userIds] } } });
          if (known !== grants.userIds.length) return 'unknown_user';
        }
        await this.writeGrants(tx, id, grants, actorId);
        return grants;
      });
    } catch (error) {
      if (prismaCode(error) === 'P2003') return 'unknown_user';
      throw error;
    }
  }

  async setAiProcessing(id: string, allow: boolean): Promise<SourceRecord | 'not_found'> {
    const found = await this.find(id);
    if (!found) return 'not_found';
    return toSource(await this.prisma.dataSource.update({ where: { id }, data: { allowAiProcessing: allow } }));
  }

  async addDiscovery(input: {
    readonly id: string;
    readonly sourceId: string;
    readonly connectionVersion: number;
    readonly partial: boolean;
    readonly items: readonly import('../domain/rest/dataSources.schemas.js').DiscoveryItem[];
    readonly actorId: string;
  }): Promise<DiscoveryRecord> {
    const row = await this.prisma.dataSourceDiscovery.create({
      data: {
        id: input.id,
        sourceId: input.sourceId,
        connectionVersion: input.connectionVersion,
        snapshot: json({ items: input.items }),
        partial: input.partial,
        createdById: input.actorId,
      },
    });
    return { ...input, createdAt: row.createdAt };
  }

  async discovery(sourceId: string, discoveryId: string): Promise<DiscoveryRecord | null> {
    const row = await this.prisma.dataSourceDiscovery.findFirst({ where: { id: discoveryId, sourceId } });
    if (!row) return null;
    const snapshot = row.snapshot as { items?: unknown };
    return {
      id: row.id,
      sourceId: row.sourceId,
      connectionVersion: row.connectionVersion,
      partial: row.partial,
      items: discoveryItemsSchema.parse(snapshot.items ?? []),
      createdAt: row.createdAt,
    };
  }

  async addMappingVersion(input: {
    readonly sourceId: string;
    readonly connectionVersion: number;
    readonly discoveryId: string;
    readonly mapping: import('../domain/rest/dataSources.schemas.js').MappingDocument;
    readonly actorId: string;
  }): Promise<MappingVersionRecord> {
    const row = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM data_sources WHERE id = ${input.sourceId}::uuid FOR UPDATE`;
      const last = await tx.dataSourceMappingVersion.aggregate({ where: { sourceId: input.sourceId }, _max: { version: true } });
      return tx.dataSourceMappingVersion.create({
        data: {
          sourceId: input.sourceId,
          version: (last._max.version ?? 0) + 1,
          connectionVersion: input.connectionVersion,
          discoveryId: input.discoveryId,
          mapping: json(input.mapping),
          capabilities: [],
          createdById: input.actorId,
        },
      });
    });
    return toMapping(row as MappingRow);
  }

  async mappingVersion(sourceId: string, version: number): Promise<MappingVersionRecord | null> {
    const row = await this.prisma.dataSourceMappingVersion.findUnique({ where: { sourceId_version: { sourceId, version } } });
    return row ? toMapping(row as MappingRow) : null;
  }

  async recordValidation(
    sourceId: string,
    version: number,
    input: {
      readonly validation?: import('../domain/rest/dataSources.schemas.js').ValidationReport;
      readonly capabilities?: readonly Capability[];
      readonly legacyProfile?: boolean;
      readonly tested?: boolean;
    },
  ): Promise<void> {
    const now = new Date();
    await this.prisma.dataSourceMappingVersion.update({
      where: { sourceId_version: { sourceId, version } },
      data: {
        ...(input.validation ? { validation: json(input.validation), validatedAt: now } : {}),
        ...(input.capabilities ? { capabilities: [...input.capabilities] } : {}),
        ...(input.legacyProfile === undefined ? {} : { legacyProfile: input.legacyProfile }),
        ...(input.tested ? { testedAt: now } : {}),
      },
    });
  }

  async activate(sourceId: string, connectionVersion: number, mappingVersion: number): Promise<SourceRecord | 'not_found'> {
    const found = await this.find(sourceId);
    if (!found) return 'not_found';
    const row = await this.prisma.dataSource.update({
      where: { id: sourceId },
      data: { status: 'active', currentConnectionVersion: connectionVersion, currentMappingVersion: mappingVersion, disabledAt: null },
    });
    return toSource(row);
  }

  async sealedItems(): Promise<readonly SealedItem[]> {
    const rows = await this.prisma.dataSourceConnectionVersion.findMany({
      where: { NOT: { sealedSecret: null } },
      include: { source: { select: { engine: true } } },
    });
    return rows.flatMap((row) => {
      const sealed = toSealed(row as VersionRow);
      return sealed ? [{ sourceId: row.sourceId, connectionVersion: row.version, engine: row.source.engine as SourceEngine, sealed }] : [];
    });
  }

  async reseal(items: readonly { readonly sourceId: string; readonly connectionVersion: number; readonly sealed: SealedSecret }[]): Promise<number> {
    let changed = 0;
    await this.prisma.$transaction(async (tx) => {
      for (const item of items) {
        const result = await tx.dataSourceConnectionVersion.updateMany({
          where: { sourceId: item.sourceId, version: item.connectionVersion, NOT: { sealedSecret: null } },
          data: sealedColumns(item.sealed),
        });
        changed += result.count;
      }
    });
    return changed;
  }

  async selectableFor(principal: { readonly userId: string; readonly role: string }): Promise<readonly SourceRecord[]> {
    const rows = await this.prisma.dataSource.findMany({
      where: {
        status: { not: 'deleted' },
        ...(principal.role === 'ADMIN' ? {} : { grants: { some: { OR: [{ role: principal.role }, { userId: principal.userId }] } } }),
      },
      orderBy: { name: 'asc' },
    });
    return rows.map(toSource);
  }

  async isGranted(sourceId: string, principal: { readonly userId: string; readonly role: string }): Promise<boolean> {
    if (principal.role === 'ADMIN') return true;
    const n = await this.prisma.dataSourceGrant.count({
      where: { sourceId, OR: [{ role: principal.role }, { userId: principal.userId }] },
    });
    return n > 0;
  }

  async protectionIntact(): Promise<boolean> {
    const rows = await this.prisma.$queryRaw<{ tgname: string; tgenabled: string }[]>`
      SELECT tgname, tgenabled::text AS tgenabled FROM pg_trigger WHERE NOT tgisinternal AND tgname = ANY(${[...GUARD_TRIGGERS]}::text[])`;
    const enabled = new Set(rows.filter((r) => r.tgenabled === 'O' || r.tgenabled === 'A').map((r) => r.tgname));
    return GUARD_TRIGGERS.every((name) => enabled.has(name));
  }
}

export const DATA_SOURCE_GUARD_TRIGGERS = GUARD_TRIGGERS;
