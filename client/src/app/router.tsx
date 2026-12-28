import { createBrowserRouter, type RouteObject } from 'react-router';
import { PageLoading } from '../components/PageLoading';
import { RouteErrorPage } from '../components/RouteErrorPage';
import { PublicOnly, RequireRole } from './guards';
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
 *     data-sources Data sources (ADMIN only: RequireRole)
 *     settings    Settings
 *     *           not found, inside the shell
 *
 * Every page is a separate chunk loaded on first visit (`lazy`). The shell and
 * the error pages are in the main chunk so a failed chunk load can still be
 * reported. Routes are built by a function, not held in a constant: React
 * Router updates route objects when a lazy route resolves, so every router
 * (and every route) gets its own lazy definition.
 */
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
  {
    // ADMIN only (`GET /system/status` is ADMIN-only); other roles get the forbidden state
    // and the page chunk is not loaded for them.
    path: 'data-sources',
    element: <RequireRole roles={['ADMIN']} />,
    children: [
      {
        index: true,
        lazy: {
          Component: async () =>
            (await import('../features/datasources/DataSourcesPage')).DataSourcesPage,
        },
      },
      {
        // External Data Sources Extension: one external source (ADMIN).
        path: ':sourceId',
        lazy: {
          Component: async () =>
            (await import('../features/datasources/external/SourceDetailPage')).SourceDetailPage,
        },
      },
    ],
  },
  {
    path: 'settings',
    lazy: {
      Component: async () => (await import('../features/settings/SettingsPage')).SettingsPage,
    },
  },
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
