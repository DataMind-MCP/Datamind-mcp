/** Counts in-flight HTTP requests so shutdown can wait for them to drain. */
export class InflightTracker {
  private count = 0;
  private waiters: Array<() => void> = [];

  start(): void {
    this.count += 1;
  }

  finish(): void {
    this.count = Math.max(0, this.count - 1);
    if (this.count === 0) {
      const waiters = this.waiters;
      this.waiters = [];
      for (const resolve of waiters) resolve();
    }
  }

  get inflight(): number {
    return this.count;
  }

  /** Graceful-shutdown drain: wait (bounded) for in-flight requests. Alias of waitForIdle. */
  drain(timeoutMs: number): Promise<boolean> {
    return this.waitForIdle(timeoutMs);
  }

  /** Resolves true when idle, false when the timeout expires first. */
  waitForIdle(timeoutMs: number): Promise<boolean> {
    if (this.count === 0) return Promise.resolve(true);
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve(false), timeoutMs);
      timer.unref();
      this.waiters.push(() => {
        clearTimeout(timer);
        resolve(true);
      });
    });
  }
}
