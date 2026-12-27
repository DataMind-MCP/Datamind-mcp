import type { HealthIndicator } from '../ports/health.port.js';

export type ComponentStatus = 'up' | 'down';

export interface ComponentReport {
  readonly status: ComponentStatus;
  readonly critical: boolean;
  readonly latencyMs: number;
  readonly error?: string;
}

export interface ReadinessReport {
  readonly status: 'ready' | 'not_ready';
  readonly components: Readonly<Record<string, ComponentReport>>;
  /** Static facts about this instance, e.g. { mcpMode: 'demo' | 'live' }. */
  readonly info?: Readonly<Record<string, string>>;
}

/**
 * Deep readiness: all dependency checks run in parallel, each with its own
 * deadline, so one hung dependency cannot stall the load balancer probe.
 */
export class HealthService {
  private draining = false;

  constructor(
    private readonly indicators: readonly HealthIndicator[],
    private readonly checkTimeoutMs = 2_000,
    private readonly info?: Readonly<Record<string, string>>,
  ) {}

  /** Called on SIGTERM so the LB stops routing new traffic here immediately. */
  markDraining(): void {
    this.draining = true;
  }

  isDraining(): boolean {
    return this.draining;
  }

  async readiness(): Promise<ReadinessReport> {
    const entries = await Promise.all(
      this.indicators.map(async (indicator): Promise<[string, ComponentReport]> => {
        const started = performance.now();
        const signal = AbortSignal.timeout(this.checkTimeoutMs);
        let timedOut = false;
        try {
          await Promise.race([
            indicator.check(signal),
            new Promise<never>((_, reject) => {
              signal.addEventListener(
                'abort',
                () => {
                  timedOut = true;
                  reject(new Error(`timed out after ${this.checkTimeoutMs}ms`));
                },
                { once: true },
              );
            }),
          ]);
          return [indicator.name, { status: 'up', critical: indicator.critical, latencyMs: elapsed(started) }];
        } catch {
          return [
            indicator.name,
            {
              status: 'down',
              critical: indicator.critical,
              latencyMs: elapsed(started),
              // Fixed text only. This probe is unauthenticated, and driver messages can carry
              // addresses, ports, database or user names (e.g. "connect ECONNREFUSED 10.0.0.5:5432").
              error: timedOut ? `timed out after ${this.checkTimeoutMs}ms` : 'check failed',
            },
          ];
        }
      }),
    );

    const components = Object.fromEntries(entries);
    const criticalDown = entries.some(([, report]) => report.critical && report.status === 'down');
    return {
      status: this.draining || criticalDown ? 'not_ready' : 'ready',
      components,
      ...(this.info === undefined ? {} : { info: this.info }),
    };
  }
}

const elapsed = (started: number): number => Math.round(performance.now() - started);
