/**
 * External Data Sources Extension: the Host source registry (tables of
 * migration 20261228100000_eds_external_data_sources). The Host stores the
 * sealed credential (ciphertext, nonce, tag, key version) produced by Python
 * and can never decrypt it. Outcomes are discriminated unions, not exceptions.
 */
import type {
  Capability,
  ConnectionSettings,
  DiscoveryItem,
  Inspection,
  MappingDocument,
  SealedSecret,
  SourceEngine,
  SourceGrants,
  SourceStatus,
  ValidationReport,
} from '../rest/dataSources.schemas.js';

export interface SourceRecord {
  readonly id: string;
  readonly name: string;
  readonly engine: SourceEngine;
  readonly status: SourceStatus;
  readonly currentConnectionVersion: number | null;
  readonly currentMappingVersion: number | null;
  readonly allowAiProcessing: boolean;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly disabledAt: Date | null;
}

export interface ConnectionVersionRecord {
  readonly sourceId: string;
  readonly version: number;
  readonly settings: ConnectionSettings;
  /** null after a purge (credential removed). */
  readonly sealed: SealedSecret | null;
  readonly inspection: Inspection | null;
  readonly createdAt: Date;
}

export interface DiscoveryRecord {
  readonly id: string;
  readonly sourceId: string;
  readonly connectionVersion: number;
  readonly partial: boolean;
  readonly items: readonly DiscoveryItem[];
  readonly createdAt: Date;
}

export interface MappingVersionRecord {
  readonly sourceId: string;
  readonly version: number;
  readonly connectionVersion: number;
  readonly discoveryId: string;
  readonly mapping: MappingDocument;
  readonly validation: ValidationReport | null;
  readonly capabilities: readonly Capability[];
  readonly legacyProfile: boolean;
  readonly validatedAt: Date | null;
  readonly testedAt: Date | null;
  readonly createdAt: Date;
}

export interface SourceDetailRecord {
  readonly source: SourceRecord;
  readonly current: ConnectionVersionRecord | null;
  readonly connectionVersions: readonly { readonly version: number; readonly createdAt: Date; readonly inspection: Inspection | null }[];
  readonly mappingVersions: readonly MappingVersionRecord[];
  readonly grants: SourceGrants;
}

export interface NewSourceInput {
  readonly id: string;
  readonly name: string;
  readonly settings: ConnectionSettings;
  readonly sealed: SealedSecret;
  readonly inspection: Inspection;
  readonly actorId: string;
  /** Default grant: ADMIN only. */
  readonly grants: SourceGrants;
}

export interface SealedItem {
  readonly sourceId: string;
  readonly connectionVersion: number;
  readonly engine: SourceEngine;
  readonly sealed: SealedSecret;
}

export interface IDataSourceRepository {
  /** Non-deleted sources, oldest first. */
  list(): Promise<readonly SourceRecord[]>;
  /** null for an unknown or deleted source. */
  find(id: string): Promise<SourceRecord | null>;
  detail(id: string): Promise<SourceDetailRecord | null>;
  connectionVersion(id: string, version: number): Promise<ConnectionVersionRecord | null>;
  create(input: NewSourceInput): Promise<SourceRecord | 'already_exists'>;
  /**
   * Appends a connection version and makes it current. The previous current
   * version's credential is purged in the same transaction (safe rotation).
   */
  addConnectionVersion(
    id: string,
    input: { readonly settings: ConnectionSettings; readonly sealed: SealedSecret; readonly inspection: Inspection; readonly actorId: string },
  ): Promise<number | 'not_found'>;
  recordInspection(id: string, version: number, inspection: Inspection): Promise<void>;
  setStatus(id: string, status: 'disabled' | 'draft' | 'active' | 'deleted'): Promise<SourceRecord | 'not_found'>;
  /** Soft delete: purges every credential, keeps the rows. Refused while active. */
  remove(id: string): Promise<'removed' | 'not_found' | 'active'>;
  setGrants(id: string, grants: SourceGrants, actorId: string): Promise<SourceGrants | 'not_found' | 'unknown_user'>;
  setAiProcessing(id: string, allow: boolean): Promise<SourceRecord | 'not_found'>;

  addDiscovery(input: {
    readonly id: string;
    readonly sourceId: string;
    readonly connectionVersion: number;
    readonly partial: boolean;
    readonly items: readonly DiscoveryItem[];
    readonly actorId: string;
  }): Promise<DiscoveryRecord>;
  discovery(sourceId: string, discoveryId: string): Promise<DiscoveryRecord | null>;

  addMappingVersion(input: {
    readonly sourceId: string;
    readonly connectionVersion: number;
    readonly discoveryId: string;
    readonly mapping: MappingDocument;
    readonly actorId: string;
  }): Promise<MappingVersionRecord>;
  mappingVersion(sourceId: string, version: number): Promise<MappingVersionRecord | null>;
  /** Refused by the database for the current mapping version. */
  recordValidation(
    sourceId: string,
    version: number,
    input: { readonly validation?: ValidationReport; readonly capabilities?: readonly Capability[]; readonly legacyProfile?: boolean; readonly tested?: boolean },
  ): Promise<void>;
  activate(sourceId: string, connectionVersion: number, mappingVersion: number): Promise<SourceRecord | 'not_found'>;

  /** Every stored sealed credential (key rotation). */
  sealedItems(): Promise<readonly SealedItem[]>;
  reseal(items: readonly { readonly sourceId: string; readonly connectionVersion: number; readonly sealed: SealedSecret }[]): Promise<number>;
  /** Grants of non-deleted sources for one caller. */
  selectableFor(principal: { readonly userId: string; readonly role: string }): Promise<readonly SourceRecord[]>;
  isGranted(sourceId: string, principal: { readonly userId: string; readonly role: string }): Promise<boolean>;
  /** True when every append-only guard trigger exists and is enabled. */
  protectionIntact(): Promise<boolean>;
}
