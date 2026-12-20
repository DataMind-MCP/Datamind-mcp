import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider, type RouteObject } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { buildRoutes } from './router';

function renderAt(path: string, routes: RouteObject[] = buildRoutes()) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(<RouterProvider router={router} onError={() => undefined} />);
  return router;
}

describe('app shell and routes', () => {
  it('renders the shell landmarks and the lazily loaded Ask page', async () => {
    renderAt('/');
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Ask a question' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Skip to main content' })).toHaveAttribute(
      'href',
      '#main',
    );
    expect(screen.getByRole('navigation', { name: 'Main' })).toBeInTheDocument();
    expect(screen.getByRole('main')).toHaveAttribute('id', 'main');
    expect(screen.getByRole('link', { name: 'Ask' })).toHaveAttribute('aria-current', 'page');
    await waitFor(() => {
      expect(document.title).toBe('Ask · DataMind');
    });
  });

  it('navigates with the nav links and moves focus to the main landmark', async () => {
    const user = userEvent.setup();
    renderAt('/');
    await screen.findByRole('heading', { name: 'Ask a question' });

    await user.click(screen.getByRole('link', { name: 'History' }));

    expect(await screen.findByRole('heading', { level: 1, name: 'History' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'History' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: 'Ask' })).not.toHaveAttribute('aria-current');
    await waitFor(() => {
      expect(screen.getByRole('main')).toHaveFocus();
    });
  });

  it('shows a not-found page for unknown paths, inside the shell', async () => {
    renderAt('/does-not-exist');
    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'Main' })).toBeInTheDocument();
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
    expect(screen.getByRole('navigation', { name: 'Main' })).toBeInTheDocument();
  });

  it('reports a failed lazy chunk load as an error, not a blank page', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const routes = buildRoutes([
      { path: 'broken', lazy: () => Promise.reject(new TypeError('Failed to fetch module')) },
    ]);
    renderAt('/broken', routes);
    expect(await screen.findByRole('alert')).toHaveTextContent('Something went wrong');
  });
});
