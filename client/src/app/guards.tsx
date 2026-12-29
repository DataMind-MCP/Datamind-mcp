import type { ReactNode } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router';
import type { Role } from '../api/schemas/common';
import { ForbiddenState, LoadingState } from '../components/states/StateViews';
import { useSession } from './ServicesProvider';

function CheckingSession() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-canvas">
      <LoadingState label="Checking your session" />
    </div>
  );
}

/**
 * Route guards. They decide what the browser shows; the Host still checks the
 * token and the role on every request, so hiding something here is only a
 * convenience (Requirement 7.5).
 */

const RETURN_SECTIONS = new Set([
  'workspace',
  'customers',
  'churn',
  'traces',
  'history',
  'data-sources',
  'settings',
]);
const RETURN_ID = /^[A-Za-z0-9-]{1,64}$/;

/**
 * A path inside the app to return to after sign-in: `/`, `/<section>` or
 * `/<section>/<id>`. Anything else (another origin, `//host`, backslashes,
 * queries, unknown paths) becomes `/`.
 */
export function safeReturnTo(value: string | null | undefined): string {
  if (!value?.startsWith('/') || value.length > 200) return '/';
  if (value === '/') return value;
  const [section = '', id, ...extra] = value.slice(1).split('/');
  if (!RETURN_SECTIONS.has(section) || extra.length > 0) return '/';
  if (id !== undefined && !RETURN_ID.test(id)) return '/';
  return value;
}

/** Signed-in area: waits for the session restore, sends anonymous visitors to /login. */
export function RequireAuth({ children }: { readonly children?: ReactNode }) {
  const { status, reason } = useSession();
  const location = useLocation();
  if (status === 'restoring') return <CheckingSession />;
  if (status === 'anonymous') {
    // After an explicit sign-out the next user starts at Overview.
    const returnTo = reason === 'signed_out' ? '/' : safeReturnTo(location.pathname);
    const search = returnTo === '/' ? '' : `?returnTo=${encodeURIComponent(returnTo)}`;
    return <Navigate to={`/login${search}`} replace />;
  }
  return children ?? <Outlet />;
}

/** Content for some roles only; other roles see a "not available" state. */
export function RequireRole({
  roles,
  children,
}: {
  readonly roles: readonly Role[];
  readonly children?: ReactNode;
}) {
  const { user } = useSession();
  if (!user || !roles.includes(user.role)) return <ForbiddenState />;
  return children ?? <Outlet />;
}

/** /login: a signed-in user goes straight to the app. */
export function PublicOnly({ children }: { readonly children?: ReactNode }) {
  const { status } = useSession();
  const location = useLocation();
  if (status === 'restoring') return <CheckingSession />;
  if (status === 'authenticated') {
    const returnTo = safeReturnTo(new URLSearchParams(location.search).get('returnTo'));
    return <Navigate to={returnTo} replace />;
  }
  return children ?? <Outlet />;
}
