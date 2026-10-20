export interface HealthIndicator {
  readonly name: string;
  /** Critical components make the instance unready when they are down. */
  readonly critical: boolean;
  /** Resolve when healthy, reject otherwise. Must honour `signal` for cancellation. */
  check(signal: AbortSignal): Promise<void>;
}
