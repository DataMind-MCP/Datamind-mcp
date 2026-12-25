import type { IconName } from '../components/ui/Icon';

export interface NavItem {
  readonly to: string;
  readonly label: string;
  readonly icon: IconName;
  readonly end?: boolean;
}

/** Sidebar entries. The screen routes and their role rules are added in P6-09. */
export const NAV_ITEMS: readonly NavItem[] = [
  { to: '/', label: 'Home', icon: 'dashboard', end: true },
];
