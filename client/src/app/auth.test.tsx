import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ACCOUNTS, FakeHost, accountFor } from '../test/fakeHost';
import { findMainAlert, renderApp } from '../test/renderApp';
import { RequireRole, safeReturnTo } from './guards';
import { buildRoutes } from './router';
import { roleLabel } from './SignedInShell';

async function signInWithForm(email: string, password: string) {
  const user = userEvent.setup();
  await screen.findByRole('heading', { name: 'Sign in to your workspace' });
  await user.type(screen.getByLabelText('Work email'), email);
  await user.type(screen.getByLabelText('Password'), password);
  await user.click(screen.getByRole('button', { name: /Sign in to Workspace/ }));
  return user;
}

describe('route guards', () => {
  it('sends a signed-out visitor to /login and remembers a safe return path', async () => {
    const { router } = renderApp('/customers');
    expect(
      await screen.findByRole('heading', { name: 'Sign in to your workspace' }),
    ).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/login');
    expect(router.state.location.search).toBe('?returnTo=%2Fcustomers');
    expect(screen.queryByRole('navigation', { name: 'Main' })).not.toBeInTheDocument();
  });

  it('shows a session check while the cookie restore runs, then the app', async () => {
    const host = new FakeHost();
    let release: () => void = () => undefined;
    host.refreshGate = new Promise((resolve) => {
      release = resolve;
    });
    renderApp('/', { role: 'VIEWER', host });
    expect(await screen.findByText('Checking your session')).toBeInTheDocument();
    act(() => {
      release();
    });
    expect(await screen.findByRole('heading', { level: 1, name: 'Overview' })).toBeInTheDocument();
  });

  it('sends a signed-in user away from /login', async () => {
    const { router } = renderApp('/login?returnTo=%2Fchurn', { role: 'ADMIN' });
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Churn Prediction' }),
    ).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/churn');
  });

  it.each([
    ['/customers', '/customers'],
    [
      '/traces/3f6c1a52-8d1e-4f7b-9a3c-2b5e7d9f0a14',
      '/traces/3f6c1a52-8d1e-4f7b-9a3c-2b5e7d9f0a14',
    ],
    ['//evil.example', '/'],
    ['https://evil.example/', '/'],
    ['/\\evil.example', '/'],
    ['/login', '/'],
    ['/customers?x=1', '/'],
    ['/unknown', '/'],
    [null, '/'],
  ])('safeReturnTo(%s) is %s', (value, expected) => {
    expect(safeReturnTo(value)).toBe(expected);
  });

  it('RequireRole shows a forbidden state to other roles (the Host still enforces it)', async () => {
    const routes = buildRoutes([
      {
        path: 'admin-only',
        element: (
          <RequireRole roles={['ADMIN']}>
            <p>admin content</p>
          </RequireRole>
        ),
      },
    ]);
    renderApp('/admin-only', { role: 'VIEWER', routes });
    expect(await screen.findByText('Not available for your role')).toBeInTheDocument();
    expect(screen.queryByText('admin content')).not.toBeInTheDocument();
  });

  it('RequireRole renders the content for an allowed role', async () => {
    const routes = buildRoutes([
      {
        path: 'admin-only',
        element: (
          <RequireRole roles={['ADMIN']}>
            <p>admin content</p>
          </RequireRole>
        ),
      },
    ]);
    renderApp('/admin-only', { role: 'ADMIN', routes });
    expect(await screen.findByText('admin content')).toBeInTheDocument();
  });
});

