import {
  dumpSafeConfig,
  loadConfig,
  maskConnectionUrl,
  parseEnv,
  type ConfigIssue,
} from '../src/infrastructure/config/env.js';
import { BASE_ENV } from './helpers.js';

const { MCP_SERVER_URL: _legacy, ...ENV } = BASE_ENV;
const SECRET = 'internal-service-secret-0123456789abcdef';

const issuesOf = (source: Record<string, string | undefined>): ConfigIssue[] => {
  const result = parseEnv(source);
  if (result.success) throw new Error('expected validation to fail');
  return [...result.issues];
};
const keysOf = (source: Record<string, string | undefined>) => issuesOf(source).map((issue) => issue.key);

describe('config engine: required keys and defaults', () => {
  it('applies defaults: PORT 4000, REQUEST_TIMEOUT_MS 15000, FAST_MCP_SERVER_URL localhost:8000/mcp', () => {
    const { PORT: _p, ...noPort } = ENV;
    const result = parseEnv(noPort);
    if (!result.success) throw new Error(result.report);
    expect(result.config.server.port).toBe(4000);
    expect(result.config.server.requestTimeoutMs).toBe(15_000);
    expect(result.config.mcp.serverUrl).toBe('http://localhost:8000/mcp');
    // MCP_HEALTH_PATH was removed (readiness pings over MCP); an old .env that still sets it keeps working.
    expect(result.config.mcp).not.toHaveProperty('healthUrl');
    expect(parseEnv({ ...noPort, MCP_HEALTH_PATH: '/health' }).success).toBe(true);
  });

  it.each(['DATABASE_URL', 'REDIS_URL', 'JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET', 'LLM_API_KEY', 'CORS_ORIGIN'])(
    'reports missing %s',
    (key) => {
      const { [key]: _removed, ...rest } = ENV;
      expect(keysOf(rest)).toContain(key);
    },
  );

  it('reports every problem at once, not just the first', () => {
    const { DATABASE_URL: _d, REDIS_URL: _r, ...rest } = ENV;
    expect(keysOf({ ...rest, NODE_ENV: 'staging', PORT: 'abc' })).toEqual(
      expect.arrayContaining(['DATABASE_URL', 'REDIS_URL', 'NODE_ENV', 'PORT']),
    );
  });

  it('coerces PORT from a string and rejects out-of-range values', () => {
    const ok = parseEnv({ ...ENV, PORT: '8080' });
    expect(ok.success && ok.config.server.port).toBe(8080);
    expect(keysOf({ ...ENV, PORT: '0' })).toContain('PORT');
  });

  it('defaults AGENT_STREAM_TIMEOUT_MS to 90000 and rejects a value below REQUEST_TIMEOUT_MS', () => {
    const defaults = parseEnv(ENV);
    expect(defaults.success && defaults.config.server.agentStreamTimeoutMs).toBe(90_000);
    const custom = parseEnv({ ...ENV, AGENT_STREAM_TIMEOUT_MS: '120000' });
    expect(custom.success && custom.config.server.agentStreamTimeoutMs).toBe(120_000);
    expect(keysOf({ ...ENV, REQUEST_TIMEOUT_MS: '30000', AGENT_STREAM_TIMEOUT_MS: '20000' })).toContain(
      'AGENT_STREAM_TIMEOUT_MS',
    );
  });
});

describe('config engine: URL validation', () => {
  it.each([
    ['DATABASE_URL', 'mysql://u:p@host/db'],
    ['DATABASE_URL', 'not-a-url'],
    ['REDIS_URL', 'http://localhost:6379'],
    ['FAST_MCP_SERVER_URL', 'ftp://mcp.local'],
    ['FAST_MCP_SERVER_URL', 'localhost:8000'],
  ])('rejects %s=%s', (key, value) => {
    expect(keysOf({ ...ENV, [key]: value })).toContain(key);
  });

  it('accepts postgres:// and postgresql://, redis:// and rediss://', () => {
    for (const [db, redis] of [
      ['postgres://u:p@h:5432/d', 'redis://h:6379'],
      ['postgresql://u:p@h:5432/d', 'rediss://:p@h:6380'],
    ]) {
      expect(parseEnv({ ...ENV, DATABASE_URL: db, REDIS_URL: redis }).success).toBe(true);
    }
  });

  it('accepts the legacy MCP_SERVER_URL alias but rejects a conflicting pair', () => {
    const legacy = parseEnv({ ...ENV, MCP_SERVER_URL: 'http://mcp:9000' });
    expect(legacy.success && legacy.config.mcp.serverUrl).toBe('http://mcp:9000');
    const preferred = parseEnv({ ...ENV, FAST_MCP_SERVER_URL: 'http://fast:8000', MCP_SERVER_URL: 'http://fast:8000' });
    expect(preferred.success && preferred.config.mcp.serverUrl).toBe('http://fast:8000');
    expect(keysOf({ ...ENV, FAST_MCP_SERVER_URL: 'http://a:1', MCP_SERVER_URL: 'http://b:2' })).toContain(
      'MCP_SERVER_URL',
    );
  });
});

