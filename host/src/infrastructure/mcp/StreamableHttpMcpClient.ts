/**
 * Live IMcpClient: the official MCP TypeScript SDK over Streamable HTTP
 * (FAST_MCP_SERVER_URL, default http://localhost:8000/mcp).
 *
 * Per HTTP request to the server:
 * - `Authorization: Bearer <internal token>`: a fresh 60-second HS256 token
 *   minted per request (see internal-token.service.ts). Tool calls and
 *   discovery carry the END USER (sub = user id, role = user role) so the
 *   server can re-check RBAC; connection-level requests (initialize, the SSE
 *   GET stream, ping, session delete) carry the Host's own identity
 *   (sub = "datamind-host", role = VIEWER, the least privilege).
 * - MCP 1.3.0: a user call of a run bound to an external source also carries
 *   the `dms` claim {id, cv, mv} in that token; Host-identity requests never do.
 * - `X-Correlation-ID: <traceId>` when the call belongs to a request.
 *
 * Results are untrusted: every tool result is parsed against the canonical
 * result schema; a violation is INVALID_TOOL_RESULT and the data is dropped.
 *
 * Failures: transient ones (network error, 5xx, 429, lost session) are retried
 * a bounded number of times inside the caller's budget (all tools are
 * read-only, so retries are safe); auth rejections and tool errors are not.
 * The connection is opened lazily, reused, reset after transport failures and
 * closed on shutdown.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { performance } from 'node:perf_hooks';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport, StreamableHTTPError } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { ErrorCode, McpError } from '@modelcontextprotocol/sdk/types.js';
import {
  MCP_TOOL_DESCRIPTIONS,
  parseToolResult,
  toolArgumentsJsonSchema,
  type McpToolArguments,
  type McpToolResults,
} from '../../domain/analytics/analytics.schemas.js';
import type { Principal } from '../../domain/entities/principal.js';
import {
  AppError,
  InvalidToolResultError,
  McpTimeoutError,
  McpToolExecutionError,
  McpUpstreamUnavailableError,
  NotFoundError,
  isAppError,
} from '../../domain/errors/AppError.js';
import {
  MCP_RESOURCE_URIS,
  SOURCE_NOT_LOADED_MESSAGE,
  type IMcpClient,
  type McpCallContext,
  type McpSourceClaim,
  type McpResourceContent,
  type McpResourceUri,
  type McpToolDescriptor,
  type McpToolExecution,
} from '../../domain/interfaces/IMcpClient.js';
import { MCP_TOOLS, isMcpToolName, type McpToolName, type Role } from '../../domain/policies/rbac.policy.js';
import type { LoggerPort } from '../../application/ports/logger.port.js';
import { maskPIIInText, redactSecretsInText } from '../security/security.utils.js';

/** Identity used for connection-level requests that do not belong to a user. */
export const HOST_SERVICE_SUBJECT = 'datamind-host';
export const HOST_SERVICE_ROLE: Role = 'VIEWER';
export const CORRELATION_HEADER = 'x-correlation-id';

/** Mints the internal service token (InternalTokenService.generateInternalMcpToken). */
export type InternalTokenIssuer = (subject: string, role: Role, dms?: McpSourceClaim) => string;

export interface ToolAvailability {
  /** Contract tools the server advertises. */
  readonly available: readonly McpToolName[];
  /** Contract tools the server does not advertise (hidden from the LLM). */
  readonly unavailable: readonly McpToolName[];
  /** Tools the server advertises that are not in the contract (ignored). */
  readonly ignored: readonly string[];
}

export interface StreamableHttpMcpClientOptions {
  readonly url: string;
  readonly issueToken: InternalTokenIssuer;
  /** MCP_TIMEOUT_MS: default per-call budget when the caller gives none. */
  readonly timeoutMs: number;
  readonly logger: LoggerPort;
  /** Retries after the first attempt for transient failures (default 1). */
  readonly maxRetries?: number;
  readonly retryBackoffMs?: number;
  /** How long a tools/list answer is reused, per role (default 30 s). */
  readonly discoveryCacheMs?: number;
  /** How long a health answer is reused (default 3 s). */
  readonly healthCacheMs?: number;
  /** Budget for the health ping (default 2 s). */
  readonly healthTimeoutMs?: number;
  readonly clientVersion?: string;
  /** Injected in tests. */
  readonly fetch?: typeof fetch;
}

