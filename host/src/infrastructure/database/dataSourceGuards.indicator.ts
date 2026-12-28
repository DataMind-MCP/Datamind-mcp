/**
 * Readiness check of the External Data Sources Extension's append-only guard
 * triggers (audit rows, connection and mapping versions, session provenance).
 * A missing or disabled trigger makes the instance degraded and every
 * data-source write fails closed with SOURCE_STORAGE_UNAVAILABLE; the internal
 * analytics keep working, so the indicator is not critical.
 *
 * The triggers stop changes through the application's database login. They
 * are not a tamper-proof audit against the database owner (the audit hash
 * chain is deferred).
 */
import type { HealthIndicator } from '../../application/ports/health.port.js';
import type { IDataSourceRepository } from '../../domain/interfaces/IDataSourceRepository.js';

export function dataSourceGuardsIndicator(repository: Pick<IDataSourceRepository, 'protectionIntact'>): HealthIndicator {
  return {
    name: 'dataSourceGuards',
    critical: false,
    async check(signal: AbortSignal): Promise<void> {
      if (signal.aborted) throw signal.reason;
      if (!(await repository.protectionIntact())) throw new Error('a data source guard trigger is missing or disabled');
    },
  };
}
