/**
 * Live DashboardDataSource: the Python `/internal/v1` REST API (P6-04, D10).
 *
 * - Every attempt carries a freshly minted service token (the Python side
 *   rejects a replayed `jti`), with the end user's id and role.
 * - Timeout MCP_TIMEOUT_MS per attempt; one retry on a network error or a
 *   transient 5xx (UNAVAILABLE, TIMEOUT, INTERNAL_ERROR); never on a 4xx or
 *   MODEL_UNAVAILABLE.
 * - Every 200 body is parsed with the strict Zod mirror of the contract; a
 *   mismatch is 502 INVALID_UPSTREAM_RESPONSE (details in logs only).
 * - Internal errors map to Host errors as in `internalErrors` of the contract.
 *   The Python message is never forwarded.
 * - X-Correlation-ID carries the Host trace id.
 */
import type { ZodType } from 'zod';
import type {
  ActivityQuery,
  CustomerListQuery,
  DashboardDataSource,
  DataCallContext,
  OverviewQuery,
} from '../../application/ports/dashboardData.port.js';
import type { LoggerPort } from '../../application/ports/logger.port.js';
import {
  AppError,
  ForbiddenRoleError,
  InvalidUpstreamResponseError,
  McpTimeoutError,
  McpUpstreamUnavailableError,
  ModelUnavailableError,
  NotFoundError,
} from '../../domain/errors/AppError.js';
import { invalidCursorError } from './cursorError.js';
import * as rest from '../../domain/rest/restContract.schemas.js';

export interface InternalRestClientOptions {
  /** Origin of the Python service, e.g. http://localhost:8000 (the MCP URL's origin). */
  readonly baseUrl: string;
  readonly issueToken: (subject: string, role: string) => string;
  readonly timeoutMs: number;
  readonly logger: LoggerPort;
  readonly fetch?: typeof fetch;
  readonly retryDelayMs?: number;
}

/** Python /internal/v1 error codes that are worth one retry. */
const TRANSIENT = new Set(['UNAVAILABLE', 'TIMEOUT', 'INTERNAL_ERROR']);

class NetworkError extends Error {}

/** Base URL for /internal/v1 from the configured MCP endpoint (same Python process). */
export const internalBaseUrl = (mcpServerUrl: string): string => `${new URL(mcpServerUrl).origin}/internal/v1`;

export class InternalRestClient implements DashboardDataSource {
  readonly mode = 'live' as const;
  private readonly fetch: typeof fetch;

  constructor(private readonly options: InternalRestClientOptions) {
    this.fetch = options.fetch ?? globalThis.fetch;
  }

  overview(query: OverviewQuery, context: DataCallContext) {
    return this.get('internal.overview', '/overview', query, context, rest.overviewDataSchema);
  }

  customers(query: CustomerListQuery, context: DataCallContext) {
    return this.get('internal.customers.list', '/customers', query, context, rest.customerListDataSchema);
  }

  customer(customerId: string, context: DataCallContext) {
    return this.get('internal.customers.detail', `/customers/${encodeURIComponent(customerId)}`, {}, context, rest.customerDetailDataSchema);
  }

  activity(customerId: string, query: ActivityQuery, context: DataCallContext) {
    const { eventTypes, ...rest_ } = query;
    return this.get(
      'internal.customers.activity',
      `/customers/${encodeURIComponent(customerId)}/activity`,
      { ...rest_, ...(eventTypes ? { eventTypes: eventTypes.join(',') } : {}) },
      context,
      rest.customerActivityDataSchema,
    );
  }

  predict(customerIds: readonly string[], context: DataCallContext) {
    return this.call('internal.churn.predict', 'POST', '/churn/predict', {}, { customerIds }, context, rest.churnPredictDataSchema);
  }

  churnOverview(query: { readonly top?: number }, context: DataCallContext) {
    return this.get('internal.churn.overview', '/churn/overview', query, context, rest.churnOverviewDataSchema);
  }

  modelMetrics(context: DataCallContext) {
    return this.get('internal.models.churnMetrics', '/models/churn/metrics', {}, context, rest.modelMetricsDataSchema);
  }

