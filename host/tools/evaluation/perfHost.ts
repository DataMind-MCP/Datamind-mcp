/**
 * P7-08: latency of the Host REST read endpoints through the real stack
 * (Host, Python, PostgreSQL, MongoDB). Read-only GET requests, 25 per endpoint
 * after one warm-up. Writes docs/evaluation/data/p7-08-host-latency.json.
 *
 *   npm run eval:perf
 */
import { join } from 'node:path';
import { DATA_EVAL_DIR, HOST_URL, http, login, writeJson } from './common.js';

const REPEATS = 25;

const ENDPOINTS: ReadonlyArray<readonly [string, string]> = [
  ['GET /customers?pageSize=20', '/customers?pageSize=20'],
  ['GET /customers?pageSize=100', '/customers?pageSize=100'],
  ['GET /customers?planTier=enterprise&pageSize=20', '/customers?planTier=enterprise&pageSize=20'],
  ['GET /customers/CUST-0001', '/customers/CUST-0001'],
  ['GET /customers/CUST-0001/activity', '/customers/CUST-0001/activity?limit=50'],
  ['GET /analytics/overview', '/analytics/overview'],
  ['GET /churn/overview', '/churn/overview'],
  ['GET /analytics/sessions', '/analytics/sessions?limit=20'],
  ['GET /analytics/capabilities', '/analytics/capabilities'],
];

const percentile = (sorted: readonly number[], p: number): number => sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))] ?? 0;

async function main(): Promise<void> {
  const session = await login('DATA_ANALYST');
  const rows: Array<Record<string, unknown>> = [];
  for (const [label, path] of ENDPOINTS) {
    await http('GET', `${HOST_URL}${path}`, { token: session.token });
    const samples: number[] = [];
    const statuses = new Set<number>();
    for (let i = 0; i < REPEATS; i += 1) {
      const started = Date.now();
      const result = await http('GET', `${HOST_URL}${path}`, { token: session.token });
      samples.push(Date.now() - started);
      statuses.add(result.status);
    }
    samples.sort((a, b) => a - b);
    rows.push({
      endpoint: label,
      statuses: [...statuses],
      n: samples.length,
      meanMs: Math.round(samples.reduce((a, b) => a + b, 0) / samples.length),
      p50Ms: percentile(samples, 50),
      p95Ms: percentile(samples, 95),
      maxMs: samples.at(-1),
    });
  }
  writeJson(join(DATA_EVAL_DIR, 'p7-08-host-latency.json'), { repeats: REPEATS, rows });
  for (const row of rows) console.log(`${String(row['endpoint'])}: p50 ${String(row['p50Ms'])} ms, p95 ${String(row['p95Ms'])} ms, statuses ${JSON.stringify(row['statuses'])}`);
}

main().catch((error: unknown) => {
  console.error(`perfHost failed: ${(error as Error).message}`);
  process.exit(1);
});
