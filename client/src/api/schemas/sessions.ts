import { z } from 'zod';
import { count, isoTimestamp, sessionStatusSchema, traceStatusSchema, uuid } from './common';
import { dataSourceProvenanceSchema } from './dataSources';

const sessionSummaryShape = {
  id: uuid,
  question: z.string().max(255),
  status: sessionStatusSchema,
  errorCode: z.string().max(64).nullable(),
  createdAt: isoTimestamp,
  finishedAt: isoTimestamp.nullable(),
  /** REST 1.2.0: the session's external source; null or absent = internal. */
  dataSource: dataSourceProvenanceSchema.nullable().optional(),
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

export type SessionSummary = z.infer<typeof sessionSummarySchema>;
export type SessionListData = z.infer<typeof sessionListDataSchema>;
export type SessionDetailData = z.infer<typeof sessionDetailDataSchema>;
export type SessionTraceData = z.infer<typeof sessionTraceDataSchema>;
