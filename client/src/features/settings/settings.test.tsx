import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { ApiError } from '../../api/errors';
import { ACCOUNTS, FakeHost } from '../../test/fakeHost';
import { renderApp } from '../../test/renderApp';
import { adminErrorMessage } from './adminErrors';

type Role = 'ADMIN' | 'DATA_ANALYST' | 'VIEWER';

async function open(role: Role, host = new FakeHost()) {
  const view = renderApp('/settings', { role, host });
  await screen.findByRole('heading', { level: 1, name: 'Settings' });
  return { ...view, user: userEvent.setup() };
}

async function usersTable() {
  const card = await screen.findByRole('region', { name: 'User administration' });
  await within(card).findByText(ACCOUNTS.VIEWER.email);
  return card;
}

const rowOf = (card: HTMLElement, email: string) => {
  const row = within(card).getByText(email).closest('tr');
  if (!row) throw new Error(`no row for ${email}`);
  return row;
};

describe('admin error messages', () => {
  it('maps issue codes and error codes to safe text', () => {
    const issue = (code: string) =>
      new ApiError({
        kind: 'http',
        status: 422,
        code: 'SEMANTIC_VALIDATION_ERROR',
        issues: [{ path: 'userId', code }],
      });
    expect(adminErrorMessage(issue('LAST_ACTIVE_ADMIN'))).toMatch(/last active administrator/);
    expect(adminErrorMessage(issue('SELF_ROLE_CHANGE'))).toBe('You cannot change your own role.');
    expect(adminErrorMessage(issue('SELF_DEACTIVATION'))).toBe(
      'You cannot deactivate your own account.',
    );
    expect(
      adminErrorMessage(
        new ApiError({ kind: 'http', status: 409, code: 'RESOURCE_ALREADY_EXISTS' }),
      ),
    ).toBe('A user with this email already exists.');
    expect(
      adminErrorMessage(new ApiError({ kind: 'http', status: 403, code: 'FORBIDDEN_ROLE' })),
    ).toBe('Your account does not have access to this.');
  });
});

