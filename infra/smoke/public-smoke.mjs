#!/usr/bin/env node
// DataMind demo smoke test against a running deployment. Plain Node 20+ (fetch), no packages.
//
//   $env:SMOKE_BASE_URL = 'https://<public-ip>'     # or http://127.0.0.1:4199 for a local Host
//   $env:SMOKE_ANALYST_PASSWORD = '<from show-demo-credentials.sh>'
//   $env:SMOKE_ADMIN_PASSWORD   = '<optional>'
//   node infra/smoke/public-smoke.mjs
//
// Passwords come only from the environment and are never printed. Each check prints PASS/FAIL
// and a short, PII-free detail. Exit code 0 only when every check passed. It asks the AI analyst
// a few questions (local-rule unless an ADMIN activated a hosted provider) and makes one churn
// prediction; it changes no data apart from the session history those questions create.

const BASE = (process.env.SMOKE_BASE_URL ?? '').replace(/\/+$/, '');
const API = `${BASE}/api/v1`;
const ANALYST = { email: process.env.SMOKE_ANALYST_EMAIL ?? 'analyst@datamind.com', password: process.env.SMOKE_ANALYST_PASSWORD ?? '' };
const ADMIN = { email: process.env.SMOKE_ADMIN_EMAIL ?? 'admin@datamind.com', password: process.env.SMOKE_ADMIN_PASSWORD ?? '' };
const PUBLIC = BASE.startsWith('https://');
if (!BASE || !ANALYST.password) {
  console.error('set SMOKE_BASE_URL and SMOKE_ANALYST_PASSWORD');
  process.exit(2);
}

