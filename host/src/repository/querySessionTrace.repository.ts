import { PROGRESS_STAGES, type ProgressStage } from '../domain/analytics/agentEvents.js';
import { TRACE_STATUSES, type TraceStatus } from '../domain/analytics/analytics.schemas.js';
import {
  MAX_TRACE_EVENTS,
  MAX_TRACE_TOOLS,
  type IQuerySessionTraceRepository,
  type StoredTrace,
  type StoredTraceEvent,
} from '../domain/interfaces/IQuerySessionTraceRepository.js';
import { maskPII } from '../infrastructure/security/security.utils.js';
import type { QuerySessionEvent } from './generated/prisma/client.js';
import type { PrismaClient } from './prisma.service.js';

/** Column limits from schema.prisma. */
const TOOL_MAX = 100;
const SUMMARY_MAX = 200;
const CODE_MAX = 64;
const INT4_MAX = 2_147_483_647;

const cut = (value: string, max: number): string => value.slice(0, max);
const int = (value: number): number => (Number.isFinite(value) ? Math.min(INT4_MAX, Math.max(0, Math.round(value))) : 0);

/** The row for one event; the summary is PII-masked again and every text is bounded. */
export function toTraceRow(sessionId: string, event: StoredTraceEvent, truncated: boolean) {
  const base = { sessionId, seq: event.seq, at: event.at, type: event.type, truncated };
  switch (event.type) {
    case 'progress':
      return {
        ...base,
        stage: event.stage,
        step: event.step ?? null,
        tools: (event.tools ?? []).slice(0, MAX_TRACE_TOOLS).map((tool) => cut(tool, TOOL_MAX)),
      };
    case 'tool':
      return {
        ...base,
        step: Math.max(1, Math.round(event.step)),
        tool: cut(event.tool, TOOL_MAX),
        status: event.status,
        durationMs: int(event.durationMs),
        summary: cut(String(maskPII(event.summary)), SUMMARY_MAX),
      };
    case 'completed':
      return base;
    case 'error':
      return { ...base, httpStatus: Math.min(599, Math.max(400, Math.round(event.status))), code: cut(event.code, CODE_MAX) };
  }
}

const isStage = (value: string | null): value is ProgressStage =>
  value !== null && (PROGRESS_STAGES as readonly string[]).includes(value);
const isStatus = (value: string | null): value is TraceStatus =>
  value !== null && (TRACE_STATUSES as readonly string[]).includes(value);

/** A stored row back to an event; a row that does not fit the model is skipped. */
export function fromTraceRow(row: QuerySessionEvent): StoredTraceEvent | null {
  const base = { seq: row.seq, at: row.at };
  switch (row.type) {
    case 'progress':
      if (!isStage(row.stage)) return null;
      return {
        ...base,
        type: 'progress',
        stage: row.stage,
        ...(row.step === null ? {} : { step: row.step }),
        ...(row.stage === 'tools_discovered' ? { tools: row.tools } : {}),
      };
    case 'tool':
      if (row.step === null || row.tool === null || !isStatus(row.status) || row.durationMs === null) return null;
      return {
        ...base,
        type: 'tool',
        step: row.step,
        tool: row.tool,
        status: row.status,
        durationMs: row.durationMs,
        summary: row.summary ?? '',
      };
    case 'completed':
      return { ...base, type: 'completed' };
    case 'error':
      if (row.httpStatus === null || row.code === null) return null;
      return { ...base, type: 'error', status: row.httpStatus, code: row.code };
    default:
      return null;
  }
}

export class PrismaQuerySessionTraceRepository implements IQuerySessionTraceRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async append(sessionId: string, event: StoredTraceEvent, options: { readonly truncated?: boolean } = {}): Promise<void> {
    if (event.seq < 1 || event.seq > MAX_TRACE_EVENTS) return;
    await this.prisma.querySessionEvent.create({ data: toTraceRow(sessionId, event, options.truncated === true) });
  }

  async listForSession(sessionId: string): Promise<StoredTrace> {
    const rows = await this.prisma.querySessionEvent.findMany({
      where: { sessionId },
      orderBy: { seq: 'asc' },
      take: MAX_TRACE_EVENTS,
    });
    const events = rows.map(fromTraceRow).filter((event): event is StoredTraceEvent => event !== null);
    return { events, truncated: rows.some((row) => row.truncated) };
  }
}
