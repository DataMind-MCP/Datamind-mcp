/**
 * In-repo fake MCP server (TEST AND DEV ONLY; never imported by src/).
 *
 * Speaks real MCP over Streamable HTTP with the official SDK, implements the
 * 4 contract tools over the same demo dataset as MockMcpClient, and verifies
 * the Host's internal service token on every HTTP request, the way the Python
 * FastMCP server is expected to. Switches simulate failures:
 *
 *   delayMs           slow responses (number, or per tool)
 *   failTools         tool answers isError: true
 *   malformedTools    result breaks the contract (unknown key, unmasked email)
 *   missingTools      tool not advertised and unknown on call
 *   extraTools        extra, non-contract tools advertised
 *   rejectAuth        every request answered 401
 *   requireAuth       false = accept requests without a valid token (a careless server; default true)
 *   httpStatus        every MCP request answered with this HTTP status (outage)
 *   acceptInvalidArguments   skip argument validation (a lax server)
 *   enforceRoles      re-check RBAC from the token role (default true)
 *   advertiseOutputSchema    send outputSchema in tools/list (default true)
 *   injectText        appended to the first customer's company_name (R3 tests)
 *
 * Start in-process on a random port: `const url = await new FakeMcpServer({ secret }).start()`.
 */
import { randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type Server as HttpServer, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import {
  CallToolRequestSchema,
  ErrorCode,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  McpError,
  ReadResourceRequestSchema,
  isInitializeRequest,
  type CallToolResult,
} from '@modelcontextprotocol/sdk/types.js';
import {
  MCP_TOOL_DESCRIPTIONS,
  TOOL_RESULT_SCHEMAS,
  parseToolArguments,
  toJsonSchema,
  toolArgumentsJsonSchema,
} from '../../src/domain/analytics/analytics.schemas.js';
import { isAppError } from '../../src/domain/errors/AppError.js';
import { SOURCE_NOT_LOADED_MESSAGE } from '../../src/domain/interfaces/IMcpClient.js';
import {
  EXTERNAL_SOURCE_TOOLS,
  LEGACY_PROFILE_TOOLS,
  MCP_TOOLS,
  canRoleExecuteTool,
  isMcpToolName,
  type McpToolName,
  type Role,
} from '../../src/domain/policies/rbac.policy.js';
import { runDemoTool } from '../../src/infrastructure/mcp/MockMcpClient.js';
import { DEMO_RESOURCES } from '../../src/infrastructure/mcp/fixtures/demoDataset.js';
import { InternalTokenService, type InternalTokenClaims, type SourceClaim } from '../../src/infrastructure/security/internal-token.service.js';

export const FAKE_MCP_PATH = '/mcp';
const MAX_BODY_BYTES = 1_000_000;

export interface FakeBehaviour {
  delayMs: number | Partial<Record<McpToolName, number>>;
  failTools: readonly McpToolName[];
  malformedTools: readonly McpToolName[];
  missingTools: readonly McpToolName[];
  extraTools: readonly string[];
  rejectAuth: boolean;
  requireAuth: boolean;
  httpStatus: number | undefined;
  acceptInvalidArguments: boolean;
  enforceRoles: boolean;
  advertiseOutputSchema: boolean;
  injectText: string | undefined;
  /** MCP 1.3.0: `id:cv:mv` keys the server holds; any other dms is 'not loaded'. */
  loadedSources: readonly string[];
  /** P9-21: loaded `id:cv:mv` keys whose Legacy_Profile is available. */
  legacySources: readonly string[];
}

export const DEFAULT_BEHAVIOUR: FakeBehaviour = Object.freeze({
  delayMs: 0,
  failTools: [],
  malformedTools: [],
  missingTools: [],
  extraTools: [],
  rejectAuth: false,
  requireAuth: true,
  httpStatus: undefined,
  acceptInvalidArguments: false,
  enforceRoles: true,
  advertiseOutputSchema: true,
  injectText: undefined,
  loadedSources: [],
  legacySources: [],
});

/** One HTTP request as the server saw it (for assertions; the token itself is not kept). */
export interface SeenRequest {
  readonly method: string;
  readonly authorized: boolean;
  readonly sub?: string;
  readonly role?: Role;
  readonly jti?: string;
  readonly correlationId?: string;
  /** The verified dms claim, when present. */
  readonly dms?: SourceClaim;
}

/** One tools/call the server executed or rejected. */
export interface SeenCall {
  readonly tool: string;
  readonly sub: string;
  readonly role: Role;
  readonly outcome: 'ok' | 'error' | 'malformed' | 'denied' | 'invalid_arguments' | 'not_loaded';
  /** `id:cv:mv` of the bound source, absent for internal calls. */
  readonly source?: string;
}

/** Error payload in isError results: JSON text { code, message }. */
const toolError = (code: string, message: string): CallToolResult => ({
  isError: true,
  content: [{ type: 'text', text: JSON.stringify({ code, message }) }],
});

const jsonRpcError = (res: ServerResponse, status: number, code: number, message: string): void => {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ jsonrpc: '2.0', error: { code, message }, id: null }));
};

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (ms <= 0) return resolve();
    const timer = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => (clearTimeout(timer), reject(signal.reason)), { once: true });
  });
}

