/**
 * Syntactic validation (layer 1): is the request well-formed?
 *
 * Each part (params, query, body) is validated by its own strict schema:
 * unknown keys are rejected (blocks mass assignment and parameter pollution),
 * strings are trimmed, and query-string numbers are coerced only from pure
 * digit strings. Parsed values are stored on res.locals.validated; the raw
 * req.body/req.query are never read by controllers.
 */
import type { RequestHandler } from 'express';
import { z } from 'zod';
import { SyntacticValidationError, type ValidationIssue } from '../../domain/errors/AppError.js';

export interface RequestSchemas<P extends z.ZodType, Q extends z.ZodType, B extends z.ZodType> {
  readonly params?: P;
  readonly query?: Q;
  readonly body?: B;
}

export interface ValidatedRequest<P, Q, B> {
  readonly params: P;
  readonly query: Q;
  readonly body: B;
}

/** Empty strict object: any extra key is an error. Default for parts without a schema. */
const EMPTY = z.strictObject({});

const toIssues = (part: string, error: z.ZodError): ValidationIssue[] =>
  error.issues.map((issue) => ({
    path: [part, ...issue.path.map(String)].join('.'),
    code: issue.code,
    message: issue.message,
  }));

export function validateRequest<
  P extends z.ZodType = typeof EMPTY,
  Q extends z.ZodType = typeof EMPTY,
  B extends z.ZodType = typeof EMPTY,
>(schemas: RequestSchemas<P, Q, B>): RequestHandler {
  const params = schemas.params ?? EMPTY;
  const query = schemas.query ?? EMPTY;
  // A route without a body schema must not receive a body at all.
  const body = schemas.body ?? z.union([EMPTY, z.undefined()]);

  return (req, res, next) => {
    const results = [
      ['params', params.safeParse(req.params)],
      ['query', query.safeParse(req.query)],
      ['body', body.safeParse(req.body)],
    ] as const;

    const issues = results.flatMap(([part, result]) => (result.success ? [] : toIssues(part, result.error)));
    if (issues.length > 0) {
      next(new SyntacticValidationError(issues));
      return;
    }

    res.locals.validated = Object.freeze({
      params: results[0][1].data,
      query: results[1][1].data,
      body: results[2][1].data,
    });
    next();
  };
}

/** Typed accessor for controllers. */
export function getValidated<P extends z.ZodType, Q extends z.ZodType, B extends z.ZodType>(
  locals: { validated?: Readonly<Record<string, unknown>> },
  _schemas: RequestSchemas<P, Q, B>,
): ValidatedRequest<z.output<P>, z.output<Q>, z.output<B>> {
  if (!locals.validated) throw new Error('validateRequest() must run before getValidated()');
  return locals.validated as unknown as ValidatedRequest<z.output<P>, z.output<Q>, z.output<B>>;
}

// ---- Reusable primitives ----

/** Trimmed, length-bounded string; control characters (except \n and \t) are rejected. */
export const safeText = (max: number, min = 1) =>
  z
    .string()
    .trim()
    .min(min)
    .max(max)
    .refine((value) => !/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(value), {
      message: 'Contains control characters',
    });

/** Query-string integer: only "0".."9" digits are accepted ("1e3", " 5", "0x10" are rejected). */
export const queryInt = (min: number, max: number) =>
  z
    .string()
    .regex(/^\d{1,9}$/, 'Expected a whole number')
    .transform(Number)
    .pipe(z.number().int().min(min).max(max));

export const isoDate = z.iso.date();
