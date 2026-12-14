/**
 * Server-Sent Events emitted by POST /api/v1/analytics/query when the client
 * sends `Accept: text/event-stream`. Order of one successful run:
 *
 *   progress(started) -> progress(tools_discovered) -> [progress(thinking) -> tool*]* -> result
 *
 * A failure after the stream opened ends it with exactly one `error` frame.
 * Failures before it opens (401/403/422/429...) are plain JSON responses.
 */
import { z } from 'zod';
import { executionTraceStepSchema, structuredAnalyticsResponseSchema } from './analytics.schemas.js';

export const PROGRESS_STAGES = ['started', 'tools_discovered', 'thinking', 'answering'] as const;
export type ProgressStage = (typeof PROGRESS_STAGES)[number];

export const progressEventSchema = z.strictObject({
  stage: z.enum(PROGRESS_STAGES),
  /** Agent step (1-based) for 'thinking' / 'answering'. */
  step: z.number().int().min(1).optional(),
  /** Tool names visible to the model, for 'tools_discovered'. */
  tools: z.array(z.string().max(100)).max(20).optional(),
});

/** One finished tool call: same shape as an executionTrace step. */
export const toolEventSchema = executionTraceStepSchema;

export const errorEventSchema = z.strictObject({
  /** The status the request would have had as a JSON response. */
  status: z.number().int().min(400).max(599),
  error: z.strictObject({ code: z.string(), message: z.string(), details: z.unknown().optional() }),
  meta: z.strictObject({ traceId: z.string(), instanceId: z.string().optional(), timestamp: z.string() }),
});

export const SSE_EVENT_SCHEMAS = {
  progress: progressEventSchema,
  tool: toolEventSchema,
  result: structuredAnalyticsResponseSchema,
  error: errorEventSchema,
} as const;
export type SseEventName = keyof typeof SSE_EVENT_SCHEMAS;

export type ProgressEvent = z.infer<typeof progressEventSchema>;
export type ToolEvent = z.infer<typeof toolEventSchema>;

/** Events the agent itself emits; the controller adds `result`, the error handler adds `error`. */
export type AgentEvent =
  | { readonly type: 'progress'; readonly data: ProgressEvent }
  | { readonly type: 'tool'; readonly data: ToolEvent };
