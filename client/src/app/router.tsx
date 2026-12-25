import { createBrowserRouter, type RouteObject } from 'react-router';
import { PageLoading } from '../components/PageLoading';
import { RouteErrorPage } from '../components/RouteErrorPage';
import { AppShell } from './AppShell';

/**
 * Route tree:
 *   /            AppShell layout  (signed-in area; the auth guard is added in P6-10)
 *     index      lazily loaded pages, each a separate chunk
 *     *          not found, inside the shell
 *
 * Pages are separate chunks, loaded on first visit (`lazy`). The shell and the
 * error pages are in the main chunk so a failed chunk load can still be
 * reported. A function, not a constant: React Router updates route objects when
 * a lazy route resolves, so every router gets its own copies.
 */
export const createPageRoutes = (): RouteObject[] => [
  {
    index: true,
    lazy: { Component: async () => (await import('../pages/HomePage')).HomePage },
  },
  {
    path: '*',
    lazy: { Component: async () => (await import('../pages/NotFoundPage')).NotFoundPage },
  },
];

/** Root layout plus a pathless boundary so page errors render inside the shell. */
export function buildRoutes(children: RouteObject[] = createPageRoutes()): RouteObject[] {
  return [
    {
      path: '/',
      Component: AppShell,
      ErrorBoundary: RouteErrorPage,
      HydrateFallback: PageLoading,
      children: [{ ErrorBoundary: RouteErrorPage, children }],
    },
  ];
}

export function createAppRouter() {
  return createBrowserRouter(buildRoutes());
}
