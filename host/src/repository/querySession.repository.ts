import {
  MAX_SESSION_PAGE_SIZE,
  MAX_SESSION_TITLE_CHARS,
  type IQuerySessionRepository,
  type QuerySessionOutcome,
  type QuerySessionPage,
  type QuerySessionRecord,
  type QuerySessionStatus,
  type SessionSourceSnapshot,
} from '../domain/interfaces/IQuerySessionRepository.js';
import { maskUserQuestion } from '../infrastructure/security/security.utils.js';
import type { QuerySessionStatus as DbStatus } from './generated/prisma/enums.js';
import type { QuerySession as PrismaQuerySession } from './generated/prisma/client.js';
import type { PrismaClient } from './prisma.service.js';

const TO_DB: Readonly<Record<QuerySessionStatus, DbStatus>> = {
  running: 'RUNNING',
  completed: 'COMPLETED',
  failed: 'FAILED',
  aborted: 'ABORTED',
};
const FROM_DB: Readonly<Record<DbStatus, QuerySessionStatus>> = {
  RUNNING: 'running',
  COMPLETED: 'completed',
  FAILED: 'failed',
  ABORTED: 'aborted',
};
const ERROR_CODE_MAX = 64;

/** Masked first, then cut, so a cut can never expose half of a card number. */
export const toSessionTitle = (question: string): string =>
  maskUserQuestion(question).replace(/\s+/g, ' ').trim().slice(0, MAX_SESSION_TITLE_CHARS) || '(empty question)';

const toDomain = (row: PrismaQuerySession): QuerySessionRecord => ({
  id: row.id,
  userId: row.userId,
  title: row.title,
  status: FROM_DB[row.status],
  errorCode: row.errorCode,
  createdAt: row.createdAt,
  finishedAt: row.finishedAt,
  dataSource:
    row.dataSourceId && row.connectionVersion !== null && row.mappingVersion !== null && row.dataSourceAsOf
      ? { id: row.dataSourceId, connectionVersion: row.connectionVersion, mappingVersion: row.mappingVersion, asOf: row.dataSourceAsOf }
      : null,
});

export class PrismaQuerySessionRepository implements IQuerySessionRepository {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async start(input: {
    readonly userId: string;
    readonly title: string;
    readonly dataSource?: SessionSourceSnapshot;
  }): Promise<QuerySessionRecord> {
    const source = input.dataSource;
    const row = await this.prisma.querySession.create({
      data: {
        userId: input.userId,
        title: toSessionTitle(input.title),
        status: 'RUNNING',
        // Provenance is written once, here; the guard trigger refuses later changes.
        ...(source
          ? {
              dataSourceId: source.id,
              connectionVersion: source.connectionVersion,
              mappingVersion: source.mappingVersion,
              dataSourceAsOf: source.asOf,
            }
          : {}),
      },
    });
    return toDomain(row);
  }

  async listForUser(userId: string, page: { readonly limit: number; readonly cursor?: string }): Promise<QuerySessionPage> {
    const limit = Math.min(Math.max(1, Math.trunc(page.limit)), MAX_SESSION_PAGE_SIZE);
    // Keyset pagination on (createdAt, id): stable while new sessions are being added.
    // The cursor row must belong to the same user, otherwise it is ignored (no cross-user probing).
    const anchor = page.cursor
      ? await this.prisma.querySession.findFirst({ where: { id: page.cursor, userId }, select: { id: true, createdAt: true } })
      : null;
    const rows = await this.prisma.querySession.findMany({
      where: {
        userId,
        ...(anchor
          ? { OR: [{ createdAt: { lt: anchor.createdAt } }, { createdAt: anchor.createdAt, id: { lt: anchor.id } }] }
          : {}),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
    });
    const items = rows.slice(0, limit).map(toDomain);
    const last = items.at(-1);
    return rows.length > limit && last ? { items, nextCursor: last.id } : { items };
  }

  async findForUser(id: string, userId: string): Promise<QuerySessionRecord | null> {
    const row = await this.prisma.querySession.findFirst({ where: { id, userId } });
    return row ? toDomain(row) : null;
  }

  async finish(id: string, outcome: QuerySessionOutcome): Promise<void> {
    // Conditional update: only a running session can finish, and only once.
    await this.prisma.querySession.updateMany({
      where: { id, status: 'RUNNING' },
      data: {
        status: TO_DB[outcome.status],
        errorCode: outcome.errorCode?.slice(0, ERROR_CODE_MAX) ?? null,
        finishedAt: this.now(),
      },
    });
  }
}
