import { parseEnv } from '../src/infrastructure/config/env.js';
import { BASE_ENV } from './helpers.js';

describe('fail-fast environment config', () => {
  it('parses a valid environment into a deeply frozen config', () => {
    const result = parseEnv(BASE_ENV);
    if (!result.success) throw new Error(result.report);

    expect(result.config.server.port).toBe(4000);
    expect(result.config.server.trustProxy).toBe(1);
    expect(result.config.mcp.healthUrl).toBe('http://localhost:8000/health');
    expect(Object.isFrozen(result.config)).toBe(true);
    expect(Object.isFrozen(result.config.rateLimit.user.maxByRole)).toBe(true);
    expect(Object.isFrozen(result.config.server.corsOrigins)).toBe(true);
  });

  it('reports every missing variable without echoing secret values', () => {
    const { LLM_API_KEY: _key, REDIS_URL: _redis, ...rest } = BASE_ENV;
    const result = parseEnv({ ...rest, JWT_ACCESS_SECRET: 'too-short-secret-value' });

    expect(result.success).toBe(false);
    if (result.success) return;
    expect(result.report).toContain('LLM_API_KEY');
    expect(result.report).toContain('REDIS_URL');
    expect(result.report).toContain('JWT_ACCESS_SECRET');
    expect(result.report).not.toContain('too-short-secret-value');
  });

  it.each([
    ['DATABASE_URL', 'mysql://x@y/z'],
    ['REDIS_URL', 'http://localhost:6379'],
    ['MCP_SERVER_URL', 'not a url'],
    ['PORT', '70000'],
    ['TRUST_PROXY', 'true'],
    ['MAX_AGENT_STEPS', '50'],
    ['API_PREFIX', 'api/v1'],
  ])('rejects malformed %s', (key, value) => {
    expect(parseEnv({ ...BASE_ENV, [key]: value }).success).toBe(false);
  });

  it('parses "false" as false (z.coerce.boolean would return true)', () => {
    const result = parseEnv({ ...BASE_ENV, DEMO_FALLBACK_MODE: 'false' });
    expect(result.success && result.config.mcp.demoFallbackMode).toBe(false);
  });

  it('rejects identical access and refresh secrets', () => {
    const result = parseEnv({ ...BASE_ENV, JWT_REFRESH_SECRET: BASE_ENV['JWT_ACCESS_SECRET'] ?? '' });
    expect(result.success).toBe(false);
  });

  it('rejects wildcard CORS in production', () => {
    expect(parseEnv({ ...BASE_ENV, NODE_ENV: 'production', CORS_ORIGIN: '*' }).success).toBe(false);
    expect(parseEnv({ ...BASE_ENV, NODE_ENV: 'development', CORS_ORIGIN: '*' }).success).toBe(true);
  });
});
