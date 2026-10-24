/**
 * In-process recurring job:
 * - never overlaps (the next run is scheduled only after the previous one ends);
 * - random jitter so N instances started together do not hit the DB at once;
 * - timers are unref'd so the job never keeps the process alive;
 * - stop() waits for an in-flight run, for graceful shutdown.
 */
import type { LoggerPort } from '../../application/ports/logger.port.js';

export interface RecurringJobOptions {
  readonly name: string;
  readonly intervalMs: number;
  readonly run: () => Promise<unknown>;
  readonly logger: LoggerPort;
  /** Fraction of intervalMs added as random delay (default 0.1). */
  readonly jitter?: number;
  /** Delay before the first run (default: one jittered interval fraction, max 60s). */
  readonly initialDelayMs?: number;
}

export interface RecurringJob {
  stop(): Promise<void>;
}

export function startRecurringJob(options: RecurringJobOptions): RecurringJob {
  const { name, intervalMs, run, logger } = options;
  const jitter = options.jitter ?? 0.1;
  let timer: NodeJS.Timeout | undefined;
  let running: Promise<void> | undefined;
  let stopped = false;

  const schedule = (delayMs: number): void => {
    if (stopped) return;
    timer = setTimeout(tick, delayMs);
    timer.unref();
  };

  const tick = (): void => {
    running = run()
      .then(() => undefined)
      .catch((error: unknown) => logger.error({ job: name, err: error }, 'recurring job failed'))
      .finally(() => {
        running = undefined;
        schedule(intervalMs + Math.floor(Math.random() * intervalMs * jitter));
      });
  };

  schedule(options.initialDelayMs ?? Math.min(60_000, Math.floor(Math.random() * intervalMs * jitter)));

  return {
    async stop() {
      stopped = true;
      if (timer) clearTimeout(timer);
      await running;
    },
  };
}
