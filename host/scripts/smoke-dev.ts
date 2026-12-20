/**
 * Dev smoke test against a RUNNING host (demo or live mode).
 *
 *   SMOKE_PASSWORD=<seed password> npm run smoke:dev
 *   SMOKE_EMAIL=viewer@datamind.com SMOKE_PASSWORD=... npm run smoke:dev -- --question "What does high churn risk mean?"
 *   npm run smoke:dev -- --samples ../docs/api/samples.json     # also save redacted real responses
 *
 * Base URL: SMOKE_BASE_URL, else http://localhost:<port from .env>/<API_PREFIX>.
 * Steps: liveness, readiness, login, /auth/me, capabilities, one streamed
 * question (SSE), session history. Prints PASS/FAIL per step; exit code 1 on
 * any FAIL. The password and tokens are never printed or saved.
 */
import { writeFileSync } from 'node:fs';
import dotenv from 'dotenv';
import { SSE_EVENT_SCHEMAS, type SseEventName } from '../src/domain/analytics/agentEvents.js';

dotenv.config({ quiet: true });

const option = (name: string): string | undefined => {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : undefined;
};

const BASE = (process.env['SMOKE_BASE_URL'] ?? `http://localhost:${process.env['PORT'] ?? '4000'}${process.env['API_PREFIX'] ?? '/api/v1'}`).replace(/\/+$/, '');
const EMAIL = process.env['SMOKE_EMAIL'] ?? 'analyst@datamind.com';
const PASSWORD = process.env['SMOKE_PASSWORD'];
const QUESTION = option('question') ?? 'Which enterprise customers are likely to churn?';
const SAMPLES = option('samples');

interface Step {
  readonly name: string;
  readonly ok: boolean;
  readonly detail: string;
}
const steps: Step[] = [];
const samples: Record<string, unknown> = {};
const record = (name: string, ok: boolean, detail: string): boolean => {
  steps.push({ name, ok, detail });
  process.stdout.write(`${ok ? 'PASS' : 'FAIL'}  ${name.padEnd(14)} ${detail}\n`);
  return ok;
};

/** Keys whose values are credentials (tokenType and accessTokenExpiresAt are not). */
const SECRET_KEYS = /^(accessToken|refreshToken|token|password|secret|cookie|authorization|apiKey)$/i;

/** Replace secrets, machine names and volatile ids so samples are safe to commit and stable to read. */
function redact(value: unknown): unknown {
  if (typeof value === 'string') {
    return value.replace(/eyJ[\w-]+\.[\w-]+\.[\w-]+/g, '<jwt>').replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '<uuid>');
  }
  if (Array.isArray(value)) return value.map(redact);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, child]) => [key, SECRET_KEYS.test(key) ? '<redacted>' : key === 'instanceId' ? '<instance-id>' : redact(child)]),
    );
  }
  return value;
}

async function call(path: string, init: RequestInit = {}): Promise<{ status: number; body: any; headers: Headers }> {
  const response = await fetch(`${BASE}${path}`, { ...init, signal: AbortSignal.timeout(30_000) });
  const text = await response.text();
  let body: unknown = text;
  try {
    body = JSON.parse(text);
  } catch {
    // not JSON (e.g. an SSE body); keep the text
  }
  return { status: response.status, body, headers: response.headers };
}

function parseFrames(text: string): { event: string; data: unknown }[] {
  return text
    .split('\n\n')
    .map((block) => block.split('\n').filter((line) => line && !line.startsWith(':')))
    .filter((lines) => lines.length > 0)
    .map((lines) => ({
      event: lines.find((line) => line.startsWith('event: '))?.slice(7) ?? 'message',
      data: JSON.parse(lines.filter((line) => line.startsWith('data: ')).map((line) => line.slice(6)).join('\n')),
    }));
}

