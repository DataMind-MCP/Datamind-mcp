/**
 * Per-session data source routing (External Data Sources Extension, P9-16).
 *
 * The selection travels only as `analytics.query.dataSourceId`; absent or
 * 'internal' means the internal stores. Before any LLM or tool call the Host
 * checks that the source is active and the caller is granted (ADMIN always),
 * reads the current connection and mapping versions, and loads them into
 * Python (`POST /internal/v1/sources/load`). Only after the load succeeded is
 * the run bound: an older Python without /sources/load fails here, so an
 * internal answer can never be labelled external (D1). The snapshot
 * `(id, cv, mv)` and the as-of time are stored on the query session and sent
 * as `dms` on every per-call MCP request of the run.
 *
 * The Host never queries an external database (D10): it only relays the
 * sealed credential it stores to Python.
 */
import type { Principal } from '../../domain/entities/principal.js';
import {
  ForbiddenSourceError,
  SourceDisabledError,
  SourceStorageUnavailableError,
  SourceUnavailableError,
} from '../../domain/errors/AppError.js';
import type { IDataSourceRepository, SourceRecord } from '../../domain/interfaces/IDataSourceRepository.js';
import { CAPABILITIES, type Capability, type SelectableSource } from '../../domain/rest/dataSources.schemas.js';
import type { RunDataSource } from '../ports/agent.port.js';
import type { LoggerPort } from '../ports/logger.port.js';
import type { SourceGateway } from '../ports/sourceGateway.port.js';

export const INTERNAL_SOURCE_LABEL = 'DataMind internal dataset';

export interface DataSourceRoutingDeps {
  readonly repository: IDataSourceRepository;
  readonly gateway: SourceGateway;
  readonly logger?: LoggerPort;
  readonly now?: () => Date;
}

export interface BindContext {
  readonly traceId: string;
  readonly signal?: AbortSignal;
}

/** The run's source: the snapshot plus what the session row records. */
export interface BoundSource extends RunDataSource {
  readonly connectionVersion: number;
  readonly mappingVersion: number;
}

export class DataSourceRoutingService {
  private readonly now: () => Date;

  constructor(private readonly deps: DataSourceRoutingDeps) {
    this.now = deps.now ?? (() => new Date());
  }

  /** `GET /analytics/data-sources`: the internal source first, then the active external sources the caller may select. */
  async selectable(principal: Principal): Promise<SelectableSource[]> {
    const internal: SelectableSource = {
      id: 'internal',
      label: INTERNAL_SOURCE_LABEL,
      kind: 'internal',
      capabilities: [...CAPABILITIES],
      aiProcessing: true,
    };
    const records = await this.deps.repository.selectableFor(principal);
    const external: SelectableSource[] = [];
    for (const source of records) {
      if (source.status !== 'active' || source.currentMappingVersion === null) continue;
      const mapping = await this.deps.repository.mappingVersion(source.id, source.currentMappingVersion);
      const capabilities = (mapping?.capabilities ?? []).filter((c): c is Capability => c !== 'churn.prediction');
      external.push({
        id: source.id,
        label: source.name,
        kind: 'external',
        capabilities: [...new Set(capabilities)].slice(0, 10),
        aiProcessing: source.allowAiProcessing,
      });
      if (external.length >= 100) break;
    }
    return [internal, ...external];
  }

  /**
   * Authorise and load the selected source. Throws FORBIDDEN_SOURCE (unknown
   * or not granted: the same answer, so ids cannot be probed), SOURCE_DISABLED,
   * or SOURCE_UNAVAILABLE (not active, no credential, load refused).
   */
  async bind(principal: Principal, sourceId: string, context: BindContext): Promise<BoundSource> {
    const source = await this.deps.repository.find(sourceId);
    if (!source || !(await this.deps.repository.isGranted(sourceId, principal))) throw new ForbiddenSourceError();
    // Session provenance is immutable only while the guard triggers are in place: fail closed.
    if (!(await this.deps.repository.protectionIntact())) throw new SourceStorageUnavailableError();
    if (source.status === 'disabled') throw new SourceDisabledError();
    const cv = source.currentConnectionVersion;
    const mv = source.currentMappingVersion;
    if (source.status !== 'active' || cv === null || mv === null) {
      throw new SourceUnavailableError('not_active');
    }
    const load = this.loader(source, cv, mv, principal, context.traceId);
    const loaded = await load(context.signal);
    return {
      claim: { id: source.id, cv, mv },
      label: source.name,
      asOf: this.now().toISOString(),
      allowAiProcessing: source.allowAiProcessing,
      reload: async (signal: AbortSignal) => {
        await load(signal);
      },
      // P9-21: both the stored validation and this load must report it (fail closed).
      legacyProfile: loaded.legacyProfile,
      connectionVersion: cv,
      mappingVersion: mv,
    };
  }

  /** Pushes exactly the snapshotted versions (never a newer activation) to Python. */
  private loader(source: SourceRecord, cv: number, mv: number, principal: Principal, traceId: string) {
    return async (signal?: AbortSignal): Promise<{ readonly legacyProfile: boolean }> => {
      const connection = await this.deps.repository.connectionVersion(source.id, cv);
      const mapping = await this.deps.repository.mappingVersion(source.id, mv);
      if (!connection?.sealed || !mapping) throw new SourceUnavailableError('not_active');
      const result = await this.deps.gateway.load(
        {
          sourceId: source.id,
          connectionVersion: cv,
          settings: connection.settings,
          sealed: connection.sealed,
          mappingVersion: mv,
          mapping: mapping.mapping,
        },
        { traceId, actorId: principal.userId, ...(signal ? { signal } : {}) },
      );
      const legacyProfile = mapping.legacyProfile && result.legacyProfile === true;
      this.deps.logger?.info(
        { traceId, sourceId: source.id, connectionVersion: cv, mappingVersion: mv, legacyProfile },
        'data source loaded for a run',
      );
      return { legacyProfile };
    };
  }
}
