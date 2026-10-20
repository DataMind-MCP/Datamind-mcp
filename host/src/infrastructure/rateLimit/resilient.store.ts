/**
 * Uses the distributed store when it is healthy and the per-instance store
 * otherwise. Limits keep working during a Redis outage (scoped per instance
 * instead of cluster-wide) rather than failing open or taking the API down.
 */
import type { LoggerPort } from '../../application/ports/logger.port.js';
import type { RateLimitDecision, RateLimitRule, RateLimitStore } from '../../application/ports/rateLimit.port.js';

export class ResilientRateLimitStore implements RateLimitStore {
  private lastWarnAt = 0;

  constructor(
    private readonly primary: RateLimitStore,
    private readonly fallback: RateLimitStore,
    private readonly isPrimaryAvailable: () => boolean,
    private readonly logger: LoggerPort,
    private readonly warnIntervalMs = 30_000,
  ) {}

  async consume(rule: RateLimitRule): Promise<RateLimitDecision> {
    if (this.isPrimaryAvailable()) {
      try {
        return await this.primary.consume(rule);
      } catch (error) {
        this.warn(error);
      }
    } else {
      this.warn(new Error('primary rate-limit store not ready'));
    }
    return this.fallback.consume(rule);
  }

  /** Log at most once per interval so an outage cannot flood the logs. */
  private warn(error: unknown): void {
    const now = Date.now();
    if (now - this.lastWarnAt < this.warnIntervalMs) return;
    this.lastWarnAt = now;
    this.logger.warn(
      { component: 'rate-limit', err: { message: error instanceof Error ? error.message : String(error) } },
      'rate limiting degraded to per-instance fallback store',
    );
  }
}