describe('Settings', () => {
  it('every role sees its account and the analytics configuration from capabilities', async () => {
    await open('VIEWER');
    const account = screen.getByRole('region', { name: 'Your account' });
    expect(within(account).getByText(ACCOUNTS.VIEWER.email)).toBeInTheDocument();
    expect(within(account).getByText('Viewer')).toBeInTheDocument();
    const caps = screen.getByRole('region', { name: 'Analytics configuration' });
    expect(await within(caps).findByText('local-rule')).toBeInTheDocument();
    expect(within(caps).getByText('1.2.0')).toBeInTheDocument();
    expect(within(caps).getByText('8,000 characters')).toBeInTheDocument();
    expect(within(caps).getByText('1 min 30 s')).toBeInTheDocument();
    expect(within(caps).getByText('Live database connection')).toBeInTheDocument();
    expect(within(caps).getByText('Synthetic dataset')).toBeInTheDocument();
    expect(within(caps).queryByText('Live data')).not.toBeInTheDocument();
  });

  it.each(['DATA_ANALYST', 'VIEWER'] as const)(
    '%s sees no admin section and never calls admin APIs',
    async (role) => {
      const { host } = await open(role);
      await screen.findByText('local-rule');
      expect(screen.queryByRole('region', { name: 'User administration' })).not.toBeInTheDocument();
      expect(
        screen.queryByRole('region', { name: 'Service connectivity' }),
      ).not.toBeInTheDocument();
      expect(
        host.calls.some((c) => c.path.startsWith('/admin') || c.path === '/system/status'),
      ).toBe(false);
    },
  );

  it('shows no inert preference controls or invented claims', async () => {
    await open('ADMIN');
    for (const text of [
      /Save Changes/i,
      /Notification/i,
      /Theme/i,
      /Export Format/i,
      /SOC2|Vault|TLS 1\.3/i,
      /Claude|GPT-4o/i,
    ]) {
      expect(screen.queryByText(text)).not.toBeInTheDocument();
    }
  });

  it('ADMIN sees service connectivity with states and latencies only', async () => {
    await open('ADMIN');
    const status = await screen.findByRole('region', { name: 'Service connectivity' });
    expect(await within(status).findByText('Business PostgreSQL')).toBeInTheDocument();
    expect(within(status).getByText('15 ms')).toBeInTheDocument();
    expect(within(status).getByText(/local-rule · configured/)).toBeInTheDocument();
    expect(within(status).getByText(/churn-rf-ds-6f4f387c9517-v1 · trained/)).toBeInTheDocument();
    expect(within(status).getByRole('link', { name: 'Open Data sources' })).toHaveAttribute(
      'href',
      '/data-sources',
    );
  });

  it('ADMIN lists users; their own row offers no actions; the audit limitation is stated', async () => {
    await open('ADMIN');
    const card = await usersTable();
    const own = rowOf(card, ACCOUNTS.ADMIN.email);
    expect(within(own).getByText('You')).toBeInTheDocument();
    expect(within(own).getByText('Your own account')).toBeInTheDocument();
    expect(within(own).queryByRole('button')).not.toBeInTheDocument();
    expect(
      within(card).getByText(/User changes are not yet stored in the audit table/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/password/i, { selector: 'td' })).not.toBeInTheDocument();
  });

  it('creates a user after validation; the password is sent once and never shown', async () => {
    const host = new FakeHost();
    const { user } = await open('ADMIN', host);
    const card = await usersTable();
    await user.click(within(card).getByRole('button', { name: 'Create user' }));
    const dialog = screen.getByRole('dialog', { name: 'Create user' });
    await user.click(within(dialog).getByRole('button', { name: 'Create user' }));
    expect(within(dialog).getByText('Enter an email address.')).toBeInTheDocument();
    expect(within(dialog).getByText('Use 8 to 128 characters.')).toBeInTheDocument();
    expect(host.adminBodies).toHaveLength(0);
    await user.type(within(dialog).getByLabelText('Email'), 'New.Analyst@datamind.test');
    await user.type(
      within(dialog).getByLabelText('Initial password', { exact: true }),
      'initial-pass-1',
    );
    await user.selectOptions(within(dialog).getByLabelText('Role'), 'DATA_ANALYST');
    await user.click(within(dialog).getByRole('button', { name: 'Create user' }));
    expect(await within(card).findByText('new.analyst@datamind.test')).toBeInTheDocument();
    expect(host.adminBodies).toEqual([
      { email: 'New.Analyst@datamind.test', password: 'initial-pass-1', role: 'DATA_ANALYST' },
    ]);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(await screen.findByText('User created')).toBeInTheDocument();
    expect(document.body.textContent).not.toContain('initial-pass-1');
  });

  it('a duplicate email is explained without server text', async () => {
    const { user } = await open('ADMIN');
    const card = await usersTable();
    await user.click(within(card).getByRole('button', { name: 'Create user' }));
    const dialog = screen.getByRole('dialog', { name: 'Create user' });
    await user.type(within(dialog).getByLabelText('Email'), ACCOUNTS.VIEWER.email);
    await user.type(
      within(dialog).getByLabelText('Initial password', { exact: true }),
      'initial-pass-1',
    );
    await user.click(within(dialog).getByRole('button', { name: 'Create user' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'A user with this email already exists.',
    );
    expect(dialog).not.toHaveTextContent('raw server text');
    expect(within(dialog).getByLabelText('Initial password', { exact: true })).toHaveValue('');
  });

  it('changes a role after confirmation and refreshes the list', async () => {
    const host = new FakeHost();
    const { user } = await open('ADMIN', host);
    const card = await usersTable();
    await user.click(
      within(rowOf(card, ACCOUNTS.VIEWER.email)).getByRole('button', { name: /Change role/ }),
    );
    const dialog = screen.getByRole('alertdialog', {
      name: `Change the role of ${ACCOUNTS.VIEWER.email}`,
    });
    expect(within(dialog).getByRole('button', { name: 'Change role' })).toBeDisabled();
    await user.selectOptions(within(dialog).getByLabelText('New role'), 'DATA_ANALYST');
    await user.click(within(dialog).getByRole('button', { name: 'Change role' }));
    await waitFor(() => {
      expect(
        within(rowOf(card, ACCOUNTS.VIEWER.email)).getByText('Data analyst'),
      ).toBeInTheDocument();
    });
    expect(host.count('/admin/users')).toBeGreaterThanOrEqual(2);
  });

  it('deactivates and reactivates with confirmation dialogs (no deletion exists)', async () => {
    const { user } = await open('ADMIN');
    const card = await usersTable();
    expect(within(card).queryByRole('button', { name: /Delete/ })).not.toBeInTheDocument();
    await user.click(
      within(rowOf(card, ACCOUNTS.DATA_ANALYST.email)).getByRole('button', { name: /Deactivate/ }),
    );
    const confirm = screen.getByRole('alertdialog', {
      name: `Deactivate ${ACCOUNTS.DATA_ANALYST.email}?`,
    });
    expect(confirm).toHaveTextContent(/kept, not deleted/);
    await user.click(within(confirm).getByRole('button', { name: 'Deactivate' }));
    await waitFor(() => {
      expect(
        within(rowOf(card, ACCOUNTS.DATA_ANALYST.email)).getByText('Deactivated'),
      ).toBeInTheDocument();
    });
    await user.click(
      within(rowOf(card, ACCOUNTS.DATA_ANALYST.email)).getByRole('button', { name: /Reactivate/ }),
    );
    await user.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Reactivate' }),
    );
    await waitFor(() => {
      expect(
        within(rowOf(card, ACCOUNTS.DATA_ANALYST.email)).getByText('Active'),
      ).toBeInTheDocument();
    });
  });

  it('a refused change (last active admin) shows the issue text from the Host code', async () => {
    const host = new FakeHost();
    // Store state where another admin is the last active one (the signed-in admin is marked inactive).
    host.users.set('00000000-0000-4000-8000-000000000099', {
      id: '00000000-0000-4000-8000-000000000099',
      email: 'second.admin@datamind.test',
      role: 'ADMIN',
      isActive: true,
      createdAt: '2026-12-24T10:00:00.000Z',
      updatedAt: '2026-12-24T10:00:00.000Z',
    });
    const self = host.users.get(ACCOUNTS.ADMIN.id);
    if (self) self.isActive = false;
    const { user } = await open('ADMIN', host);
    const card = await usersTable();
    await user.click(
      within(rowOf(card, 'second.admin@datamind.test')).getByRole('button', { name: /Deactivate/ }),
    );
    const confirm = screen.getByRole('alertdialog');
    await user.click(within(confirm).getByRole('button', { name: 'Deactivate' }));
    expect(await within(confirm).findByRole('alert')).toHaveTextContent(
      'This is the last active administrator.',
    );
  });

  it('filters users by status and role through the Host', async () => {
    const host = new FakeHost();
    const { user } = await open('ADMIN', host);
    const card = await usersTable();
    await user.selectOptions(within(card).getByLabelText('Role'), 'VIEWER');
    await waitFor(() => {
      expect(within(card).queryByText(ACCOUNTS.DATA_ANALYST.email)).not.toBeInTheDocument();
    });
    expect(within(card).getByText(ACCOUNTS.VIEWER.email)).toBeInTheDocument();
    await user.selectOptions(within(card).getByLabelText('Status'), 'inactive');
    expect(await within(card).findByText('No users match these filters')).toBeInTheDocument();
  });
});
