import { render, screen, waitFor, within } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { describe, expect, it } from 'vitest';
import { NAV_ITEMS, ROLES, navItemsFor } from './navigation';
import { buildRoutes } from './router';
import { screenInfo } from './screens';

describe('navigation', () => {
  it('has the seven Stitch sidebar entries in order', () => {
    expect(NAV_ITEMS.map((item) => item.label)).toEqual([
      'Overview',
      'AI Analytics',
      'Customer Analytics',
      'Churn Prediction',
      'Execution Traces',
      'Query History',
      'Settings',
    ]);
  });

  it('shows every screen to every role (restricted parts are gated inside screens)', () => {
    for (const role of ROLES) expect(navItemsFor(role)).toHaveLength(7);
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
  it.each(PATHS)('%s renders the %s route inside the shell, with no data', async (path, title) => {
    render(
      <RouterProvider router={createMemoryRouter(buildRoutes(), { initialEntries: [path] })} />,
    );
    expect(await screen.findByRole('heading', { level: 1, name: title })).toBeInTheDocument();
    expect(screen.getByText('Screen not built yet')).toBeInTheDocument();
    expect(screen.getAllByRole('navigation', { name: 'Main' })[0]).toBeInTheDocument();
    // No figures: a placeholder must not contain digits apart from the task id and the session id in the path.
    const main = screen.getByRole('main');
    const text = main.textContent.replace(/P6-\d{2}|Stage 4/g, '');
    expect(text).not.toMatch(/\d/);
    await waitFor(() => {
      expect(document.title).toBe(`${title} · DataMind MCP`);
    });
  });

  it('marks the active sidebar entry', async () => {
    render(
      <RouterProvider router={createMemoryRouter(buildRoutes(), { initialEntries: ['/churn'] })} />,
    );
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
    render(
      <RouterProvider router={createMemoryRouter(buildRoutes(), { initialEntries: ['/login'] })} />,
    );
    expect(await screen.findByRole('heading', { level: 1, name: 'Sign in' })).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Main' })).not.toBeInTheDocument();
  });
});
