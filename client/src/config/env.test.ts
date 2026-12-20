import { describe, expect, it } from 'vitest';
import { ConfigError, parseEnv } from './env';

const base = { MODE: 'production', DEV: false, PROD: true } as const;

function problemsOf(raw: Record<string, unknown>): readonly string[] {
  try {
    parseEnv(raw);
  } catch (error) {
    if (error instanceof ConfigError) return error.problems;
    throw error;
  }
  throw new Error('expected parseEnv to fail');
}

describe('parseEnv', () => {
  it('defaults the API base to the same-origin path /api/v1', () => {
    expect(parseEnv(base)).toEqual({
      apiBaseUrl: '/api/v1',
      mode: 'production',
      isDev: false,
      isProd: true,
    });
  });

  it.each([
    ['/api/v1/', '/api/v1'],
    ['https://api.example.com/api/v1', 'https://api.example.com/api/v1'],
    ['http://localhost:4000/api/v1', 'http://localhost:4000/api/v1'],
    ['http://127.0.0.1:4000/api/v1/', 'http://127.0.0.1:4000/api/v1'],
  ])('accepts %s', (value, expected) => {
    expect(parseEnv({ ...base, VITE_API_BASE_URL: value }).apiBaseUrl).toBe(expected);
  });

  it.each([
    'http://api.example.com/api/v1', // plain http off localhost
    '//evil.example/api', // protocol-relative
    'javascript:alert(1)',
    'api/v1', // relative without a leading slash
    '/api/../admin',
    'https://user:pass@api.example.com/api/v1',
    'https://api.example.com/api/v1?x=1',
    'https://api.example.com/api/v1#frag',
  ])('rejects %s', (value) => {
    const problems = problemsOf({ ...base, VITE_API_BASE_URL: value });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/^VITE_API_BASE_URL /);
  });

  it('rejects unknown VITE_ keys and ignores non-VITE keys', () => {
    expect(problemsOf({ ...base, VITE_FEATURE_X: '1', NODE_ENV: 'production' })).toEqual([
      'VITE_FEATURE_X is not a known public setting (see src/config/env.ts)',
    ]);
  });

  it('rejects secret-looking VITE_ names without echoing the value', () => {
    const problems = problemsOf({ ...base, VITE_LLM_API_KEY: 'sk-live-should-not-appear' });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('VITE_LLM_API_KEY looks like a secret');
    expect(problems.join(' ')).not.toContain('sk-live-should-not-appear');
  });

  it('completes quickly on a long invalid path (no regex backtracking)', () => {
    const started = performance.now();
    problemsOf({ ...base, VITE_API_BASE_URL: `/${'a/'.repeat(5000)}!` });
    expect(performance.now() - started).toBeLessThan(200);
  });
});
