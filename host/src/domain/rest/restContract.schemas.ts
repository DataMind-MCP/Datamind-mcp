/**
 * Zod mirrors of the `data` schemas in docs/contracts/rest-api-contract.json
 * (REST contract 1.0.0). Strict objects everywhere: an unknown key is an
 * error, in both directions. `tests/restContract.schemas.test.ts` parses every
 * contract example with these schemas, so a drift between the JSON and the
 * Host shows up as a failing test.
 */
import { z } from 'zod';

export const isoTimestamp = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$/, 'ISO timestamp with offset');
export const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'ISO date');
export const isoMonth = z.string().regex(/^\d{4}-\d{2}$/, 'ISO month');
export const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/, 'uuid');
const count = z.number().int().min(0);

export const sessionStatusSchema = z.enum(['running', 'completed', 'failed', 'aborted']);
export const traceStatusSchema = z.enum(['success', 'error', 'timeout', 'denied', 'invalid']);

const sessionSummaryShape = {
  id: uuid,
  question: z.string().max(255),
  status: sessionStatusSchema,
  errorCode: z.string().max(64).nullable(),
  createdAt: isoTimestamp,
  finishedAt: isoTimestamp.nullable(),
};

export const sessionSummarySchema = z.strictObject(sessionSummaryShape);

export const sessionListDataSchema = z.strictObject({
  items: z.array(sessionSummarySchema).max(50),
  nextCursor: uuid.nullable(),
});

export const sessionDetailDataSchema = z.strictObject({
  ...sessionSummaryShape,
  durationMs: count.nullable(),
  toolCalls: z
    .array(
      z.strictObject({
        tool: z.string().min(1).max(100),
        status: traceStatusSchema,
        durationMs: count,
        at: isoTimestamp,
      }),
    )
    .max(50),
});

const seq = z.number().int().min(1);
export const traceEventSchema = z.discriminatedUnion('type', [
  z.strictObject({
    seq,
    at: isoTimestamp,
    type: z.literal('progress'),
    stage: z.enum(['started', 'tools_discovered', 'thinking', 'answering']),
    step: z.number().int().min(1).optional(),
    tools: z.array(z.string().max(100)).max(10).optional(),
  }),
  z.strictObject({
    seq,
    at: isoTimestamp,
    type: z.literal('tool'),
    step: z.number().int().min(1),
    tool: z.string().min(1).max(100),
    status: traceStatusSchema,
    durationMs: count,
    summary: z.string().max(200),
  }),
  z.strictObject({ seq, at: isoTimestamp, type: z.literal('completed') }),
  z.strictObject({
    seq,
    at: isoTimestamp,
    type: z.literal('error'),
    status: z.number().int().min(400).max(599),
    code: z.string().max(64),
  }),
]);

export const sessionTraceDataSchema = z.strictObject({
  sessionId: uuid,
  status: sessionStatusSchema,
  available: z.boolean(),
  truncated: z.boolean(),
  events: z.array(traceEventSchema).max(100),
});

// --- P6-07 user administration ------------------------------------------------

export const adminUserSchema = z.strictObject({
  id: uuid,
  email: z.string().max(254).regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/),
  role: z.enum(['ADMIN', 'DATA_ANALYST', 'VIEWER']),
  isActive: z.boolean(),
  createdAt: isoTimestamp,
  updatedAt: isoTimestamp,
});

export const adminUserDataSchema = z.strictObject({ user: adminUserSchema });

export const adminUserListDataSchema = z.strictObject({
  items: z.array(adminUserSchema).max(100),
  nextCursor: uuid.nullable(),
});
