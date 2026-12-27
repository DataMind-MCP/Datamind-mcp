import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderApp } from '../test/renderApp';
import { NAV_ITEMS, ROLES, navItemsFor } from './navigation';
import { screenInfo } from './screens';

describe('navigation', () => {
  it('has the seven Stitch sidebar entries in order, with Data Sources before Settings', () => {
    expect(NAV_ITEMS.map((item) => item.label)).toEqual([
      'Overview',
      'AI Analytics',
      'Customer Analytics',
      'Churn Prediction',
      'Execution Traces',
      'Query History',
      'Data Sources',
      'Settings',
    ]);
  });

  it('shows the seven Stitch screens to every role and Data Sources to ADMIN only', () => {
    for (const role of ROLES) {
      const labels = navItemsFor(role).map((item) => item.label);
      expect(labels).toHaveLength(role === 'ADMIN' ? 8 : 7);
      if (role === 'ADMIN') expect(labels).toContain('Data Sources');
      else expect(labels).not.toContain('Data Sources');
    }
    expect(navItemsFor(undefined)).toEqual([]);
  });

  it('filters entries by role when an entry is restricted', () => {
    const items = [
      ...NAV_ITEMS,
      {
        id: 'settings' as const,
        to: '/admin',
        label: 'Admin only',
        icon: 'shield' as const,
        roles: ['ADMIN' as const],
      },
    ];
    expect(navItemsFor('ADMIN', items).map((i) => i.label)).toContain('Admin only');
    expect(navItemsFor('VIEWER', items).map((i) => i.label)).not.toContain('Admin only');
  });
});

const PATHS: [path: string, title: string][] = [
  ['/', screenInfo('overview').title],
  ['/workspace', screenInfo('workspace').title],
  ['/customers', screenInfo('customers').title],
  ['/churn', screenInfo('churn').title],
  ['/traces', screenInfo('traces').title],
  ['/traces/6f0f8a0e-0000-4000-8000-000000000101', screenInfo('traces').title],
  ['/history', screenInfo('history').title],
  ['/settings', screenInfo('settings').title],
];

describe('routes for the eight screens', () => {
  it.each(PATHS)('%s renders the %s screen inside the shell', async (path, title) => {
    renderApp(path, { role: 'VIEWER' });
    // Pages are lazy chunks; the first render in a file also compiles them, which can
    // take more than 5 s while the other 28 test files run in parallel.
    expect(
      await screen.findByRole('heading', { level: 1, name: title }, { timeout: 15_000 }),
    ).toBeInTheDocument();
    expect(screen.getAllByRole('navigation', { name: 'Main' })[0]).toBeInTheDocument();
    // Every screen is built: no Stage 3 placeholder is left.
    expect(screen.queryByText('Screen not built yet')).not.toBeInTheDocument();
    await waitFor(() => {
      expect(document.title).toBe(`${title} · DataMind MCP`);
    });
  });

  it('marks the active sidebar entry', async () => {
    renderApp('/churn', { role: 'DATA_ANALYST' });
    await screen.findByRole('heading', { level: 1, name: 'Churn Prediction' });
    const [nav] = screen.getAllByRole('navigation', { name: 'Main' });
    if (!nav) throw new Error('no main navigation');
    expect(within(nav).getByRole('link', { name: 'Churn Prediction' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(within(nav).getByRole('link', { name: 'Overview' })).not.toHaveAttribute('aria-current');
  });

  it('/login is outside the shell (no sidebar)', async () => {
    renderApp('/login');
    expect(
      await screen.findByRole('heading', { name: 'Sign in to your workspace' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Main' })).not.toBeInTheDocument();
  });
});
