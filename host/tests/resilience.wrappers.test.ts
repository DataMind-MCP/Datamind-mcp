import {
  ConcurrencyError,
  DatabaseUnavailableError,
  McpTimeoutError,
  McpUpstreamUnavailableError,
  SemanticValidationError,
} from '../src/domain/errors/AppError.js';
import { isTransientError, withRetry } from '../src/infrastructure/resilience/withRetry.js';
import { withTimeout } from '../src/infrastructure/resilience/withTimeout.js';

const sleep = <T>(ms: number, value?: T) => new Promise<T | undefined>((resolve) => setTimeout(() => resolve(value), ms));

describe('withTimeout', () => {
  it('resolves with the value when the promise settles in time', async () => {
    await expect(withTimeout(sleep(5, 'ok'), 200, 'fast-op')).resolves.toBe('ok');
  });

  it('propagates the original rejection when it fails in time', async () => {
    await expect(withTimeout(Promise.reject(new Error('boom')), 200, 'op')).rejects.toThrow('boom');
  });

  it('rejects with McpTimeoutError (504) naming the operation when the deadline passes', async () => {
    const error = await withTimeout(sleep(500), 20, 'predict_churn').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(McpTimeoutError);
    expect(error).toMatchObject({
      statusCode: 504,
      code: 'MCP_UPSTREAM_TIMEOUT',
      details: { operation: 'predict_churn', timeoutMs: 20 },
    });
  });

  it('supports a custom timeout error and aborts the given controller', async () => {
    const controller = new AbortController();
    const error = await withTimeout(sleep(500), 20, 'llm-call', {
      controller,
      onTimeout: (name, ms) => new Error(`${name} exceeded ${ms}ms`),
    }).catch((e: unknown) => e);
    expect((error as Error).message).toBe('llm-call exceeded 20ms');
    expect(controller.signal.aborted).toBe(true);
    expect(controller.signal.reason).toBe(error);
  });

  it('does not leave a pending timer or an unhandled late rejection', async () => {
    const unhandled = jest.fn();
    process.on('unhandledRejection', unhandled);
    try {
      const late = sleep(40).then(() => Promise.reject(new Error('late failure')));
      await withTimeout(late, 10, 'op').catch(() => undefined);
      await sleep(60);
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off('unhandledRejection', unhandled);
    }
  });

  it('rejects invalid timeouts', () => {
    expect(() => withTimeout(Promise.resolve(1), 0, 'op')).toThrow(RangeError);
  });
});

describe('withRetry', () => {
  it('returns immediately on success', async () => {
    const fn = jest.fn().mockResolvedValue('ok');
    await expect(withRetry(fn, 3, 1)).resolves.toBe('ok');
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('retries transient errors with exponential backoff, then succeeds', async () => {
    const fn = jest
      .fn()
      .mockRejectedValueOnce(new DatabaseUnavailableError())
      .mockRejectedValueOnce(Object.assign(new Error('deadlock'), { code: 'P2034' }))
      .mockResolvedValue('ok');
    const delays: number[] = [];
    await expect(
      withRetry(fn, 3, 10, { random: () => 1, onRetry: ({ delayMs }) => delays.push(delayMs) }),
    ).resolves.toBe('ok');
    expect(fn).toHaveBeenCalledTimes(3);
    expect(delays).toEqual([10, 20]);
  });

  it('gives up after `retries` retries and rethrows the last error unchanged', async () => {
    const last = new McpUpstreamUnavailableError();
    const fn = jest.fn().mockRejectedValue(last);
    await expect(withRetry(fn, 2, 1)).rejects.toBe(last);
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it('never retries non-transient errors (validation, timeouts)', async () => {
    for (const error of [new SemanticValidationError([]), new McpTimeoutError('op', 10), new TypeError('bug')]) {
      const fn = jest.fn().mockRejectedValue(error);
      await expect(withRetry(fn, 5, 1)).rejects.toBe(error);
      expect(fn).toHaveBeenCalledTimes(1);
    }
  });

  it('caps each delay at maxBackoffMs and applies jitter', async () => {
    const fn = jest.fn().mockRejectedValue(new ConcurrencyError());
    const delays: number[] = [];
    await withRetry(fn, 4, 50, { maxBackoffMs: 120, random: () => 0, onRetry: ({ delayMs }) => delays.push(delayMs) }).catch(
      () => undefined,
    );
    // Equal jitter with random()=0 -> half of min(cap, 50 * 2^n).
    expect(delays).toEqual([25, 50, 60, 60]);
  });

  it('stops when the abort signal fires during the backoff wait', async () => {
    const controller = new AbortController();
    const fn = jest.fn().mockRejectedValue(new DatabaseUnavailableError());
    setTimeout(() => controller.abort(new Error('client disconnected')), 20);
    await expect(withRetry(fn, 5, 1_000, { signal: controller.signal })).rejects.toThrow('client disconnected');
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('never waits less than the retryAfterMs hint (e.g. an upstream Retry-After)', async () => {
    const fn = jest.fn().mockRejectedValueOnce(new DatabaseUnavailableError()).mockResolvedValue('ok');
    const delays: number[] = [];
    await withRetry(fn, 1, 1, { retryAfterMs: () => 30, random: () => 0, onRetry: ({ delayMs }) => delays.push(delayMs) });
    expect(delays).toEqual([30]);
  });

  it('supports a custom shouldRetry predicate', async () => {
    const fn = jest.fn().mockRejectedValueOnce(new Error('flaky')).mockResolvedValue('ok');
    await expect(withRetry(fn, 1, 1, { shouldRetry: (e) => (e as Error).message === 'flaky' })).resolves.toBe('ok');
  });

  it('validates arguments', async () => {
    await expect(withRetry(async () => 1, -1, 1)).rejects.toThrow(RangeError);
    await expect(withRetry(async () => 1, 1, -5)).rejects.toThrow(RangeError);
  });

  it('isTransientError recognises raw Prisma outage codes', () => {
    expect(isTransientError(Object.assign(new Error('x'), { code: 'P1001' }))).toBe(true);
    expect(isTransientError(Object.assign(new Error('x'), { code: 'P2002' }))).toBe(false);
  });
});
