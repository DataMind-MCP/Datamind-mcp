export interface RateLimitRule {
  /** Fully-qualified bucket key, e.g. "ip:203.0.113.7". */
  readonly key: string;
  readonly limit: number;
  readonly windowMs: number;
}

export interface RateLimitDecision {
  readonly allowed: boolean;
  readonly limit: number;
  readonly remaining: number;
  /** Milliseconds until the oldest request in the window expires (a slot frees up). */
  readonly resetMs: number;
  /** true when the shared store was unavailable and a per-instance fallback decided. */
  readonly degraded: boolean;
}

/** Atomic sliding-window counter. Implementations must be safe across instances. */
export interface RateLimitStore {
  consume(rule: RateLimitRule): Promise<RateLimitDecision>;
}
