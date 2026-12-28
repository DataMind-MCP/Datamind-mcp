/**
 * Schemas of the analytics answer: the JSON-mode result and the four SSE
 * frames. Mirrors `finalResponse` and `sseEvents` of the MCP contract
 * (docs/contracts/mcp-tool-contract.json v1.3.0); `contract.test.ts` checks
 * them against that file.
 */
import { z } from 'zod';
import { isoTimestamp, llmProviderSchema, modelIdSchema, traceStatusSchema, uuid } from './common';

const step = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);

/** `meta.dataSource` (MCP 1.3.0, EDS-4): set by the Host from the run's source snapshot. */
export const answerDataSourceSchema = z
  .strictObject({
    kind: z.enum(['internal', 'external']),
    id: z.union([z.literal('internal'), uuid]),
    label: z.string().min(1).max(80),
    mappingVersion: z.number().int().min(1).max(2_147_483_647).nullable(),
    asOf: isoTimestamp,
  })
  .refine((s) => (s.kind === 'internal') === (s.id === 'internal'), 'id must match kind')
  .refine(
    (s) => (s.kind === 'internal') === (s.mappingVersion === null),
    'mappingVersion must match kind',
  );

export const executionTraceStepSchema = z.strictObject({
  step,
  tool: z.string().min(1).max(100),
  status: traceStatusSchema,
  durationMs: z.number().min(0),
  summary: z.string().max(200),
});

export const finalResponseSchema = z.strictObject({
  summary: z.string().min(1).max(4000),
  tableData: z
    .strictObject({
      columns: z
        .array(
          z.strictObject({ key: z.string().min(1).max(64), label: z.string().min(1).max(120) }),
        )
        .min(1)
        .max(20),
      rows: z
        .array(z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])))
        .max(100),
    })
    .nullable(),
  chartConfig: z
    .strictObject({
      type: z.enum(['bar', 'line', 'pie', 'area', 'scatter']),
      title: z.string().min(1).max(120),
      xKey: z.string().min(1).max(64),
      yKeys: z.array(z.string().min(1).max(64)).min(1).max(5),
    })
    .nullable(),
  executionTrace: z.array(executionTraceStepSchema).max(50),
  meta: z.strictObject({
    demoFallbackMode: z.boolean(),
    llmProvider: llmProviderSchema,
    /** The model that answered (optional since contract 1.2.0). */
    modelId: modelIdSchema.optional(),
    /** The run's external source (optional since contract 1.3.0; absent = internal). */
    dataSource: answerDataSourceSchema.optional(),
  }),
});

export const progressFrameSchema = z.strictObject({
  stage: z.enum(['started', 'tools_discovered', 'thinking', 'answering']),
  step: step.optional(),
  tools: z.array(z.string().max(100)).max(20).optional(),
});

export const toolFrameSchema = executionTraceStepSchema;

export const errorFrameSchema = z.strictObject({
  status: z.number().int().min(400).max(599),
  error: z.strictObject({ code: z.string(), message: z.string(), details: z.unknown().optional() }),
  meta: z.strictObject({
    traceId: z.string(),
    instanceId: z.string().optional(),
    timestamp: z.string(),
  }),
});

export const STREAM_FRAME_SCHEMAS = {
  progress: progressFrameSchema,
  tool: toolFrameSchema,
  result: finalResponseSchema,
  error: errorFrameSchema,
} as const;

export type StreamEventName = keyof typeof STREAM_FRAME_SCHEMAS;
export type FinalResponse = z.infer<typeof finalResponseSchema>;
export type ProgressFrame = z.infer<typeof progressFrameSchema>;
export type ToolFrame = z.infer<typeof toolFrameSchema>;
export type ErrorFrame = z.infer<typeof errorFrameSchema>;

/** A validated frame, as handed to the caller. */
export type StreamFrame =
  | { readonly event: 'progress'; readonly data: ProgressFrame }
  | { readonly event: 'tool'; readonly data: ToolFrame }
  | { readonly event: 'result'; readonly data: FinalResponse }
  | { readonly event: 'error'; readonly data: ErrorFrame };

/** Body of POST /analytics/query (REST contract `analytics.query.body`). */
export interface AnalyticsQueryBody {
  readonly prompt: string;
  readonly dateRange?: { readonly startDate: string; readonly endDate: string };
  readonly limit?: number;
  readonly tools?: readonly string[];
  /** REST 1.2.0: 'internal' (default) or the id of an external source. */
  readonly dataSourceId?: string;
}

export type AnswerDataSource = z.infer<typeof answerDataSourceSchema>;
