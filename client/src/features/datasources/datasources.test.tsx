import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { Role } from '../../api/schemas/common';
import { FakeHost } from '../../test/fakeHost';
import { findMainAlert, renderApp } from '../../test/renderApp';
import { DOWN_MESSAGE, NOT_CONFIGURED_MESSAGE, UNKNOWN_MESSAGE } from './DataSourcesPage';

async function open(host = new FakeHost(), role: Role = 'ADMIN') {
  const view = renderApp('/data-sources', { role, host });
  // First render also compiles the lazy page; slow while other files run in parallel.
  await screen.findByRole('heading', { level: 1, name: 'Data sources' }, { timeout: 15_000 });
  return { ...view, user: userEvent.setup() };
}

const card = (name: string) => screen.findByRole('region', { name });

type Status = 'up' | 'down' | 'unknown' | 'not_configured';

interface State {
  readonly status: Status;
  readonly latencyMs: number | null;
  readonly checkedAt: string | null;
  readonly lastUpAt: string | null;
}

const CHECKED = '2026-12-27T10:00:00.000Z';

/** The contract example with some components replaced. */
function statusHost(components: Record<string, State>) {
  const host = new FakeHost();
  const base = host.payload('system.status') as { components: Record<string, unknown> };
  host.overrides.set('system.status', {
    ...base,
    components: { ...base.components, ...components },
  });
  return host;
}

