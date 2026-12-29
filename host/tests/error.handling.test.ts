import express from 'express';
import request from 'supertest';
import type { AnalyticsAgent } from '../src/application/ports/agent.port.js';
import {
  AgentMaxStepsExceededError,
  McpToolExecutionError,
  McpUpstreamUnavailableError,
} from '../src/domain/errors/AppError.js';
import { SSE_CONTENT_TYPE, formatSseEvent } from '../src/presentation/http/sse.js';
import { correlationIdMiddleware } from '../src/presentation/middlewares/correlationId.middleware.js';
import { globalErrorHandler } from '../src/presentation/middlewares/errorHandler.middleware.js';
import { InflightTracker } from '../src/infrastructure/lifecycle/inflightTracker.js';
import { installProcessSafetyNet, type ProcessLike } from '../src/infrastructure/lifecycle/processSafetyNet.js';
import { OpenAICompatibleLLMAdapter } from '../src/infrastructure/llm/OpenAICompatibleLLMAdapter.js';
import { withTimeout } from '../src/infrastructure/resilience/withTimeout.js';
import { buildTestApp, captureLogger, signAccessToken } from './helpers.js';

const PROD_ENV = {
  NODE_ENV: 'production',
  CORS_ORIGIN: 'https://app.example.com',
  INTERNAL_SERVICE_SECRET: 'internal-service-secret-0123456789abcdef',
};

/** Agent that throws `error`: exercises the full HTTP pipeline into the error handler. */
const failingAgent = (error: () => unknown): AnalyticsAgent => ({
  run: async () => {
    throw error();
  },
});

async function query(options: Parameters<typeof buildTestApp>[0]) {
  const { app } = buildTestApp(options);
  return request(app)
    .post('/api/v1/analytics/query')
    .auth(signAccessToken('analyst-1', 'DATA_ANALYST'), { type: 'bearer' })
    .send({ prompt: 'churn by region' });
}

const prismaError = (code: string, meta: Record<string, unknown> = {}) =>
  Object.assign(new Error(`\nInvalid \`prisma.user.create()\` invocation in\n/srv/app/dist/repository/user.repository.js:31:44\nUnique constraint failed on the fields: (\`email\`)`), {
    name: 'PrismaClientKnownRequestError',
    code,
    meta,
  });

const expectEnvelope = (res: request.Response, code: string) => {
  expect(res.body).toEqual({
    success: false,
    data: null,
    error: expect.objectContaining({ code, message: expect.any(String) }),
    meta: {
      traceId: res.headers['x-correlation-id'],
      instanceId: 'test-instance-1',
      timestamp: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
    },
  });
};

describe('Test 1: unique constraint violation', () => {
  it('returns 409 RESOURCE_ALREADY_EXISTS without leaking field names, SQL or paths', async () => {
    const res = await query({ agent: failingAgent(() => prismaError('P2002', { target: ['email'], modelName: 'User' })) });
    expect(res.status).toBe(409);
    expectEnvelope(res, 'RESOURCE_ALREADY_EXISTS');
    expect(res.body.error.message).toBe('Resource already exists');
    expect(JSON.stringify(res.body)).not.toMatch(/email|prisma|\/srv\/|user\.repository/i);
  });
});

describe('Test 2: deadlock / transaction conflict', () => {
  it.each([
    ['Prisma P2034', () => prismaError('P2034')],
    ['pg 40P01 deadlock', () => Object.assign(new Error('deadlock detected'), { code: '40P01' })],
  ])('%s returns 409 CONCURRENCY_CONFLICT', async (_label, make) => {
    const res = await query({ agent: failingAgent(make) });
    expect(res.status).toBe(409);
    expectEnvelope(res, 'CONCURRENCY_CONFLICT');
  });
});

