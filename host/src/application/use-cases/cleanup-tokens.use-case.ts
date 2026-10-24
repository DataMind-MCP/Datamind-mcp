import type { ITokenRepository } from '../../domain/interfaces/ITokenRepository.js';
import type { LoggerPort } from '../ports/logger.port.js';
import { systemClock, type AuthClock } from './auth.types.js';

/**
 * Refresh-token retention cleanup. Idempotent, so it is safe to run on every
 * instance or from an external cron (`npm run db:cleanup-tokens`).
 */
export class CleanupExpiredTokensUseCase {
  constructor(
    private readonly deps: {
      readonly tokens: ITokenRepository;
      readonly logger: LoggerPort;
      readonly retentionDays: number;
      readonly clock?: AuthClock;
    },
  ) {}

  async execute(): Promise<{ readonly deleted: number }> {
    const { tokens, logger, retentionDays } = this.deps;
    const started = Date.now();
    const deleted = await tokens.deleteExpiredAndRevokedTokens(retentionDays, (this.deps.clock ?? systemClock).now());
    logger.info(
      { event: 'refresh_token_cleanup', deleted, retentionDays, durationMs: Date.now() - started },
      'refresh token cleanup finished',
    );
    return { deleted };
  }
}