describe('Login screen', () => {
  it('signs in against the API, returns to the requested page and shows the user', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const { router, host } = renderApp('/customers');
    await signInWithForm(ACCOUNTS.DATA_ANALYST.email, ACCOUNTS.DATA_ANALYST.password);
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Customer Analytics' }),
    ).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/customers');
    const banner = screen.getAllByRole('banner')[0];
    if (!banner) throw new Error('no header');
    expect(within(banner).getByText(ACCOUNTS.DATA_ANALYST.email)).toBeInTheDocument();
    expect(within(banner).getByText('Data analyst')).toBeInTheDocument();
    expect(host.count('/auth/login')).toBe(1);
    expect(setItem).not.toHaveBeenCalled();
    expect(localStorage.length + sessionStorage.length).toBe(0);
    expect(document.cookie).toBe('');
  });

  it('shows "Authenticating…" and blocks a second submit while the request runs', async () => {
    const host = new FakeHost();
    let release: () => void = () => undefined;
    host.loginGate = new Promise((resolve) => {
      release = resolve;
    });
    renderApp('/login', { host });
    await signInWithForm(ACCOUNTS.VIEWER.email, ACCOUNTS.VIEWER.password);
    const busy = await screen.findByRole('button', { name: /Authenticating…/ });
    expect(busy).toBeDisabled();
    expect(busy).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByLabelText('Work email')).toBeDisabled();
    act(() => {
      release();
    });
    expect(await screen.findByRole('heading', { level: 1, name: 'Overview' })).toBeInTheDocument();
    expect(host.count('/auth/login')).toBe(1);
  });

  it('rejects invalid credentials with a safe message and clears the password', async () => {
    const { router } = renderApp('/login');
    await signInWithForm(ACCOUNTS.VIEWER.email, 'not-the-password');
    const alert = await findMainAlert();
    expect(alert).toHaveTextContent(
      'The email or password is incorrect, or the account is deactivated.',
    );
    expect(alert).not.toHaveTextContent('raw server text');
    expect(screen.getByLabelText('Password')).toHaveValue('');
    expect(screen.getByLabelText('Password')).toHaveFocus();
    expect(screen.getByLabelText('Work email')).toHaveValue(ACCOUNTS.VIEWER.email);
    expect(router.state.location.pathname).toBe('/login');
  });

  it('gives a deactivated account the same message (no account enumeration)', async () => {
    const host = new FakeHost();
    host.deactivate('DATA_ANALYST');
    renderApp('/login', { host });
    await signInWithForm(ACCOUNTS.DATA_ANALYST.email, ACCOUNTS.DATA_ANALYST.password);
    expect(await findMainAlert()).toHaveTextContent(
      'The email or password is incorrect, or the account is deactivated.',
    );
  });

  it('shows the rate limit with the Retry-After wait', async () => {
    const host = new FakeHost();
    host.loginLimited = 840;
    renderApp('/login', { host });
    await signInWithForm(ACCOUNTS.VIEWER.email, ACCOUNTS.VIEWER.password);
    expect(await findMainAlert()).toHaveTextContent(
      'Too many sign-in attempts. Try again in 14 minutes.',
    );
  });

  it('explains an unavailable Host', async () => {
    const host = new FakeHost();
    host.down = true;
    renderApp('/login', { host });
    await signInWithForm(ACCOUNTS.VIEWER.email, ACCOUNTS.VIEWER.password);
    expect(await findMainAlert()).toHaveTextContent(
      'DataMind MCP cannot be reached. Check your connection and try again.',
    );
  });

  it('validates the fields before calling the Host', async () => {
    const { host } = renderApp('/login');
    const user = userEvent.setup();
    await screen.findByRole('heading', { name: 'Sign in to your workspace' });
    await user.type(screen.getByLabelText('Work email'), 'not-an-email');
    await user.type(screen.getByLabelText('Password'), 'short');
    await user.click(screen.getByRole('button', { name: /Sign in to Workspace/ }));
    expect(screen.getByLabelText('Work email')).toHaveAccessibleDescription(
      'Enter your work email address.',
    );
    expect(screen.getByLabelText('Work email')).toHaveFocus();
    await user.clear(screen.getByLabelText('Work email'));
    await user.type(screen.getByLabelText('Work email'), ACCOUNTS.VIEWER.email);
    await user.click(screen.getByRole('button', { name: /Sign in to Workspace/ }));
    expect(screen.getByLabelText('Password')).toHaveAccessibleDescription(
      'Enter your password (8 to 128 characters).',
    );
    expect(host.count('/auth/login')).toBe(0);
  });

  it('toggles password visibility', async () => {
    renderApp('/login');
    const user = userEvent.setup();
    await screen.findByRole('heading', { name: 'Sign in to your workspace' });
    const password = screen.getByLabelText('Password');
    expect(password).toHaveAttribute('type', 'password');
    await user.click(screen.getByRole('button', { name: 'Show password' }));
    expect(password).toHaveAttribute('type', 'text');
    await user.click(screen.getByRole('button', { name: 'Hide password' }));
    expect(password).toHaveAttribute('type', 'password');
  });

  it('follows the Stitch layout without the omitted features', async () => {
    renderApp('/login');
    expect(
      await screen.findByRole('heading', { level: 1, name: 'DataMind MCP' }),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Intelligent Analytics. Connected Data. Better Decisions.'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Forgot password/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Remember this device/)).not.toBeInTheDocument();
    expect(screen.queryByText(/SOC 2/)).not.toBeInTheDocument();
  });
});

