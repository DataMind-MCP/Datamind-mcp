import {
  MAX_SESSION_TITLE_CHARS,
  type IQuerySessionRepository,
  type QuerySessionOutcome,
  type QuerySessionRecord,
  type QuerySessionStatus,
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
});

export class PrismaQuerySessionRepository implements IQuerySessionRepository {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async start(input: { readonly userId: string; readonly title: string }): Promise<QuerySessionRecord> {
    const row = await this.prisma.querySession.create({
      data: { userId: input.userId, title: toSessionTitle(input.title), status: 'RUNNING' },
    });
    return toDomain(row);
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