describe('Test 3: upstream MCP timeout', () => {
  it('a tool call wrapped in withTimeout returns 504 MCP_UPSTREAM_TIMEOUT', async () => {
    const agent: AnalyticsAgent = {
      run: () => withTimeout(new Promise<never>(() => undefined), 30, 'predict_churn'),
    };
    const res = await query({ agent });
    expect(res.status).toBe(504);
    expectEnvelope(res, 'MCP_UPSTREAM_TIMEOUT');
    expect(res.body.error.details).toEqual({ operation: 'predict_churn', timeoutMs: 30 });
  });

  it('other upstream failures: 503 MCP_UNAVAILABLE (with Retry-After) and 502 MCP_TOOL_EXECUTION_FAILED', async () => {
    const down = await query({ agent: failingAgent(() => new McpUpstreamUnavailableError(new Error('ECONNREFUSED 10.0.0.9:8000'))) });
    expect(down.status).toBe(503);
    expect(down.headers['retry-after']).toBe('5');
    expectEnvelope(down, 'MCP_UNAVAILABLE');
    expect(JSON.stringify(down.body)).not.toContain('10.0.0.9');

    const failed = await query({
      agent: failingAgent(() => new McpToolExecutionError('predict_churn', { upstreamMessage: 'KeyError /srv/ml/inference.py' })),
    });
    expect(failed.status).toBe(502);
    expect(failed.body.error).toEqual({
      code: 'MCP_TOOL_EXECUTION_FAILED',
      message: "Tool 'predict_churn' failed to execute",
      details: { tool: 'predict_churn' },
    });
  });
});

describe('upstream LLM timeout', () => {
  it('a model call that exceeds LLM_TIMEOUT_MS returns 504 LLM_UPSTREAM_TIMEOUT (never the MCP code)', async () => {
    // fetch that only settles when aborted: the adapter's own budget must fire.
    const hangingFetch = ((_url: unknown, init?: RequestInit) =>
      new Promise((_resolve, reject) =>
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true }),
      )) as typeof fetch;
    const llm = new OpenAICompatibleLLMAdapter({
      provider: 'groq',
      baseUrl: 'https://api.groq.com/openai/v1',
      model: 'openai/gpt-oss-120b',
      apiKey: 'gsk_test_key_0123456789',
      timeoutMs: 40,
      fetch: hangingFetch,
    });
    const agent: AnalyticsAgent = {
      run: async (req) => {
        await llm.nextStep({ messages: [{ role: 'user', content: 'q' }], tools: [], traceId: req.traceId, signal: req.signal });
        throw new Error('unreachable');
      },
    };
    const res = await query({ agent });
    expect(res.status).toBe(504);
    expectEnvelope(res, 'LLM_UPSTREAM_TIMEOUT');
    expect(res.body.error.details).toEqual({ provider: 'groq', timeoutMs: 40, reason: 'timeout' });
    expect(JSON.stringify(res.body)).not.toMatch(/MCP_UPSTREAM_TIMEOUT|gsk_test/);
  });
});

describe('agent step budget', () => {
  it('AgentMaxStepsExceededError -> 422 AGENT_MAX_STEPS_EXCEEDED with the budget, trace kept internal', async () => {
    const res = await query({ agent: failingAgent(() => new AgentMaxStepsExceededError(4, { tools: ['predict_churn'] })) });
    expect(res.status).toBe(422);
    expectEnvelope(res, 'AGENT_MAX_STEPS_EXCEEDED');
    expect(res.body.error.details).toEqual({ maxSteps: 4 });
    expect(JSON.stringify(res.body)).not.toContain('predict_churn');
  });
});

