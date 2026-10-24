/**
 * Standalone verification of the route / error-envelope / outage fixes.
 *
 *   npm run verify:fixes
 *
 * Starts the REAL server (src/server.ts) on a free port with PostgreSQL, Redis
 * and the MCP server all unreachable, sends real HTTP requests, then runs the
 * token cleanup job against a real Prisma client pointed at a closed port.
 * Exit code 0 = all checks passed.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Writable } from 'node:stream';
import { CleanupExpiredTokensUseCase } from '../src/application/use-cases/cleanup-tokens.use-case.js';
import { closePostgres, createPostgresPool } from '../src/infrastructure/database/postgres.js';
import { isDatabaseUnavailableError } from '../src/infrastructure/database/dbErrors.js';
import { startRecurringJob } from '../src/infrastructure/jobs/recurringJob.js';
import { createLogger } from '../src/infrastructure/logging/logger.js';
import { JwtService } from '../src/infrastructure/security/jwt.service.js';
import { PrismaService } from '../src/repository/prisma.service.js';
import { PrismaTokenRepository } from '../src/repository/token.repository.js';

// ---- bookkeeping -------------------------------------------------------------

const unhandled: string[] = [];
process.on('unhandledRejection', (reason) => unhandled.push(`unhandledRejection: ${String(reason)}`));
process.on('uncaughtException', (error) => unhandled.push(`uncaughtException: ${error.message}`));

interface Check { label: string; ok: boolean; detail: string }
const sections: { name: string; checks: Check[] }[] = [];
let current: Check[] = [];
const check = (label: string, ok: boolean, detail: unknown = ''): void => {
  current.push({ label, ok, detail: typeof detail === 'string' ? detail : JSON.stringify(detail) });
};
async function section(name: string, fn: () => Promise<void>): Promise<void> {
  current = [];
  try {
    await fn();
  } catch (error) {
    const cause = error instanceof Error && error.cause instanceof Error ? ` (cause: ${error.cause.message})` : '';
    check('ran without throwing', false, `${error instanceof Error ? error.message : String(error)}${cause}`);
    if (serverLog) check('server log tail', false, serverLog.split('\n').slice(-6).join(' | ').slice(-900));
  }
  sections.push({ name, checks: current });
}

/**
 * HTTP call on a FRESH connection (no keep-alive). The default fetch() pool
 * reuses sockets, and reusing one the server has just closed after an error
 * response races into ECONNRESET, which would make this verifier flaky.
 */
interface HttpResult { status: number; headers: { get(name: string): string | null }; text(): Promise<string> }
function httpCall(url: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}): Promise<HttpResult> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(url, { method: init.method ?? 'GET', headers: init.headers ?? {}, agent: false }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve({
          status: res.statusCode ?? 0,
          headers: { get: (name) => { const v = res.headers[name.toLowerCase()]; return Array.isArray(v) ? (v[0] ?? null) : (v ?? null); } },
          text: async () => text,
        });
      });
      res.on('error', reject);
    });
    req.on('error', reject);
    req.setTimeout(20_000, () => req.destroy(new Error('request timed out')));
    if (init.body !== undefined) req.write(init.body);
    req.end();
  });
}
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const json = async (res: HttpResult): Promise<any> => {
  const text = await res.text();
  try { return JSON.parse(text); } catch { return { _raw: text }; }
};
const freePort = (): Promise<number> =>
  new Promise((resolve, reject) => {
    const srv = createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address() as { port: number };
      srv.close(() => resolve(port));
    });
  });

// ---- live server -------------------------------------------------------------

const HOST_ROOT = path.resolve(__dirname, '..');
const ACCESS_SECRET = 'verify-fixes-access-secret-0123456789abcdef';
const REFRESH_SECRET = 'verify-fixes-refresh-secret-abcdef0123456789';

