import {
  ConcurrencyError,
  DatabaseUnavailableError,
  McpUpstreamUnavailableError,
} from '../../domain/errors/AppError.js';
import { normalizeDatabaseError } from '../database/prismaError.normalizer.js';

/**
 * Transient = retrying the same operation can succeed: database outage,
 * write conflict / deadlock, MCP server unreachable. Timeouts are NOT retried
 * by default: a slow upstream that timed out once usually times out again,
 * and retrying multiplies load at the worst moment.
 */
export function isTransientError(error: unknown): boolean {
  if (
    error instanceof DatabaseUnavailableError ||
    error instanceof ConcurrencyError ||
    error instanceof McpUpstreamUnavailableError
  ) {
    return true;
  }
  const normalized = normalizeDatabaseError(error);
  return normalized instanceof DatabaseUnavailableError || normalized instanceof ConcurrencyError;
}

export interface RetryOptions {
  readonly shouldRetry?: (error: unknown, attempt: number) => boolean;
  /** Upper bound for a single backoff delay (default 5s). */
  readonly maxBackoffMs?: number;
  /** Stops retrying (and the pending wait) when aborted, e.g. on client disconnect. */
  readonly signal?: AbortSignal;
  readonly onRetry?: (info: { readonly attempt: number; readonly delayMs: number; readonly error: unknown }) => void;
  /** Lower bound for the next delay, e.g. an upstream Retry-After hint (ms). */
  readonly retryAfterMs?: (error: unknown) => number | undefined;
  /** Injected in tests. */
  readonly random?: () => number;
}

const wait = (ms: number, signal: AbortSignal | undefined): Promise<void> =>
  new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason);
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(signal?.reason);
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });

/**
 * Runs `fn`, retrying up to `retries` more times on transient errors.
 * Delay before retry n (1-based): backoffMs * 2^(n-1), with "equal jitter"
 * (half fixed, half random) so many instances do not retry in lockstep,
 * capped at maxBackoffMs, and never shorter than `retryAfterMs(error)`.
 * The last error is rethrown unchanged.
 */
export async function withRetry<T>(
  fn: () => Promise<T>,
  retries: number,
  backoffMs: number,
  options: RetryOptions = {},
): Promise<T> {
  if (!Number.isInteger(retries) || retries < 0) throw new RangeError('retries must be a non-negative integer');
  if (!Number.isFinite(backoffMs) || backoffMs < 0) throw new RangeError('backoffMs must be >= 0');

  const shouldRetry = options.shouldRetry ?? isTransientError;
  const maxBackoff = options.maxBackoffMs ?? 5_000;
  const random = options.random ?? Math.random;

  for (let attempt = 0; ; attempt += 1) {
    if (options.signal?.aborted) throw options.signal.reason;
    try {
      return await fn();
    } catch (error) {
      if (attempt >= retries || !shouldRetry(error, attempt + 1)) throw error;
      const exponential = Math.min(maxBackoff, backoffMs * 2 ** attempt);
      const jittered = Math.round(exponential / 2 + random() * (exponential / 2));
      const delayMs = Math.max(jittered, options.retryAfterMs?.(error) ?? 0);
      options.onRetry?.({ attempt: attempt + 1, delayMs, error });
      await wait(delayMs, options.signal);
    }
  }
}