describe('errors after an SSE stream has started', () => {
  /** Tiny app: starts a stream, sends one event, then fails. */
  const streamingApp = (error: () => unknown) => {
    const app = express();
    app.use(correlationIdMiddleware);
    app.get('/stream', (_req, res, next) => {
      res.setHeader('Content-Type', `${SSE_CONTENT_TYPE}; charset=utf-8`);
      res.flushHeaders();
      res.write(formatSseEvent('progress', { step: 1 }));
      next(error());
    });
    app.use(globalErrorHandler('15kb', false));
    return app;
  };

  const readStream = (app: express.Express) =>
    request(app)
      .get('/stream')
      .buffer(true)
      .parse((res, callback) => {
        let text = '';
        res.on('data', (chunk: Buffer) => (text += chunk.toString()));
        res.on('end', () => callback(null, text));
      });

  const errorFrame = (body: string) => {
    const frame = body.split('\n\n').find((block) => block.startsWith('event: error'));
    return JSON.parse(String(frame?.split('\n').find((line) => line.startsWith('data: '))?.slice(6)));
  };

  it('ends the stream with an `event: error` frame carrying the safe error body', async () => {
    const res = await readStream(streamingApp(() => new AgentMaxStepsExceededError(4)));
    expect(res.status).toBe(200);
    const body = String(res.body);
    expect(body.startsWith('event: progress\ndata: {"step":1}\n\n')).toBe(true);
    expect(errorFrame(body)).toEqual({
      status: 422,
      error: {
        code: 'AGENT_MAX_STEPS_EXCEEDED',
        message: 'The question could not be answered within 4 agent steps; try narrowing it',
        details: { maxSteps: 4 },
      },
      meta: { traceId: res.headers['x-correlation-id'], timestamp: expect.any(String) },
    });
  });

  it('unknown failures become a generic 500 frame (no message, stack or paths)', async () => {
    const res = await readStream(streamingApp(() => new Error('relation "users" missing at /srv/app/x.js')));
    const frame = errorFrame(String(res.body));
    expect(frame.status).toBe(500);
    expect(frame.error).toEqual({ code: 'INTERNAL_SERVER_ERROR', message: 'An unexpected error occurred' });
    expect(String(res.body)).not.toMatch(/\/srv\/|users|stack/);
  });

  it('rejects SSE event names and ids that could inject extra fields', () => {
    expect(() => formatSseEvent('error\ndata: x', {})).toThrow(RangeError);
    expect(() => formatSseEvent('ok', {}, '1\nevent: x')).toThrow(RangeError);
    expect(formatSseEvent('result', { text: 'line1\nline2' }, '7')).toBe('event: result\nid: 7\ndata: {"text":"line1\\nline2"}\n\n');
  });
});

describe('Test 4: database disconnection', () => {
  it.each([
    ['P1001', () => prismaError('P1001')],
    ['ECONNREFUSED', () => Object.assign(new Error('connect ECONNREFUSED 10.0.0.5:5432'), { code: 'ECONNREFUSED' })],
  ])('%s returns 503 DATABASE_UNAVAILABLE with Retry-After: 5', async (_label, make) => {
    const res = await query({ agent: failingAgent(make) });
    expect(res.status).toBe(503);
    expect(res.headers['retry-after']).toBe('5');
    expectEnvelope(res, 'DATABASE_UNAVAILABLE');
    expect(JSON.stringify(res.body)).not.toContain('10.0.0.5');
  });
});

describe('Test 5: production strips internals from 500 responses', () => {
  const internal = () => {
    const error = new Error('relation "customers" does not exist at /srv/app/dist/repository/x.js SELECT * FROM customers');
    return Object.assign(error, { code: '42P01' });
  };

  it.each([
    ['DatabaseQueryError (non-operational)', internal],
    ['plain bug', () => new TypeError("Cannot read properties of undefined (reading 'id') at /srv/app/dist/app.js:10:5")],
  ])('%s -> generic 500, no stack/SQL/paths', async (_label, make) => {
    const res = await query({ agent: failingAgent(make), env: PROD_ENV });
    expect(res.status).toBe(500);
    expect(res.body.error).toEqual({ code: 'INTERNAL_SERVER_ERROR', message: 'An unexpected error occurred' });
    const text = JSON.stringify(res.body);
    for (const leak of ['stack', '/srv/', 'SELECT', 'customers', 'undefined', '.js:']) expect(text).not.toContain(leak);
  });

  it('outside production only the top-level message is added for debugging (never the stack)', async () => {
    const res = await query({ agent: failingAgent(internal) });
    expect(res.status).toBe(500);
    expect(res.body.error.details).toEqual({ debugMessage: expect.any(String), errorCode: 'DATABASE_QUERY_ERROR' });
    expect(JSON.stringify(res.body)).not.toMatch(/"stack"|\n\s+at /);
  });
});

