/**
 * MCP contract verification: connects to ANY MCP server exactly like the Host
 * does (official SDK, Streamable HTTP, internal service token per request) and
 * checks it against docs/contracts/mcp-tool-contract.json.
 *
 *   npm run contract:verify -- --url http://localhost:8000/mcp
 *
 * Checks, each reported as PASS / WARN / FAIL with the offending field:
 *   connect      initialize over Streamable HTTP with a valid token
 *   auth.*       missing, wrongly signed, expired and malformed-dms tokens are refused (401/403)
 *   tools.*      the 6 contract tools are advertised; input schemas match the contract
 *   <tool>.valid valid call; result validates against the contract result schema
 *   <tool>.reject.*  out-of-contract arguments are refused, with a { code, message } error
 *   <tool>.rbac  a VIEWER token cannot call analyst-only tools
 *   host_client  the Host's production client can discover and call the server
 */
import { createHmac, randomUUID } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { CallToolResultSchema } from '@modelcontextprotocol/sdk/types.js';
import {
  MCP_CONTRACT_VERSION,
  toolArgumentsJsonSchema,
  toolResultIssues,
  type McpToolName,
} from '../../src/domain/analytics/analytics.schemas.js';
import { MCP_TOOLS, type Role } from '../../src/domain/policies/rbac.policy.js';
import { HOST_SERVICE_ROLE, HOST_SERVICE_SUBJECT, StreamableHttpMcpClient } from '../../src/infrastructure/mcp/StreamableHttpMcpClient.js';
import { InternalTokenService } from '../../src/infrastructure/security/internal-token.service.js';

export type CheckStatus = 'pass' | 'warn' | 'fail';

export interface ContractCheck {
  readonly id: string;
  readonly status: CheckStatus;
  readonly detail: string;
}

export interface ContractReport {
  readonly url: string;
  readonly contractVersion: string;
  readonly checks: readonly ContractCheck[];
  readonly passed: boolean;
}

export interface VerifyOptions {
  readonly url: string;
  /** INTERNAL_SERVICE_SECRET shared with the server. Never printed. */
  readonly secret: string;
  /** Per-request budget (default 10 s). */
  readonly timeoutMs?: number;
}

/** Arguments every conforming server must refuse. */
const INVALID_ARGUMENTS: Readonly<Record<McpToolName, readonly (readonly [string, Record<string, unknown>])[]>> = {
  get_customer_metrics: [
    ['limit_over_cap', { limit: 500 }],
    ['value_outside_whitelist', { filter_params: { status: 'deleted' } }],
    ['unknown_key', { where: '1=1' }],
  ],
  search_activity_logs: [
    ['missing_user_id', {}],
    ['bad_identifier', { user_id: 'CUST 1/../admin' }],
  ],
  predict_churn: [
    ['feature_payload_instead_of_ids', { feature_payload: [{ usage_score: 10 }] }],
    ['empty_ids', { customer_ids: [] }],
    ['more_than_50_ids', { customer_ids: Array.from({ length: 51 }, (_, i) => `CUST-${i}`) }],
  ],
  retrieve_domain_context: [
    ['empty_query', { query: '' }],
    ['unknown_topic', { query: 'churn', topic: 'secrets' }],
  ],
  describe_data_source: [
    ['source_argument', { source_id: 'internal' }],
    ['sql_argument', { sql: 'SELECT 1' }],
  ],
  analyze_metric: [
    ['unknown_metric', { metric: 'passwords' }],
    ['period_without_group_by_period', { metric: 'revenue', period: 'month' }],
    ['group_by_period_without_period', { metric: 'revenue', group_by: 'period' }],
    ['range_over_365_days', { metric: 'revenue', date_range: { start: '2025-01-01', end: '2026-06-30' } }],
    ['query_argument', { metric: 'revenue', query: 'SELECT * FROM customers' }],
  ],
};

/** Tools a VIEWER must not be able to call (rbac.policy.ts). */
const ANALYST_ONLY: readonly McpToolName[] = ['search_activity_logs', 'predict_churn'];

interface RawToolResult {
  readonly isError?: boolean;
  readonly content?: readonly { readonly type?: string; readonly text?: string }[];
  readonly structuredContent?: unknown;
}

const firstText = (result: RawToolResult): string | undefined =>
  result.content?.find((block) => block.type === 'text' && typeof block.text === 'string')?.text;

/** structuredContent, or JSON in the first text block. */
function payloadOf(result: RawToolResult): { readonly payload: unknown; readonly structured: boolean } {
  if (result.structuredContent !== undefined) return { payload: result.structuredContent, structured: true };
  const text = firstText(result);
  try {
    return { payload: text === undefined ? undefined : JSON.parse(text), structured: false };
  } catch {
    return { payload: undefined, structured: false };
  }
}