interface CallScope {
  readonly principal?: Principal;
  readonly traceId?: string;
  /** Only with a principal, only on this call's requests (MCP 1.3.0 dms). */
  readonly dataSource?: McpSourceClaim;
}

interface Connection {
  readonly client: Client;
  readonly transport: StreamableHTTPClientTransport;
}

/** Do not start a retry with less budget left than this. */
const MIN_RETRY_BUDGET_MS = 200;
const MAX_TOOL_PAGES = 5;
const MAX_UPSTREAM_MESSAGE_CHARS = 500;
const TRANSIENT_HTTP = new Set([408, 425, 429, 500, 502, 503, 504]);
const NETWORK_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ETIMEDOUT',
  'EPIPE',
  'ENOTFOUND',
  'EAI_AGAIN',
  'UND_ERR_SOCKET',
  'UND_ERR_CONNECT_TIMEOUT',
]);

const round2 = (value: number): number => Math.round(value * 100) / 100;
const upstreamText = (value: unknown): string =>
  maskPIIInText(redactSecretsInText(value instanceof Error ? value.message : String(value))).slice(0, MAX_UPSTREAM_MESSAGE_CHARS);

/**
 * A fetch/socket failure. undici nests the system error (ECONNREFUSED...) in
 * `cause`, sometimes inside an AggregateError. Checked by name and code, not
 * instanceof, because errors can come from another realm (e.g. test runners).
 */
export function isNetworkError(error: unknown, depth = 0): boolean {
  if (depth > 4 || typeof error !== 'object' || error === null) return false;
  const { code, name, message, cause, errors } = error as { code?: unknown; name?: unknown; message?: unknown; cause?: unknown; errors?: unknown };
  if (typeof code === 'string' && NETWORK_CODES.has(code)) return true;
  if (name === 'TypeError' && typeof message === 'string' && /fetch failed|terminated|other side closed/i.test(message)) return true;
  if (Array.isArray(errors) && errors.some((inner) => isNetworkError(inner, depth + 1))) return true;
  return isNetworkError(cause, depth + 1);
}

function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}
/** The MCP 1.3.0 error body `{code: TOOL_FAILED, message: 'The data source is not loaded'}`. */
function isSourceNotLoaded(text: string | undefined): boolean {
  if (!text) return false;
  try {
    const body = JSON.parse(text) as { code?: unknown; message?: unknown };
    return body.code === 'TOOL_FAILED' && body.message === SOURCE_NOT_LOADED_MESSAGE;
  } catch {
    return false;
  }
}

export class StreamableHttpMcpClient implements IMcpClient {
  readonly demoFallbackMode = false;

  private readonly url: URL;
  private readonly scope = new AsyncLocalStorage<CallScope>();
  private readonly fetchImpl: typeof fetch;
  private connection: Promise<Connection> | undefined;
  private closed = false;
  private readonly discovery = new Map<string, { readonly at: number; readonly tools: readonly McpToolDescriptor[] }>();
  private availability: ToolAvailability | undefined;
  private health: { readonly at: number; readonly healthy: boolean } | undefined;

  constructor(private readonly options: StreamableHttpMcpClientOptions) {
    this.url = new URL(options.url);
    if (this.url.protocol !== 'http:' && this.url.protocol !== 'https:') throw new RangeError('MCP URL must be http(s)');
    this.fetchImpl = options.fetch ?? globalThis.fetch;
  }

  /** What the last discovery found (undefined before the first one). */
  get toolAvailability(): ToolAvailability | undefined {
    return this.availability;
  }

  // -------------------------------------------------------------------------
  // IMcpClient
  // -------------------------------------------------------------------------