/** A copy of a valid result that breaks the contract in two ways. */
function malform(tool: McpToolName, result: unknown): unknown {
  const broken: Record<string, unknown> = { ...(result as Record<string, unknown>), internal_debug: 'sql=SELECT * FROM customers' };
  if (tool === 'get_customer_metrics') {
    const customers = (result as { customers: Record<string, unknown>[] }).customers;
    broken['customers'] = customers.map((customer, index) => (index === 0 ? { ...customer, contact_email: 'priya.s@northwind.example' } : customer));
  }
  return broken;
}
export interface FakeMcpServerOptions {
  /** INTERNAL_SERVICE_SECRET shared with the Host. */
  readonly secret: string;
  readonly behaviour?: Partial<FakeBehaviour>;
}

type AuthedRequest = IncomingMessage & { auth?: { token: string; clientId: string; scopes: string[]; extra?: Record<string, unknown> } };

export class FakeMcpServer {
  behaviour: FakeBehaviour;
  readonly requests: SeenRequest[] = [];
  readonly calls: SeenCall[] = [];
  private readonly tokens: InternalTokenService;
  private readonly sessions = new Map<string, StreamableHTTPServerTransport>();
  private http: HttpServer | undefined;
  private baseUrl: string | undefined;

  constructor(options: FakeMcpServerOptions) {
    this.tokens = new InternalTokenService(options.secret);
    this.behaviour = { ...DEFAULT_BEHAVIOUR, ...options.behaviour };
  }

  /** The MCP endpoint, e.g. http://127.0.0.1:54321/mcp (after start()). */
  get url(): string {
    if (!this.baseUrl) throw new Error('FakeMcpServer not started');
    return `${this.baseUrl}${FAKE_MCP_PATH}`;
  }

  /** Open MCP sessions. */
  get sessionCount(): number {
    return this.sessions.size;
  }

  configure(patch: Partial<FakeBehaviour>): void {
    this.behaviour = { ...this.behaviour, ...patch };
  }

  /** Forget every session, as a restarted server would (clients get 404 and must reconnect). */
  dropSessions(): void {
    for (const transport of this.sessions.values()) void transport.close().catch(() => undefined);
    this.sessions.clear();
  }

  async start(port = 0, host = '127.0.0.1'): Promise<string> {
    const http = createServer((req, res) => {
      this.handle(req as AuthedRequest, res).catch((error: unknown) => {
        if (!res.headersSent) jsonRpcError(res, 500, ErrorCode.InternalError, error instanceof Error ? error.message : 'internal error');
        else res.end();
      });
    });
    await new Promise<void>((resolve) => http.listen(port, host, () => resolve()));
    const address = http.address() as AddressInfo;
    this.http = http;
    this.baseUrl = `http://${host}:${address.port}`;
    return this.url;
  }

  async stop(): Promise<void> {
    this.dropSessions();
    const http = this.http;
    this.http = undefined;
    if (!http) return;
    http.closeAllConnections();
    await new Promise<void>((resolve) => http.close(() => resolve()));
  }

  // -------------------------------------------------------------------------

