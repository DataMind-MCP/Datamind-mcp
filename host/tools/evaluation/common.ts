/**
 * Shared helpers for the Phase 7 live evaluation tools (P7-02, P7-03, P7-04, P7-05/06, P7-08).
 *
 * Rules these tools follow:
 *  - Secrets (seed passwords, JWT and service secrets) are read into memory only, from the
 *    git-ignored devtools secrets and `host/.env`, and are never printed or written to a report.
 *  - Reports contain statuses, error codes, counts and timings, not response bodies with data.
 *  - Nothing here mutates business data; mutations are only attempted by roles that must be refused.
 */
import { createHmac, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

export const HOST_DIR = resolve(__dirname, '..', '..');
export const REPO_DIR = resolve(HOST_DIR, '..');
export const DOCS_EVAL_DIR = join(REPO_DIR, 'docs', 'evaluation');
export const DATA_EVAL_DIR = join(DOCS_EVAL_DIR, 'data');

export const HOST_URL = (process.env['EVAL_HOST_URL'] ?? 'http://localhost:4000/api/v1').replace(/\/+$/, '');
export const PYTHON_URL = (process.env['EVAL_PYTHON_URL'] ?? 'http://127.0.0.1:8000').replace(/\/+$/, '');

export type RoleName = 'ADMIN' | 'DATA_ANALYST' | 'VIEWER';
export const ROLES: readonly RoleName[] = ['ADMIN', 'DATA_ANALYST', 'VIEWER'];
const SEED_KEY: Record<RoleName, string> = { ADMIN: 'SEED_ADMIN_PASSWORD', DATA_ANALYST: 'SEED_ANALYST_PASSWORD', VIEWER: 'SEED_VIEWER_PASSWORD' };
const SEED_EMAIL: Record<RoleName, string> = { ADMIN: 'admin@datamind.com', DATA_ANALYST: 'analyst@datamind.com', VIEWER: 'viewer@datamind.com' };

export function parseEnvFile(path: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!existsSync(path)) return out;
  for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
    if (!line.includes('=') || line.trimStart().startsWith('#')) continue;
    const index = line.indexOf('=');
    out[line.slice(0, index).trim()] = line.slice(index + 1).trim().replace(/^["']|["']$/g, '');
  }
  return out;
}

function devtoolsDir(): string {
  return process.env['DM_DEVTOOLS'] ?? process.env['DATAMIND_DEVTOOLS'] ?? join(dirname(REPO_DIR), '.devtools');
}

export function seedPassword(role: RoleName): string {
  const value = parseEnvFile(join(devtoolsDir(), 'secrets', 'host-seed.env'))[SEED_KEY[role]];
  if (!value) throw new Error(`no seed password for ${role} (devtools secrets)`);
  return value;
}

/** Secret from host/.env, read in memory (never printed). */
export function hostEnv(key: string): string {
  const value = parseEnvFile(join(HOST_DIR, '.env'))[key];
  if (!value) throw new Error(`host/.env has no ${key}`);
  return value;
}

export interface HttpResult {
  readonly status: number;
  readonly contentType: string;
  readonly body: unknown;
  readonly setCookie: string[];
  readonly ms: number;
}

export async function http(
  method: string,
  url: string,
  options: { readonly token?: string; readonly json?: unknown; readonly cookie?: string; readonly headers?: Record<string, string>; readonly accept?: string } = {},
): Promise<HttpResult> {
  const headers: Record<string, string> = { ...(options.headers ?? {}) };
  if (options.token !== undefined) headers['authorization'] = `Bearer ${options.token}`;
  if (options.cookie !== undefined) headers['cookie'] = options.cookie;
  if (options.json !== undefined) headers['content-type'] = 'application/json';
  if (options.accept) headers['accept'] = options.accept;
  const started = Date.now();
  const response = await fetch(url, { method, headers, ...(options.json !== undefined ? { body: JSON.stringify(options.json) } : {}) });
  const text = await response.text();
  const contentType = response.headers.get('content-type') ?? '';
  let body: unknown = text;
  if (contentType.includes('json')) {
    try {
      body = JSON.parse(text);
    } catch {
      body = text;
    }
  }
  const setCookie = typeof response.headers.getSetCookie === 'function' ? response.headers.getSetCookie() : [];
  return { status: response.status, contentType, body, setCookie, ms: Date.now() - started };
}

/** `error.code` of a Host or Python error body, or '' when there is none. */
export function errorCode(result: HttpResult): string {
  const body = result.body as { error?: { code?: string } | null; code?: string } | string | null;
  if (body && typeof body === 'object') return body.error?.code ?? body.code ?? '';
  return '';
}

export interface Session {
  readonly role: RoleName;
  readonly email: string;
  readonly token: string;
  readonly cookie: string;
  readonly setCookie: string[];
  readonly userId: string;
}

export async function login(role: RoleName): Promise<Session> {
  const result = await http('POST', `${HOST_URL}/auth/login`, { json: { email: SEED_EMAIL[role], password: seedPassword(role) } });
  const data = (result.body as { data?: { accessToken?: string; user?: { id?: string } } }).data;
  if (result.status !== 200 || !data?.accessToken) throw new Error(`login failed for ${role}: HTTP ${result.status} ${errorCode(result)}`);
  const cookie = result.setCookie.map((c) => c.split(';')[0]).join('; ');
  return { role, email: SEED_EMAIL[role], token: data.accessToken, cookie, setCookie: result.setCookie, userId: data.user?.id ?? '' };
}

const b64 = (value: object): string => Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');

export function signJwt(secret: string, payload: Record<string, unknown>, header: Record<string, unknown> = { alg: 'HS256', typ: 'JWT' }): string {
  const input = `${b64(header)}.${b64(payload)}`;
  return `${input}.${createHmac('sha256', secret).update(input, 'utf8').digest('base64url')}`;
}

export function decodePayload(token: string): Record<string, unknown> {
  return JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8')) as Record<string, unknown>;
}

/** A Host-to-Python service token as the Host signs it, with arbitrary claim overrides. */
export function serviceToken(secret: string, claims: Record<string, unknown> = {}, role = 'ADMIN'): string {
  const iat = Math.floor(Date.now() / 1000);
  return signJwt(secret, { sub: 'evaluation-user', role, iat, exp: iat + 60, iss: 'datamind-host', aud: 'datamind-mcp', jti: randomUUID(), ...claims });
}

export interface Row {
  readonly group: string;
  readonly role: string;
  readonly operation: string;
  readonly expected: string;
  readonly actual: string;
  readonly ok: boolean;
  readonly note?: string;
}

export class Recorder {
  readonly rows: Row[] = [];
  add(group: string, role: string, operation: string, expected: string, actual: string, note?: string): void {
    this.rows.push({ group, role, operation, expected, actual, ok: expected === actual, ...(note ? { note } : {}) });
  }
  get failed(): Row[] {
    return this.rows.filter((r) => !r.ok);
  }
}

export function writeText(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text.replace(/\r\n/g, '\n'), 'utf8');
}

export function writeJson(path: string, value: unknown): void {
  writeText(path, `${JSON.stringify(value, null, 2)}\n`);
}

export const mdCell = (text: string): string => text.replace(/\|/g, '/').replace(/\s+/g, ' ').trim();

export function markdownTable(rows: readonly Row[]): string {
  const lines = ['| Group | Role | Operation | Expected | Actual | Result |', '|---|---|---|---|---|---|'];
  for (const r of rows) lines.push(`| ${mdCell(r.group)} | ${mdCell(r.role)} | ${mdCell(r.operation)} | ${mdCell(r.expected)} | ${mdCell(r.actual)} | ${r.ok ? 'PASS' : 'FAIL'}${r.note ? ` (${mdCell(r.note)})` : ''} |`);
  return lines.join('\n');
}

export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