  async discoverTools(context: McpCallContext): Promise<readonly McpToolDescriptor[]> {
    // Per role and per bound source version: a bound request sees a smaller tool list.
    const source = context.principal && context.dataSource ? context.dataSource : undefined;
    const key = `${context.principal?.role ?? 'host'}|${source ? `${source.id}:${source.cv}:${source.mv}` : 'internal'}`;
    const cached = this.discovery.get(key);
    if (cached && Date.now() - cached.at < (this.options.discoveryCacheMs ?? 30_000)) return cached.tools;

    const listed = await this.call('tools/list', undefined, context, async (client, signal, timeout) => {
      const tools: { name: string }[] = [];
      let cursor: string | undefined;
      for (let page = 0; page < MAX_TOOL_PAGES; page += 1) {
        const result = await client.listTools(cursor === undefined ? undefined : { cursor }, { signal, timeout });
        tools.push(...result.tools);
        cursor = result.nextCursor;
        if (!cursor) break;
      }
      return tools;
    });

    const names = new Set(listed.map((tool) => tool.name));
    const availability: ToolAvailability = {
      available: MCP_TOOLS.filter((tool) => names.has(tool)),
      unavailable: MCP_TOOLS.filter((tool) => !names.has(tool)),
      ignored: [...names].filter((name) => !isMcpToolName(name)).slice(0, 20),
    };
    if (availability.unavailable.length > 0 || availability.ignored.length > 0) {
      this.options.logger.warn(
        { unavailable: availability.unavailable, ignored: availability.ignored },
        'MCP server tool list differs from the contract',
      );
    }
    this.availability = availability;

    // The LLM sees the canonical contract schema, never the server-provided one.
    const tools: McpToolDescriptor[] = availability.available.map((name) => ({
      name,
      description: MCP_TOOL_DESCRIPTIONS[name],
      inputSchema: toolArgumentsJsonSchema(name),
      readOnly: true,
    }));
    this.discovery.set(key, { at: Date.now(), tools });
    return tools;
  }

  async executeTool<T extends McpToolName>(
    tool: T,
    args: McpToolArguments[T],
    context: McpCallContext,
  ): Promise<McpToolExecution<T>> {
    const started = performance.now();
    const raw = await this.call(`tools/call ${tool}`, tool, context, (client, signal, timeout) =>
      client.callTool({ name: tool, arguments: args as Record<string, unknown> }, undefined, { signal, timeout }),
    );
    const result: McpToolResults[T] = parseToolResult(tool, this.toolPayload(tool, raw));
    return { tool, result, durationMs: round2(performance.now() - started), demoFallbackMode: false };
  }

  async readResource(uri: McpResourceUri, context: McpCallContext): Promise<McpResourceContent> {
    if (!(Object.values(MCP_RESOURCE_URIS) as string[]).includes(uri)) throw new NotFoundError('MCP resource not found', { uri });
    const result = await this.call('resources/read', undefined, context, (client, signal, timeout) =>
      client.readResource({ uri }, { signal, timeout }),
    );
    const first = result.contents[0];
    if (!first || !('text' in first) || typeof first.text !== 'string') {
      throw new NotFoundError('MCP resource has no text content', { uri });
    }
    return { uri, mimeType: first.mimeType ?? 'text/plain', text: first.text };
  }

  /** Connected and answering ping. Cached briefly so probes and requests do not hammer the server. */
  async isHealthy(signal?: AbortSignal): Promise<boolean> {
    if (this.closed) return false;
    if (this.health && Date.now() - this.health.at < (this.options.healthCacheMs ?? 3_000)) return this.health.healthy;
    let healthy = false;
    try {
      const context: McpCallContext = {
        traceId: 'health',
        signal: signal ?? new AbortController().signal,
        timeoutMs: this.options.healthTimeoutMs ?? 2_000,
      };
      await this.call('ping', undefined, context, (client, s, timeout) => client.ping({ signal: s, timeout }));
      healthy = true;
    } catch (error) {
      this.options.logger.warn(
        { reason: isAppError(error) ? error.code : 'unknown', errorMeta: isAppError(error) ? error.meta : undefined },
        'MCP health check failed',
      );
    }
    this.health = { at: Date.now(), healthy };
    return healthy;
  }

  async close(): Promise<void> {
    this.closed = true;
    const pending = this.connection;
    this.connection = undefined;
    if (!pending) return;
    try {
      const { client, transport } = await pending;
      // Best effort: tell the server the session is over, then close locally.
      const grace = new Promise<void>((resolve) => setTimeout(resolve, 1_000).unref());
      await Promise.race([transport.terminateSession().catch(() => undefined), grace]);
      await client.close();
    } catch {
      // Never opened, or already gone.
    }
  }

