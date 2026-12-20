import { parseEnv, type AppEnv } from './env';

let cached: AppEnv | undefined;

/**
 * The validated config of this build. Throws `ConfigError` at startup if it is
 * invalid. Kept apart from `env.ts` so the Vite config can import `parseEnv`
 * without browser-only `import.meta.env` types.
 */
export function getEnv(): AppEnv {
  cached ??= parseEnv(import.meta.env);
  return cached;
}
