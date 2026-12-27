import { table } from '../lib/cn';
import type { ScreenId } from './navigation';

export interface ScreenInfo {
  readonly title: string;
  /** Phase 6 task that builds the screen. */
  readonly task: string;
  /** Stitch reference folder under design-preference/. */
  readonly stitch: string;
  /** Host endpoints (REST contract ids) the screen uses. */
  readonly sources: readonly string[];
}

/** Screen-to-task mapping of the Phase 6 spec (design section 2). No data here. */
const SCREENS = table<ScreenId | 'login', ScreenInfo>({
  login: {
    title: 'Sign in',
    task: 'P6-10',
    stitch: 'login',
    sources: ['auth.login', 'auth.refresh', 'auth.me'],
  },
  overview: {
    title: 'Overview',
    task: 'P6-14',
    stitch: 'overview_dashboard',
    sources: [
      'analytics.overview',
      'churn.overview',
      'churn.modelMetrics',
      'analytics.sessions.list',
    ],
  },
  workspace: {
    title: 'AI Analytics Workspace',
    task: 'P6-12',
    stitch: 'ai_analytics_workspace',
    sources: ['analytics.query', 'analytics.capabilities', 'analytics.sessions.list'],
  },
  customers: {
    title: 'Customer Analytics',
    task: 'P6-15',
    stitch: 'customer_analytics',
    sources: ['customers.list', 'customers.detail', 'customers.activity'],
  },
  churn: {
    title: 'Churn Prediction',
    task: 'P6-16',
    stitch: 'churn_prediction',
    sources: ['churn.overview', 'churn.modelMetrics', 'churn.predict'],
  },
  traces: {
    title: 'Execution Traces',
    task: 'P6-13',
    stitch: 'execution_traces',
    sources: ['analytics.sessions.trace', 'analytics.sessions.detail'],
  },
  history: {
    title: 'Query History',
    task: 'P6-13',
    stitch: 'query_history',
    sources: ['analytics.sessions.list', 'analytics.sessions.detail'],
  },
  'data-sources': {
    title: 'Data sources',
    task: 'Data sources (ADMIN, after P6-18)',
    stitch: 'settings',
    sources: ['system.status', 'analytics.overview'],
  },
  settings: {
    title: 'Settings',
    task: 'P6-17',
    stitch: 'settings',
    sources: ['auth.me', 'system.status', 'admin.users.*'],
  },
});

export function screenInfo(id: ScreenId | 'login'): ScreenInfo {
  const info = SCREENS.get(id);
  if (!info) throw new Error(`unknown screen ${id}`);
  return info;
}