  private async handle(req: AuthedRequest, res: ServerResponse): Promise<void> {
    const path = (req.url ?? '/').split('?')[0];
    if (req.method === 'GET' && path === '/health') {
      res.writeHead(200, { 'content-type': 'application/json' }).end('{"status":"ok"}');
      return;
    }
    if (path !== FAKE_MCP_PATH) {
      res.writeHead(404).end();
      return;
    }

    // Every request must carry a valid Host token (verified exactly as the Python side should).
    const verified = this.verify(req.headers['authorization']);
    const claims: Pick<InternalTokenClaims, 'sub' | 'role' | 'jti' | 'dms'> | undefined =
      verified ?? (this.behaviour.requireAuth ? undefined : { sub: 'anonymous', role: 'ADMIN', jti: 'none' });
    const correlation = req.headers['x-correlation-id'];
    this.requests.push({
      method: req.method ?? '?',
      authorized: claims !== undefined,
      ...(claims ? { sub: claims.sub, role: claims.role, jti: claims.jti } : {}),
      ...(claims?.dms ? { dms: claims.dms } : {}),
      ...(typeof correlation === 'string' ? { correlationId: correlation } : {}),
    });
    if (!claims || this.behaviour.rejectAuth) {
      jsonRpcError(res, 401, ErrorCode.InvalidRequest, 'Invalid or missing internal service token');
      return;
    }
    if (this.behaviour.httpStatus !== undefined) {
      jsonRpcError(res, this.behaviour.httpStatus, ErrorCode.InternalError, 'Simulated outage');
      return;
    }
    const source = claims.dms ? `${claims.dms.id}:${claims.dms.cv}:${claims.dms.mv}` : undefined;
    req.auth = { token: '', clientId: claims.sub, scopes: [claims.role], extra: { sub: claims.sub, role: claims.role, ...(source ? { source } : {}) } };

    const body = req.method === 'POST' ? await readJson(req) : undefined;
    const sessionId = req.headers['mcp-session-id'];
    if (typeof sessionId === 'string') {
      const transport = this.sessions.get(sessionId);
      if (!transport) {
        jsonRpcError(res, 404, ErrorCode.InvalidRequest, 'Session not found');
        return;
      }
      await transport.handleRequest(req, res, body);
      return;
    }
    if (req.method !== 'POST' || !isInitializeRequest(body)) {
      jsonRpcError(res, 400, ErrorCode.InvalidRequest, 'No session: send initialize first');
      return;
    }
    const transport: StreamableHTTPServerTransport = new StreamableHTTPServerTransport({
      sessionIdGenerator: () => randomUUID(),
      onsessioninitialized: (id) => {
        this.sessions.set(id, transport);
      },
      onsessionclosed: (id) => {
        this.sessions.delete(id);
      },
    });
    await this.createMcpServer().connect(transport);
    await transport.handleRequest(req, res, body);
  }

  private isLegacy(source: string): boolean {
    return this.behaviour.loadedSources.includes(source) && this.behaviour.legacySources.includes(source);
  }

  private verify(header: string | string[] | undefined): InternalTokenClaims | undefined {
    if (typeof header !== 'string' || !header.startsWith('Bearer ')) return undefined;
    try {
      return this.tokens.verifyInternalMcpToken(header.slice('Bearer '.length));
    } catch {
      return undefined;
    }
  }

