/**
 * Maps low-level Prisma / PostgreSQL / driver-adapter errors to domain errors.
 *
 *   outage (P1001, P1002, P1008, P1017, P2024, ECONNREFUSED, ETIMEDOUT...) -> DatabaseUnavailableError 503
 *   P2002 / 23505 unique violation                                         -> ConflictError            409
 *   P2003 / 23503 foreign key violation                                    -> BadRequestError          400
 *   P2025 record not found                                                 -> NotFoundError            404
 *   P2034 / 40001 / 40P01 write conflict, serialization failure, deadlock  -> ConcurrencyError         409
 *   P2010 / P2021 / P2022 / 42P01 / 42703, engine panic, validation errors -> DatabaseQueryError       500
 *
 * Matching is by `name` / `code` (not instanceof): the generated client,
 * the runtime package and pg each define their own classes. Constraint and
 * model names go to `meta` (logs only), never to the client.
 */
import {
  BadRequestError,
  ConcurrencyError,
  ConflictError,
  DatabaseQueryError,
  DatabaseUnavailableError,
  NotFoundError,
  isAppError,
  type AppError,
} from '../../domain/errors/AppError.js';
import { isDatabaseUnavailableError } from './dbErrors.js';

type Kind = 'conflict' | 'foreignKey' | 'notFound' | 'concurrency' | 'query';

const CODE_KINDS: Readonly<Record<string, Kind>> = {
  // Prisma
  P2002: 'conflict',
  P2003: 'foreignKey',
  P2025: 'notFound',
  P2034: 'concurrency',
  P2010: 'query',
  P2021: 'query',
  P2022: 'query',
  // PostgreSQL SQLSTATE (raw pg errors / driver adapter causes)
  '23505': 'conflict',
  '23503': 'foreignKey',
  '40001': 'concurrency',
  '40P01': 'concurrency',
  '42P01': 'query',
  '42703': 'query',
  '42601': 'query',
};

const ADAPTER_KINDS: Readonly<Record<string, Kind>> = {
  UniqueConstraintViolation: 'conflict',
  ForeignKeyConstraintViolation: 'foreignKey',
  TransactionWriteConflict: 'concurrency',
  TableDoesNotExist: 'query',
  ColumnNotFound: 'query',
};

/** Bugs in how a query is built or run: not transient, not the client's fault. */
const QUERY_ERROR_NAMES = new Set([
  'PrismaClientRustPanicError',
  'PrismaClientUnknownRequestError',
  'PrismaClientValidationError',
]);

const field = (value: unknown, key: string): unknown =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>)[key] : undefined;

interface Classified {
  readonly kind: Kind;
  readonly code: string | undefined;
  readonly source: unknown;
}

function classify(error: unknown, depth = 0): Classified | undefined {
  if (typeof error !== 'object' || error === null || depth > 4) return undefined;

  const code = field(error, 'code');
  if (typeof code === 'string' && CODE_KINDS[code]) return { kind: CODE_KINDS[code], code, source: error };

  const adapterKind = field(field(field(field(error, 'meta'), 'driverAdapterError'), 'cause'), 'kind');
  if (typeof adapterKind === 'string' && ADAPTER_KINDS[adapterKind]) {
    return { kind: ADAPTER_KINDS[adapterKind], code: adapterKind, source: error };
  }

  const name = field(error, 'name');
  if (typeof name === 'string' && QUERY_ERROR_NAMES.has(name)) return { kind: 'query', code: name, source: error };

  return classify(field(error, 'cause'), depth + 1);
}

/** Internal-only context: what failed, never values. */
function metaOf({ code, source }: Classified): Record<string, unknown> {
  const meta = field(source, 'meta');
  const out: Record<string, unknown> = { dbCode: code };
  const target = field(meta, 'target');
  const modelName = field(meta, 'modelName');
  const constraint = field(source, 'constraint') ?? field(meta, 'constraint');
  if (target !== undefined) out['target'] = target;
  if (typeof modelName === 'string') out['model'] = modelName;
  if (typeof constraint === 'string') out['constraint'] = constraint;
  return out;
}

/**
 * Returns the domain error for a database failure, or undefined when the
 * error is not a recognised database error (it then stays a generic 500).
 */
export function normalizeDatabaseError(error: unknown): AppError | undefined {
  if (isAppError(error)) return error; // already a domain error
  // Outages first: a P1001 wrapped around a 40001 is still an outage.
  if (isDatabaseUnavailableError(error)) return new DatabaseUnavailableError(error);

  const classified = classify(error);
  if (!classified) return undefined;
  const meta = metaOf(classified);
  switch (classified.kind) {
    case 'conflict':
      return new ConflictError(undefined, meta);
    case 'foreignKey':
      return new BadRequestError('The request references a resource that does not exist', undefined, meta);
    case 'notFound':
      return new NotFoundError(undefined, meta);
    case 'concurrency':
      return new ConcurrencyError(undefined, meta);
    case 'query':
      return new DatabaseQueryError(error, meta);
  }
}