describe('config engine: secret rules', () => {
  it('rejects short JWT secrets without echoing them', () => {
    const result = parseEnv({ ...ENV, JWT_ACCESS_SECRET: 'short-secret-value' });
    expect(result.success).toBe(false);
    if (result.success) return;
    expect(result.issues.map((i) => i.key)).toContain('JWT_ACCESS_SECRET');
    expect(JSON.stringify(result)).not.toContain('short-secret-value');
  });

  it('rejects JWT_ACCESS_SECRET === JWT_REFRESH_SECRET', () => {
    expect(keysOf({ ...ENV, JWT_REFRESH_SECRET: ENV['JWT_ACCESS_SECRET'] })).toContain('JWT_REFRESH_SECRET');
  });

  it('requires a distinct INTERNAL_SERVICE_SECRET in production only', () => {
    const prod = { ...ENV, NODE_ENV: 'production', CORS_ORIGIN: 'https://app.example.com' };
    expect(keysOf(prod)).toContain('INTERNAL_SERVICE_SECRET');
    expect(keysOf({ ...prod, INTERNAL_SERVICE_SECRET: ENV['JWT_REFRESH_SECRET'] })).toContain('INTERNAL_SERVICE_SECRET');
    expect(keysOf({ ...prod, INTERNAL_SERVICE_SECRET: 'too-short' })).toContain('INTERNAL_SERVICE_SECRET');
    expect(parseEnv({ ...prod, INTERNAL_SERVICE_SECRET: SECRET }).success).toBe(true);
    expect(parseEnv(ENV).success).toBe(true);
  });
});

describe('config engine: LLM provider', () => {
  const { LLM_API_KEY: _key, ...NO_KEY } = ENV;

  it.each(['openai', 'groq', 'openrouter', 'gemini'])('requires LLM_API_KEY for hosted provider %s', (provider) => {
    expect(keysOf({ ...NO_KEY, LLM_PROVIDER: provider })).toContain('LLM_API_KEY');
  });

  it('reports a missing key together with unrelated errors', () => {
    const { REDIS_URL: _redis, ...rest } = NO_KEY;
    expect(keysOf(rest)).toEqual(expect.arrayContaining(['REDIS_URL', 'LLM_API_KEY']));
  });

  it.each([
    ['local-rule', 'baseline-keyword-router-v1', undefined],
    ['ollama', 'llama3.1', 'http://localhost:11434/v1'],
  ])('%s works without a key (model %s)', (provider, model, baseUrl) => {
    const result = parseEnv({ ...NO_KEY, LLM_PROVIDER: provider });
    if (!result.success) throw new Error(result.report);
    expect(result.config.llm).toMatchObject({ provider, model, apiKey: undefined, baseUrl });
  });

  it('resolves preset defaults and applies LLM_MODEL / LLM_BASE_URL overrides', () => {
    const defaults = parseEnv({ ...ENV, LLM_PROVIDER: 'gemini' });
    expect(defaults.success && defaults.config.llm).toMatchObject({
      model: 'gemini-4-hydrogen',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    });
    const custom = parseEnv({ ...ENV, LLM_MODEL: 'gpt-6-sol', LLM_BASE_URL: 'https://gateway.example.com/v1/' });
    expect(custom.success && custom.config.llm).toMatchObject({ model: 'gpt-6-sol', baseUrl: 'https://gateway.example.com/v1' });
  });

  it('rejects unknown providers, odd model ids and http base URLs that would carry the key off-host', () => {
    // xai and anthropic are MCP 1.2.0 provider identities, but admin-managed only (no environment preset).
    for (const provider of ['anthropic', 'xai', 'mistral']) {
      expect(keysOf({ ...ENV, LLM_PROVIDER: provider })).toContain('LLM_PROVIDER');
    }
    expect(keysOf({ ...ENV, LLM_MODEL: 'gpt 6; rm -rf' })).toContain('LLM_MODEL');
    expect(keysOf({ ...ENV, LLM_BASE_URL: 'http://llm.example.com/v1' })).toContain('LLM_BASE_URL');
    expect(parseEnv({ ...ENV, LLM_BASE_URL: 'http://localhost:8080/v1' }).success).toBe(true);
  });

  it('never puts the API key into a validation report', () => {
    const result = parseEnv({ ...ENV, LLM_API_KEY: 'sk-live-do-not-print', LLM_BASE_URL: 'http://llm.example.com/v1' });
    expect(JSON.stringify(result)).not.toContain('sk-live-do-not-print');
  });
});

