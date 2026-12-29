import pino, { type DestinationStream, type Logger, type LevelWithSilent } from 'pino';

export type { Logger };

export interface LoggerOptions {
  readonly level: LevelWithSilent;
  readonly service: string;
  readonly instanceId: string;
  readonly nodeEnv: string;
  /** Defaults to stdout. Injected in tests to assert on output. */
  readonly destination?: DestinationStream;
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
  // AI provider credential headers (AI_PROVIDER_MANAGEMENT.md section 5), wherever a headers object is logged.
  // `authorization` and `apiKey` (e.g. req.body.apiKey) are covered by the key list below.
  ...['x-api-key', 'x-goog-api-key'].flatMap((header) => [
    `headers["${header}"]`,
    `*.headers["${header}"]`,
    `*.*.headers["${header}"]`,
  ]),
  // `sealed`, `ciphertext` and `nonce`: external-source credentials sealed by Python (never logged either way).
  ...['password', 'accessToken', 'refreshToken', 'apiKey', 'token', 'secret', 'authorization', 'sealed', 'ciphertext', 'nonce'].flatMap(
    (key) => [key, `*.${key}`, `*.*.${key}`],
  ),
];

/** Structured JSON logger with ISO timestamps and secret redaction. */
export function createLogger(options: LoggerOptions): Logger {
  return pino(
    {
    level: options.level,
    base: { service: options.service, instanceId: options.instanceId, env: options.nodeEnv },
    timestamp: pino.stdTimeFunctions.isoTime,
    formatters: {
      // "level":"info" instead of "level":30, easier to query in log stores.
      level: (label) => ({ level: label }),
    },
    redact: { paths: [...REDACT_PATHS], censor: '[REDACTED]' },
    serializers: { err: pino.stdSerializers.err },
    },
    // Synchronous stdout: fatal lines written right before process.exit() are never lost.
    options.destination ?? pino.destination({ dest: 1, sync: true }),
  );
}
