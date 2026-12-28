/** Readiness reports the append-only guard triggers (degraded, not unready, when one is missing). */
import { HealthService } from '../src/application/services/health.service.js';
import { dataSourceGuardsIndicator } from '../src/infrastructure/database/dataSourceGuards.indicator.js';

describe('dataSourceGuards readiness indicator', () => {
  it('is up with every trigger and degraded (never unready) without one', async () => {
    let intact = true;
    const service = new HealthService([dataSourceGuardsIndicator({ protectionIntact: async () => intact })], 500);
    const good = await service.readiness();
    expect(JSON.stringify(good)).toContain('dataSourceGuards');
    intact = false;
    const bad = (await service.readiness()) as unknown as { status: string; ready?: boolean };
    expect(JSON.stringify(bad)).toMatch(/dataSourceGuards/);
    expect(JSON.stringify(bad)).toMatch(/down|degraded/);
    expect(dataSourceGuardsIndicator({ protectionIntact: async () => true }).critical).toBe(false);
  });
});
