/**
 * HTTP client for Python `/internal/v1/sources/*` (External Data Sources
 * Extension). Each attempt mints a fresh ADMIN service token for the acting
 * ADMIN; no retry for `seal` (a credential is relayed exactly once). Bodies are
 * never logged. Responses are parsed with strict Zod mirrors; Python messages
 * are never forwarded, only fixed codes and `reason` values.
 */
import type { ZodType } from 'zod';
import type { GatewayContext, SealedRef, SourceGateway } from '../../application/ports/sourceGateway.port.js';
import type { LoggerPort } from '../../application/ports/logger.port.js';
import {
  AppError,
  InvalidUpstreamResponseError,
  MappingInvalidError,
  McpTimeoutError,
  McpUpstreamUnavailableError,
  SourceCheckFailedError,
  SourceStorageUnavailableError,
  SourceUnavailableError,
} from '../../domain/errors/AppError.js';
import * as ds from '../../domain/rest/dataSources.schemas.js';
import { z } from 'zod';

export interface SourceGatewayOptions {
  /** `${origin}/internal/v1` of the Python service. */
  readonly baseUrl: string;
  readonly issueToken: (subject: string, role: string) => string;
  readonly timeoutMs: number;
  readonly logger: LoggerPort;
  readonly fetch?: typeof fetch;
}

const CHECK_STATUSES = new Set<string>(ds.SOURCE_CHECK_STATUSES);

class NetworkError extends Error {}

const ref = (r: SealedRef) => ({ sourceId: r.sourceId, connectionVersion: r.connectionVersion, settings: r.settings, sealed: r.sealed });

export class SourceGatewayClient implements SourceGateway {
  private readonly fetch: typeof fetch;

  constructor(private readonly options: SourceGatewayOptions) {
    this.fetch = options.fetch ?? globalThis.fetch;
  }

  seal(
    input: { readonly sourceId: string; readonly connectionVersion: number; readonly settings: ds.ConnectionSettings; readonly password: string },
    context: GatewayContext,
  ) {
    return this.call('internal.sources.seal', 'POST', '/sources/seal', input, context, ds.sealResponseSchema, false);
  }

  inspect(r: SealedRef, context: GatewayContext) {
    return this.call('internal.sources.inspect', 'POST', '/sources/inspect', ref(r), context, ds.inspectionSchema);
  }

  async retire(sourceId: string, context: GatewayContext) {
    await this.call('internal.sources.retire', 'POST', '/sources/retire', { sourceId }, context, z.strictObject({ retired: z.literal(true) }));
  }

  reseal(
    items: readonly { readonly sourceId: string; readonly connectionVersion: number; readonly engine: ds.SourceEngine; readonly sealed: ds.SealedSecret }[],
    context: GatewayContext,
  ) {
    return this.call('internal.sources.reseal', 'POST', '/sources/reseal', { items }, context, ds.resealResponseSchema);
  }

  health(context: GatewayContext) {
    return this.call('internal.sources.health', 'GET', '/sources/health', undefined, context, ds.internalHealthSchema);
  }

  discover(r: SealedRef, context: GatewayContext) {
    return this.call('internal.sources.discover', 'POST', '/sources/discover', ref(r), context, ds.discoverResponseSchema);
  }

  preview(
    r: SealedRef & { readonly relation: { readonly schema: string | null; readonly name: string }; readonly fields: readonly string[]; readonly limit: number },
    context: GatewayContext,
  ) {
    return this.call(
      'internal.sources.preview',
      'POST',
      '/sources/preview',
      { ...ref(r), relation: r.relation, fields: r.fields, limit: r.limit },
      context,
      ds.previewDataSchema,
    );
  }

  validate(r: SealedRef & { readonly mapping: ds.MappingDocument; readonly discovery: readonly ds.DiscoveryItem[] }, context: GatewayContext) {
    return this.call(
      'internal.sources.validate',
      'POST',
      '/sources/validate',
      { ...ref(r), mapping: r.mapping, discovery: r.discovery },
      context,
      ds.validationReportSchema,
    );
  }