const results = [];
const secrets = [ANALYST.password, ADMIN.password].filter((s) => s.length >= 8);
const clean = (text) => secrets.reduce((t, s) => t.split(s).join('***'), String(text)).slice(0, 160);
async function check(name, fn) {
  try {
    const detail = await fn();
    results.push(true);
    console.log(`PASS  ${name}${detail ? `  (${clean(detail)})` : ''}`);
  } catch (error) {
    results.push(false);
    console.log(`FAIL  ${name}  (${clean(error instanceof Error ? error.message : error)})`);
  }
}
const must = (cond, message) => {
  if (!cond) throw new Error(message);
};
async function call(path, { token, method = 'GET', body, accept = 'application/json', base = API } = {}) {
  const headers = { accept };
  if (token) headers.authorization = `Bearer ${token}`;
  if (body !== undefined) headers['content-type'] = 'application/json';
  const res = await fetch(`${base}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'manual' });
  const type = res.headers.get('content-type') ?? '';
  const text = await res.text();
  let json;
  if (type.includes('json')) {
    try {
      json = JSON.parse(text);
    } catch {
      json = undefined;
    }
  }
  return { status: res.status, headers: res.headers, text, json };
}
async function login(account) {
  const res = await call('/auth/login', { method: 'POST', body: account });
  must(res.status === 200, `login ${res.status} ${res.json?.error?.code ?? ''}`);
  return { token: res.json.data.accessToken, cookie: res.headers.get('set-cookie') ?? '' };
}

// ---------------------------------------------------------------- transport and front end
if (PUBLIC) {
  await check('HTTP redirects to HTTPS', async () => {
    const res = await fetch(BASE.replace('https://', 'http://') + '/', { redirect: 'manual' });
    must(res.status === 301 && (res.headers.get('location') ?? '').startsWith('https://'), `status ${res.status}`);
    return res.headers.get('location');
  });
  await check('HTTPS certificate is trusted by Node (no override)', async () => {
    const res = await fetch(`${BASE}/`);
    return `status ${res.status}`;
  });
  await check('ACME challenge path is served on port 80 (404 for an unknown token, not a redirect)', async () => {
    const res = await fetch(BASE.replace('https://', 'http://') + '/.well-known/acme-challenge/smoke-test-unknown', { redirect: 'manual' });
    must(res.status === 404, `status ${res.status}`);
  });
  await check('app shell has CSP and HSTS headers', async () => {
    const res = await fetch(`${BASE}/`);
    must((res.headers.get('content-security-policy') ?? '').includes("default-src 'none'"), 'no CSP');
    must(res.headers.get('strict-transport-security'), 'no HSTS');
  });
  await check('client route refresh (/customers) returns the app shell', async () => {
    const res = await fetch(`${BASE}/customers`);
    const html = await res.text();
    must(res.status === 200 && html.includes('<div id="root"'), `status ${res.status}`);
  });
  await check('/mcp and /internal are not reachable from the internet', async () => {
    for (const path of ['/mcp', '/internal/v1/overview']) {
      const res = await fetch(`${BASE}${path}`);
      must((res.headers.get('content-type') ?? '').includes('text/html'), `${path} answered ${res.status} ${res.headers.get('content-type')}`);
    }
  });
}

// ---------------------------------------------------------------- health and authentication
await check('Host liveness', async () => {
  const res = await call('/health/live');
  must(res.status === 200, `status ${res.status}`);
});
await check('Host readiness (database and Python MCP)', async () => {
  const res = await call('/health/ready');
  must(res.status === 200, `status ${res.status} ${res.text.slice(0, 80)}`);
});
await check('anonymous access to data is refused (401)', async () => {
  for (const path of ['/customers', '/analytics/overview', '/churn/overview', '/analytics/sessions']) {
    const res = await call(path);
    must(res.status === 401, `${path} -> ${res.status}`);
  }
});
await check('wrong password is refused', async () => {
  const res = await call('/auth/login', { method: 'POST', body: { email: ANALYST.email, password: 'not-the-password-123' } });
  must(res.status === 401, `status ${res.status}`);
});

let analyst;
await check('supervisor (ANALYST) login', async () => {
  analyst = await login(ANALYST);
  if (PUBLIC) {
    const cookie = analyst.cookie.toLowerCase();
    must(cookie.includes('httponly') && cookie.includes('secure'), 'refresh cookie is not HttpOnly and Secure');
  }
  return 'token issued';
});
if (!analyst) {
  console.log('stopping: no session');
  process.exit(1);
}
const t = analyst.token;
await check('auth/me reports DATA_ANALYST', async () => {
  const res = await call('/auth/me', { token: t });
  must(res.json?.data?.user?.role === 'DATA_ANALYST', `role ${res.json?.data?.user?.role}`);
});
await check('ANALYST cannot use admin endpoints (403)', async () => {
  for (const path of ['/admin/users', '/admin/ai-providers']) {
    const res = await call(path, { token: t });
    must(res.status === 403, `${path} -> ${res.status}`);
  }
});

// ---------------------------------------------------------------- data (PostgreSQL, MongoDB, model)
await check('dashboard overview (PostgreSQL + MongoDB), live not demo', async () => {
  const res = await call('/analytics/overview', { token: t });
  must(res.status === 200, `status ${res.status}`);
  must(res.json?.data?.dataMode === 'live', `dataMode ${res.json?.data?.dataMode}`);
  return `dataMode live, as-of ${res.json.data.asOfDate}`;
});
let customerId;
await check('customer list (PostgreSQL), e-mails masked', async () => {
  const res = await call('/customers?pageSize=5', { token: t });
  must(res.status === 200, `status ${res.status}`);
  const items = res.json?.data?.items ?? [];
  must(items.length > 0, 'no customers');
  customerId = items[0].customerId ?? items[0].id;
  must(!/[A-Za-z0-9._%+-]{2,}@[A-Za-z0-9.-]+\.[a-z]{2,}/.test(JSON.stringify(items).replace(/[A-Za-z0-9._%+-]\*\*\*@/g, '')), 'raw e-mail in response');
  return `total ${res.json?.data?.total ?? res.json?.data?.pagination?.total ?? '?'}`;
});
await check('customer activity (MongoDB)', async () => {
  const res = await call(`/customers/${customerId}/activity?limit=10`, { token: t });
  must(res.status === 200, `status ${res.status}`);
  return `${(res.json?.data?.items ?? res.json?.data?.events ?? []).length} events`;
});
await check('churn model metrics name the deployed model', async () => {
  const res = await call('/churn/model-metrics', { token: t });
  must(res.status === 200, `status ${res.status}`);
  const text = JSON.stringify(res.json);
  must(text.includes('churn-rf-ds-6f4f387c9517-v1'), 'model version not reported');
  return 'churn-rf-ds-6f4f387c9517-v1';
});
await check('churn prediction for one customer (model, not rule)', async () => {
  const res = await call('/churn/predict', { token: t, method: 'POST', body: { customerIds: ['CUST-0001'] } });
  must(res.status === 200, `status ${res.status} ${res.json?.error?.code ?? ''}`);
  const data = res.json?.data ?? {};
  must(data.modelVersion === 'churn-rf-ds-6f4f387c9517-v1', `modelVersion ${data.modelVersion}`);
  const p = data.predictions?.[0];
  must(p && typeof p.churnProbability === 'number', 'no probability (rule fallback?)');
  return `model ${data.modelVersion}, risk ${p.churnRisk}`;
});

// ---------------------------------------------------------------- AI analytics over SSE
async function ask(prompt) {
  const res = await fetch(`${API}/analytics/query`, {
    method: 'POST',
    headers: { authorization: `Bearer ${t}`, 'content-type': 'application/json', accept: 'text/event-stream' },
    body: JSON.stringify({ prompt }),
  });
  must(res.status === 200, `status ${res.status}`);
  must((res.headers.get('content-type') ?? '').includes('text/event-stream'), 'not an event stream');
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  const started = Date.now();
  let first = 0;
  let buffer = '';
  const events = [];
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    if (!first) first = Date.now() - started;
    buffer += decoder.decode(value, { stream: true });
    let index;
    while ((index = buffer.indexOf('\n\n')) >= 0) {
      const block = buffer.slice(0, index);
      buffer = buffer.slice(index + 2);
      const name = /^event: (.+)$/m.exec(block)?.[1];
      const data = /^data: (.+)$/m.exec(block)?.[1];
      if (name) events.push({ name, data: data ? JSON.parse(data) : undefined });
    }
  }
  const tools = events.filter((e) => e.name === 'tool').map((e) => `${e.data.tool}:${e.data.status}`);
  const result = events.find((e) => e.name === 'result');
  const error = events.find((e) => e.name === 'error');
  must(!error, `error event ${error?.data?.error?.code}`);
  must(result, 'no result event');
  return { tools, first, total: Date.now() - started, frames: events.length, provider: result.data?.meta?.llmProvider };
}
for (const [label, prompt, expected] of [
  ['greeting', 'Hello', []],
  ['customer question', 'Show our five largest enterprise customers by monthly spend', ['get_customer_metrics']],
  ['activity question (MongoDB)', 'Show recent activity for CUST-0001', ['search_activity_logs']],
  ['multi-tool question', 'Show recent activity for our at-risk enterprise customers', ['get_customer_metrics', 'search_activity_logs']],
  ['churn question (model)', 'Predict churn for CUST-0001', ['predict_churn']],
]) {
  await check(`AI analytics over SSE: ${label}`, async () => {
    const r = await ask(prompt);
    for (const tool of expected) must(r.tools.some((x) => x === `${tool}:success`), `missing ${tool}; got ${r.tools.join(',') || 'none'}`);
    return `${r.frames} frames, first byte ${r.first} ms, total ${r.total} ms, tools ${r.tools.join(',') || 'none'}, provider ${r.provider}`;
  });
}
await check('query history lists the questions', async () => {
  const res = await call('/analytics/sessions?limit=10', { token: t });
  must(res.status === 200 && (res.json?.data?.items ?? []).length >= 5, `status ${res.status}`);
  return `${res.json.data.items.length} sessions`;
});

// ---------------------------------------------------------------- admin (optional)
if (ADMIN.password) {
  await check('admin login and admin endpoint', async () => {
    const admin = await login(ADMIN);
    const me = await call('/auth/me', { token: admin.token });
    must(me.json?.data?.user?.role === 'ADMIN', `role ${me.json?.data?.user?.role}`);
    const users = await call('/admin/users', { token: admin.token });
    must(users.status === 200, `admin/users ${users.status}`);
    return 'ADMIN';
  });
}

const failed = results.filter((ok) => !ok).length;
console.log(`\n${results.length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
