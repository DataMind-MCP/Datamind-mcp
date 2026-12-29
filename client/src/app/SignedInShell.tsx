import { useState } from 'react';
import { useCapabilities } from '../api/queries';
import type { Role } from '../api/schemas/common';
import { DemoNotice } from '../components/states/StateViews';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Icon } from '../components/ui/Icon';
import { table } from '../lib/cn';
import { AppShell } from './AppShell';
import { RequireAuth } from './guards';
import { navItemsFor } from './navigation';
import { useCurrentUser, useSessionManager } from './ServicesProvider';

const ROLE_LABEL = table<Role, string>({
  ADMIN: 'Admin',
  DATA_ANALYST: 'Data analyst',
  VIEWER: 'Viewer',
});

export const roleLabel = (role: Role): string => ROLE_LABEL.get(role) ?? role;

/** Header end: who is signed in (own account only) and the sign-out button. */
export function UserMenu() {
  const user = useCurrentUser();
  const session = useSessionManager();
  const [signingOut, setSigningOut] = useState(false);
  return (
    <div className="flex items-center gap-3">
      <div className="hidden min-w-0 items-center gap-2 md:flex">
        <Icon name="user" className="text-fg-muted" />
        <span className="max-w-[16rem] truncate text-body-sm text-fg" title={user.email}>
          {user.email}
        </span>
        <Badge tone={user.role === 'ADMIN' ? 'ai' : 'neutral'}>{roleLabel(user.role)}</Badge>
      </div>
      <Button
        variant="ghost"
        size="sm"
        loading={signingOut}
        icon={<Icon name="logout" size={16} />}
        onClick={() => {
          setSigningOut(true);
          // The session clears locally even if the Host cannot be reached; the
          // guard then redirects to /login.
          void session.logout();
        }}
      >
        Sign out
      </Button>
    </div>
  );
}

/**
 * Demo mode is a Host setting (`DEMO_FALLBACK_MODE`), reported by
 * /analytics/capabilities. While it is on, every page carries the demo label;
 * each screen also labels the `dataMode` of its own responses.
 */
function DemoBanner() {
  const capabilities = useCapabilities();
  const demo = capabilities.data?.mode === 'demo' || capabilities.data?.demoFallbackMode === true;
  return demo ? <DemoNotice /> : null;
}

function ShellForUser() {
  const user = useCurrentUser();
  return (
    <AppShell items={navItemsFor(user.role)} headerEnd={<UserMenu />} banner={<DemoBanner />} />
  );
}

/** Layout route of the signed-in area. */
export function SignedInShell() {
  return (
    <RequireAuth>
      <ShellForUser />
    </RequireAuth>
  );
}
