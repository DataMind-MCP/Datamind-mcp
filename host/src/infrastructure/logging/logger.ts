import pino, { type Logger, type LevelWithSilent } from 'pino';

export type { Logger };

export interface LoggerOptions {
  readonly level: LevelWithSilent;
  readonly service: string;
  readonly instanceId: string;
  readonly nodeEnv: string;
}

/**
 * Paths are censored before serialization. fast-redact wildcards match one
 * level only, so common secret keys are listed at depth 1 and 2.
 */
export const REDACT_PATHS: readonly string[] = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["x-api-key"]',
  'res.headers["set-cookie"]',
  ...['password', 'accessToken', 'refreshToken', 'apiKey', 'token', 'secret', 'authorization'].flatMap(
    (key) => [key, `*.${key}`, `*.*.${key}`],
  ),
];

/** Structured JSON logger with ISO timestamps and secret redaction. */
export function createLogger(options: LoggerOptions): Logger {
  return pino({
    level: options.level,
    base: { service: options.service, instanceId: options.instanceId, env: options.nodeEnv },
    timestamp: pino.stdTimeFunctions.isoTime,
    formatters: {
      // "level":"info" instead of "level":30, easier to query in log stores.
      level: (label) => ({ level: label }),
    },
    redact: { paths: [...REDACT_PATHS], censor: '[REDACTED]' },
    serializers: { err: pino.stdSerializers.err },
  });
}
