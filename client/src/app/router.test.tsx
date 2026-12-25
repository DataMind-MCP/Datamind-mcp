import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider, type RouteObject } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { buildRoutes } from './router';

function renderAt(path: string, routes: RouteObject[] = buildRoutes()) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(<RouterProvider router={router} onError={() => undefined} />);
  return router;
}

function desktopNav(): HTMLElement {
  const nav = screen.getAllByRole('navigation', { name: 'Main' })[0];
  if (!nav) throw new Error('no main navigation');
  return nav;
}

describe('app shell and routes', () => {
  it('renders the shell landmarks and the lazily loaded start page', async () => {
    renderAt('/');
    expect(
      await screen.findByRole('heading', { level: 1, name: 'DataMind MCP' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Skip to main content' })).toHaveAttribute(
      'href',
      '#main',
    );
    expect(desktopNav()).toBeInTheDocument();
    expect(screen.getByRole('main')).toHaveAttribute('id', 'main');
    expect(screen.getByRole('banner')).toBeInTheDocument();
    expect(within(desktopNav()).getByRole('link', { name: 'Home' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await waitFor(() => {
      expect(document.title).toBe('Home · DataMind MCP');
    });
  });

  it('shows a not-found page for unknown paths, inside the shell', async () => {
    renderAt('/does-not-exist');
    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeInTheDocument();
    expect(desktopNav()).toBeInTheDocument();
  });

  it('catches a page error inside the shell without showing internals', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const Boom = () => {
      throw new Error('secret internal detail');
    };
    renderAt('/boom', buildRoutes([{ path: 'boom', Component: Boom }]));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Something went wrong');
    expect(screen.getByRole('button', { name: 'Reload page' })).toBeInTheDocument();
    // The shell (navigation) survives a page error.
    expect(desktopNav()).toBeInTheDocument();
  });

  it('reports a failed lazy chunk load as an error, not a blank page', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const routes = buildRoutes([
      { path: 'broken', lazy: () => Promise.reject(new TypeError('Failed to fetch module')) },
    ]);
    renderAt('/broken', routes);
    expect(await screen.findByRole('alert')).toHaveTextContent('Something went wrong');
  });

  it('moves focus to <main> after client-side navigation', async () => {
    const router = renderAt(
      '/',
      buildRoutes([
        { index: true, Component: () => <h1>Start</h1> },
        { path: 'other', Component: () => <h1>Other</h1> },
      ]),
    );
    await screen.findByRole('heading', { name: 'Start' });
    expect(screen.getByRole('main')).not.toHaveFocus();
    await act(async () => {
      await router.navigate('/other');
    });
    expect(await screen.findByRole('heading', { name: 'Other' })).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByRole('main')).toHaveFocus();
    });
  });
});

describe('responsive navigation drawer', () => {
  it('opens from the header, keeps focus inside, closes with Escape and returns focus', async () => {
    const user = userEvent.setup();
    renderAt('/');
    await screen.findByRole('heading', { level: 1, name: 'DataMind MCP' });
    const open = screen.getByRole('button', { name: 'Open navigation' });
    expect(open).toHaveAttribute('aria-expanded', 'false');

    await user.click(open);
    const drawer = screen.getByRole('dialog', { name: 'Navigation' });
    expect(drawer).toHaveAttribute('aria-modal', 'true');
    expect(open).toHaveAttribute('aria-expanded', 'true');
    const links = within(drawer).getAllByRole('link');
    const close = within(drawer).getByRole('button', { name: 'Close navigation' });
    expect(close).toHaveFocus();

    // Tab cycles inside the drawer.
    for (let i = 0; i < links.length + 2; i += 1) await user.tab();
    expect(drawer).toContainElement(document.activeElement as HTMLElement);

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'Navigation' })).not.toBeInTheDocument();
    expect(open).toHaveFocus();
  });

  it('closes when a link is chosen', async () => {
    const user = userEvent.setup();
    renderAt('/missing');
    await screen.findByRole('heading', { name: 'Page not found' });
    await user.click(screen.getByRole('button', { name: 'Open navigation' }));
    const drawer = screen.getByRole('dialog', { name: 'Navigation' });
    await user.click(within(drawer).getByRole('link', { name: 'Home' }));
    expect(screen.queryByRole('dialog', { name: 'Navigation' })).not.toBeInTheDocument();
    expect(
      await screen.findByRole('heading', { level: 1, name: 'DataMind MCP' }),
    ).toBeInTheDocument();
  });

  it('uses the responsive layout classes: persistent sidebar from 1024 px, drawer button below', async () => {
    renderAt('/');
    await screen.findByRole('heading', { level: 1, name: 'DataMind MCP' });
    const sidebar = desktopNav().closest('aside');
    expect(sidebar).toHaveClass('hidden', 'lg:flex');
    expect(screen.getByRole('button', { name: 'Open navigation' })).toHaveClass('lg:hidden');
  });
});
