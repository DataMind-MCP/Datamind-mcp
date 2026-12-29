/**
 * The Python `/internal/v1/sources/*` API (REST 1.2.0 internal section). The
 * Host relays a credential once (`seal`) and afterwards only ever sends the
 * sealed form, which it cannot decrypt. Calls carry an ADMIN service token.
 */
import type {
  ConnectionSettings,
  DiscoveryItem,
  EgressPolicy,
  HealthState,
  Inspection,
  MappingDocument,
  PreviewData,
  Probe,
  SealedSecret,
  SourceEngine,
  ValidationReport,
  Capability,
} from '../../domain/rest/dataSources.schemas.js';

export interface GatewayContext {
  readonly traceId: string;
  readonly actorId: string;
  readonly signal?: AbortSignal;
}

export interface SealedRef {
  readonly sourceId: string;
  readonly connectionVersion: number;
  readonly settings: ConnectionSettings;
  readonly sealed: SealedSecret;
}

export interface SourceGateway {
  seal(
    input: { readonly sourceId: string; readonly connectionVersion: number; readonly settings: ConnectionSettings; readonly password: string },
    context: GatewayContext,
  ): Promise<{ readonly inspection: Inspection; readonly sealed: SealedSecret | null }>;
  inspect(ref: SealedRef, context: GatewayContext): Promise<Inspection>;
  retire(sourceId: string, context: GatewayContext): Promise<void>;
  reseal(
    items: readonly { readonly sourceId: string; readonly connectionVersion: number; readonly engine: SourceEngine; readonly sealed: SealedSecret }[],
    context: GatewayContext,
  ): Promise<{
    readonly items: readonly { readonly sourceId: string; readonly connectionVersion: number; readonly sealed: SealedSecret }[];
    readonly unknownKeyVersions: readonly { readonly sourceId: string; readonly connectionVersion: number }[];
  }>;
  health(context: GatewayContext): Promise<{ readonly items: readonly { readonly sourceId: string; readonly health: HealthState }[]; readonly egress: EgressPolicy }>;
  discover(ref: SealedRef, context: GatewayContext): Promise<{ readonly partial: boolean; readonly items: readonly DiscoveryItem[] }>;
  preview(
    ref: SealedRef & { readonly relation: { readonly schema: string | null; readonly name: string }; readonly fields: readonly string[]; readonly limit: number },
    context: GatewayContext,
  ): Promise<PreviewData>;
  validate(ref: SealedRef & { readonly mapping: MappingDocument; readonly discovery: readonly DiscoveryItem[] }, context: GatewayContext): Promise<ValidationReport>;
  probe(ref: SealedRef & { readonly mapping: MappingDocument }, context: GatewayContext): Promise<readonly Probe[]>;
  load(
    ref: SealedRef & { readonly mappingVersion: number; readonly mapping: MappingDocument },
    context: GatewayContext,
  ): Promise<{ readonly capabilities: readonly Capability[]; readonly legacyProfile: boolean }>;
}
