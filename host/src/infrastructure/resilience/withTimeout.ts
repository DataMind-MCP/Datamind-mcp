import { McpTimeoutError } from '../../domain/errors/AppError.js';

export interface TimeoutOptions {
  /** Build a different error (default: McpTimeoutError(contextName, ms)). LLM calls pass LlmTimeoutError. */
  readonly onTimeout?: (contextName: string, ms: number) => Error;
  /**
   * Aborted when the deadline passes, so fetch() / MCP SDK calls that accept a
   * signal really stop instead of running on in the background.
   */
  readonly controller?: AbortController;
}

/**
 * Rejects with McpTimeoutError (504) if `promise` has not settled within `ms`.
 *
 * A promise cannot be cancelled: without `controller`, the underlying work
 * keeps running after the timeout and its result is discarded. Its late
 * rejection is still observed (Promise.race subscribes), so it never becomes
 * an unhandled rejection.
 */
export function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  contextName: string,
  options: TimeoutOptions = {},
): Promise<T> {
  if (!Number.isFinite(ms) || ms <= 0) throw new RangeError('timeout must be a positive number of milliseconds');

  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const error = options.onTimeout?.(contextName, ms) ?? new McpTimeoutError(contextName, ms);
      options.controller?.abort(error);
      reject(error);
    }, ms);
    // Never keep the process alive just for a timeout.
    timer.unref();
  });

  return Promise.race([promise, deadline]).finally(() => clearTimeout(timer));
}