describe('sign-out and session end', () => {
  it('signs out through the Host and returns to Login with a notice', async () => {
    const { host, router, services } = renderApp('/churn', { role: 'ADMIN' });
    await screen.findByRole('heading', { level: 1, name: 'Churn Prediction' });
    services.queryClient.setQueryData(['dm', 'system', 'status'], { cached: true });
    await userEvent.setup().click(screen.getByRole('button', { name: 'Sign out' }));
    expect(await screen.findByText('You have signed out.')).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/login');
    expect(router.state.location.search).toBe('');
    expect(host.count('/auth/logout')).toBe(1);
    expect(services.session.getAccessToken()).toBeUndefined();
    expect(services.queryClient.getQueryCache().getAll()).toHaveLength(0);
  });

  it('a failed refresh lands on Login with an explanation and the return path', async () => {
    const { host, router, services } = renderApp('/history', { role: 'VIEWER' });
    await screen.findByRole('heading', { level: 1, name: 'Query History' });
    host.cookie = null;
    await act(async () => {
      await services.session.refresh();
    });
    expect(
      await screen.findByText('Your session has ended. Sign in again to continue.'),
    ).toBeInTheDocument();
    expect(router.state.location.search).toBe('?returnTo=%2Fhistory');
  });

  it('a reuse detection lands on Login with the security notice', async () => {
    const { host, services } = renderApp('/', { role: 'DATA_ANALYST' });
    await screen.findByRole('heading', { level: 1, name: 'Overview' });
    host.reuseDetected = true;
    await act(async () => {
      await services.session.refresh();
    });
    expect(
      await screen.findByText(
        'For your security, every session of this account was signed out. Sign in again.',
      ),
    ).toBeInTheDocument();
  });
});

describe('three roles', () => {
  it.each([
    ['ADMIN', 'Admin'],
    ['DATA_ANALYST', 'Data analyst'],
    ['VIEWER', 'Viewer'],
  ] as const)(
    '%s sees the seven Stitch entries (plus Data Sources for ADMIN) and its own role badge (%s) only',
    async (role, label) => {
      renderApp('/', { role });
      await screen.findByRole('heading', { level: 1, name: 'Overview' });
      const nav = screen.getAllByRole('navigation', { name: 'Main' })[0];
      if (!nav) throw new Error('no nav');
      expect(within(nav).getAllByRole('link')).toHaveLength(role === 'ADMIN' ? 8 : 7);
      if (role === 'ADMIN') {
        expect(within(nav).getByRole('link', { name: 'Data Sources' })).toBeInTheDocument();
      } else {
        expect(within(nav).queryByRole('link', { name: 'Data Sources' })).not.toBeInTheDocument();
      }
      expect(roleLabel(role)).toBe(label);
      expect(screen.getByText(label)).toBeInTheDocument();
      expect(screen.getByText(accountFor(role).email)).toBeInTheDocument();
      for (const other of ['ADMIN', 'DATA_ANALYST', 'VIEWER'] as const) {
        if (other !== role)
          expect(screen.queryByText(accountFor(other).email)).not.toBeInTheDocument();
      }
    },
  );
});
