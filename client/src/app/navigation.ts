import type { IconName } from '../components/ui/Icon';

export const ROLES = ['ADMIN', 'DATA_ANALYST', 'VIEWER'] as const;
export type Role = (typeof ROLES)[number];

export type ScreenId =
  | 'overview'
  | 'workspace'
  | 'customers'
  | 'churn'
  | 'traces'
  | 'history'
  | 'data-sources'
  | 'settings';

export interface NavItem {
  readonly id: ScreenId;
  readonly to: string;
  readonly label: string;
  readonly icon: IconName;
  readonly end?: boolean;
  /** Roles that see the entry. UI hiding only: the Host checks every request. */
  readonly roles: readonly Role[];
}

/**
 * The seven-item sidebar of every Stitch screen (design section 2), in the
 * Stitch order, plus the ADMIN-only Data sources entry before Settings. Every
 * role may open the seven Stitch screens: the REST contract gives VIEWER read
 * access to overview, customers, churn overview, model metrics and its own
 * sessions, and the restricted parts (activity, prediction, system status,
 * user administration) are controls inside a screen, gated there. Data
 * sources is built only on the ADMIN-only `GET /system/status`, so the entry
 * and the route are ADMIN only.
 */
export const NAV_ITEMS: readonly NavItem[] = [
  { id: 'overview', to: '/', label: 'Overview', icon: 'dashboard', end: true, roles: ROLES },
  { id: 'workspace', to: '/workspace', label: 'AI Analytics', icon: 'sparkles', roles: ROLES },
  { id: 'customers', to: '/customers', label: 'Customer Analytics', icon: 'users', roles: ROLES },
  { id: 'churn', to: '/churn', label: 'Churn Prediction', icon: 'trendDown', roles: ROLES },
  { id: 'traces', to: '/traces', label: 'Execution Traces', icon: 'trace', roles: ROLES },
  { id: 'history', to: '/history', label: 'Query History', icon: 'history', roles: ROLES },
  {
    id: 'data-sources',
    to: '/data-sources',
    label: 'Data Sources',
    icon: 'database',
    roles: ['ADMIN'],
  },
  { id: 'settings', to: '/settings', label: 'Settings', icon: 'settings', roles: ROLES },
];

/** Entries for a role (unknown role: nothing). */
export function navItemsFor(
  role: Role | undefined,
  items: readonly NavItem[] = NAV_ITEMS,
): readonly NavItem[] {
  if (!role) return [];
  return items.filter((item) => item.roles.includes(role));
}