describe('structured error logging', () => {
  it('logs 4xx as warn (no stack) and 5xx as error with traceId, instanceId, code and internal meta', async () => {
    const { logger, lines } = captureLogger();
    const { app } = buildTestApp({
      logger,
      agent: failingAgent(() => prismaError('P2002', { target: ['email'], modelName: 'User' })),
    });
    const token = signAccessToken('analyst-1', 'DATA_ANALYST');

    const conflict = await request(app).post('/api/v1/analytics/query').auth(token, { type: 'bearer' }).send({ prompt: 'x y' });
    const warn = lines.find((l) => l['code'] === 'RESOURCE_ALREADY_EXISTS');
    expect(warn).toMatchObject({
      level: 'warn',
      status: 409,
      traceId: conflict.headers['x-correlation-id'],
      instanceId: 'test-instance-1',
      errorMeta: { dbCode: 'P2002', target: ['email'], model: 'User' },
    });
    expect(warn?.['err']).toBeUndefined();

    const { app: app2 } = buildTestApp({ logger, agent: failingAgent(() => new Error('boom')) });
    await request(app2).post('/api/v1/analytics/query').auth(token, { type: 'bearer' }).send({ prompt: 'x y' });
    const error = lines.find((l) => l['code'] === 'INTERNAL_SERVER_ERROR');
    expect(error).toMatchObject({ level: 'error', status: 500 });
    expect((error?.['err'] as { stack?: string })?.stack).toContain('boom');
  });
});

describe('process safety net', () => {
  const fakeProcess = () => {
    const listeners = new Map<string, (arg?: unknown) => void>();
    const proc = {
      on: (event: string, listener: (arg?: unknown) => void) => listeners.set(event, listener),
      exit: jest.fn(),
    } as unknown as ProcessLike & { exit: jest.Mock };
    return { proc, emit: (event: string, arg?: unknown) => listeners.get(event)?.(arg) };
  };

  it('uncaughtException: logs fatal, drains in-flight work once, exits 1', async () => {
    const { proc, emit } = fakeProcess();
    const fatal = jest.fn();
    const inflight = new InflightTracker();
    inflight.start();
    const exits: number[] = [];
    const runShutdown = jest.fn(async (_reason: string, getExitCode: () => number) => {
      await inflight.drain(1_000);
      exits.push(getExitCode());
    });
    installProcessSafetyNet({ process: proc, logger: { fatal, warn: jest.fn() } as never, runShutdown });

    emit('uncaughtException', new Error('kaboom'));
    emit('unhandledRejection', new Error('second'));
    setTimeout(() => inflight.finish(), 20);
    await new Promise((resolve) => setTimeout(resolve, 60));

    expect(fatal).toHaveBeenCalledWith(expect.objectContaining({ reason: 'uncaughtException' }), 'uncaught exception');
    expect(fatal).toHaveBeenCalledWith(expect.objectContaining({ reason: 'unhandledRejection' }), 'unhandled promise rejection');
    expect(runShutdown).toHaveBeenCalledTimes(1);
    expect(exits).toEqual([1]);
  });

  it('SIGTERM exits 0; a fatal error during that drain raises the exit code to 1; a second signal forces exit', async () => {
    const { proc, emit } = fakeProcess();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const exits: number[] = [];
    installProcessSafetyNet({
      process: proc,
      logger: { fatal: jest.fn(), warn: jest.fn() } as never,
      runShutdown: async (_reason, getExitCode) => {
        await gate;
        exits.push(getExitCode());
      },
    });

    emit('SIGTERM');
    emit('unhandledRejection', new Error('late failure while draining'));
    emit('SIGINT');
    expect(proc.exit).toHaveBeenCalledWith(1);
    release();
    await gate;
    await new Promise((resolve) => setImmediate(resolve));
    expect(exits).toEqual([1]);
  });
});
