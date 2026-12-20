import { useEffect, useRef } from 'react';
import { NavLink, Outlet, useLocation, useNavigation } from 'react-router';
import { ThemeSelect } from '../components/ThemeSelect';

const NAV_ITEMS = [
  { to: '/', label: 'Ask', end: true },
  { to: '/history', label: 'History', end: false },
] as const;

const navLinkClass = ({ isActive }: { isActive: boolean }) =>
  `rounded-md px-3 py-2 text-sm font-medium ${
    isActive ? 'bg-surface-muted text-fg' : 'text-fg-muted hover:text-fg'
  }`;

/** Layout for every page: skip link, header with navigation, main landmark. */
export function AppShell() {
  const location = useLocation();
  const navigation = useNavigation();
  const mainRef = useRef<HTMLElement>(null);
  const shownPath = useRef(location.pathname);

  // After client-side navigation, move focus to <main> so keyboard and
  // screen-reader users start at the new content (the browser does not do it).
  useEffect(() => {
    if (shownPath.current === location.pathname) return;
    shownPath.current = location.pathname;
    mainRef.current?.focus();
  }, [location.pathname]);

  const loading = navigation.state === 'loading';

  return (
    <div className="flex min-h-screen flex-col">
      <a
        href="#main"
        className="sr-only rounded-md bg-primary px-4 py-2 text-on-primary focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50"
      >
        Skip to main content
      </a>
      <header className="border-b border-line bg-surface shadow-sm">
        <div className="mx-auto flex max-w-content flex-wrap items-center justify-between gap-4 px-4 py-3">
          <div className="flex items-center gap-6">
            <span className="text-lg font-semibold">DataMind</span>
            <nav aria-label="Main">
              <ul className="flex gap-1">
                {NAV_ITEMS.map((item) => (
                  <li key={item.to}>
                    <NavLink to={item.to} end={item.end} className={navLinkClass}>
                      {item.label}
                    </NavLink>
                  </li>
                ))}
              </ul>
            </nav>
          </div>
          <ThemeSelect />
        </div>
        <div aria-hidden="true" className={`h-0.5 ${loading ? 'animate-pulse bg-primary' : ''}`} />
      </header>
      <main
        id="main"
        ref={mainRef}
        tabIndex={-1}
        aria-busy={loading}
        className="mx-auto w-full max-w-content flex-1 px-4 py-8 focus:outline-none"
      >
        <Outlet />
      </main>
    </div>
  );
}
