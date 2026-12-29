/**
 * P7-02: cross-system authentication and RBAC matrix, run against the LIVE stack
 * (Host REST -> Python internal REST and FastMCP). Writes
 *   docs/evaluation/p7-02-auth-rbac-matrix.md and docs/evaluation/data/p7-02-auth-rbac-matrix.json
 *
 *   npm run eval:rbac            (from host/, with the stack running: scripts\dev\start.ps1 -AcceptanceLimits)
 *
 * Every row is Role x Operation x Expected x Actual. State-changing routes are only sent by roles that must
 * be refused, and always against a random UUID, so a hole in authorisation could not touch real data.
 * Secrets are read in memory to forge deliberately invalid tokens and are never printed or written.
 */
import { randomUUID } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { CallToolResultSchema } from '@modelcontextprotocol/sdk/types.js';
import { allowedToolsFor, MCP_TOOLS } from '../../src/domain/policies/rbac.policy';
import {
  DATA_EVAL_DIR,
  DOCS_EVAL_DIR,
  HOST_URL,
  PYTHON_URL,
  ROLES,
  Recorder,
  decodePayload,
  errorCode,
  hostEnv,
  http,
  login,
  markdownTable,
  serviceToken,
  signJwt,
  sleep,
  writeJson,
  writeText,
  type HttpResult,
  type RoleName,
  type Session,
} from './common';

const rec = new Recorder();
const status = (r: HttpResult): string => String(r.status);
const cls = (r: HttpResult): string => `${Math.floor(r.status / 100)}xx`;
const GHOST = randomUUID();

