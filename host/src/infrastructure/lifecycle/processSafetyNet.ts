/**
 * Process-level safety net.
 *
 * - SIGTERM / SIGINT: graceful shutdown with exit code 0; a second signal forces exit(1).
 * - uncaughtException / unhandledRejection: the process state is unknown, so
 *   log at fatal, drain in-flight requests, then exit(1) so the orchestrator
 *   replaces the instance. If a fatal error happens while a normal shutdown is
 *   already draining, the final exit code is raised to 1 instead of being lost.
 */
import type { Logger } from 'pino';

export interface ShutdownController {
  /** Starts the shutdown once; later calls are ignored. */
  shutdown(reason: string): Promise<void>;
  /** Exit code the shutdown will finish with. */
  readonly exitCode: number;
}

export interface ProcessLike {
  on(event: 'SIGTERM' | 'SIGINT', listener: () => void): unknown;
  on(event: 'uncaughtException', listener: (error: Error) => void): unknown;
  on(event: 'unhandledRejection', listener: (reason: unknown) => void): unknown;
  exit(code: number): never;
}

export function installProcessSafetyNet(options: {
  readonly process: ProcessLike;
  readonly logger: Pick<Logger, 'fatal' | 'warn'>;
  /** Runs the drain + cleanup and finally calls exit(code). */
  readonly runShutdown: (reason: string, getExitCode: () => number) => Promise<void>;
}): ShutdownController {
  const { process: proc, logger, runShutdown } = options;
  let started = false;
  let exitCode = 0;

  const controller: ShutdownController = {
    get exitCode() {
      return exitCode;
    },
    async shutdown(reason: string) {
      if (started) return;
      started = true;
      await runShutdown(reason, () => exitCode);
    },
  };

  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    proc.on(signal, () => {
      if (started) {
        logger.warn({ signal }, 'second signal received; forcing exit');
        proc.exit(1);
      }
      void controller.shutdown(signal);
    });
  }

  const fatal = (reason: 'uncaughtException' | 'unhandledRejection', err: unknown): void => {
    logger.fatal({ err, reason, alreadyShuttingDown: started }, reason === 'uncaughtException' ? 'uncaught exception' : 'unhandled promise rejection');
    exitCode = 1;
    void controller.shutdown(reason);
  };
  proc.on('uncaughtException', (error) => fatal('uncaughtException', error));
  proc.on('unhandledRejection', (reason) => fatal('unhandledRejection', reason));

  return controller;
}