const describe = (error: unknown): string => (error instanceof Error ? error.message : String(error)).slice(0, 300);

/**
 * tools/call without the SDK's own outputSchema check, so a broken result is
 * reported field by field against the contract instead of as one SDK error.
 */
const rawCall = async (client: Client, name: string, args: Record<string, unknown>, timeout: number): Promise<RawToolResult> =>
  (await client.request({ method: 'tools/call', params: { name, arguments: args } }, CallToolResultSchema, { timeout })) as RawToolResult;

/** Compare the advertised input schema with the contract: property names, required, additionalProperties. */
export function compareInputSchema(tool: McpToolName, advertised: unknown): string[] {
  const expected = toolArgumentsJsonSchema(tool) as { properties?: Record<string, unknown>; required?: string[] };
  const actual = (advertised ?? {}) as { properties?: Record<string, unknown>; required?: string[]; additionalProperties?: unknown };
  const problems: string[] = [];
  const expectedProps = new Set(Object.keys(expected.properties ?? {}));
  const actualProps = new Set(Object.keys(actual.properties ?? {}));
  for (const name of expectedProps) if (!actualProps.has(name)) problems.push(`property '${name}' is missing`);
  for (const name of actualProps) if (!expectedProps.has(name)) problems.push(`property '${name}' is not in the contract`);
  const expectedRequired = [...(expected.required ?? [])].sort().join(',');
  const actualRequired = [...(actual.required ?? [])].sort().join(',');
  if (expectedRequired !== actualRequired) problems.push(`required is [${actualRequired}], contract says [${expectedRequired}]`);
  if (actual.additionalProperties !== false) problems.push('additionalProperties must be false (unknown keys must be rejected)');
  return problems;
}
const SILENT = { info: () => undefined, warn: () => undefined, error: () => undefined };

