import {
  BadRequestError,
  ConcurrencyError,
  ConflictError,
  DatabaseQueryError,
  DatabaseUnavailableError,
  ForbiddenRoleError,
  NotFoundError,
} from '../src/domain/errors/AppError.js';
import { normalizeDatabaseError } from '../src/infrastructure/database/prismaError.normalizer.js';

/** Shapes mirror real Prisma 7 / pg errors (matched by name + code, no live DB needed). */
const prisma = (code: string, meta: Record<string, unknown> = {}) =>
  Object.assign(new Error(`prisma ${code}`), { name: 'PrismaClientKnownRequestError', code, meta, clientVersion: '7.10.1' });
const named = (name: string) => Object.assign(new Error(name), { name });
const sys = (code: string) => Object.assign(new Error(`connect ${code} 10.0.0.5:5432`), { code });
const pgError = (code: string, constraint?: string) =>
  Object.assign(new Error(`pg ${code}`), { code, ...(constraint ? { constraint } : {}) });

describe('normalizeDatabaseError', () => {
  it.each([
    ['P1001 cannot reach server', prisma('P1001')],
    ['P1002 server timed out', prisma('P1002')],
    ['P2024 pool timeout', prisma('P2024')],
    ['ECONNREFUSED', sys('ECONNREFUSED')],
    ['ETIMEDOUT', sys('ETIMEDOUT')],
    ['PrismaClientInitializationError', named('PrismaClientInitializationError')],
  ])('%s -> DatabaseUnavailableError 503', (_label, error) => {
    const result = normalizeDatabaseError(error);
    expect(result).toBeInstanceOf(DatabaseUnavailableError);
    expect(result).toMatchObject({ statusCode: 503, code: 'DATABASE_UNAVAILABLE', retryAfterSeconds: 5 });
    expect(result?.cause).toBe(error);
  });

  it('P2002 unique violation -> ConflictError 409, constraint target kept in meta only', () => {
    const result = normalizeDatabaseError(prisma('P2002', { modelName: 'User', target: ['email'] }));
    expect(result).toBeInstanceOf(ConflictError);
    expect(result).toMatchObject({ statusCode: 409, code: 'RESOURCE_ALREADY_EXISTS', isOperational: true });
    expect(result?.meta).toEqual({ dbCode: 'P2002', model: 'User', target: ['email'] });
    expect(result?.details).toBeUndefined();
    expect(result?.message).not.toMatch(/email|User/);
  });

  it('P2003 foreign key violation -> BadRequestError 400', () => {
    const result = normalizeDatabaseError(prisma('P2003', { modelName: 'RefreshToken' }));
    expect(result).toBeInstanceOf(BadRequestError);
    expect(result).toMatchObject({ statusCode: 400, code: 'BAD_REQUEST' });
  });

  it('P2025 record not found -> NotFoundError 404', () => {
    expect(normalizeDatabaseError(prisma('P2025'))).toMatchObject({ statusCode: 404, code: 'RESOURCE_NOT_FOUND' });
    expect(normalizeDatabaseError(prisma('P2025'))).toBeInstanceOf(NotFoundError);
  });

  it.each([
    ['P2034 write conflict / deadlock', prisma('P2034')],
    ['pg 40001 serialization failure', pgError('40001')],
    ['pg 40P01 deadlock', pgError('40P01')],
  ])('%s -> ConcurrencyError 409', (_label, error) => {
    const result = normalizeDatabaseError(error);
    expect(result).toBeInstanceOf(ConcurrencyError);
    expect(result).toMatchObject({ statusCode: 409, code: 'CONCURRENCY_CONFLICT' });
  });

  it.each([
    ['P2010 raw query failed', prisma('P2010')],
    ['P2021 table does not exist', prisma('P2021')],
    ['engine panic', named('PrismaClientRustPanicError')],
    ['validation error (bad query shape)', named('PrismaClientValidationError')],
    ['pg 42P01 undefined table', pgError('42P01')],
  ])('%s -> DatabaseQueryError 500 (non-operational)', (_label, error) => {
    const result = normalizeDatabaseError(error);
    expect(result).toBeInstanceOf(DatabaseQueryError);
    expect(result).toMatchObject({ statusCode: 500, code: 'DATABASE_QUERY_ERROR', isOperational: false });
  });

  it('maps raw pg SQLSTATEs and driver-adapter kinds too', () => {
    expect(normalizeDatabaseError(pgError('23505', 'users_email_key'))).toMatchObject({
      code: 'RESOURCE_ALREADY_EXISTS',
      meta: { dbCode: '23505', constraint: 'users_email_key' },
    });
    expect(normalizeDatabaseError(pgError('23503'))).toBeInstanceOf(BadRequestError);
    const adapter = prisma('P9999', { driverAdapterError: { cause: { kind: 'TransactionWriteConflict' } } });
    expect(normalizeDatabaseError(adapter)).toBeInstanceOf(ConcurrencyError);
  });

  it('follows Error.cause chains', () => {
    expect(normalizeDatabaseError(new Error('wrapped', { cause: prisma('P2002') }))).toBeInstanceOf(ConflictError);
  });

  it('an outage wins over a nested logical code', () => {
    const outer = Object.assign(prisma('P1001'), { cause: pgError('40001') });
    expect(normalizeDatabaseError(outer)).toBeInstanceOf(DatabaseUnavailableError);
  });

  it('returns domain errors unchanged and ignores non-database errors', () => {
    const domain = new ForbiddenRoleError();
    expect(normalizeDatabaseError(domain)).toBe(domain);
    expect(normalizeDatabaseError(new TypeError('x is not a function'))).toBeUndefined();
    expect(normalizeDatabaseError(prisma('P2000'))).toBeUndefined();
    expect(normalizeDatabaseError('string')).toBeUndefined();
    expect(normalizeDatabaseError(null)).toBeUndefined();
  });
});
