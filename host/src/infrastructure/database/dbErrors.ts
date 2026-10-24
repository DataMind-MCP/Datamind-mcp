/**
 * Classifies database errors as "transient infrastructure outage" so the
 * error handler can answer 503 instead of 500.
 *
 * Matching is by `name` / `code` rather than `instanceof`, because the
 * generated Prisma client, @prisma/client-runtime-utils and pg each define
 * their own classes, and tests should not need a live database to build them.
 */
import { DatabaseUnavailableError } from '../../domain/errors/AppError.js';

/**
 * Thrown when Prisma cannot connect / start: an outage. An engine panic
 * (PrismaClientRustPanicError) is NOT here: it is a query/engine bug, mapped
 * to DatabaseQueryError (500) by prismaError.normalizer.ts.
 */
const OUTAGE_ERROR_NAMES = new Set(['PrismaClientInitializationError']);

/**
 * Prisma connection-level codes (https://www.prisma.io/docs/orm/reference/error-reference):
 * P1001 can't reach server, P1002 server timed out, P1008 operation timed out,
 * P1017 server closed the connection, P2024 timed out fetching a pool connection.
 */
const OUTAGE_PRISMA_CODES = new Set(['P1001', 'P1002', 'P1008', 'P1017', 'P2024']);

/** Node socket errors and Postgres "server is going away / overloaded" SQLSTATEs. */
const OUTAGE_SYSTEM_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ETIMEDOUT',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EPIPE',
  '57P01', // admin_shutdown
  '57P02', // crash_shutdown
  '57P03', // cannot_connect_now
  '53300', // too_many_connections
  '08000', // connection_exception
  '08001', // sqlclient_unable_to_establish_sqlconnection
  '08003', // connection_does_not_exist
  '08006', // connection_failure
]);

/** Driver-adapter error kinds that mean "no connection". */
const OUTAGE_ADAPTER_KINDS = new Set(['DatabaseNotReachable', 'ConnectionClosed', 'SocketTimeout', 'TooManyConnections']);

/** pg.Pool's message when connectionTimeoutMillis elapses (pool exhausted). */
const POOL_TIMEOUT_RE = /timeout exceeded when trying to connect|connection terminated unexpectedly/i;

const field = (value: unknown, key: string): unknown =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>)[key] : undefined;

export function isDatabaseUnavailableError(error: unknown, depth = 0): boolean {
  if (typeof error !== 'object' || error === null || depth > 4) return false;

  const name = field(error, 'name');
  if (typeof name === 'string' && OUTAGE_ERROR_NAMES.has(name)) return true;

  const code = field(error, 'code');
  if (typeof code === 'string' && (OUTAGE_PRISMA_CODES.has(code) || OUTAGE_SYSTEM_CODES.has(code))) return true;

  const adapterKind = field(field(field(field(error, 'meta'), 'driverAdapterError'), 'cause'), 'kind');
  if (typeof adapterKind === 'string' && OUTAGE_ADAPTER_KINDS.has(adapterKind)) return true;

  const message = field(error, 'message');
  if (typeof message === 'string' && POOL_TIMEOUT_RE.test(message)) return true;

  // Wrapped errors (Error.cause, AggregateError from multi-address connects).
  const errors = field(error, 'errors');
  if (Array.isArray(errors) && errors.some((inner) => isDatabaseUnavailableError(inner, depth + 1))) return true;
  return isDatabaseUnavailableError(field(error, 'cause'), depth + 1);
}

/** Error-handler hook: returns a 503 AppError for outages, otherwise undefined. */
export const classifyDatabaseError = (error: unknown): DatabaseUnavailableError | undefined =>
  isDatabaseUnavailableError(error) ? new DatabaseUnavailableError(error) : undefined;
