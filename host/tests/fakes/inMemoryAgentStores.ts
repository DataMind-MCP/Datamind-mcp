/** In-memory session and audit stores with the same contracts as the Prisma repositories. */
import { randomUUID } from 'node:crypto';
import type { IMcpAuditRepository, McpToolExecutionLog } from '../../src/domain/interfaces/IMcpAuditRepository.js';
import type {
  IQuerySessionRepository,
  QuerySessionOutcome,
  QuerySessionRecord,
} from '../../src/domain/interfaces/IQuerySessionRepository.js';
import { toSessionTitle } from '../../src/repository/querySession.repository.js';

export class InMemoryQuerySessionRepository implements IQuerySessionRepository {
  readonly sessions = new Map<string, QuerySessionRecord>();

  async start(input: { readonly userId: string; readonly title: string }): Promise<QuerySessionRecord> {
    const record: QuerySessionRecord = {
      id: randomUUID(),
      userId: input.userId,
      // Same masking + cut as the Prisma repository.
      title: toSessionTitle(input.title),
      status: 'running',
      errorCode: null,
      createdAt: new Date(),
      finishedAt: null,
    };
    this.sessions.set(record.id, record);
    return record;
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

export class InMemoryAuditRepository implements IMcpAuditRepository {
  readonly rows: McpToolExecutionLog[] = [];

  async logExecution(data: McpToolExecutionLog): Promise<void> {
    this.rows.push(data);
  }
}
