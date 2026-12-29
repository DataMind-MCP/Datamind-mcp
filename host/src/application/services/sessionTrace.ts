/**
 * P6-06: records the observable trace of one analytics run.
 *
 * Every `progress` and `tool` event the agent emits (the same payloads the SSE
 * stream sends) gets the next `seq` and the time it was seen, then one
 * terminal marker: `completed`, or `error` with the HTTP status and code of
 * the failure (never its message). At most MAX_TRACE_EVENTS per session: when
 * events are dropped, the terminal marker carries `truncated`.
 *
 * Writes are queued per session so `seq` order holds, and never fail the run:
 * a store error is logged (with the trace id only) and the trace stays partial.
 * `end()` waits for the queue, so the trace is complete when the session's
 * final status is written.
 */
import type { AgentEvent } from '../../domain/analytics/agentEvents.js';
import {
  MAX_TRACE_EVENTS,
  MAX_TRACE_TOOLS,
  type IQuerySessionTraceRepository,
  type StoredTraceEvent,
} from '../../domain/interfaces/IQuerySessionTraceRepository.js';
import type { LoggerPort } from '../ports/logger.port.js';

export type TraceEnding = { readonly type: 'completed' } | { readonly type: 'error'; readonly status: number; readonly code: string };

export class SessionTraceRecorder {
  constructor(
    private readonly repository: IQuerySessionTraceRepository,
    private readonly logger?: LoggerPort,
    private readonly now: () => Date = () => new Date(),
  ) {}

  open(sessionId: string, traceId: string): SessionTrace {
    return new SessionTrace(sessionId, traceId, this.repository, this.now, this.logger);
  }
}

export class SessionTrace {
  private seq = 0;
  private dropped = false;
  private ended = false;
  private queue: Promise<void> = Promise.resolve();

  constructor(
    private readonly sessionId: string,
    private readonly traceId: string,
    private readonly repository: IQuerySessionTraceRepository,
    private readonly now: () => Date,
    private readonly logger?: LoggerPort,
  ) {}

  /** Synchronous and never throws: safe inside the agent's `onEvent`. */
  record(event: AgentEvent): void {
    if (this.ended) return;
    // The last slot is kept for the terminal marker.
    if (this.seq >= MAX_TRACE_EVENTS - 1) {
      this.dropped = true;
      return;
    }
    this.enqueue(toStored(event, ++this.seq, this.now()));
  }

  /** Writes the terminal marker once and waits for every queued write. */
  async end(ending: TraceEnding): Promise<void> {
    if (!this.ended) {
      this.ended = true;
      const base = { seq: ++this.seq, at: this.now() };
      this.enqueue(ending.type === 'completed' ? { ...base, type: 'completed' } : { ...base, ...ending }, this.dropped);
    }
    await this.queue;
  }

  private enqueue(event: StoredTraceEvent, truncated = false): void {
    this.queue = this.queue
      .then(() => this.repository.append(this.sessionId, event, truncated ? { truncated } : {}))
      .catch((error: unknown) => {
        this.logger?.warn({ err: error, traceId: this.traceId, seq: event.seq }, 'session trace write failed');
      });
  }
}

function toStored(event: AgentEvent, seq: number, at: Date): StoredTraceEvent {
  if (event.type === 'progress') {
    const { stage, step, tools } = event.data;
    return {
      seq,
      at,
      type: 'progress',
      stage,
      ...(step === undefined ? {} : { step }),
      ...(tools === undefined ? {} : { tools: tools.slice(0, MAX_TRACE_TOOLS) }),
    };
  }
  const { step, tool, status, durationMs, summary } = event.data;
  return { seq, at, type: 'tool', step, tool, status, durationMs, summary };
}
