import { z } from 'zod';

/**
 * Public runtime configuration.
 *
 * Vite copies every `VITE_*` variable into the JavaScript bundle that any
 * visitor can download, so these values are public by definition. The schema
 * therefore refuses unknown `VITE_*` keys and key names that look like secrets
 * (docs/frontend/DECISIONS.md D7). Error messages name keys, never values.
 */

/** Every `VITE_*` key the app reads. Add new keys here and to `.env.example`. */
export const PUBLIC_ENV_KEYS = ['VITE_API_BASE_URL'] as const;

const SECRET_LIKE_NAME = /SECRET|TOKEN|PASSWORD|PASSWD|PRIVATE|CREDENTIAL|API_?KEY|AUTH/i;
const SAFE_SEGMENT = /^[A-Za-z0-9._~-]+$/;
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

export interface AppEnv {
  /** Host API prefix without a trailing slash: `/api/v1` (same origin) or an absolute URL. */
  readonly apiBaseUrl: string;
  readonly mode: string;
  readonly isDev: boolean;
  readonly isProd: boolean;
}

export class ConfigError extends Error {
  constructor(readonly problems: readonly string[]) {
    super(`Invalid client configuration: ${problems.join('; ')}`);
    this.name = 'ConfigError';
  }
}

function isAllowedApiBase(value: string): boolean {
  if (value.startsWith('/')) {
    // Same-origin path: `/seg/seg` with an optional trailing slash. Rejects
    // protocol-relative `//host`, empty segments and `.`/`..` segments.
    const segments = value.slice(1).replace(/\/$/, '').split('/');
    return segments.every((s) => SAFE_SEGMENT.test(s) && s !== '.' && s !== '..');
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  const secure = url.protocol === 'https:';
  const localHttp = url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname);
  return (
    (secure || localHttp) &&
    url.username === '' &&
    url.password === '' &&
    url.search === '' &&
    url.hash === ''
  );
}

const schema = z.object({
  VITE_API_BASE_URL: z
    .string()
    .trim()
    .min(1)
    .default('/api/v1')
    .refine(isAllowedApiBase, {
      error:
        'must be a same-origin path like /api/v1, an https URL, or an http URL on localhost, without credentials, query or fragment',
    })
    .transform((value) => value.replace(/\/+$/, '')),
  MODE: z.string().min(1),
  DEV: z.boolean(),
  PROD: z.boolean(),
});

/** Validates a raw env object (`import.meta.env` in the app, `loadEnv` output at build time). */
export function parseEnv(raw: Readonly<Record<string, unknown>>): AppEnv {
  const problems: string[] = [];
  const known = new Set<string>(PUBLIC_ENV_KEYS);
  for (const key of Object.keys(raw)) {
    if (!key.startsWith('VITE_')) continue;
    if (SECRET_LIKE_NAME.test(key)) {
      problems.push(
        `${key} looks like a secret; VITE_* values are public and must not hold secrets`,
      );
    } else if (!known.has(key)) {
      problems.push(`${key} is not a known public setting (see src/config/env.ts)`);
    }
  }

  const result = schema.safeParse(raw);
  if (!result.success) {
    for (const issue of result.error.issues) {
      problems.push(`${issue.path.join('.') || 'env'} ${issue.message}`);
    }
    throw new ConfigError(problems);
  }
  if (problems.length > 0) throw new ConfigError(problems);

  return Object.freeze({
    apiBaseUrl: result.data.VITE_API_BASE_URL,
    mode: result.data.MODE,
    isDev: result.data.DEV,
    isProd: result.data.PROD,
  });
}
