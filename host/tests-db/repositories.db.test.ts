/**
 * Repositories against a real PostgreSQL with every migration applied
 * (CI: service container + `prisma migrate deploy`). Wipes its tables first,
 * so it refuses any database whose name does not end in "_test".
 */
import { PrismaPg } from '@prisma/adapter-pg';
import pg from 'pg';
import { PrismaClient } from '../src/repository/generated/prisma/client.js';
import { PrismaMcpAuditRepository } from '../src/repository/mcpAudit.repository.js';
import { PrismaQuerySessionRepository } from '../src/repository/querySession.repository.js';
import { PrismaUserRepository } from '../src/repository/user.repository.js';

const url = process.env['DATABASE_URL'];
if (!url) throw new Error('DATABASE_URL is required for npm run test:db');
const dbName = new URL(url).pathname.slice(1);
if (!dbName.endsWith('_test')) throw new Error(`Refusing to run destructive tests on database "${dbName}" (name must end in _test)`);

const pool = new pg.Pool({ connectionString: url, max: 4 });
const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });
const users = new PrismaUserRepository(prisma);
const sessions = new PrismaQuerySessionRepository(prisma);
const audit = new PrismaMcpAuditRepository(prisma);

beforeAll(async () => {
  await prisma.$executeRawUnsafe('TRUNCATE mcp_tool_audit_logs, query_sessions, refresh_tokens, users CASCADE');
});

afterAll(async () => {
  await prisma.$disconnect();
  if (!pool.ended) await pool.end();
});

const newUser = (name: string) => users.create({ email: `${name}-${Date.now()}@ci.test`, passwordHash: 'not-a-real-hash', role: 'DATA_ANALYST' });

describe('migrations', () => {
  it('created the M2 enums with every value the code writes', async () => {
    const rows = await prisma.$queryRawUnsafe<{ typname: string; labels: string }[]>(
      `SELECT t.typname, string_agg(e.enumlabel, ',' ORDER BY e.enumsortorder) AS labels
         FROM pg_type t JOIN pg_enum e ON e.enumtypid = t.oid
        WHERE t.typname IN ('QuerySessionStatus', 'McpCallStatus') GROUP BY t.typname ORDER BY t.typname`,
    );
    expect(rows).toEqual([
      { typname: 'McpCallStatus', labels: 'SUCCESS,ERROR,TIMEOUT,DENIED,INVALID' },
      { typname: 'QuerySessionStatus', labels: 'RUNNING,COMPLETED,FAILED,ABORTED' },
    ]);
  });
});

describe('PrismaQuerySessionRepository (real database)', () => {
  it('start -> finish stores the masked title, status, error code and finish time; finishing twice changes nothing', async () => {
    const user = await newUser('session');
    const session = await sessions.start({ userId: user.id, title: 'Card 4111 1111 1111 1111 and jane@acme.com' });
    expect(session).toMatchObject({ status: 'running', errorCode: null, finishedAt: null });
    expect(session.title).toBe('Card [CARD ****1111] and j***@acme.com');

    await sessions.finish(session.id, { status: 'aborted', errorCode: 'CLIENT_DISCONNECTED' });
    await sessions.finish(session.id, { status: 'completed' });
    const row = await prisma.querySession.findUniqueOrThrow({ where: { id: session.id } });
    expect(row).toMatchObject({ status: 'ABORTED', errorCode: 'CLIENT_DISCONNECTED' });
    expect(row.finishedAt).toBeInstanceOf(Date);
  });

  it('listForUser: newest first, keyset pagination, and another user\'s id is not a usable cursor', async () => {
    const owner = await newUser('owner');
    const other = await newUser('other');
    const created: string[] = [];
    for (const title of ['q1', 'q2', 'q3', 'q4', 'q5']) {
      created.push((await sessions.start({ userId: owner.id, title })).id);
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    const foreign = await sessions.start({ userId: other.id, title: 'not yours' });

    const page1 = await sessions.listForUser(owner.id, { limit: 2 });
    expect(page1.items.map((s) => s.title)).toEqual(['q5', 'q4']);
    const page2 = await sessions.listForUser(owner.id, { limit: 2, cursor: page1.nextCursor! });
    expect(page2.items.map((s) => s.title)).toEqual(['q3', 'q2']);
    const page3 = await sessions.listForUser(owner.id, { limit: 2, cursor: page2.nextCursor! });
    expect(page3.items.map((s) => s.title)).toEqual(['q1']);
    expect(page3.nextCursor).toBeUndefined();

    const probe = await sessions.listForUser(owner.id, { limit: 10, cursor: foreign.id });
    expect(probe.items.map((s) => s.title)).toEqual(['q5', 'q4', 'q3', 'q2', 'q1']);
    expect(created).toHaveLength(5);
  });
});

describe('PrismaMcpAuditRepository (real database)', () => {
  it('writes status, session link and masked parameters; deleting the session keeps the audit row (SET NULL)', async () => {
    const user = await newUser('audit');
    const session = await sessions.start({ userId: user.id, title: 'audit me' });
    await audit.logExecution({
      userId: user.id,
      toolName: 'search_activity_logs',
      parameters: { user_id: 'CUST-0001', note: 'contact jane@acme.com' },
      executionDurationMs: 0,
      isSuccess: false,
      status: 'denied',
      errorMessage: 'FORBIDDEN_ROLE',
      traceId: 'trace-ci',
      sessionId: session.id,
    });
    const row = await prisma.mcpToolAuditLog.findFirstOrThrow({ where: { traceId: 'trace-ci' } });
    expect(row).toMatchObject({ status: 'DENIED', isSuccess: false, errorMessage: 'FORBIDDEN_ROLE', sessionId: session.id });
    expect(row.parameters).toEqual({ user_id: 'CUST-0001', note: 'contact j***@acme.com' });

    await prisma.querySession.delete({ where: { id: session.id } });
    const after = await prisma.mcpToolAuditLog.findUniqueOrThrow({ where: { id: row.id } });
    expect(after.sessionId).toBeNull();
  });
});