  // -------------------------------------------------------------------------
  // Connection
  // -------------------------------------------------------------------------

  /** fetch wrapper: a fresh token per HTTP request, for the user in scope or for the Host. */
  private readonly authorizedFetch = (input: string | URL, init?: RequestInit): Promise<Response> => {
    const current = this.scope.getStore();
    const headers = new Headers(init?.headers);
    const principal = current?.principal;
    // dms travels with the user's per-call token only; the Host identity
    // (connection-level requests, the shared session) never carries a source.
    const token = principal
      ? current?.dataSource
        ? this.options.issueToken(principal.userId, principal.role, current.dataSource)
        : this.options.issueToken(principal.userId, principal.role)
      : this.options.issueToken(HOST_SERVICE_SUBJECT, HOST_SERVICE_ROLE);
    headers.set('authorization', `Bearer ${token}`);
    if (current?.traceId) headers.set(CORRELATION_HEADER, current.traceId);
    return this.fetchImpl(input, { ...init, headers });
  };

  private getConnection(timeoutMs: number, signal: AbortSignal): Promise<Connection> {
    if (this.closed) return Promise.reject(new McpUpstreamUnavailableError(undefined, { reason: 'client_closed' }));
    if (!this.connection) {
      const opening = this.open(timeoutMs, signal);
      this.connection = opening;
      opening.catch(() => {
        if (this.connection === opening) this.connection = undefined;
      });
    }
    return this.connection;
  }

  private async open(timeoutMs: number, signal: AbortSignal): Promise<Connection> {
    const client = new Client({ name: 'datamind-host', version: this.options.clientVersion ?? '0.0.0' }, { capabilities: {} });
    const transport = new StreamableHTTPClientTransport(this.url, {
      fetch: this.authorizedFetch,
      reconnectionOptions: { maxRetries: 2, initialReconnectionDelay: 500, maxReconnectionDelay: 2_000, reconnectionDelayGrowFactor: 2 },
    });
    client.onerror = (error) => this.options.logger.warn({ err: upstreamText(error) }, 'MCP transport error');
    // Connection-level requests run outside any user scope, so they carry the Host token.
    await this.scope.exit(() => client.connect(transport, { signal, timeout: timeoutMs }));
    return { client, transport };
  }

  /** Drop the connection so the next call reconnects (and gets a new session). */
  private reset(): void {
    const pending = this.connection;
    this.connection = undefined;
    this.discovery.clear();
    this.health = undefined;
    void pending?.then(({ client }) => client.close()).catch(() => undefined);
  }

  // -------------------------------------------------------------------------
  // Calls, retries, error mapping
  // -------------------------------------------------------------------------

  private async call<R>(
    operation: string,
    tool: McpToolName | undefined,
    context: McpCallContext,
    run: (client: Client, signal: AbortSignal, timeoutMs: number) => Promise<R>,
  ): Promise<R> {
    const budgetMs = Math.max(1, context.timeoutMs ?? this.options.timeoutMs);
    const deadline = Date.now() + budgetMs;
    const maxRetries = this.options.maxRetries ?? 1;
    const scope: CallScope = {
      ...(context.principal ? { principal: context.principal } : {}),
      ...(context.traceId ? { traceId: context.traceId } : {}),
      ...(context.principal && context.dataSource ? { dataSource: context.dataSource } : {}),
    };

    for (let attempt = 0; ; attempt += 1) {
      if (context.signal.aborted) throw context.signal.reason;
      const remaining = deadline - Date.now();
      if (remaining <= 0) throw new McpTimeoutError(operation, budgetMs);

      const attemptTimer = new AbortController();
      const timer = setTimeout(() => attemptTimer.abort(new McpTimeoutError(operation, budgetMs)), remaining);
      timer.unref();
      const signal = AbortSignal.any([context.signal, attemptTimer.signal]);
      try {
        const { client } = await this.getConnection(remaining, signal);
        return await this.scope.run(scope, () => run(client, signal, Math.max(1, deadline - Date.now())));
      } catch (error) {
        // Client disconnect, shutdown or the overall deadline: not ours to translate.
        if (context.signal.aborted) throw context.signal.reason ?? error;
        const { mapped, transient } = attemptTimer.signal.aborted
          ? { mapped: new McpTimeoutError(operation, budgetMs), transient: false }
          : this.classify(error, operation, tool, budgetMs);
        if (transient) this.reset();
        const left = deadline - Date.now();
        if (!transient || attempt >= maxRetries || left < MIN_RETRY_BUDGET_MS) throw mapped;
        this.options.logger.warn({ operation, attempt: attempt + 1, code: mapped.code }, 'MCP call failed; retrying');
        await wait(Math.min(left - MIN_RETRY_BUDGET_MS, (this.options.retryBackoffMs ?? 100) * 2 ** attempt), context.signal);
      } finally {
        clearTimeout(timer);
      }
    }
  }