describe('config engine: immutability', () => {
  it('deep-freezes the whole config tree', () => {
    const result = parseEnv(ENV);
    if (!result.success) throw new Error(result.report);
    const config = result.config as unknown as Record<string, Record<string, unknown>>;
    expect(Object.isFrozen(config)).toBe(true);
    expect(Object.isFrozen(config['jwt'])).toBe(true);
    expect(Object.isFrozen((config['rateLimit'] as Record<string, Record<string, unknown>>)['user']?.['maxByRole'])).toBe(true);
    expect(() => {
      'use strict';
      (config['server'] as Record<string, unknown>)['port'] = 1;
    }).toThrow(TypeError);
  });
});

describe('config engine: fail-fast loadConfig', () => {
  it('logs a structured fatal line through the logger and exits with code 1', () => {
    const fatal = jest.fn();
    const exit = jest.fn((code: number): never => {
      throw new Error(`exit ${code}`);
    });
    const { JWT_ACCESS_SECRET: _s, ...source } = ENV;

    expect(() => loadConfig({ source: { ...source, DATABASE_URL: 'nope' }, logger: { fatal } as never, exit })).toThrow('exit 1');
    expect(exit).toHaveBeenCalledWith(1);
    const [payload, message] = fatal.mock.calls[0] as [{ issues: ConfigIssue[]; event: string }, string];
    expect(message).toBe('Invalid environment configuration');
    expect(payload.event).toBe('config_validation_failed');
    expect(payload.issues.map((i) => i.key)).toEqual(expect.arrayContaining(['JWT_ACCESS_SECRET', 'DATABASE_URL']));
  });

  it('returns the frozen config when valid and never calls exit', () => {
    const exit = jest.fn();
    const config = loadConfig({ source: ENV, exit: exit as never });
    expect(config.server.port).toBe(4000);
    expect(Object.isFrozen(config)).toBe(true);
    expect(exit).not.toHaveBeenCalled();
  });
});

describe('dumpSafeConfig', () => {
  const source = {
    ...ENV,
    DATABASE_URL: 'postgres://datamind:SuperSecretPw@db.internal:5432/datamind?sslmode=require',
    REDIS_URL: 'rediss://default:RedisPw123@cache.internal:6380',
    INTERNAL_SERVICE_SECRET: SECRET,
    LLM_API_KEY: 'sk-live-abcdef',
  };

  it('masks URL passwords, JWT/internal secrets and API keys', () => {
    const result = parseEnv(source);
    if (!result.success) throw new Error(result.report);
    const dump = dumpSafeConfig(result.config) as Record<string, Record<string, unknown>>;
    const text = JSON.stringify(dump);

    expect(dump['database']?.['url']).toBe('postgres://datamind:******@db.internal:5432/datamind?sslmode=require');
    expect(dump['redis']?.['url']).toBe('rediss://default:******@cache.internal:6380');
    expect(dump['jwt']).toMatchObject({ accessSecret: '******', refreshSecret: '******', issuer: 'datamind-host' });
    expect(dump['internal']).toMatchObject({ serviceSecret: '******' });
    expect(dump['llm']).toMatchObject({ apiKey: '******', provider: 'openai' });
    for (const secret of ['SuperSecretPw', 'RedisPw123', SECRET, 'sk-live-abcdef', ENV['JWT_ACCESS_SECRET'], ENV['JWT_REFRESH_SECRET']]) {
      expect(text).not.toContain(secret);
    }
    // Non-secret values survive.
    expect(dump['server']).toMatchObject({ port: 4000, apiPrefix: '/api/v1' });
    expect(dump['mcp']).toMatchObject({ serverUrl: 'http://localhost:8000/mcp' });
  });

  it('does not modify the frozen source config', () => {
    const result = parseEnv(source);
    if (!result.success) throw new Error(result.report);
    dumpSafeConfig(result.config);
    expect(result.config.jwt.accessSecret).toBe(ENV['JWT_ACCESS_SECRET']);
    expect(result.config.database.url).toContain('SuperSecretPw');
  });

  it('maskConnectionUrl leaves URLs without a password untouched', () => {
    expect(maskConnectionUrl('redis://localhost:6379')).toBe('redis://localhost:6379');
    expect(maskConnectionUrl('not a url')).toBe('not a url');
  });
});