  async probe(r: SealedRef & { readonly mapping: ds.MappingDocument }, context: GatewayContext) {
    const data = await this.call('internal.sources.probe', 'POST', '/sources/probe', { ...ref(r), mapping: r.mapping }, context, ds.probesDataSchema);
    return data.probes;
  }

  async load(r: SealedRef & { readonly mappingVersion: number; readonly mapping: ds.MappingDocument }, context: GatewayContext) {
    const data = await this.call(
      'internal.sources.load',
      'POST',
      '/sources/load',
      { ...ref(r), mappingVersion: r.mappingVersion, mapping: r.mapping },
      context,
      ds.loadResponseSchema,
    );
    return { capabilities: data.capabilities, legacyProfile: data.legacyProfile };
  }

  private async call<T>(
    operation: string,
    method: 'GET' | 'POST',
    path: string,
    body: unknown,
    context: GatewayContext,
    schema: ZodType<T>,
    retry = true,
  ): Promise<T> {
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await this.attempt(operation, method, path, body, context, schema);
      } catch (error) {
        const transient = error instanceof NetworkError;
        if (!retry || !transient || attempt > 1 || context.signal?.aborted) throw this.toAppError(operation, error);
        this.options.logger.warn({ traceId: context.traceId, operation, attempt }, 'source call retried');
      }
    }
  }

  private async attempt<T>(operation: string, method: 'GET' | 'POST', path: string, body: unknown, context: GatewayContext, schema: ZodType<T>): Promise<T> {
    const timeout = AbortSignal.timeout(this.options.timeoutMs);
    const signal = context.signal ? AbortSignal.any([context.signal, timeout]) : timeout;
    let response: Response;
    try {
      response = await this.fetch(`${this.options.baseUrl}${path}`, {
        method,
        signal,
        headers: {
          Authorization: `Bearer ${this.options.issueToken(context.actorId, 'ADMIN')}`,
          Accept: 'application/json',
          'X-Correlation-ID': context.traceId,
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch (error) {
      if (timeout.aborted && !context.signal?.aborted) throw new McpTimeoutError(operation, this.options.timeoutMs);
      if (context.signal?.aborted) throw context.signal.reason ?? error;
      throw new NetworkError(error instanceof Error ? error.name : 'network error');
    }
    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      throw new InvalidUpstreamResponseError(operation, { status: response.status, reason: 'not json' });
    }
    if (response.status !== 200) {
      const fields = payload as { code?: unknown; reason?: unknown } | null;
      const code = typeof fields?.code === 'string' ? fields.code : 'UNKNOWN';
      const reason = typeof fields?.reason === 'string' && CHECK_STATUSES.has(fields.reason) ? fields.reason : 'error';
      throw new SourceUpstreamError(response.status, code, reason);
    }
    const parsed = schema.safeParse(payload);
    if (!parsed.success) {
      throw new InvalidUpstreamResponseError(operation, {
        issues: parsed.error.issues.slice(0, 5).map((issue) => ({ path: issue.path.join('.'), code: issue.code })),
      });
    }
    return parsed.data;
  }

  private toAppError(operation: string, error: unknown): unknown {
    if (error instanceof AppError) return error;
    if (error instanceof NetworkError) return new McpUpstreamUnavailableError(undefined, { operation, reason: error.message });
    if (!(error instanceof SourceUpstreamError)) return error;
    const meta = { operation, upstreamStatus: error.status, upstreamCode: error.code };
    switch (error.code) {
      case 'SOURCE_STORAGE_UNAVAILABLE':
        return new SourceStorageUnavailableError(meta);
      case 'SOURCE_CHECK_FAILED':
        return new SourceCheckFailedError(error.reason);
      case 'MAPPING_INVALID':
        return new MappingInvalidError(['unknown_field']);
      case 'SOURCE_UNAVAILABLE':
      case 'SOURCE_NOT_LOADED':
        return new SourceUnavailableError(error.reason, meta);
      case 'TIMEOUT':
        return new McpTimeoutError(operation, this.options.timeoutMs);
      default:
        return new McpUpstreamUnavailableError(undefined, meta);
    }
  }
}

export class SourceUpstreamError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly reason: string,
  ) {
    super(`internal ${status} ${code}`);
  }
}
