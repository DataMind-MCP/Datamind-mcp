import type { TraceStatus } from '../analytics/analytics.schemas.js';
import type { ProgressStage } from '../analytics/agentEvents.js';

/** At most this many events are stored per session, the terminal marker included (P6-06). */
export const MAX_TRACE_EVENTS = 100;
/** Tool names kept on a `tools_discovered` progress event (REST contract). */
export const MAX_TRACE_TOOLS = 10;

/**
 * One stored trace event: only what the SSE stream already showed (stage, tool
 * name, status, timing, the tool summary) plus one terminal marker. Never the
 * question, the result, model text, tool arguments or an error message.
 */
export type StoredTraceEvent =
  | {
      readonly seq: number;
      readonly at: Date;
      readonly type: 'progress';
      readonly stage: ProgressStage;
      readonly step?: number;
      readonly tools?: readonly string[];
    }
  | {
      readonly seq: number;
      readonly at: Date;
      readonly type: 'tool';
      readonly step: number;
      readonly tool: string;
      readonly status: TraceStatus;
      readonly durationMs: number;
      readonly summary: string;
    }
  | { readonly seq: number; readonly at: Date; readonly type: 'completed' }
  | { readonly seq: number; readonly at: Date; readonly type: 'error'; readonly status: number; readonly code: string };

export interface StoredTrace {
  /** In `seq` order. Empty for sessions recorded before the trace existed. */
  readonly events: readonly StoredTraceEvent[];
  /** True when events beyond MAX_TRACE_EVENTS were dropped. */
  readonly truncated: boolean;
}

/** Append-only trace store; one row per event, keyed by (session, seq). */
export interface IQuerySessionTraceRepository {
  /** `truncated` is set on the terminal marker when earlier events were dropped. */
  append(sessionId: string, event: StoredTraceEvent, options?: { readonly truncated?: boolean }): Promise<void>;
  listForSession(sessionId: string): Promise<StoredTrace>;
}
