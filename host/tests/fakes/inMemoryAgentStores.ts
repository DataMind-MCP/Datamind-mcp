/** In-memory session and audit stores with the same contracts as the Prisma repositories. */
import { randomUUID } from 'node:crypto';
import {
  MAX_SESSION_TOOL_CALLS,
  type IMcpAuditReader,
  type IMcpAuditRepository,
  type McpToolExecutionLog,
  type SessionToolCall,
} from '../../src/domain/interfaces/IMcpAuditRepository.js';
import {
  MAX_TRACE_EVENTS,
  type IQuerySessionTraceRepository,
  type StoredTrace,
  type StoredTraceEvent,
} from '../../src/domain/interfaces/IQuerySessionTraceRepository.js';
import type {
  IQuerySessionRepository,
  QuerySessionOutcome,
  QuerySessionPage,
  QuerySessionRecord,
  SessionSourceSnapshot,
} from '../../src/domain/interfaces/IQuerySessionRepository.js';
import { toSessionTitle } from '../../src/repository/querySession.repository.js';

export class InMemoryQuerySessionRepository implements IQuerySessionRepository {
  readonly sessions = new Map<string, QuerySessionRecord>();

  async start(input: {
    readonly userId: string;
    readonly title: string;
    readonly dataSource?: SessionSourceSnapshot;
  }): Promise<QuerySessionRecord> {
    const record: QuerySessionRecord = {
      id: randomUUID(),
      userId: input.userId,
      // Same masking + cut as the Prisma repository.
      title: toSessionTitle(input.title),
      status: 'running',
      errorCode: null,
      createdAt: new Date(),
      finishedAt: null,
      dataSource: input.dataSource ?? null,
    };
    this.sessions.set(record.id, record);
    return record;
  }

  async listForUser(userId: string, page: { readonly limit: number; readonly cursor?: string }): Promise<QuerySessionPage> {
    // Newest first; sessions created in the same millisecond keep insertion order (deterministic).
    const own = this.all()
      .map((session, index) => ({ session, index }))
      .filter(({ session }) => session.userId === userId)
      .sort((a, b) => b.session.createdAt.getTime() - a.session.createdAt.getTime() || b.index - a.index)
      .map(({ session }) => session);
    const anchor = page.cursor ? own.findIndex((session) => session.id === page.cursor) : -1;
    const rest = anchor >= 0 ? own.slice(anchor + 1) : own;
    const items = rest.slice(0, page.limit);
    const last = items.at(-1);
    return rest.length > page.limit && last ? { items, nextCursor: last.id } : { items };
  }

  async findForUser(id: string, userId: string): Promise<QuerySessionRecord | null> {
    const record = this.sessions.get(id);
    return record && record.userId === userId ? record : null;
  }

  async finish(id: string, outcome: QuerySessionOutcome): Promise<void> {
    const record = this.sessions.get(id);
    if (!record || record.status !== 'running') return;
    this.sessions.set(id, { ...record, status: outcome.status, errorCode: outcome.errorCode ?? null, finishedAt: new Date() });
  }

  all(): QuerySessionRecord[] {
    return [...this.sessions.values()];
  }

  /** Resolves once some session reaches `status` (polls; for async server-side endings). */
  async waitFor(status: QuerySessionRecord['status'], timeoutMs = 2_000): Promise<QuerySessionRecord> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const found = this.all().find((session) => session.status === status);
      if (found) return found;
      if (Date.now() > deadline) throw new Error(`no session reached '${status}'`);
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  }
}

export class InMemoryAuditRepository implements IMcpAuditRepository, IMcpAuditReader {
  readonly rows: McpToolExecutionLog[] = [];
  private readonly times: Date[] = [];

  async logExecution(data: McpToolExecutionLog): Promise<void> {
    this.rows.push(data);
    this.times.push(new Date());
  }

  async listForSession(sessionId: string): Promise<readonly SessionToolCall[]> {
    return this.rows
      .map((row, index) => ({ row, at: this.times[index] ?? new Date(0) }))
      .filter(({ row }) => row.sessionId === sessionId)
      .slice(0, MAX_SESSION_TOOL_CALLS)
      .map(({ row, at }) => ({
        tool: row.toolName,
        status: row.status ?? (row.isSuccess ? 'success' : 'error'),
        durationMs: Math.max(0, Math.round(row.executionDurationMs)),
        at,
      }));
  }
}

/** Same contract as PrismaQuerySessionTraceRepository: (session, seq) unique, seq 1..100. */
export class InMemoryTraceRepository implements IQuerySessionTraceRepository {
  readonly rows = new Map<string, { event: StoredTraceEvent; truncated: boolean }[]>();
  /** When set, every append fails with this error (store outage). */
  failWith: Error | undefined;

  async append(sessionId: string, event: StoredTraceEvent, options: { readonly truncated?: boolean } = {}): Promise<void> {
    if (this.failWith) throw this.failWith;
    if (event.seq < 1 || event.seq > MAX_TRACE_EVENTS) return;
    const list = this.rows.get(sessionId) ?? [];
    if (list.some((row) => row.event.seq === event.seq)) throw new Error('duplicate seq');
    list.push({ event, truncated: options.truncated === true });
    this.rows.set(sessionId, list);
  }

  async listForSession(sessionId: string): Promise<StoredTrace> {
    const list = [...(this.rows.get(sessionId) ?? [])].sort((a, b) => a.event.seq - b.event.seq);
    return { events: list.map((row) => row.event), truncated: list.some((row) => row.truncated) };
  }

  /** Resolves once the session's trace has a terminal marker. */
  async waitForEnd(sessionId: string, timeoutMs = 2_000): Promise<StoredTrace> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const trace = await this.listForSession(sessionId);
      if (trace.events.some((event) => event.type === 'completed' || event.type === 'error')) return trace;
      if (Date.now() > deadline) throw new Error('trace did not end');
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  }
}
