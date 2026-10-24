import type { ITokenRepository } from '../../domain/interfaces/ITokenRepository.js';
import type { LoggerPort } from '../ports/logger.port.js';
import { systemClock, type AuthClock } from './auth.types.js';

export const CLEANUP_SKIPPED_MESSAGE = 'Token cleanup skipped: database connection unavailable';

export interface CleanupResult {
  readonly deleted: number;
  /** true when the run was skipped because the database was unreachable. */
  readonly skipped: boolean;
}

/**
 * Refresh-token retention cleanup. Idempotent, so it is safe to run on every
 * instance or from an external cron (`npm run db:cleanup-tokens`).
 *
 * A database outage is an expected, transient condition for a maintenance
 * job (boot while Postgres is still starting, failover). It is logged as a
 * single warning and the run returns 0 deleted rows, so it never reaches the
 * scheduler's "recurring job failed" error path. Any other failure (bug,
 * permissions) still throws and is reported loudly.
 */
export class CleanupExpiredTokensUseCase {
  constructor(
    private readonly deps: {
      readonly tokens: ITokenRepository;
      readonly logger: LoggerPort;
      readonly retentionDays: number;
      /** Classifier for connection-level failures (injected: keeps this layer driver-agnostic). */
      readonly isDatabaseUnavailable: (error: unknown) => boolean;
      readonly clock?: AuthClock;
    },
  ) {}

  async execute(): Promise<CleanupResult> {
    const { tokens, logger, retentionDays, isDatabaseUnavailable } = this.deps;
    const started = Date.now();
    try {
      const deleted = await tokens.deleteExpiredAndRevokedTokens(
        retentionDays,
        (this.deps.clock ?? systemClock).now(),
      );
      logger.info(
        { event: 'refresh_token_cleanup', deleted, retentionDays, durationMs: Date.now() - started },
        'refresh token cleanup finished',
      );
      return { deleted, skipped: false };
    } catch (error) {
      if (!isDatabaseUnavailable(error)) throw error;
      logger.warn(
        {
          event: 'refresh_token_cleanup_skipped',
          reason: 'database_unavailable',
          dbCode: (error as { code?: unknown } | null)?.code,
          durationMs: Date.now() - started,
        },
        CLEANUP_SKIPPED_MESSAGE,
      );
      return { deleted: 0, skipped: true };
    }
  }
}