let serverLog = '';
let expectedStop = false;
function startServer(port: number): ChildProcess {
  const child = spawn(
    process.execPath,
    [path.join(HOST_ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs'), path.join(HOST_ROOT, 'src', 'server.ts')],
    {
      cwd: mkdtempSync(path.join(tmpdir(), 'dm-fixes-')), // never loads the developer's host/.env
      env: {
        PATH: process.env['PATH'] ?? '',
        SystemRoot: process.env['SystemRoot'] ?? '',
        NODE_ENV: 'development',
        PORT: String(port),
        LOG_LEVEL: 'info',
        CORS_ORIGIN: 'http://localhost:5173',
        INSTANCE_ID: 'verify-fixes-1',
        DATABASE_URL: 'postgresql://user:pass@127.0.0.1:1/datamind',
        REDIS_URL: 'redis://127.0.0.1:1',
        JWT_ACCESS_SECRET: ACCESS_SECRET,
        JWT_REFRESH_SECRET: REFRESH_SECRET,
        FAST_MCP_SERVER_URL: 'http://127.0.0.1:1',
        LLM_API_KEY: 'sk-verify',
        RATE_LIMIT_AUTH_MAX: '50',
        TOKEN_CLEANUP_INTERVAL_MS: '0', // the cleanup job is verified separately below
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  child.stdout?.on('data', (c: Buffer) => (serverLog += c.toString()));
  child.stderr?.on('data', (c: Buffer) => (serverLog += c.toString()));
  child.on('exit', (code, signal) => {
    if (!expectedStop) serverLog += `\n[verifier] SERVER PROCESS EXITED UNEXPECTEDLY code=${code} signal=${signal}\n`;
  });
  return child;
}

async function waitForServer(base: string): Promise<void> {
  const deadline = Date.now() + 45_000;
  while (Date.now() < deadline) {
    try {
      if ((await httpCall(`${base}/health/live`)).status === 200) return;
    } catch { /* not up yet */ }
    await sleep(250);
  }
  throw new Error(`server did not start:\n${serverLog.slice(-2000)}`);
}

// ---- main -------------------------------------------------------------------

async function main(): Promise<void> {
  const port = await freePort();
  const base = `http://127.0.0.1:${port}/api/v1`;
  const server = startServer(port);
  const jwt = new JwtService({
    accessSecret: ACCESS_SECRET,
    refreshSecret: REFRESH_SECRET,
    accessExpiresIn: '15m',
    refreshExpiresIn: '7d',
    issuer: 'datamind-host',
    audience: 'datamind-api',
  });
  const bearer = (role: 'VIEWER' | 'DATA_ANALYST') =>
    `Bearer ${jwt.issueAccessToken({ userId: `${role.toLowerCase()}-1`, email: `${role.toLowerCase()}@datamind.com`, role }).token}`;
  const postJson = (url: string, body: unknown, headers: Record<string, string> = {}) =>
    httpCall(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });

  try {
    await waitForServer(base);

    await section('1. POST /api/v1/analytics/query is the primary route', async () => {
      const forbidden = await postJson(`${base}/analytics/query`, { prompt: 'who will churn?', tools: ['predict_churn'] }, { authorization: bearer('VIEWER') });
      const fb = await json(forbidden);
      check('VIEWER + predict_churn -> 403 FORBIDDEN_ROLE', forbidden.status === 403 && fb?.error?.code === 'FORBIDDEN_ROLE', `${forbidden.status} ${fb?.error?.code}`);

      const allowed = await postJson(`${base}/analytics/query`, { prompt: 'monthly spend by region' }, { authorization: bearer('DATA_ANALYST') });
      const ab = await json(allowed);
      check('ANALYST passes auth/RBAC/validation and reaches the use case (501: agent not wired yet)', allowed.status === 501 && ab?.error?.code === 'NOT_IMPLEMENTED', `${allowed.status} ${ab?.error?.code}`);

      const anon = await postJson(`${base}/analytics/query`, { prompt: 'x y' });
      check('no token -> 401', anon.status === 401, `got ${anon.status}`);

      const legacy = await postJson(`${base}/queries`, { prompt: 'x y' }, { authorization: bearer('DATA_ANALYST') });
      check('legacy /api/v1/queries is not mounted (404)', legacy.status === 404, `got ${legacy.status}`);
    });

    await section('2. Malformed JSON -> 400 MALFORMED_REQUEST', async () => {
      const res = await httpCall(`${base}/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-correlation-id': 'verify-fixes-trace-0001' },
        body: '{ invalid-json ',
      });
      const body = await json(res);
      check('HTTP 400', res.status === 400, `got ${res.status}`);
      check('error is exactly { code: MALFORMED_REQUEST, message: "Request body is not valid JSON" }',
        body?.error?.code === 'MALFORMED_REQUEST' && body?.error?.message === 'Request body is not valid JSON' && Object.keys(body.error).length === 2, body?.error);
      check('success=false, data=null', body?.success === false && body?.data === null);
      check('X-Correlation-ID echoed in header and meta.traceId',
        res.headers.get('x-correlation-id') === 'verify-fixes-trace-0001' && body?.meta?.traceId === 'verify-fixes-trace-0001');
      check('meta has instanceId + ISO timestamp', body?.meta?.instanceId === 'verify-fixes-1' && !Number.isNaN(Date.parse(body?.meta?.timestamp)), body?.meta);
      check('parser text not leaked', !/invalid-json|Unexpected token/i.test(JSON.stringify(body)));
    });

    await section('3. Offline DB -> 503 DATABASE_UNAVAILABLE + Retry-After: 5', async () => {
      const login = await postJson(`${base}/auth/login`, { email: 'admin@datamind.com', password: 'Password123!' });
      const lb = await json(login);
      check('login: HTTP 503 (not 500)', login.status === 503, login.status === 503 ? 'got 503' : `got ${login.status} body=${JSON.stringify(lb?.error)}`);
      check('login: code DATABASE_UNAVAILABLE', lb?.error?.code === 'DATABASE_UNAVAILABLE', lb?.error?.code);
      check('login: Retry-After: 5', login.headers.get('retry-after') === '5', `got ${login.headers.get('retry-after')}`);
      check('login: full envelope with traceId/instanceId/timestamp',
        lb?.success === false && lb?.data === null && typeof lb?.meta?.traceId === 'string' && lb?.meta?.instanceId === 'verify-fixes-1' && !Number.isNaN(Date.parse(lb?.meta?.timestamp)));
      check('login: no driver/host details leaked', !/127\.0\.0\.1|P1001|ECONNREFUSED/.test(JSON.stringify(lb)));

      const me = await httpCall(`${base}/auth/me`, { headers: { authorization: bearer('DATA_ANALYST') } });
      const mb = await json(me);
      check('authenticated DB read (/auth/me): 503 + DATABASE_UNAVAILABLE + Retry-After: 5',
        me.status === 503 && mb?.error?.code === 'DATABASE_UNAVAILABLE' && me.headers.get('retry-after') === '5', `${me.status} ${mb?.error?.code}`);
    });
  } finally {
    expectedStop = true;
    server.kill();
    await sleep(500);
  }

  await section('4. Cleanup job with the DB offline', async () => {
    const lines: Record<string, unknown>[] = [];
    const destination = new Writable({
      write(chunk: Buffer, _enc, done) {
        for (const line of chunk.toString().split('\n').filter(Boolean)) lines.push(JSON.parse(line));
        done();
      },
    });
    const logger = createLogger({ level: 'info', service: 'verify', instanceId: 'v', nodeEnv: 'test', destination });
    const pool = createPostgresPool({ url: 'postgresql://user:pass@127.0.0.1:1/datamind', logger, applicationName: 'verify' });
    const prisma = PrismaService.create(pool);
    const cleanup = new CleanupExpiredTokensUseCase({
      tokens: new PrismaTokenRepository(prisma.client),
      logger,
      retentionDays: 30,
      isDatabaseUnavailable: isDatabaseUnavailableError,
    });
    const before = unhandled.length;
    try {
      const once = await cleanup.execute();
      check('execute() resolves { deleted: 0, skipped: true } instead of throwing', once.deleted === 0 && once.skipped === true, once);

      const job = startRecurringJob({ name: 'refresh-token-cleanup', intervalMs: 300, initialDelayMs: 0, jitter: 0, logger, run: () => cleanup.execute() });
      await sleep(1_800);
      await job.stop();

      const skipped = lines.filter((l) => l['msg'] === 'Token cleanup skipped: database connection unavailable');
      check('logs warn "Token cleanup skipped: database connection unavailable" on every run', skipped.length >= 3 && skipped.every((l) => l['level'] === 'warn'), `${skipped.length} warnings`);
      check('no "recurring job failed" and no error-level lines', !lines.some((l) => l['msg'] === 'recurring job failed' || l['level'] === 'error'));
      check('no unhandled rejections / uncaught exceptions', unhandled.length === before, unhandled.slice(before));
    } finally {
      await prisma.disconnect().catch(() => undefined);
      await closePostgres(pool).catch(() => undefined);
    }
  });

  // ---- report ------------------------------------------------------------
  console.log('\n=============== verify-fixes ===============\n');
  let allOk = true;
  for (const s of sections) {
    const ok = s.checks.length > 0 && s.checks.every((c) => c.ok);
    allOk &&= ok;
    console.log(`[${ok ? 'PASS' : 'FAIL'}] ${s.name}`);
    for (const c of s.checks) console.log(`      ${c.ok ? 'ok  ' : 'FAIL'} ${c.label}${c.detail ? `  -> ${c.detail}` : ''}`);
  }
  if (!allOk && process.env['VERIFY_DEBUG']) console.log(`\n--- server log ---\n${serverLog}`);
  const fatalLines = serverLog.split('\n').filter((l) => /uncaught exception|unhandled promise rejection|SERVER PROCESS EXITED/.test(l));
  console.log(`\nServer fatal/unhandled log lines: ${fatalLines.length}`);
  console.log(`Verifier unhandled rejections/exceptions: ${unhandled.length}`);
  allOk &&= fatalLines.length === 0 && unhandled.length === 0;
  console.log(`\nOVERALL: ${allOk ? 'PASS' : 'FAIL'}`);
  process.exit(allOk ? 0 : 1);
}

main().catch((error: unknown) => {
  console.error('verifier crashed:', error);
  process.exit(2);
});
