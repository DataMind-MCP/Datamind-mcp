/**
 * Process-level tests: boot the real server.ts in a child process.
 * cwd is a temp dir so the developer's host/.env is never loaded.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { BASE_ENV } from './helpers.js';

const HOST_ROOT = path.resolve(__dirname, '..');
const TSX_CLI = path.join(HOST_ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');
const SERVER = path.join(HOST_ROOT, 'src', 'server.ts');

interface Run {
  readonly child: ChildProcess;
  readonly output: () => string;
  readonly exited: Promise<number | null>;
}

function start(env: Record<string, string>): Run {
  const child = spawn(process.execPath, [TSX_CLI, SERVER], {
    cwd: mkdtempSync(path.join(tmpdir(), 'dm-host-')),
    env: { PATH: process.env['PATH'] ?? '', SystemRoot: process.env['SystemRoot'] ?? '', ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let out = '';
  child.stdout?.on('data', (chunk: Buffer) => (out += chunk.toString()));
  child.stderr?.on('data', (chunk: Buffer) => (out += chunk.toString()));
  const exited = new Promise<number | null>((resolve) => child.on('exit', (code) => resolve(code)));
  return { child, output: () => out, exited };
}

async function waitFor(predicate: () => boolean, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error('timed out waiting for condition');
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

jest.setTimeout(60_000);

describe('process lifecycle', () => {
  it('fails fast with exit code 1 and a readable report when config is invalid', async () => {
    const { JWT_ACCESS_SECRET: _secret, ...env } = BASE_ENV;
    const run = start({ ...env, MCP_SERVER_URL: 'not-a-url' });
    // POSIX exits with 1. On Windows the child can instead end with 0x80000003 (STATUS_BREAKPOINT).
    expect([1, 2147483651]).toContain(await run.exited);
    expect(run.output()).toContain('Invalid environment configuration');
    expect(run.output()).toContain('JWT_ACCESS_SECRET');
    expect(run.output()).toContain('MCP_SERVER_URL');
  });

  // Windows cannot deliver catchable POSIX signals to a child process, so the
  // drain path is verified on Linux/macOS (CI runs on ubuntu-latest).
  const posixOnly = process.platform === 'win32' ? it.skip : it;

  posixOnly('boots degraded without Redis/Postgres, then drains and exits 0 on SIGTERM', async () => {
    const port = String(40_000 + Math.floor(Math.random() * 10_000));
    const run = start({
      ...BASE_ENV,
      NODE_ENV: 'development',
      LOG_LEVEL: 'info',
      PORT: port,
      // Unreachable dependencies: the process must still start (and report not-ready).
      DATABASE_URL: 'postgresql://user:pass@127.0.0.1:1/datamind',
      REDIS_URL: 'redis://127.0.0.1:1',
      MCP_SERVER_URL: 'http://127.0.0.1:1',
    });
    await waitFor(() => run.output().includes('datamind host listening'), 30_000);

    const live = await fetch(`http://127.0.0.1:${port}/api/v1/health/live`);
    expect(live.status).toBe(200);
    expect(live.headers.get('x-instance-id')).toBe('test-instance-1');
    const ready = await fetch(`http://127.0.0.1:${port}/api/v1/health/ready`);
    expect(ready.status).toBe(503);

    run.child.kill('SIGTERM');
    expect(await run.exited).toBe(0);
    expect(run.output()).toContain('shutdown started');
    expect(run.output()).toContain('shutdown complete');
  });
});