  private classify(
    error: unknown,
    operation: string,
    tool: McpToolName | undefined,
    budgetMs: number,
  ): { readonly mapped: AppError; readonly transient: boolean } {
    if (isAppError(error)) return { mapped: error, transient: false };

    if (error instanceof McpError) {
      if (error.code === ErrorCode.RequestTimeout) return { mapped: new McpTimeoutError(operation, budgetMs), transient: false };
      if (error.code === ErrorCode.ConnectionClosed) {
        return { mapped: new McpUpstreamUnavailableError(undefined, { reason: 'connection_closed', operation }), transient: true };
      }
      // The SDK validates structuredContent against the server's own outputSchema.
      if (tool && /output schema|structured content/i.test(error.message)) {
        return {
          mapped: new InvalidToolResultError(tool, { reason: 'server_output_schema', upstreamMessage: upstreamText(error) }),
          transient: false,
        };
      }
      // A JSON-RPC error from the server (invalid params, unknown tool, internal error).
      return tool
        ? { mapped: new McpToolExecutionError(tool, { upstreamCode: error.code, upstreamMessage: upstreamText(error) }), transient: false }
        : { mapped: new McpUpstreamUnavailableError(undefined, { reason: 'jsonrpc_error', operation, upstreamCode: error.code }), transient: false };
    }

    if (error instanceof StreamableHTTPError) {
      const status = error.code ?? 0;
      if (status === 401 || status === 403) {
        return { mapped: new McpUpstreamUnavailableError(undefined, { reason: 'auth_rejected', status, operation }), transient: false };
      }
      // 404 = the server forgot our session: reconnect and try again.
      const transient = status === 404 || TRANSIENT_HTTP.has(status);
      return { mapped: new McpUpstreamUnavailableError(undefined, { reason: 'http_error', status, operation }), transient };
    }

    if (isNetworkError(error)) {
      return {
        mapped: new McpUpstreamUnavailableError(undefined, { reason: 'network', operation, upstreamMessage: upstreamText(error) }),
        transient: true,
      };
    }
    return {
      mapped: new McpUpstreamUnavailableError(undefined, { reason: 'unexpected', operation, upstreamMessage: upstreamText(error) }),
      transient: false,
    };
  }

  /** structuredContent, or the JSON in the first text block; tool-reported errors become McpToolExecutionError. */
  private toolPayload(tool: McpToolName, raw: unknown): unknown {
    if (typeof raw !== 'object' || raw === null || !('content' in raw)) {
      throw new InvalidToolResultError(tool, { reason: 'not_a_tool_result' });
    }
    const result = raw as { content?: unknown; structuredContent?: unknown; isError?: unknown };
    const blocks = Array.isArray(result.content) ? (result.content as { type?: unknown; text?: unknown }[]) : [];
    const text = blocks.find((block) => block.type === 'text' && typeof block.text === 'string')?.text as string | undefined;

    if (result.isError === true) {
      throw new McpToolExecutionError(tool, {
        reason: isSourceNotLoaded(text) ? 'source_not_loaded' : 'tool_reported_error',
        upstreamMessage: upstreamText(text ?? 'no message'),
      });
    }
    if (result.structuredContent !== undefined) return result.structuredContent;
    if (text === undefined) throw new InvalidToolResultError(tool, { reason: 'no_structured_or_text_content' });
    try {
      return JSON.parse(text);
    } catch {
      throw new InvalidToolResultError(tool, { reason: 'text_content_not_json' });
    }
  }
}