  private createMcpServer(): Server {
    const server = new Server({ name: 'datamind-fake-mcp', version: '1.3.0' }, { capabilities: { tools: {}, resources: {} } });

    server.setRequestHandler(ListToolsRequestSchema, async (_request, extra) => {
      // A request bound to an external source sees only the source tools (MCP 1.3.0 section 5).
      const source = extra.authInfo?.extra?.['source'];
      const bound = typeof source === 'string';
      const legacy = bound && this.isLegacy(source);
      const contract = MCP_TOOLS.filter((tool) => !this.behaviour.missingTools.includes(tool))
        .filter((tool) => !bound || EXTERNAL_SOURCE_TOOLS.includes(tool) || (legacy && LEGACY_PROFILE_TOOLS.includes(tool)))
        .map((name) => ({
        name,
        description: MCP_TOOL_DESCRIPTIONS[name],
        inputSchema: toolArgumentsJsonSchema(name) as { type: 'object' },
        ...(this.behaviour.advertiseOutputSchema
          ? { outputSchema: toJsonSchema(TOOL_RESULT_SCHEMAS[name], 'output') as { type: 'object' } }
          : {}),
        annotations: { readOnlyHint: true },
      }));
      const extras = this.behaviour.extraTools.map((name) => ({
        name,
        description: 'Not part of the DataMind contract',
        inputSchema: { type: 'object' as const, properties: {} },
      }));
      return { tools: [...contract, ...extras] };
    });

    server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
      const { name } = request.params;
      const sub = String(extra.authInfo?.extra?.['sub'] ?? '');
      const role = extra.authInfo?.extra?.['role'] as Role;
      const source = extra.authInfo?.extra?.['source'] as string | undefined;
      const record = (outcome: SeenCall['outcome']): void => {
        this.calls.push({ tool: name, sub, role, outcome, ...(source ? { source } : {}) });
      };

      if (this.behaviour.extraTools.includes(name)) return { content: [{ type: 'text', text: '"extra tool"' }] };
      if (!isMcpToolName(name) || this.behaviour.missingTools.includes(name)) {
        record('error');
        return toolError('UNKNOWN_TOOL', `Unknown tool '${name}'`);
      }
      // As the Python gate: a legacy tool on an unloaded binding reports
      // not-loaded (the Host loads and retries); otherwise it needs Legacy_Profile.
      const loaded = source !== undefined && this.behaviour.loadedSources.includes(source);
      const legacyTool = LEGACY_PROFILE_TOOLS.includes(name);
      const pending = source !== undefined && !loaded && legacyTool;
      if (
        source !== undefined &&
        !pending &&
        !EXTERNAL_SOURCE_TOOLS.includes(name) &&
        !(legacyTool && this.isLegacy(source))
      ) {
        record('denied');
        const reason = legacyTool ? ": the source's mapping does not satisfy Legacy_Profile; use analyze_metric" : '';
        return toolError('UNKNOWN_TOOL', `Tool '${name}' is not available for this data source${reason}`);
      }
      if (source !== undefined && !loaded) {
        record('not_loaded');
        return toolError('TOOL_FAILED', SOURCE_NOT_LOADED_MESSAGE);
      }
      if (this.behaviour.enforceRoles && !canRoleExecuteTool(role, name)) {
        record('denied');
        return toolError('FORBIDDEN_ROLE', `Role ${role} may not call ${name}`);
      }

      let args: unknown = request.params.arguments ?? {};
      if (!this.behaviour.acceptInvalidArguments) {
        try {
          args = parseToolArguments(name, args);
        } catch (error) {
          record('invalid_arguments');
          return toolError('INVALID_TOOL_ARGUMENTS', isAppError(error) ? JSON.stringify(error.details) : 'invalid arguments');
        }
      }

      const delay = typeof this.behaviour.delayMs === 'number' ? this.behaviour.delayMs : (this.behaviour.delayMs[name] ?? 0);
      await sleep(delay, extra.signal);
      if (this.behaviour.failTools.includes(name)) {
        record('error');
        return toolError('TOOL_FAILED', 'Simulated tool failure');
      }

      let result: unknown;
      try {
        result = runDemoTool(name, args as never);
      } catch {
        record('error');
        return toolError('TOOL_FAILED', 'Tool crashed on unvalidated arguments');
      }
      if (this.behaviour.injectText && name === 'get_customer_metrics') result = inject(result, this.behaviour.injectText);
      if (this.behaviour.malformedTools.includes(name)) {
        record('malformed');
        result = malform(name, result);
      } else {
        record('ok');
      }
      return { content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: result as Record<string, unknown> };
    });

    server.setRequestHandler(ListResourcesRequestSchema, async () => ({
      resources: Object.values(DEMO_RESOURCES).map((resource) => ({ uri: resource.uri, name: resource.uri, mimeType: resource.mimeType })),
    }));
    server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
      const resource = (DEMO_RESOURCES as Record<string, (typeof DEMO_RESOURCES)[keyof typeof DEMO_RESOURCES] | undefined>)[request.params.uri];
      if (!resource) throw new McpError(ErrorCode.InvalidParams, `Unknown resource ${request.params.uri}`);
      return { contents: [{ uri: resource.uri, mimeType: resource.mimeType, text: resource.text }] };
    });
    return server;
  }
}

/** Plant text in the first customer's company name (keeps the result schema-valid). */
function inject(result: unknown, text: string): unknown {
  const metrics = result as { customers: Record<string, unknown>[] };
  const [first, ...rest] = metrics.customers;
  return first ? { ...metrics, customers: [{ ...first, company_name: `${String(first['company_name'])} ${text}`.slice(0, 200) }, ...rest] } : result;
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY_BYTES) throw new Error('body too large');
    chunks.push(chunk as Buffer);
  }
  if (chunks.length === 0) return undefined;
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}