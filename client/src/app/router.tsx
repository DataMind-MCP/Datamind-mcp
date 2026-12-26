import { createBrowserRouter, type RouteObject } from 'react-router';
import { PageLoading } from '../components/PageLoading';
import { RouteErrorPage } from '../components/RouteErrorPage';
import { PublicOnly } from './guards';
import type { ScreenId } from './navigation';
import { SignedInShell } from './SignedInShell';

/**
 * Route tree (paths match the sidebar in navigation.ts):
 *   /login        public, outside the shell (a signed-in user is sent on)
 *   /             SignedInShell: RequireAuth + AppShell for the user's role
 *     index       Overview
 *     workspace   AI Analytics Workspace
 *     customers   Customer Analytics
 *     churn       Churn Prediction
 *     traces      Execution Traces (optionally /traces/:sessionId)
 *     history     Query History
 *     settings    Settings
 *     *           not found, inside the shell
 *
 * Every page is a separate chunk loaded on first visit (`lazy`). The shell and
 * the error pages are in the main chunk so a failed chunk load can still be
 * reported. A function, not a constant: React Router updates route objects when
 * a lazy route resolves, so every router gets its own copies.
 */
const screen = (id: ScreenId) => ({
  Component: async () => {
    const { ScreenPlaceholder } = await import('../pages/ScreenPlaceholder');
    return function ScreenRoute() {
      return <ScreenPlaceholder screen={id} />;
    };
  },
});

// A function: each route object needs its own lazy definition (see `screen`).
const traces = () => ({
  Component: async () => (await import('../features/traces/TracesPage')).TracesPage,
});

export const createPageRoutes = (): RouteObject[] => [
  {
    index: true,
    lazy: {
      Component: async () => (await import('../features/overview/OverviewPage')).OverviewPage,
    },
  },
  {
    path: 'workspace',
    lazy: {
      Component: async () => (await import('../features/workspace/WorkspacePage')).WorkspacePage,
    },
  },
  {
    path: 'customers',
    lazy: {
      Component: async () => (await import('../features/customers/CustomersPage')).CustomersPage,
    },
  },
  {
    path: 'churn',
    lazy: { Component: async () => (await import('../features/churn/ChurnPage')).ChurnPage },
  },
  { path: 'traces', lazy: traces() },
  { path: 'traces/:sessionId', lazy: traces() },
  {
    path: 'history',
    lazy: { Component: async () => (await import('../features/history/HistoryPage')).HistoryPage },
  },
  { path: 'settings', lazy: screen('settings') },
  {
    path: '*',
    lazy: { Component: async () => (await import('../pages/NotFoundPage')).NotFoundPage },
  },
];

export const createPublicRoutes = (): RouteObject[] => [
  {
    path: '/login',
    ErrorBoundary: RouteErrorPage,
    HydrateFallback: PageLoading,
    Component: PublicOnly,
    children: [
      {
        index: true,
        lazy: { Component: async () => (await import('../pages/LoginPage')).LoginPage },
      },
    ],
  },
];

/** Public routes, then the shell with a pathless boundary so page errors render inside it. */
export function buildRoutes(
  children: RouteObject[] = createPageRoutes(),
  publicRoutes: RouteObject[] = createPublicRoutes(),
): RouteObject[] {
  return [
    ...publicRoutes,
    {
      path: '/',
      Component: SignedInShell,
      ErrorBoundary: RouteErrorPage,
      HydrateFallback: PageLoading,
      children: [{ ErrorBoundary: RouteErrorPage, children }],
    },
  ];
}

export function createAppRouter() {
  return createBrowserRouter(buildRoutes());
}