describe('Data sources (ADMIN)', () => {
  it('shows the three internal databases as connected, with latency and the checked-at time', async () => {
    const { host } = await open();
    for (const [name, database, latency] of [
      ['Host PostgreSQL', 'datamind_host', '35 ms'],
      ['Business PostgreSQL', 'datamind_business', '22 ms'],
      ['MongoDB', 'datamind_activity', '15 ms'],
    ] as const) {
      const region = await card(name);
      expect(await within(region).findByText('Connected')).toBeInTheDocument();
      expect(within(region).getByText(database)).toBeInTheDocument();
      expect(within(region).getByText(latency)).toBeInTheDocument();
      // Server-side times (REST 1.2.0), not the time the browser got the response.
      expect(within(region).queryByText('Not checked yet')).not.toBeInTheDocument();
      expect(within(region).getAllByText(/2026/).length).toBeGreaterThanOrEqual(2);
      expect(
        within(region).queryByText('Not connected since the server started'),
      ).not.toBeInTheDocument();
      expect(within(region).queryByText(DOWN_MESSAGE)).not.toBeInTheDocument();
    }
    const business = await card('Business PostgreSQL');
    expect(within(business).getByText('ds-6f4f387c9517')).toBeInTheDocument();
    expect(within(business).getByText('23 Dec 2026')).toBeInTheDocument();
    expect(screen.getByText(/The browser never connects to a database/)).toBeInTheDocument();
    expect(host.count('/system/status')).toBe(1);
  });

  it('shows activity availability from /analytics/overview', async () => {
    await open();
    const mongo = await card('MongoDB');
    // Contract example: 410 logins + 900 page views in a 7-day window.
    expect(
      await within(mongo).findByText('1,310 events in the last 7 days up to the as-of date'),
    ).toBeInTheDocument();
  });

  it('says when there are no activity events in the window', async () => {
    const host = new FakeHost();
    const base = host.payload('analytics.overview') as { activity: { days: number } };
    host.overrides.set('analytics.overview', { ...base, activity: { days: 30, daily: [] } });
    await open(host);
    const mongo = await card('MongoDB');
    expect(await within(mongo).findByText('No events in the last 30 days')).toBeInTheDocument();
  });

  it('a down database shows "Not reachable" and the sanitized message, never "Connected"', async () => {
    await open(
      statusHost({
        businessPostgres: { status: 'down', latencyMs: null, checkedAt: CHECKED, lastUpAt: null },
      }),
    );
    const business = await card('Business PostgreSQL');
    expect(await within(business).findByText('Not reachable')).toBeInTheDocument();
    expect(within(business).queryByText('Connected')).not.toBeInTheDocument();
    expect(within(business).getByText(DOWN_MESSAGE)).toBeInTheDocument();
    expect(
      within(business).getByText('Not connected since the server started'),
    ).toBeInTheDocument();
    expect(within(business).getByText('—')).toBeInTheDocument();
    // The other stores are unaffected.
    expect(within(await card('Host PostgreSQL')).getByText('Connected')).toBeInTheDocument();
  });

  it('an unreported database shows "State not reported" and explains why', async () => {
    await open(
      statusHost({
        mongodb: { status: 'unknown', latencyMs: null, checkedAt: null, lastUpAt: null },
      }),
    );
    const mongo = await card('MongoDB');
    expect(await within(mongo).findByText('State not reported')).toBeInTheDocument();
    expect(within(mongo).queryByText('Connected')).not.toBeInTheDocument();
    expect(within(mongo).getByText(UNKNOWN_MESSAGE)).toBeInTheDocument();
    expect(within(mongo).getByText('Not checked yet')).toBeInTheDocument();
  });

  it('a store without settings shows "Not configured", never "Connected"', async () => {
    await open(
      statusHost({
        mongodb: { status: 'not_configured', latencyMs: null, checkedAt: CHECKED, lastUpAt: null },
      }),
    );
    const mongo = await card('MongoDB');
    expect(await within(mongo).findByText('Not configured')).toBeInTheDocument();
    expect(within(mongo).getByText(NOT_CONFIGURED_MESSAGE)).toBeInTheDocument();
    expect(within(mongo).queryByText('Connected')).not.toBeInTheDocument();
  });

  it('"Check now" runs the checks again and shows the server-side last successful check', async () => {
    const { host, user } = await open();
    const hostDb = await card('Host PostgreSQL');
    await within(hostDb).findByText('Connected');
    expect(host.count('/system/status')).toBe(1);
    // The database goes down: the badge follows, the last successful check is kept.
    const base = host.payload('system.status') as { components: Record<string, unknown> };
    host.overrides.set('system.status', {
      ...base,
      components: {
        ...base.components,
        hostDatabase: {
          status: 'down',
          latencyMs: null,
          checkedAt: '2026-12-27T10:05:00.000Z',
          lastUpAt: '2026-12-27T10:00:00.000Z',
        },
      },
    });
    await user.click(screen.getByRole('button', { name: 'Check now' }));
    expect(await within(hostDb).findByText('Not reachable')).toBeInTheDocument();
    expect(host.count('/system/status')).toBe(2);
    expect(within(hostDb).queryByText('Connected')).not.toBeInTheDocument();
    expect(
      within(hostDb).queryByText('Not connected since the server started'),
    ).not.toBeInTheDocument();
    expect(within(hostDb).getAllByText(/2026/).length).toBeGreaterThanOrEqual(2);
  });

  it('shows the services, the synthetic dataset labels and the external sources list', async () => {
    await open();
    const services = await card('Services');
    expect(await within(services).findByText('MCP server')).toBeInTheDocument();
    expect(within(services).getByText('Optional, shared rate limits')).toBeInTheDocument();
    expect(within(services).getByText('94 ms')).toBeInTheDocument();
    expect(within(services).getByText('Down')).toBeInTheDocument();
    const dataset = await card('Dataset');
    expect(within(dataset).getByText('Live database connection')).toBeInTheDocument();
    expect(within(dataset).getByText('Synthetic dataset')).toBeInTheDocument();
    expect(within(dataset).getByText(/decision D8/)).toBeInTheDocument();
    expect(within(dataset).getByText('ds-6f4f387c9517')).toBeInTheDocument();
    expect(within(dataset).getByText('gen-1.0.0')).toBeInTheDocument();
    expect(within(dataset).getByText('20261223')).toBeInTheDocument();
    expect(within(dataset).getByText('2,000')).toBeInTheDocument();
    // External Data Sources Extension: the list replaces the earlier placeholder;
    // no form or password field is shown until "Add source" is chosen.
    const external = await card('External data sources');
    expect(await within(external).findByRole('link', { name: 'Acme billing' })).toBeInTheDocument();
    expect(within(external).queryByRole('textbox')).not.toBeInTheDocument();
    expect(screen.queryByRole('form')).not.toBeInTheDocument();
  });

  it('shows a safe error with a retry when the status call fails', async () => {
    const host = new FakeHost();
    host.failures.set('system.status', { status: 503, code: 'SERVICE_UNAVAILABLE' });
    const { user } = await open(host);
    const alert = await waitFor(findMainAlert, { timeout: 5000 });
    expect(alert).toHaveTextContent('The service is temporarily unavailable. Try again shortly.');
    expect(screen.queryByText(/raw server text/)).not.toBeInTheDocument();
    expect(screen.queryByText('Connected')).not.toBeInTheDocument();
    host.failures.delete('system.status');
    await user.click(within(alert).getByRole('button', { name: 'Try again' }));
    expect(await within(await card('Host PostgreSQL')).findByText('Connected')).toBeInTheDocument();
  });
});

describe('Data sources for other roles', () => {
  it.each(['DATA_ANALYST', 'VIEWER'] as const)(
    '%s gets the forbidden state, no sidebar entry and no status call',
    async (role) => {
      const { host } = renderApp('/data-sources', { role });
      expect(
        await screen.findByText('Not available for your role', undefined, { timeout: 15_000 }),
      ).toBeInTheDocument();
      const [nav] = screen.getAllByRole('navigation', { name: 'Main' });
      if (!nav) throw new Error('no main navigation');
      expect(within(nav).queryByRole('link', { name: 'Data Sources' })).not.toBeInTheDocument();
      expect(
        screen.queryByRole('heading', { level: 1, name: 'Data sources' }),
      ).not.toBeInTheDocument();
      expect(host.count('/system/status')).toBe(0);
    },
  );
});