  status(context: DataCallContext) {
    return this.get('internal.status', '/status', {}, context, rest.internalStatusDataSchema);
  }

  private get<T>(operation: string, path: string, query: object, context: DataCallContext, schema: ZodType<T>): Promise<T> {
    return this.call(operation, 'GET', path, query, undefined, context, schema);
  }

  private async call<T>(
    operation: string,
    method: 'GET' | 'POST',
    path: string,
    query: object,
    body: unknown,
    context: DataCallContext,
    schema: ZodType<T>,
  ): Promise<T> {
    const url = new URL(`${this.options.baseUrl}${path}`);
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined) url.searchParams.set(key, String(value));
    }
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await this.attempt(operation, method, url, body, context, schema);
      } catch (error) {
        const retry = attempt === 1 && (error instanceof NetworkError || (error instanceof UpstreamError && TRANSIENT.has(error.code)));
        if (!retry || context.signal?.aborted) throw this.toAppError(operation, error);
        this.options.logger.warn({ traceId: context.traceId, operation, attempt }, 'internal data call retried');
        await new Promise((resolve) => setTimeout(resolve, this.options.retryDelayMs ?? 100));
      }
    }
  }

  private async attempt<T>(
    operation: string,
    method: 'GET' | 'POST',
    url: URL,
    body: unknown,
    context: DataCallContext,
    schema: ZodType<T>,
  ): Promise<T> {
    const timeout = AbortSignal.timeout(this.options.timeoutMs);
    const signal = context.signal ? AbortSignal.any([context.signal, timeout]) : timeout;
    let response: Response;
    try {
      response = await this.fetch(url, {
        method,
        signal,
        headers: {
          Authorization: `Bearer ${this.options.issueToken(context.principal.userId, context.principal.role)}`,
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
      const fields = payload as { code?: unknown; message?: unknown } | null;
      const code = typeof fields?.code === 'string' ? fields.code : 'UNKNOWN';
      const message = typeof fields?.message === 'string' ? fields.message : '';
      throw new UpstreamError(response.status, code, message);
    }
    const parsed = schema.safeParse(payload);
    if (!parsed.success) {
      throw new InvalidUpstreamResponseError(operation, {
        issues: parsed.error.issues.slice(0, 5).map((issue) => ({ path: issue.path.join('.'), code: issue.code })),
      });
    }
    return parsed.data;
  }

  /** The contract's internalErrors mapping. */
  private toAppError(operation: string, error: unknown): unknown {
    if (error instanceof AppError) return error;
    if (error instanceof NetworkError) return new McpUpstreamUnavailableError(undefined, { operation, reason: error.message });
    if (!(error instanceof UpstreamError)) return error;
    const meta = { operation, upstreamStatus: error.status, upstreamCode: error.code };
    switch (error.code) {
      case 'FORBIDDEN_ROLE':
        return new ForbiddenRoleError();
      case 'NOT_FOUND':
        return new NotFoundError('Customer not found', meta);
      case 'MODEL_UNAVAILABLE':
        return new ModelUnavailableError();
      case 'TIMEOUT':
        return new McpTimeoutError(operation, this.options.timeoutMs);
      case 'INVALID_ARGUMENTS':
        // The opaque activity cursor is the one value the Host cannot validate.
        if (error.upstreamMessage === 'invalid cursor') return invalidCursorError();
        // The Host validated first, so this is a Host bug: generic 500, details in logs.
        return new AppError('Internal error', { statusCode: 500, code: 'INTERNAL_SERVER_ERROR', isOperational: false, meta });
      default:
        // UNAUTHORIZED (service token misconfigured), UNAVAILABLE, INTERNAL_ERROR, anything else.
        return new McpUpstreamUnavailableError(undefined, meta);
    }
  }
}

class UpstreamError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    /** Fixed Python text such as `invalid cursor`; used for mapping only, never forwarded. */
    readonly upstreamMessage = '',
  ) {
    super(`internal ${status} ${code}`);
  }
}