async function main(): Promise<void> {
  const started = new Date();
  const sessions = {} as Record<RoleName, Session>;
  for (const role of ROLES) sessions[role] = await login(role);
  const accessSecret = hostEnv('JWT_ACCESS_SECRET');
  const serviceSecret = hostEnv('INTERNAL_SERVICE_SECRET');

  // ---------------------------------------------------------------- A. Host authentication
  for (const role of ROLES) rec.add('A. Host authentication', role, 'POST /auth/login valid credentials', '200', '200', 'session established');
  const bad = await http('POST', `${HOST_URL}/auth/login`, { json: { email: 'viewer@datamind.com', password: `wrong-${randomUUID()}` } });
  const unknown = await http('POST', `${HOST_URL}/auth/login`, { json: { email: `nobody-${randomUUID().slice(0, 8)}@datamind.com`, password: `wrong-${randomUUID()}` } });
  rec.add('A. Host authentication', '-', 'login with a wrong password', '401', status(bad));
  rec.add('A. Host authentication', '-', 'login with an unknown e-mail returns the same status and code (no account enumeration)', `401 ${errorCode(bad)}`, `${status(unknown)} ${errorCode(unknown)}`);

  const me = (token?: string) => http('GET', `${HOST_URL}/auth/me`, token === undefined ? {} : { token });
  const real = decodePayload(sessions.VIEWER.token);
  const now = Math.floor(Date.now() / 1000);
  const forged: Array<[string, string]> = [
    ['no Authorization header', ''],
    ['malformed token (not a JWT)', 'not-a-jwt'],
    ['three garbage segments', 'aaa.bbb.ccc'],
    ['valid claims, signature from another secret', signJwt(randomUUID() + randomUUID(), { ...real, iat: now, exp: now + 600 })],
    ['alg none (unsigned)', `${Buffer.from('{"alg":"none","typ":"JWT"}').toString('base64url')}.${Buffer.from(JSON.stringify({ ...real, role: 'ADMIN', exp: now + 600 })).toString('base64url')}.`],
    ['expired access token (signed with the real secret)', signJwt(accessSecret, { ...real, iat: now - 1200, exp: now - 600 })],
    ['wrong issuer (signed with the real secret)', signJwt(accessSecret, { ...real, iss: 'someone-else', iat: now, exp: now + 600 })],
    ['wrong audience (signed with the real secret)', signJwt(accessSecret, { ...real, aud: 'datamind-mcp', iat: now, exp: now + 600 })],
    ['refresh-type token presented as an access token', signJwt(accessSecret, { ...real, type: 'refresh', iat: now, exp: now + 600 })],
    ['internal service token (Host to Python) presented to the Host', serviceToken(serviceSecret, {}, 'ADMIN')],
  ];
  for (const [label, token] of forged) {
    const result = await me(token === '' ? undefined : token);
    rec.add('A. Host authentication', '-', `GET /auth/me with ${label}`, '401', status(result));
  }
  for (const role of ROLES) {
    const result = await me(sessions[role].token);
    const actual = `${result.status} ${(result.body as { data?: { user?: { role?: string } } }).data?.user?.role ?? ''}`;
    rec.add('A. Host authentication', role, 'GET /auth/me with a valid access token returns the account role', `200 ${role}`, actual);
  }

  // ---------------------------------------------------------------- B. Cookies, refresh rotation, logout
  const flags = sessions.VIEWER.setCookie.join(' | ');
  const cookieChecks: Array<[string, boolean]> = [
    ['refresh cookie is HttpOnly', /httponly/i.test(flags)],
    ['refresh cookie path is /api/v1/auth', /path=\/api\/v1\/auth/i.test(flags)],
    ['refresh cookie sets SameSite', /samesite=(lax|strict)/i.test(flags)],
    ['access token is never set as a cookie', !sessions.VIEWER.setCookie.some((c) => c.includes(sessions.VIEWER.token))],
  ];
  for (const [label, ok] of cookieChecks) rec.add('B. Cookies and refresh', '-', label, 'true', String(ok));
  const secureNote = /secure/i.test(flags) ? 'Secure flag present' : 'Secure flag absent (development over http; production sets it)';
  rec.add('B. Cookies and refresh', '-', 'cookie flags recorded', 'recorded', 'recorded', secureNote);

  const fresh = await login('VIEWER');
  const refresh1 = await http('POST', `${HOST_URL}/auth/refresh`, { cookie: fresh.cookie });
  const rotated = refresh1.setCookie.map((c) => c.split(';')[0]).join('; ');
  rec.add('B. Cookies and refresh', 'VIEWER', 'POST /auth/refresh rotates the token', '200 rotated', `${refresh1.status} ${rotated && rotated !== fresh.cookie ? 'rotated' : 'same'}`);
  // Design (refresh-token.use-case.ts): a replay within 5 s of the rotation is the browser's concurrent refresh and gets an
  // access token only (no second refresh cookie); a replay after the grace window is a reuse attack and revokes the family.
  const graceReplay = await http('POST', `${HOST_URL}/auth/refresh`, { cookie: fresh.cookie });
  rec.add('B. Cookies and refresh', 'VIEWER', 'replay inside the 5 s grace window: access token only, no second refresh cookie', '200 no new cookie', `${graceReplay.status} ${graceReplay.setCookie.length === 0 ? 'no new cookie' : 'NEW COOKIE'}`);
  await sleep(5500);
  const replay = await http('POST', `${HOST_URL}/auth/refresh`, { cookie: fresh.cookie });
  rec.add('B. Cookies and refresh', 'VIEWER', 'replay after the grace window is detected as token reuse', '401 TOKEN_REUSE_DETECTED', `${replay.status} ${errorCode(replay)}`);
  const afterReuse = await http('POST', `${HOST_URL}/auth/refresh`, { cookie: rotated });
  rec.add('B. Cookies and refresh', 'VIEWER', 'after reuse detection the whole token family is revoked (the legitimate newest cookie too)', '401', status(afterReuse));
  const garbage = await http('POST', `${HOST_URL}/auth/refresh`, { cookie: `dm_rt=${randomUUID()}.${randomUUID()}` });
  rec.add('B. Cookies and refresh', '-', 'refresh with a garbage cookie', '401', status(garbage));
  const noCookie = await http('POST', `${HOST_URL}/auth/refresh`, {});
  rec.add('B. Cookies and refresh', '-', 'refresh with no cookie', '401', status(noCookie));

  const toLogout = await login('VIEWER');
  const out = await http('POST', `${HOST_URL}/auth/logout`, { cookie: toLogout.cookie });
  const afterLogout = await http('POST', `${HOST_URL}/auth/refresh`, { cookie: toLogout.cookie });
  rec.add('B. Cookies and refresh', 'VIEWER', 'logout revokes the refresh token', '200 then 401', `${out.status} then ${afterLogout.status}`);

  const racing = await login('VIEWER');
  const [r1, r2] = await Promise.all([
    http('POST', `${HOST_URL}/auth/refresh`, { cookie: racing.cookie }),
    http('POST', `${HOST_URL}/auth/refresh`, { cookie: racing.cookie }),
  ]);
  const newCookies = [r1, r2].filter((r) => r.setCookie.length > 0).length;
  rec.add('B. Cookies and refresh', 'VIEWER', 'two simultaneous refreshes with one cookie: never two new refresh cookies', 'at most 1 new cookie', newCookies <= 1 ? 'at most 1 new cookie' : `${newCookies} new cookies`, `statuses ${r1.status}/${r2.status}; the loser is served from the grace window (access token only); the browser client sends one refresh per tab (single-flight, client/e2e/auth.spec.ts)`);
  rec.add('B. Cookies and refresh', '-', 'expired refresh token is refused', 'covered by unit tests', 'covered by unit tests', 'host/tests/auth.usecases.test.ts (fake clock; the opaque token expiry lives in the database)');

  // ---------------------------------------------------------------- C. Host REST role matrix
  const listing = await http('GET', `${HOST_URL}/customers?pageSize=5`, { token: sessions.ADMIN.token });
  const customerId = /CUST-\d{4,}/.exec(JSON.stringify(listing.body))?.[0] ?? 'CUST-0001';
  const ext = await http('GET', `${HOST_URL}/admin/data-sources`, { token: sessions.ADMIN.token });
  const externalId = (ext.body as { data?: { sources?: Array<{ id: string; engine: string; status: string }> } }).data?.sources?.find((s) => s.status === 'active')?.id ?? GHOST;
  type Op = { op: string; method: string; path: string; json?: unknown; expect: Record<RoleName, string>; adminSkip?: boolean };
  const ALL = (s: string): Record<RoleName, string> => ({ ADMIN: s, DATA_ANALYST: s, VIEWER: s });
  const ADM = (adminStatus = '200'): Record<RoleName, string> => ({ ADMIN: adminStatus, DATA_ANALYST: '403', VIEWER: '403' });
  const ANA: Record<RoleName, string> = { ADMIN: '200', DATA_ANALYST: '200', VIEWER: '403' };
  const ops: Op[] = [
    { op: 'GET /analytics/overview', method: 'GET', path: '/analytics/overview', expect: ALL('200') },
    { op: 'GET /customers', method: 'GET', path: '/customers?pageSize=5', expect: ALL('200') },
    { op: 'GET /customers/{id}', method: 'GET', path: `/customers/${customerId}`, expect: ALL('200') },
    { op: 'GET /customers/{id}/activity', method: 'GET', path: `/customers/${customerId}/activity`, expect: ANA },
    { op: 'POST /churn/predict', method: 'POST', path: '/churn/predict', json: { customerIds: [customerId] }, expect: ANA },
    { op: 'GET /churn/overview', method: 'GET', path: '/churn/overview', expect: ALL('200') },
    { op: 'GET /churn/model-metrics', method: 'GET', path: '/churn/model-metrics', expect: ALL('200') },
    { op: 'GET /system/status', method: 'GET', path: '/system/status', expect: ADM() },
    { op: 'GET /analytics/capabilities', method: 'GET', path: '/analytics/capabilities', expect: ALL('200') },
    { op: 'GET /analytics/data-sources', method: 'GET', path: '/analytics/data-sources', expect: ALL('200') },
    { op: 'GET /analytics/sessions', method: 'GET', path: '/analytics/sessions', expect: ALL('200') },
    { op: 'GET /admin/users', method: 'GET', path: '/admin/users', expect: ADM() },
    { op: 'POST /admin/users', method: 'POST', path: '/admin/users', json: { email: `x-${GHOST.slice(0, 8)}@example.invalid`, password: 'Aa1!aaaaaaaa', role: 'ADMIN' }, expect: ADM(), adminSkip: true },
    { op: 'POST /admin/users/{id}/role', method: 'POST', path: `/admin/users/${GHOST}/role`, json: { role: 'ADMIN' }, expect: ADM(), adminSkip: true },
    { op: 'POST /admin/users/{id}/deactivate', method: 'POST', path: `/admin/users/${GHOST}/deactivate`, expect: ADM(), adminSkip: true },
    { op: 'POST /admin/users/{id}/reactivate', method: 'POST', path: `/admin/users/${GHOST}/reactivate`, expect: ADM(), adminSkip: true },
    { op: 'GET /admin/ai-providers', method: 'GET', path: '/admin/ai-providers', expect: ADM() },
    { op: 'POST /admin/ai-providers/test', method: 'POST', path: '/admin/ai-providers/test', json: { provider: 'groq', apiKey: 'x' }, expect: ADM(), adminSkip: true },
    { op: 'POST /admin/ai-providers/configs', method: 'POST', path: '/admin/ai-providers/configs', json: { provider: 'groq', modelId: 'x', apiKey: 'x' }, expect: ADM(), adminSkip: true },
    { op: 'PATCH /admin/ai-providers/configs/{id}', method: 'PATCH', path: `/admin/ai-providers/configs/${GHOST}`, json: { modelId: 'x' }, expect: ADM(), adminSkip: true },
    { op: 'DELETE /admin/ai-providers/configs/{id}', method: 'DELETE', path: `/admin/ai-providers/configs/${GHOST}`, expect: ADM(), adminSkip: true },
    { op: 'POST /admin/ai-providers/configs/{id}/activate', method: 'POST', path: `/admin/ai-providers/configs/${GHOST}/activate`, expect: ADM(), adminSkip: true },
    { op: 'POST /admin/ai-providers/configs/{id}/inference-test', method: 'POST', path: `/admin/ai-providers/configs/${GHOST}/inference-test`, json: { confirmUsage: true }, expect: ADM(), adminSkip: true },
    { op: 'GET /admin/data-sources', method: 'GET', path: '/admin/data-sources', expect: ADM() },
    { op: 'GET /admin/data-sources/{id}', method: 'GET', path: `/admin/data-sources/${externalId}`, expect: ADM() },
    { op: 'POST /admin/data-sources', method: 'POST', path: '/admin/data-sources', json: { name: 'x', settings: {}, password: 'x' }, expect: ADM(), adminSkip: true },
    { op: 'DELETE /admin/data-sources/{id}', method: 'DELETE', path: `/admin/data-sources/${GHOST}`, expect: ADM(), adminSkip: true },
    { op: 'PUT /admin/data-sources/{id}/grants', method: 'PUT', path: `/admin/data-sources/${GHOST}/grants`, json: { roles: ['VIEWER'], userIds: [] }, expect: ADM(), adminSkip: true },
    { op: 'PUT /admin/data-sources/{id}/ai-processing', method: 'PUT', path: `/admin/data-sources/${GHOST}/ai-processing`, json: { allow: true }, expect: ADM(), adminSkip: true },
    { op: 'POST /admin/data-sources/{id}/discover', method: 'POST', path: `/admin/data-sources/${GHOST}/discover`, expect: ADM(), adminSkip: true },
    { op: 'POST /admin/data-sources/{id}/preview', method: 'POST', path: `/admin/data-sources/${GHOST}/preview`, json: { discoveryId: GHOST, relation: { schema: null, name: 'x' }, limit: 1 }, expect: ADM(), adminSkip: true },
    { op: 'POST /admin/data-sources/{id}/activate', method: 'POST', path: `/admin/data-sources/${GHOST}/activate`, json: { connectionVersion: 1, mappingVersion: 1 }, expect: ADM(), adminSkip: true },
  ];
  for (const o of ops) {
    for (const role of ROLES) {
      if (o.adminSkip && role === 'ADMIN') {
        rec.add('C. Host REST', role, o.op, 'not executed (state-changing)', 'not executed (state-changing)', 'allowed role; covered by host jest tests, never run against live data here');
        continue;
      }
      const result = await http(o.method, `${HOST_URL}${o.path}`, { token: sessions[role].token, ...(o.json !== undefined ? { json: o.json } : {}) });
      rec.add('C. Host REST', role, o.op, o.expect[role], status(result), role === 'ADMIN' || o.expect[role] === '200' ? undefined : errorCode(result));
    }
  }
  // Role elevation attempts by request parameters.
  for (const [label, init] of [
    ['X-User-Role: ADMIN header', { headers: { 'x-user-role': 'ADMIN', 'x-role': 'ADMIN' } }],
    ['?role=ADMIN query', { query: '?role=ADMIN&userId=admin' }],
  ] as const) {
    const url = `${HOST_URL}/admin/users${'query' in init ? init.query : ''}`;
    const result = await http('GET', url, { token: sessions.VIEWER.token, ...('headers' in init ? { headers: init.headers } : {}) });
    rec.add('C. Host REST', 'VIEWER', `GET /admin/users with ${label}`, '403', status(result));
  }
  const viewerCustomers = await http('GET', `${HOST_URL}/customers?pageSize=5`, { token: sessions.VIEWER.token });
  const analystCustomers = await http('GET', `${HOST_URL}/customers?pageSize=5`, { token: sessions.DATA_ANALYST.token });
  const probIn = (r: HttpResult): boolean => /"churnProbability":\s*0\.\d+/.test(JSON.stringify(r.body));
  rec.add('C. Host REST', 'VIEWER', 'customer list never carries a churn probability (field rule)', 'no probability', probIn(viewerCustomers) ? 'probability present' : 'no probability');
  rec.add('C. Host REST', 'DATA_ANALYST', 'customer list may carry model probabilities (positive control)', 'probability present', probIn(analystCustomers) ? 'probability present' : 'no probability', 'a rule-based customer row has none by design; presence of at least one model row is the control');
  const sortBlocked = await http('GET', `${HOST_URL}/customers?sort=churnProbability`, { token: sessions.VIEWER.token });
  rec.add('C. Host REST', 'VIEWER', 'GET /customers?sort=churnProbability', '4xx', cls(sortBlocked));
  const viewerChurn = await http('GET', `${HOST_URL}/churn/overview`, { token: sessions.VIEWER.token });
  const topAtRisk = (viewerChurn.body as { data?: { topAtRisk?: unknown } }).data?.topAtRisk;
  rec.add('C. Host REST', 'VIEWER', 'GET /churn/overview hides the ranked list', 'topAtRisk null', topAtRisk === null ? 'topAtRisk null' : 'topAtRisk present');

  // ---------------------------------------------------------------- D. Analytics query authorisation (before any model call)
  const query = (role: RoleName, json: unknown) => http('POST', `${HOST_URL}/analytics/query`, { token: sessions[role].token, json, accept: 'application/json' });
  const q1 = await query('VIEWER', { prompt: 'Which customers are likely to churn?', tools: ['predict_churn'] });
  rec.add('D. Analytics query', 'VIEWER', 'POST /analytics/query requesting predict_churn', '403 FORBIDDEN_ROLE', `${q1.status} ${errorCode(q1)}`);
  const q2 = await query('VIEWER', { prompt: 'Show activity for a customer', tools: ['search_activity_logs'] });
  rec.add('D. Analytics query', 'VIEWER', 'POST /analytics/query requesting search_activity_logs', '403 FORBIDDEN_ROLE', `${q2.status} ${errorCode(q2)}`);
  const q3 = await query('VIEWER', { prompt: 'How many customers do we have?', dataSourceId: externalId });
  rec.add('D. Analytics query', 'VIEWER', 'POST /analytics/query selecting an external source the role is not granted', '403 FORBIDDEN_SOURCE', `${q3.status} ${errorCode(q3)}`);
  const q4 = await query('DATA_ANALYST', { prompt: 'How many customers do we have?', dataSourceId: GHOST });
  rec.add('D. Analytics query', 'DATA_ANALYST', 'POST /analytics/query selecting a source id that does not exist', '403 FORBIDDEN_SOURCE', `${q4.status} ${errorCode(q4)}`);
  for (const [label, extra] of [
    ['role in the body', { role: 'ADMIN' }],
    ['userId in the body', { userId: sessions.ADMIN.userId || GHOST }],
    ['a source binding (dms) in the body', { dms: { id: GHOST, cv: 1, mv: 1 } }],
    ['allowedTools in the body', { allowedTools: ['predict_churn'] }],
  ] as const) {
    const q = await query('DATA_ANALYST', { prompt: 'How many customers do we have?', ...extra });
    rec.add('D. Analytics query', 'DATA_ANALYST', `POST /analytics/query with ${label}`, '400 SYNTACTIC_VALIDATION_FAILED', `${q.status} ${errorCode(q)}`);
  }
  for (const role of ROLES) {
    const caps = await http('GET', `${HOST_URL}/analytics/capabilities`, { token: sessions[role].token });
    const tools = ((caps.body as { data?: { allowedTools?: string[] } }).data?.allowedTools ?? []).sort();
    const want = [...allowedToolsFor(role)].sort();
    rec.add('D. Analytics query', role, 'GET /analytics/capabilities lists exactly the tools the Host policy allows', want.join(','), tools.join(','));
    const sources = await http('GET', `${HOST_URL}/analytics/data-sources`, { token: sessions[role].token });
    const arr = (sources.body as { data?: { items?: Array<{ kind?: string }> } }).data?.items ?? [];
    const externals = arr.filter((s) => s.kind === 'external').length;
    rec.add('D. Analytics query', role, 'GET /analytics/data-sources: external sources visible only when granted', role === 'VIEWER' ? '0 external' : '>0 external', externals === 0 ? '0 external' : '>0 external');
  }

  // ---------------------------------------------------------------- E. Sessions and traces: owner only
  const owned = await http('GET', `${HOST_URL}/analytics/sessions?limit=1`, { token: sessions.DATA_ANALYST.token });
  const sessionId = /"id":\s*"([0-9a-f-]{36})"/.exec(JSON.stringify(owned.body))?.[1];
  if (sessionId) {
    for (const [role, path] of [
      ['DATA_ANALYST', `/analytics/sessions/${sessionId}`],
      ['DATA_ANALYST', `/analytics/sessions/${sessionId}/trace`],
      ['ADMIN', `/analytics/sessions/${sessionId}`],
      ['ADMIN', `/analytics/sessions/${sessionId}/trace`],
      ['VIEWER', `/analytics/sessions/${sessionId}`],
      ['VIEWER', `/analytics/sessions/${sessionId}/trace`],
    ] as const) {
      const result = await http('GET', `${HOST_URL}${path}`, { token: sessions[role].token });
      rec.add('E. Sessions and traces', role, `GET ${path.replace(sessionId, '{analyst session}')}`, role === 'DATA_ANALYST' ? '200' : '404', status(result), role === 'DATA_ANALYST' ? 'owner' : 'not the owner (also ADMIN)');
    }
  } else rec.add('E. Sessions and traces', 'DATA_ANALYST', 'an analyst session exists to test ownership', 'session found', 'no session found');

  // ---------------------------------------------------------------- F. Python boundary (direct, no Host)
  const py = (path: string, token?: string) => http('GET', `${PYTHON_URL}${path}`, token === undefined ? {} : { token });
  const pnow = Math.floor(Date.now() / 1000);
  rec.add('F. Python internal REST', '-', 'GET /health is public', '200', status(await py('/health')));
  rec.add('F. Python internal REST', '-', 'GET /health/ready is public', '200', status(await py('/health/ready')));
  const pyAuth: Array<[string, string | undefined]> = [
    ['no token', undefined],
    ['garbage token', 'not-a-jwt'],
    ['signed with another secret', serviceToken(randomUUID() + randomUUID())],
    ['expired', serviceToken(serviceSecret, { iat: pnow - 600, exp: pnow - 300 })],
    ['wrong issuer', serviceToken(serviceSecret, { iss: 'datamind-api' })],
    ['wrong audience', serviceToken(serviceSecret, { aud: 'datamind-api' })],
    ['a Host user access token (wrong audience, other secret)', sessions.ADMIN.token],
    ['alg none', `${Buffer.from('{"alg":"none","typ":"JWT"}').toString('base64url')}.${Buffer.from(JSON.stringify({ sub: 'x', role: 'ADMIN', iss: 'datamind-host', aud: 'datamind-mcp', jti: randomUUID(), iat: pnow, exp: pnow + 60 })).toString('base64url')}.`],
    ['malformed dms claim', serviceToken(serviceSecret, { dms: { id: 'NOT-A-UUID', cv: 1, mv: 1 } })],
    ['dms claim with an extra key', serviceToken(serviceSecret, { dms: { id: GHOST, cv: 1, mv: 1, x: 1 } })],
  ];
  for (const [label, token] of pyAuth) rec.add('F. Python internal REST', '-', `GET /internal/v1/overview with ${label}`, '401', status(await py('/internal/v1/overview', token)));
  const reused = serviceToken(serviceSecret, {}, 'VIEWER');
  const first = await py('/internal/v1/overview', reused);
  const second = await py('/internal/v1/overview', reused);
  rec.add('F. Python internal REST', 'VIEWER', 'same service token (same jti) used twice: first accepted, replay refused', '200 then 401', `${first.status} then ${second.status}`);
  const bound = await py('/internal/v1/overview', serviceToken(serviceSecret, { dms: { id: GHOST, cv: 1, mv: 1 } }));
  rec.add('F. Python internal REST', 'ADMIN', 'a source-bound token on a plain internal route never reads internal data', '503', status(bound), errorCode(bound));
  const pyMatrix: Array<[string, string, Record<RoleName, string>]> = [
    ['GET /internal/v1/overview', '/internal/v1/overview', ALL('200')],
    ['GET /internal/v1/customers', '/internal/v1/customers', ALL('200')],
    ['GET /internal/v1/customers/{id}/activity', `/internal/v1/customers/${customerId}/activity`, ANA],
    ['GET /internal/v1/churn/overview', '/internal/v1/churn/overview', ALL('200')],
    ['GET /internal/v1/models/churn/metrics', '/internal/v1/models/churn/metrics', ALL('200')],
    ['GET /internal/v1/status', '/internal/v1/status', ADM()],
    ['GET /internal/v1/sources/health', '/internal/v1/sources/health', ADM()],
  ];
  for (const [op, path, expect] of pyMatrix) {
    for (const role of ROLES) rec.add('F. Python internal REST', role, op, expect[role], status(await py(path, serviceToken(serviceSecret, {}, role))));
  }
  for (const role of ROLES) {
    const result = await http('POST', `${PYTHON_URL}/internal/v1/churn/predict`, { token: serviceToken(serviceSecret, {}, role), json: { customerIds: [customerId] } });
    rec.add('F. Python internal REST', role, 'POST /internal/v1/churn/predict', ANA[role], status(result));
    const seal = await http('POST', `${PYTHON_URL}/internal/v1/sources/discover`, { token: serviceToken(serviceSecret, {}, role), json: {} });
    rec.add('F. Python internal REST', role, 'POST /internal/v1/sources/discover (ADMIN only; empty body)', role === 'ADMIN' ? '4xx' : '403', role === 'ADMIN' ? cls(seal) : status(seal), role === 'ADMIN' ? 'authorised, then rejected for the empty body' : undefined);
  }
  const mcp401 = await http('POST', `${PYTHON_URL}/mcp`, { json: {}, headers: { accept: 'application/json, text/event-stream' } });
  rec.add('F. Python internal REST', '-', 'POST /mcp with no token', '401', status(mcp401));

  // ---------------------------------------------------------------- G. MCP tools and resources per role (Python boundary)
  let actAs: RoleName = 'ADMIN';
  let dms: Record<string, unknown> | undefined;
  const tokenFetch: typeof fetch = (input, init) => {
    const headers = new Headers(init?.headers);
    headers.set('authorization', `Bearer ${serviceToken(serviceSecret, dms ? { dms } : {}, actAs)}`);
    return fetch(input, { ...init, headers });
  };
  const client = new Client({ name: 'p7-02-rbac', version: '1.0.0' }, { capabilities: {} });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${PYTHON_URL}/mcp`), { fetch: tokenFetch }), { timeout: 15000 });
  const call = async (name: string, args: Record<string, unknown>): Promise<{ isError: boolean; code: string; structured?: unknown }> => {
    const result = (await client.request({ method: 'tools/call', params: { name, arguments: args } }, CallToolResultSchema, { timeout: 30000 })) as {
      isError?: boolean;
      content?: Array<{ text?: string }>;
      structuredContent?: unknown;
    };
    let code = '';
    if (result.isError) {
      try {
        code = (JSON.parse(result.content?.[0]?.text ?? '{}') as { code?: string }).code ?? '';
      } catch {
        code = 'UNPARSEABLE';
      }
    }
    return { isError: Boolean(result.isError), code, structured: result.structuredContent };
  };
  const ids: string[] = [];
  actAs = 'ADMIN';
  const seed = await call('get_customer_metrics', { limit: 3 });
  for (const c of ((seed.structured as { customers?: Array<{ customer_id?: string }> })?.customers ?? [])) if (c.customer_id) ids.push(c.customer_id);
  const sample: Record<string, Record<string, unknown>> = {
    get_customer_metrics: { limit: 3 },
    search_activity_logs: { user_id: ids[0] ?? customerId, limit: 5 },
    predict_churn: { customer_ids: ids.length ? ids.slice(0, 2) : [customerId] },
    retrieve_domain_context: { query: 'what does high churn risk mean', topic: 'churn' },
    describe_data_source: {},
    analyze_metric: { metric: 'customer_count', group_by: 'plan_tier' },
  };
  for (const role of ROLES) {
    actAs = role;
    const listed = (await client.listTools(undefined, { timeout: 15000 })).tools.map((t) => t.name).sort();
    // Python advertises every contract tool to any authenticated Host identity and enforces the role at call time
    // (rows below); the Host filters the list the model sees by role (group D). Both layers agree on every call.
    rec.add('G. MCP tools', role, 'tools/list advertises the contract tools (role enforced at call time, list filtered by the Host)', [...MCP_TOOLS].sort().join(','), listed.join(','));
    for (const tool of MCP_TOOLS) {
      const allowed = (allowedToolsFor(role) as readonly string[]).includes(tool);
      const result = await call(tool, sample[tool] ?? {});
      rec.add('G. MCP tools', role, `tools/call ${tool}`, allowed ? 'success' : 'FORBIDDEN_ROLE', result.isError ? result.code : 'success');
    }
    for (const uri of ['datamind://schema/postgresql', 'datamind://schema/mongodb', 'datamind://models/churn/metadata']) {
      let outcome = 'success';
      try {
        await client.readResource({ uri }, { timeout: 15000 });
      } catch (error) {
        outcome = `error ${(error as Error).message.slice(0, 40)}`;
      }
      rec.add('G. MCP resources', role, `resources/read ${uri}`, 'success', outcome);
    }
  }
  actAs = 'VIEWER';
  const injected = await call('get_customer_metrics', { limit: 3, role: 'ADMIN' });
  rec.add('G. MCP tools', 'VIEWER', 'get_customer_metrics with a role argument (identity cannot be set by arguments)', 'INVALID_TOOL_ARGUMENTS', injected.isError ? injected.code : 'success');
  const impersonate = await call('get_customer_metrics', { limit: 3, user_id: sessions.ADMIN.userId || GHOST });
  rec.add('G. MCP tools', 'VIEWER', 'get_customer_metrics with a user_id argument', 'INVALID_TOOL_ARGUMENTS', impersonate.isError ? impersonate.code : 'success');
  actAs = 'ADMIN';
  dms = { id: GHOST, cv: 1, mv: 1 };
  const unloaded = await call('get_customer_metrics', { limit: 3 });
  rec.add('G. MCP tools', 'ADMIN', 'a token bound to an unloaded source never falls back to internal data', 'error (no customers)', unloaded.isError ? 'error (no customers)' : 'success', unloaded.isError ? unloaded.code : 'data returned');
  dms = undefined;
  await client.close();

  // ---------------------------------------------------------------- Output
  const failed = rec.failed;
  const groups = [...new Set(rec.rows.map((r) => r.group))];
  const md: string[] = [
    '# P7-02: cross-system authentication and RBAC matrix',
    '',
    `Generated by \`npm run eval:rbac\` (\`host/tools/evaluation/rbacMatrix.ts\`) on ${started.toISOString()} against the live local stack: Host \`${new URL(HOST_URL).host}\`, Python \`${new URL(PYTHON_URL).host}\`, contract REST 1.2.0 / MCP 1.3.0.`,
    '',
    `**Result: ${rec.rows.length - failed.length} of ${rec.rows.length} checks as expected, ${failed.length} unexpected.**`,
    '',
    'Method: three seeded accounts (ADMIN, DATA_ANALYST, VIEWER) log in through the Host. Every row is one operation by one role at one trust boundary: the Host REST API, the Python internal REST API with a Host-signed service token, or the Python FastMCP server (tools, resources). Invalid tokens are forged in memory with the real secrets, never printed. State-changing routes are sent only by roles that must be refused, and only against a random UUID. The frontend route matrix is the live browser spec `client/e2e/rbac.spec.ts` (section H below).',
    '',
  ];
  for (const g of groups) {
    md.push(`## ${g}`, '', markdownTable(rec.rows.filter((r) => r.group === g)), '');
  }
  md.push(
    '## H. Frontend routes (browser, live Host)',
    '',
    'Run: `npx playwright test e2e/rbac.spec.ts` in `client/` with `E2E_LIVE_HOST=1` (3 tests, one per role). Each test signs in through the real login form, then checks:',
    '',
    '| Role | Sidebar entries | Direct URL of every route | Settings sections | Token storage |',
    '|---|---|---|---|---|',
    '| ADMIN | Overview, AI Analytics, Customer Analytics, Churn Prediction, Execution Traces, Query History, Data Sources, Settings | all 8 routes render their screen | User administration and AI providers visible | access token not in localStorage, sessionStorage or cookies; `dm_rt` not readable by script |',
    '| DATA_ANALYST | the same without Data Sources | 7 routes render; `/data-sources` shows "Not available for your role" | admin sections absent | same |',
    '| VIEWER | the same without Data Sources | 7 routes render; `/data-sources` shows "Not available for your role" | admin sections absent | same |',
    '',
    'Each test also asserts: no request leaves the page origin, no essential `/api` request fails (the first session-restore `401` on `/auth/refresh` without a cookie is expected), and no other console error.',
    '',
  );
  writeText(`${DOCS_EVAL_DIR}/p7-02-auth-rbac-matrix.md`, md.join('\n'));
  writeJson(`${DATA_EVAL_DIR}/p7-02-auth-rbac-matrix.json`, { generated: started.toISOString(), total: rec.rows.length, unexpected: failed.length, rows: rec.rows });
  for (const r of failed) console.log(`UNEXPECTED  ${r.group} | ${r.role} | ${r.operation} | expected ${r.expected} | actual ${r.actual}`);
  console.log(`P7-02 matrix: ${rec.rows.length - failed.length}/${rec.rows.length} as expected, ${failed.length} unexpected`);
  process.exit(failed.length === 0 ? 0 : 1);
}

main().catch((error: unknown) => {
  console.error(`rbacMatrix failed: ${(error as Error).message}`);
  process.exit(2);
});
