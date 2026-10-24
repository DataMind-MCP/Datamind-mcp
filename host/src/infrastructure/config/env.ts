/**
 * Compatibility entry point. The engine lives in env.schema.ts (schema) and
 * config.service.ts (parsing, loading, masking).
 */
export {
  dumpSafeConfig,
  loadConfig,
  maskConnectionUrl,
  parseEnv,
  type AppConfig,
  type ConfigIssue,
  type LoadConfigOptions,
  type ParseEnvResult,
} from './config.service.js';
export { DEFAULT_FAST_MCP_SERVER_URL, envSchema } from './env.schema.js';
