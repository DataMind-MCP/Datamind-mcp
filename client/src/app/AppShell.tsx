import { useEffect, useRef, useState, type ReactNode } from 'react';
import { NavLink, Outlet, useLocation, useNavigation } from 'react-router';
import { cn } from '../lib/cn';
import { Icon } from '../components/ui/Icon';
import { NAV_ITEMS, type NavItem } from './navigation';

const FOCUSABLE = 'a[href], button:not([disabled])';

interface AppShellProps {
  /** Sidebar entries; defaults to NAV_ITEMS (tests and role filtering pass their own). */
  readonly items?: readonly NavItem[];
  /** Right side of the header (user menu, status). */
  readonly headerEnd?: ReactNode;
  /** Persistent notice at the top of every page (the demo-mode label). */
  readonly banner?: ReactNode;
}

function NavList({
  items,
  onNavigate,
}: {
  readonly items: readonly NavItem[];
  readonly onNavigate?: () => void;
}) {
  return (
    <ul className="flex flex-col gap-0.5">
      {items.map((item) => (
        <li key={item.to}>
          <NavLink
            to={item.to}
            end={item.end ?? false}
            onClick={onNavigate}
            className={({ isActive }) =>
              cn(
                'flex items-center gap-3 rounded-md px-3 py-2 text-body-md transition-colors',
                isActive
                  ? 'bg-surface-raised text-fg'
                  : 'text-fg-muted hover:bg-surface hover:text-fg',
              )
            }
          >
            <Icon name={item.icon} />
            {item.label}
          </NavLink>
        </li>
      ))}
    </ul>
  );
}

function Brand() {
  return (
    <div className="flex items-center gap-2.5 px-3">
      <span
        aria-hidden="true"
        className="flex h-8 w-8 items-center justify-center rounded-lg border border-line bg-surface font-mono text-mono-label text-accent"
      >
        DM
      </span>
      <span className="text-title-md text-fg">DataMind MCP</span>
    </div>
  );
}

/**
 * Layout for every signed-in page (DESIGN.md "Layout & Spacing"):
 * - >= 1024 px: persistent sidebar (navy #111520) beside the content;
 * - < 1024 px: the sidebar becomes a drawer opened from the header menu button
 *   (modal: focus moves in, Tab stays inside, Escape or a link closes it and
 *   focus returns to the button).
 * Skip link first; focus moves to <main> after each client-side navigation.
 */
export function AppShell({ items = NAV_ITEMS, headerEnd, banner }: AppShellProps) {
  const location = useLocation();
  const navigation = useNavigation();
  const mainRef = useRef<HTMLElement>(null);
  const shownPath = useRef(location.pathname);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  const drawer = useRef<HTMLDivElement>(null);

  // An automatic redirect (state.keepFocus, e.g. /traces opening the newest
  // session) is not the user's navigation: the keyboard position stays put.
  const keepFocus = (location.state as { keepFocus?: unknown } | null)?.keepFocus === true;
  useEffect(() => {
    if (shownPath.current === location.pathname) return;
    shownPath.current = location.pathname;
    if (!keepFocus) mainRef.current?.focus();
  }, [location.pathname, keepFocus]);

  useEffect(() => {
    if (!drawerOpen) return undefined;
    const opener = menuButton.current;
    drawer.current?.querySelector<HTMLElement>(FOCUSABLE)?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setDrawerOpen(false);
        return;
      }
      if (event.key !== 'Tab' || !drawer.current) return;
      const focusable = [...drawer.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
      const first = focusable[0];
      const last = focusable.at(-1);
      if (!first || !last) return;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      opener?.focus();
    };
  }, [drawerOpen]);

  const loading = navigation.state === 'loading';
  const closeDrawer = () => {
    setDrawerOpen(false);
  };

  return (
    <div className="min-h-screen bg-canvas lg:grid lg:grid-cols-[15rem_1fr]">
      <a
        href="#main"
        className="sr-only rounded-md bg-primary-solid px-4 py-2 text-on-primary focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50"
      >
        Skip to main content
      </a>

      {/* Persistent sidebar (desktop). */}
      <aside className="sticky top-0 hidden h-screen flex-col gap-6 border-r border-line bg-nav py-5 lg:flex">
        <Brand />
        <nav aria-label="Main" className="px-2">
          <NavList items={items} />
        </nav>
      </aside>

      {/* Drawer (tablet and mobile). */}
      {drawerOpen ? (
        <div className="fixed inset-0 z-40 lg:hidden">
          <button
            type="button"
            tabIndex={-1}
            aria-hidden="true"
            className="absolute inset-0 h-full w-full cursor-default bg-canvas/80"
            onClick={closeDrawer}
          />
          <div
            ref={drawer}
            id="nav-drawer"
            role="dialog"
            aria-modal="true"
            aria-label="Navigation"
            className="relative flex h-full w-64 flex-col gap-6 border-r border-line bg-nav py-5"
          >
            <div className="flex items-center justify-between pr-3">
              <Brand />
              <button
                type="button"
                aria-label="Close navigation"
                onClick={closeDrawer}
                className="rounded-md p-1.5 text-fg-muted hover:bg-surface hover:text-fg"
              >
                <Icon name="close" />
              </button>
            </div>
            <nav aria-label="Main" className="px-2">
              <NavList items={items} onNavigate={closeDrawer} />
            </nav>
          </div>
        </div>
      ) : null}

      <div className="flex min-w-0 flex-col">
        <header className="sticky top-0 z-30 border-b border-line bg-canvas">
          <div className="flex h-14 items-center justify-between gap-4 px-4 md:px-6">
            <div className="flex items-center gap-3">
              <button
                ref={menuButton}
                type="button"
                aria-label="Open navigation"
                aria-expanded={drawerOpen}
                aria-controls="nav-drawer"
                onClick={() => {
                  setDrawerOpen(true);
                }}
                className="rounded-md p-1.5 text-fg-muted hover:bg-surface hover:text-fg lg:hidden"
              >
                <Icon name="menu" />
              </button>
              <span className="text-title-md text-fg lg:hidden">DataMind MCP</span>
            </div>
            <div className="flex items-center gap-2">{headerEnd}</div>
          </div>
          <div
            aria-hidden="true"
            className={cn('h-0.5', loading ? 'animate-pulse bg-accent' : null)}
          />
        </header>
        <main
          id="main"
          ref={mainRef}
          tabIndex={-1}
          aria-busy={loading}
          className="mx-auto w-full max-w-content flex-1 px-4 py-6 focus:outline-none md:px-6"
        >
          {banner ? <div className="mb-6">{banner}</div> : null}
          <Outlet />
        </main>
      </div>
    </div>
  );
}
