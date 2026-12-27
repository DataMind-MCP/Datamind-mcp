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
import { PrismaQuerySessionTraceRepository } from '../src/repository/querySessionTrace.repository.js';
import { SessionTraceRecorder } from '../src/application/services/sessionTrace.js';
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
const traces = new PrismaQuerySessionTraceRepository(prisma);

beforeAll(async () => {
  await prisma.$executeRawUnsafe('TRUNCATE query_session_events, mcp_tool_audit_logs, query_sessions, refresh_tokens, users CASCADE');
  // CASCADE also empties the BYOK tables that reference users (llm_provider_*, admin_audit_events):
  // put back the singleton state row the migration seeds.
  await prisma.$executeRawUnsafe('INSERT INTO llm_provider_state (id) VALUES (1) ON CONFLICT (id) DO NOTHING');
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

describe('P6-06 query_session_events (real database)', () => {
  it('the additive migration created the table, keys and checks', async () => {
    const constraints = await prisma.$queryRawUnsafe<{ conname: string }[]>(
      `SELECT conname FROM pg_constraint WHERE conrelid = 'query_session_events'::regclass ORDER BY conname`,
    );
    expect(constraints.map((c) => c.conname)).toEqual([
      'query_session_events_numbers_ck',
      'query_session_events_pkey',
      'query_session_events_seq_ck',
      'query_session_events_session_id_fkey',
      'query_session_events_status_ck',
      'query_session_events_type_ck',
    ]);
  });

  it('records a run in seq order, reads it back, masks summaries and refuses out-of-range rows', async () => {
    const user = await newUser('trace');
    const session = await sessions.start({ userId: user.id, title: 'trace me' });
    const trace = new SessionTraceRecorder(traces).open(session.id, 'trace-db');
    trace.record({ type: 'progress', data: { stage: 'started' } });
    trace.record({ type: 'progress', data: { stage: 'tools_discovered', tools: ['get_customer_metrics', 'predict_churn'] } });
    trace.record({
      type: 'tool',
      data: { step: 1, tool: 'get_customer_metrics', status: 'success', durationMs: 63.4, summary: 'sent to jane@acme.com' },
    });
    await trace.end({ type: 'error', status: 504, code: 'MCP_UPSTREAM_TIMEOUT' });

    const stored = await traces.listForSession(session.id);
    expect(stored.truncated).toBe(false);
    expect(stored.events.map((e) => [e.seq, e.type])).toEqual([
      [1, 'progress'],
      [2, 'progress'],
      [3, 'tool'],
      [4, 'error'],
    ]);
    expect(stored.events[1]).toMatchObject({ stage: 'tools_discovered', tools: ['get_customer_metrics', 'predict_churn'] });
    expect(stored.events[2]).toMatchObject({ durationMs: 63, summary: 'sent to j***@acme.com' });
    expect(stored.events[3]).toMatchObject({ status: 504, code: 'MCP_UPSTREAM_TIMEOUT' });

    await expect(
      prisma.querySessionEvent.create({ data: { sessionId: session.id, seq: 101, at: new Date(), type: 'completed' } }),
    ).rejects.toThrow();
    await expect(
      prisma.querySessionEvent.create({ data: { sessionId: session.id, seq: 50, at: new Date(), type: 'result' } }),
    ).rejects.toThrow();
    await expect(traces.append(session.id, { seq: 4, at: new Date(), type: 'completed' })).rejects.toThrow();
  });

  it('findForUser is owner only; listForSession returns calls without parameters; deleting the session deletes its events', async () => {
    const owner = await newUser('detail');
    const other = await newUser('stranger');
    const session = await sessions.start({ userId: owner.id, title: 'detail me' });
    expect(await sessions.findForUser(session.id, owner.id)).toMatchObject({ id: session.id, title: 'detail me' });
    expect(await sessions.findForUser(session.id, other.id)).toBeNull();
    for (const [toolName, status] of [['get_customer_metrics', 'success'], ['predict_churn', 'denied']] as const) {
      await audit.logExecution({
        userId: owner.id,
        toolName,
        parameters: { secret: 'never returned' },
        executionDurationMs: 12,
        isSuccess: status === 'success',
        status,
        traceId: 'trace-detail',
        sessionId: session.id,
      });
    }
    const calls = await audit.listForSession(session.id);
    expect(calls.map((c) => [c.tool, c.status, c.durationMs])).toEqual([
      ['get_customer_metrics', 'success', 12],
      ['predict_churn', 'denied', 12],
    ]);
    expect(JSON.stringify(calls)).not.toContain('never returned');

    await traces.append(session.id, { seq: 1, at: new Date(), type: 'completed' });
    await prisma.querySession.delete({ where: { id: session.id } });
    expect(await prisma.querySessionEvent.count({ where: { sessionId: session.id } })).toBe(0);
  });
});

describe('P6-07 PrismaUserRepository admin methods (real database)', () => {
  it('two concurrent demotions of the only two admins: exactly one wins, one active ADMIN remains', async () => {
    await prisma.user.updateMany({ where: { role: 'ADMIN' }, data: { role: 'VIEWER' } });
    const a = await users.create({ email: `a-${Date.now()}@ci.test`, passwordHash: 'x', role: 'ADMIN' });
    const b = await users.create({ email: `b-${Date.now()}@ci.test`, passwordHash: 'x', role: 'ADMIN' });
    const results = await Promise.all([users.updateRoleGuarded(a.id, 'VIEWER'), users.updateRoleGuarded(b.id, 'VIEWER')]);
    expect(results.map((r) => r.outcome).sort()).toEqual(['last_admin', 'updated']);
    expect(await prisma.user.count({ where: { role: 'ADMIN', isActive: true } })).toBe(1);

    const [last] = await prisma.user.findMany({ where: { role: 'ADMIN', isActive: true } });
    expect((await users.updateStatusGuarded(last!.id, false)).outcome).toBe('last_admin');
    expect((await users.updateStatusGuarded(last!.id, true)).outcome).toBe('unchanged');
    expect((await users.updateRoleGuarded('6f0f8a0e-0000-4000-8000-000000000999', 'VIEWER')).outcome).toBe('not_found');
  });

  it('list filters by status and role and pages oldest first', async () => {
    const viewer = await users.create({ email: `v-${Date.now()}@ci.test`, passwordHash: 'x', role: 'VIEWER' });
    expect((await users.updateStatusGuarded(viewer.id, false)).outcome).toBe('updated');
    const inactive = await users.list({ status: 'inactive', limit: 100 });
    expect(inactive.items.every((u) => !u.isActive)).toBe(true);
    expect(inactive.items.some((u) => u.id === viewer.id)).toBe(true);
    const all = await users.list({ status: 'all', limit: 100 });
    const paged: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await users.list({ status: 'all', limit: 2, ...(cursor ? { cursor } : {}) });
      paged.push(...page.items.map((u) => u.id));
      cursor = page.nextCursor;
    } while (cursor);
    expect(paged).toEqual(all.items.map((u) => u.id));
  });
});