/** A correctly signed token with arbitrary claims, for the negative dms checks. */
function signedWithClaims(secret: string, claims: Record<string, unknown>): string {
  const iat = Math.floor(Date.now() / 1000);
  const b64 = (value: object): string => Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');
  const payload = { iat, exp: iat + 60, iss: 'datamind-host', aud: 'datamind-mcp', jti: randomUUID(), ...claims };
  const input = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64(payload)}`;
  return `${input}.${createHmac('sha256', secret).update(input, 'utf8').digest('base64url')}`;
}
const UNKNOWN_CUSTOMER = 'CUST-DOES-NOT-EXIST';

/** Valid arguments per tool; ids come from the server's own get_customer_metrics answer. */
function sampleArgs(tool: McpToolName, customerIds: readonly string[]): Record<string, unknown> | undefined {
  switch (tool) {
    case 'get_customer_metrics':
      return { limit: 5 };
    case 'search_activity_logs':
      return customerIds[0] ? { user_id: customerIds[0], limit: 10 } : undefined;
    case 'predict_churn':
      return customerIds.length ? { customer_ids: [...customerIds.slice(0, 3), UNKNOWN_CUSTOMER] } : undefined;
    case 'retrieve_domain_context':
      return { query: 'what does high churn risk mean', topic: 'churn' };
    case 'describe_data_source':
      return {};
    case 'analyze_metric':
      return { metric: 'customer_count', group_by: 'plan_tier' };
  }
}

export async function verifyMcpContract(options: VerifyOptions): Promise<ContractReport> {
  const { url, secret } = options;
  const timeoutMs = options.timeoutMs ?? 10_000;
  const checks: ContractCheck[] = [];
  const add = (id: string, status: CheckStatus, detail: string): void => {
    checks.push({ id, status, detail });
  };
  const finish = (): ContractReport => ({
    url,
    contractVersion: MCP_CONTRACT_VERSION,
    checks,
    passed: !checks.some((check) => check.status === 'fail'),
  });

  const tokens = new InternalTokenService(secret);
  const analyst = { sub: 'contract-verify-analyst', role: 'DATA_ANALYST' as Role };
  const viewer = { sub: 'contract-verify-viewer', role: 'VIEWER' as Role };
  let actAs = { sub: HOST_SERVICE_SUBJECT, role: HOST_SERVICE_ROLE };
  const tokenFetch = (input: string | URL, init?: RequestInit): Promise<Response> => {
    const headers = new Headers(init?.headers);
    headers.set('authorization', `Bearer ${tokens.generateInternalMcpToken(actAs.sub, actAs.role)}`);
    return fetch(input, { ...init, headers });
  };

  // ---- auth: the server must refuse requests without a valid Host token ----
  const initialize = JSON.stringify({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'datamind-contract-verify', version: MCP_CONTRACT_VERSION } },
  });
  const badTokens: readonly (readonly [string, string | undefined, string])[] = [
    ['auth.no_token', undefined, 'no Authorization header'],
    ['auth.wrong_secret', `Bearer ${new InternalTokenService('wrong-secret-'.padEnd(40, 'x')).generateInternalMcpToken(analyst.sub, analyst.role)}`, 'token signed with another key'],
    ['auth.expired', `Bearer ${new InternalTokenService(secret, () => Date.now() - 120_000).generateInternalMcpToken(analyst.sub, analyst.role)}`, 'token expired 60 s ago'],
    ['auth.malformed_dms', `Bearer ${signedWithClaims(secret, { sub: analyst.sub, role: analyst.role, dms: { id: 'NOT-A-UUID', cv: 1, mv: 1 } })}`, 'valid signature, malformed dms claim'],
    ['auth.dms_extra_key', `Bearer ${signedWithClaims(secret, { sub: analyst.sub, role: analyst.role, dms: { id: '3f2b8c1e-7a4d-4e9b-8c21-5d6e7f8a9b0c', cv: 1, mv: 1, url: 'x' } })}`, 'valid signature, dms with an extra key'],
  ];
  for (const [id, authorization, label] of badTokens) {
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(authorization ? { authorization } : {}) },
        body: initialize,
        signal: AbortSignal.timeout(timeoutMs),
      });
      await response.body?.cancel();
      const ok = response.status === 401 || response.status === 403;
      add(id, ok ? 'pass' : 'fail', ok ? `${label}: refused with ${response.status}` : `${label}: expected 401 or 403, got ${response.status}`);
    } catch (error) {
      add(id, 'fail', `${label}: request failed (${describe(error)})`);
    }
  }

  // ---- connect as the Host ----
  const client = new Client({ name: 'datamind-contract-verify', version: MCP_CONTRACT_VERSION }, { capabilities: {} });
  try {
    await client.connect(new StreamableHTTPClientTransport(new URL(url), { fetch: tokenFetch }), { timeout: timeoutMs });
    add('connect', 'pass', 'initialize over Streamable HTTP accepted the Host token');
  } catch (error) {
    add('connect', 'fail', `could not initialize over Streamable HTTP: ${describe(error)}`);
    return finish();
  }

  try {
    actAs = analyst;
    const listed = (await client.listTools(undefined, { timeout: timeoutMs })).tools;
    const byName = new Map(listed.map((tool) => [tool.name, tool]));
    const available = MCP_TOOLS.filter((tool) => byName.has(tool));
    for (const tool of MCP_TOOLS) {
      const advertised = byName.get(tool);
      if (!advertised) {
        add(`${tool}.advertised`, 'fail', 'not in tools/list: the Host hides this tool from the LLM');
        continue;
      }
      const problems = compareInputSchema(tool, advertised.inputSchema);
      add(`${tool}.input_schema`, problems.length ? 'fail' : 'pass', problems.length ? problems.join('; ') : 'matches the contract');
      if (advertised.annotations?.readOnlyHint !== true) add(`${tool}.read_only_hint`, 'warn', 'annotations.readOnlyHint should be true');
    }
    const extras = listed.map((tool) => tool.name).filter((name) => !(MCP_TOOLS as readonly string[]).includes(name));
    if (extras.length) add('tools.extra', 'warn', `not in the contract, ignored by the Host: ${extras.join(', ')}`);

    // ---- valid calls: results must match the contract exactly ----
    let customerIds: string[] = [];
    for (const tool of available) {
      const args = sampleArgs(tool, customerIds);
      if (!args) {
        add(`${tool}.valid_call`, 'warn', 'skipped: get_customer_metrics returned no customer id to use');
        continue;
      }
      try {
        const result = await rawCall(client, tool, args, timeoutMs);
        if (result.isError) {
          add(`${tool}.valid_call`, 'fail', `valid arguments were refused: ${firstText(result)?.slice(0, 200) ?? 'no message'}`);
          continue;
        }
        const { payload, structured } = payloadOf(result);
        const issues = toolResultIssues(tool, payload);
        add(
          `${tool}.valid_call`,
          issues.length ? 'fail' : 'pass',
          issues.length
            ? issues.slice(0, 8).map((issue) => `${issue.path}: ${issue.message}`).join('; ')
            : 'result matches the contract',
        );
        if (!structured) add(`${tool}.structured_content`, 'warn', 'result only in text content; also send structuredContent');
        if (tool === 'get_customer_metrics' && !issues.length) {
          customerIds = (payload as { customers: { customer_id: string }[] }).customers.map((customer) => customer.customer_id);
        }
        if (tool === 'predict_churn' && !issues.length) {
          const notFound = (payload as { not_found: string[] }).not_found;
          add('predict_churn.not_found', notFound.includes(UNKNOWN_CUSTOMER) ? 'pass' : 'fail', notFound.includes(UNKNOWN_CUSTOMER) ? 'unknown ids are reported in not_found' : `'${UNKNOWN_CUSTOMER}' missing from not_found`);
        }
      } catch (error) {
        add(`${tool}.valid_call`, 'fail', describe(error));
      }
    }

    // ---- out-of-contract arguments must be refused ----
    for (const tool of available) {
      for (const [label, args] of INVALID_ARGUMENTS[tool]) {
        const id = `${tool}.reject.${label}`;
        try {
          const result = await rawCall(client, tool, args, timeoutMs);
          if (!result.isError) {
            add(id, 'fail', 'accepted out-of-contract arguments');
            continue;
          }
          let shaped = false;
          try {
            const body = JSON.parse(firstText(result) ?? '') as { code?: unknown; message?: unknown };
            shaped = typeof body.code === 'string' && typeof body.message === 'string';
          } catch {
            shaped = false;
          }
          add(id, shaped ? 'pass' : 'warn', shaped ? 'refused with isError { code, message }' : 'refused, but the error text is not JSON { code, message }');
        } catch (error) {
          add(id, 'pass', `refused with a JSON-RPC error (${describe(error).slice(0, 80)})`);
        }
      }
    }

    // ---- analyze_metric refuses what the source cannot support with a result, not an estimate ----
    if (available.includes('analyze_metric')) {
      try {
        const args = { metric: 'revenue', date_range: { start: '2000-01-01', end: '2000-01-31' } };
        const result = await rawCall(client, 'analyze_metric', args, timeoutMs);
        const { payload } = payloadOf(result);
        const body = payload as { available?: unknown; unavailable_reason?: unknown; rows?: unknown[] } | undefined;
        const ok = !result.isError && toolResultIssues('analyze_metric', payload).length === 0 && body?.available === false && body.unavailable_reason === 'outside_history';
        add('analyze_metric.outside_history', ok ? 'pass' : 'fail', ok ? 'a range before the history is available=false, outside_history' : 'expected available=false with outside_history');
      } catch (error) {
        add('analyze_metric.outside_history', 'fail', describe(error));
      }
    }

    // ---- RBAC on the server side: a VIEWER token must not reach analyst tools ----
    actAs = viewer;
    for (const tool of ANALYST_ONLY.filter((name) => available.includes(name))) {
      const args = sampleArgs(tool, customerIds.length ? customerIds : ['CUST-0001']) ?? {};
      try {
        const result = await rawCall(client, tool, args, timeoutMs);
        add(`${tool}.rbac`, result.isError ? 'pass' : 'fail', result.isError ? 'VIEWER token refused' : 'a VIEWER token was allowed to call this tool');
      } catch {
        add(`${tool}.rbac`, 'pass', 'VIEWER token refused with a JSON-RPC error');
      }
    }
  } catch (error) {
    add('tools.list', 'fail', describe(error));
  } finally {
    await client.close().catch(() => undefined);
  }

  // ---- the Host's production client end to end ----
  const hostClient = new StreamableHttpMcpClient({
    url,
    issueToken: (subject, role) => tokens.generateInternalMcpToken(subject, role),
    timeoutMs,
    logger: SILENT,
    maxRetries: 0,
  });
  try {
    const context = { traceId: 'contract-verify', signal: AbortSignal.timeout(timeoutMs * 3), principal: { userId: analyst.sub, role: analyst.role } };
    const tools = await hostClient.discoverTools(context);
    const execution = await hostClient.executeTool('get_customer_metrics', { limit: 3 }, context);
    add('host_client', 'pass', `Host client discovered ${tools.length} tools and read ${execution.result.customers.length} customers`);
  } catch (error) {
    const code = (error as { code?: unknown }).code;
    const meta = (error as { meta?: unknown }).meta;
    add('host_client', 'fail', `${typeof code === 'string' ? code : 'error'}: ${meta ? JSON.stringify(meta).slice(0, 300) : describe(error)}`);
  } finally {
    await hostClient.close();
  }
  return finish();
}

/** Plain-text report: one line per check, then a summary. */
export function formatReport(report: ContractReport): string {
  const width = Math.max(...report.checks.map((check) => check.id.length), 10);
  const lines = [
    `DataMind MCP contract verification (contract v${report.contractVersion})`,
    `Server: ${report.url}`,
    '',
    ...report.checks.map((check) => `${check.status.toUpperCase().padEnd(4)}  ${check.id.padEnd(width)}  ${check.detail}`),
    '',
  ];
  const count = (status: CheckStatus): number => report.checks.filter((check) => check.status === status).length;
  lines.push(`Summary: ${count('pass')} passed, ${count('fail')} failed, ${count('warn')} warnings -> ${report.passed ? 'CONFORMS' : 'DOES NOT CONFORM'}`);
  return lines.join('\n');
}