async function main(): Promise<number> {
  process.stdout.write(`DataMind host smoke test against ${BASE} as ${EMAIL}\n\n`);
  if (!PASSWORD) {
    process.stderr.write('Set SMOKE_PASSWORD to the password of the seed account (see the output of npm run db:seed).\n');
    return 2;
  }

  const live = await call('/health/live');
  record('liveness', live.status === 200, `HTTP ${live.status}`);
  const ready = await call('/health/ready');
  const report = ready.status === 200 ? ready.body.data : ready.body.error?.details;
  const components = Object.entries(report?.components ?? {}).map(([name, c]: [string, any]) => `${name}=${c.status}`).join(', ');
  record('readiness', ready.status === 200, `HTTP ${ready.status}, mcpMode=${report?.info?.mcpMode ?? '?'}, ${components}`);
  samples['GET /health/ready'] = redact(ready.body);

  const login = await call('/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
  });
  const token: string | undefined = login.body?.data?.accessToken;
  const cookieSet = /dm_rt=/.test(login.headers.get('set-cookie') ?? '');
  if (!record('login', login.status === 200 && Boolean(token), `HTTP ${login.status}, access token ${token ? 'received' : 'missing'}, refresh cookie ${cookieSet ? 'set' : 'missing'}`)) {
    return 1;
  }
  samples['POST /auth/login'] = redact(login.body);
  const auth = { authorization: `Bearer ${token}` };

  const me = await call('/auth/me', { headers: auth });
  record('auth/me', me.status === 200, `HTTP ${me.status}, role=${me.body?.data?.user?.role ?? '?'}`);
  samples['GET /auth/me'] = redact(me.body);

  const caps = await call('/analytics/capabilities', { headers: auth });
  const c = caps.body?.data;
  record('capabilities', caps.status === 200, `HTTP ${caps.status}, mode=${c?.mode}, llmProvider=${c?.llmProvider}, tools=${(c?.allowedTools ?? []).join(',')}`);
  samples['GET /analytics/capabilities'] = redact(caps.body);

  const started = Date.now();
  const stream = await fetch(`${BASE}/analytics/query`, {
    method: 'POST',
    headers: { ...auth, 'content-type': 'application/json', accept: 'text/event-stream' },
    body: JSON.stringify({ prompt: QUESTION }),
    signal: AbortSignal.timeout(120_000),
  });
  const text = await stream.text();
  const frames = stream.headers.get('content-type')?.includes('text/event-stream') ? parseFrames(text) : [];
  const invalid = frames.filter((frame) => !SSE_EVENT_SCHEMAS[frame.event as SseEventName]?.safeParse(frame.data).success);
  const last = frames.at(-1);
  const result = last?.event === 'result' ? (last.data as any) : undefined;
  record(
    'stream',
    stream.status === 200 && Boolean(result) && invalid.length === 0,
    `HTTP ${stream.status}, ${frames.length} events (${frames.map((frame) => frame.event).join(' > ')}), ` +
      `${invalid.length} invalid, ${Date.now() - started} ms` +
      (result ? `, demoFallbackMode=${result.meta.demoFallbackMode}, trace=${result.executionTrace.map((s: any) => `${s.tool}:${s.status}`).join(',')}` : last?.event === 'error' ? `, error=${(last.data as any).error?.code}` : ''),
  );
  samples['POST /analytics/query (SSE frames)'] = redact(frames);

  const sessions = await call('/analytics/sessions?limit=5', { headers: auth });
  const newest = sessions.body?.data?.items?.[0];
  record('sessions', sessions.status === 200 && newest?.status === 'completed', `HTTP ${sessions.status}, newest session status=${newest?.status ?? 'none'}`);
  samples['GET /analytics/sessions?limit=5'] = redact(sessions.body);

  const failed = steps.filter((step) => !step.ok).length;
  process.stdout.write(`\n${steps.length - failed}/${steps.length} steps passed -> ${failed === 0 ? 'SMOKE OK' : 'SMOKE FAILED'}\n`);
  if (SAMPLES) {
    writeFileSync(SAMPLES, `${JSON.stringify({ capturedAt: new Date().toISOString(), base: BASE, question: QUESTION, samples }, null, 2)}\n`);
    process.stdout.write(`redacted samples written to ${SAMPLES}\n`);
  }
  return failed === 0 ? 0 : 1;
}

main().then(
  (code) => process.exit(code),
  (error: unknown) => {
    process.stderr.write(`smoke:dev could not reach the host: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(1);
  },
);