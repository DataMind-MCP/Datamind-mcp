import { useState, type SubmitEvent } from 'react';
import type { AdminUserListQuery } from '../../api/endpoints';
import { useAdminUserMutations, useAdminUsers } from '../../api/queries';
import { roleSchema, type Role } from '../../api/schemas/common';
import type { AdminUser } from '../../api/schemas/dashboard';
import { roleLabel } from '../../app/SignedInShell';
import { DataTable, type Column } from '../../components/data/DataTable';
import { useToast } from '../../components/toast/Toast';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { Dialog } from '../../components/ui/Dialog';
import { SelectField, TextField } from '../../components/ui/Field';
import { Icon } from '../../components/ui/Icon';
import { formatTimestamp } from '../../lib/format';
import { adminErrorMessage } from './adminErrors';

const PAGE_SIZE = 25;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ROLE_OPTIONS = roleSchema.options.map((role) => ({ value: role, label: roleLabel(role) }));

type Action =
  | { readonly kind: 'role'; readonly user: AdminUser }
  | { readonly kind: 'deactivate'; readonly user: AdminUser }
  | { readonly kind: 'reactivate'; readonly user: AdminUser }
  | { readonly kind: 'create' };

function ErrorLine({ message }: { readonly message: string | null }) {
  return message ? (
    <p role="alert" className="mt-3 flex items-start gap-2 text-body-sm text-danger">
      <Icon name="error" size={16} className="mt-0.5 shrink-0" />
      {message}
    </p>
  ) : null;
}

function CreateUserDialog({ onClose }: { readonly onClose: () => void }) {
  const { create } = useAdminUserMutations();
  const toast = useToast();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [role, setRole] = useState<Role>('VIEWER');
  const [fields, setFields] = useState<{ email?: string; password?: string }>({});

  const onSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const next: { email?: string; password?: string } = {};
    if (!EMAIL.test(email.trim())) next.email = 'Enter an email address.';
    if (password.length < 8 || password.length > 128) next.password = 'Use 8 to 128 characters.';
    setFields(next);
    if (next.email || next.password) return;
    create.mutate(
      { email: email.trim(), password, role },
      {
        onSuccess: ({ user }) => {
          toast.notify({
            tone: 'success',
            title: 'User created',
            message: `${user.email} (${roleLabel(user.role)})`,
          });
          onClose();
        },
        onSettled: () => {
          // The initial password is never kept after the request.
          setPassword('');
        },
      },
    );
  };

  return (
    <Dialog
      open
      title="Create user"
      description="The user signs in with this initial password. It is sent once to the Host, hashed there and never shown again."
      onClose={onClose}
    >
      <form noValidate onSubmit={onSubmit} className="flex flex-col gap-4" aria-label="Create user">
        <TextField
          label="Email"
          type="email"
          autoComplete="off"
          value={email}
          maxLength={254}
          error={fields.email}
          onChange={(e) => {
            setEmail(e.target.value);
          }}
        />
        <TextField
          label="Initial password"
          type={show ? 'text' : 'password'}
          autoComplete="new-password"
          value={password}
          maxLength={128}
          error={fields.password}
          onChange={(e) => {
            setPassword(e.target.value);
          }}
          trailing={
            <button
              type="button"
              aria-label={show ? 'Hide password' : 'Show password'}
              aria-pressed={show}
              onClick={() => {
                setShow((v) => !v);
              }}
              className="rounded-md p-2 text-fg-muted hover:text-fg"
            >
              <Icon name={show ? 'eyeOff' : 'eye'} size={18} />
            </button>
          }
        />
        <SelectField
          label="Role"
          value={role}
          options={ROLE_OPTIONS}
          onChange={(e) => {
            setRole(e.target.value as Role);
          }}
        />
        <ErrorLine message={create.error ? adminErrorMessage(create.error) : null} />
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" loading={create.isPending}>
            Create user
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function RoleDialog({ user, onClose }: { readonly user: AdminUser; readonly onClose: () => void }) {
  const { setRole } = useAdminUserMutations();
  const toast = useToast();
  const [role, setRoleValue] = useState<Role>(user.role);
  return (
    <Dialog
      open
      role="alertdialog"
      title={`Change the role of ${user.email}`}
      description="The new role applies from the user's next access token (within 15 minutes, sooner after a page reload)."
      onClose={onClose}
      actions={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            loading={setRole.isPending}
            disabled={role === user.role}
            onClick={() => {
              setRole.mutate(
                { userId: user.id, role },
                {
                  onSuccess: ({ user: changed }) => {
                    toast.notify({
                      tone: 'success',
                      title: 'Role changed',
                      message: `${changed.email}: ${roleLabel(changed.role)}`,
                    });
                    onClose();
                  },
                },
              );
            }}
          >
            Change role
          </Button>
        </>
      }
    >
      <SelectField
        label="New role"
        value={role}
        options={ROLE_OPTIONS}
        onChange={(e) => {
          setRoleValue(e.target.value as Role);
        }}
      />
      <ErrorLine message={setRole.error ? adminErrorMessage(setRole.error) : null} />
    </Dialog>
  );
}

function StatusDialog({
  user,
  kind,
  onClose,
}: {
  readonly user: AdminUser;
  readonly kind: 'deactivate' | 'reactivate';
  readonly onClose: () => void;
}) {
  const { deactivate, reactivate } = useAdminUserMutations();
  const toast = useToast();
  const mutation = kind === 'deactivate' ? deactivate : reactivate;
  return (
    <Dialog
      open
      role="alertdialog"
      title={kind === 'deactivate' ? `Deactivate ${user.email}?` : `Reactivate ${user.email}?`}
      description={
        kind === 'deactivate'
          ? 'The account is kept, not deleted. Its sessions are revoked at once; an access token it already holds expires within 15 minutes. You can reactivate it later.'
          : 'The user can sign in again with their existing password.'
      }
      onClose={onClose}
      actions={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant={kind === 'deactivate' ? 'danger' : 'primary'}
            loading={mutation.isPending}
            onClick={() => {
              mutation.mutate(user.id, {
                onSuccess: ({ user: changed }) => {
                  toast.notify({
                    tone: 'success',
                    title: changed.isActive ? 'User reactivated' : 'User deactivated',
                    message: changed.email,
                  });
                  onClose();
                },
              });
            }}
          >
            {kind === 'deactivate' ? 'Deactivate' : 'Reactivate'}
          </Button>
        </>
      }
    >
      <ErrorLine message={mutation.error ? adminErrorMessage(mutation.error) : null} />
    </Dialog>
  );
}

/**
 * User administration (P6-07 API, ADMIN only; the caller renders it for ADMIN
 * and the Host refuses every other role). List with filters and cursor pages;
 * create, change role, deactivate and reactivate behind confirmation dialogs;
 * no permanent deletion. Self-changes are refused by the Host and not offered.
 */
export function UserAdmin({ currentUserId }: { readonly currentUserId: string }) {
  const [filters, setFilters] = useState<Pick<AdminUserListQuery, 'status' | 'role'>>({
    status: 'all',
  });
  const [cursors, setCursors] = useState<readonly (string | undefined)[]>([undefined]);
  const cursor = cursors.at(-1);
  const users = useAdminUsers({ ...filters, limit: PAGE_SIZE, ...(cursor ? { cursor } : {}) });
  const [action, setAction] = useState<Action | null>(null);
  const close = () => {
    setAction(null);
  };

  const columns: readonly Column<AdminUser>[] = [
    {
      id: 'email',
      header: 'Email',
      cell: (u) => (
        <span className="flex flex-wrap items-center gap-2">
          <span className="break-all">{u.email}</span>
          {u.id === currentUserId ? <Badge mono>You</Badge> : null}
        </span>
      ),
    },
    {
      id: 'role',
      header: 'Role',
      cell: (u) => <Badge tone={u.role === 'ADMIN' ? 'ai' : 'neutral'}>{roleLabel(u.role)}</Badge>,
    },
    {
      id: 'status',
      header: 'Status',
      cell: (u) =>
        u.isActive ? (
          <Badge tone="success">Active</Badge>
        ) : (
          <Badge tone="warning">Deactivated</Badge>
        ),
    },
    {
      id: 'createdAt',
      header: 'Created',
      mono: true,
      cell: (u) => formatTimestamp(u.createdAt),
      hideBelow: 'lg',
    },
    {
      id: 'updatedAt',
      header: 'Updated',
      mono: true,
      cell: (u) => formatTimestamp(u.updatedAt),
      hideBelow: 'lg',
    },
    {
      id: 'actions',
      header: 'Actions',
      cell: (u) =>
        u.id === currentUserId ? (
          <span className="text-body-sm text-fg-muted">Your own account</span>
        ) : (
          <span className="flex flex-wrap gap-2">
            <Button
              size="sm"
              aria-label={`Change role: ${u.email}`}
              onClick={() => {
                setAction({ kind: 'role', user: u });
              }}
            >
              Change role
            </Button>
            {u.isActive ? (
              <Button
                size="sm"
                variant="danger"
                aria-label={`Deactivate: ${u.email}`}
                onClick={() => {
                  setAction({ kind: 'deactivate', user: u });
                }}
              >
                Deactivate
              </Button>
            ) : (
              <Button
                size="sm"
                aria-label={`Reactivate: ${u.email}`}
                onClick={() => {
                  setAction({ kind: 'reactivate', user: u });
                }}
              >
                Reactivate
              </Button>
            )}
          </span>
        ),
    },
  ];

  const nextCursor = users.data?.nextCursor ?? null;
  return (
    <Card
      title="User administration"
      description="Accounts that can sign in to DataMind MCP. Users are deactivated, never deleted."
      actions={
        <Button
          variant="primary"
          icon={<Icon name="plus" size={16} />}
          onClick={() => {
            setAction({ kind: 'create' });
          }}
        >
          Create user
        </Button>
      }
    >
      <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:max-w-xl">
        <SelectField
          label="Status"
          value={filters.status ?? 'all'}
          options={[
            { value: 'all', label: 'All users' },
            { value: 'active', label: 'Active' },
            { value: 'inactive', label: 'Deactivated' },
          ]}
          onChange={(e) => {
            setFilters((f) => ({ ...f, status: e.target.value as 'all' | 'active' | 'inactive' }));
            setCursors([undefined]);
          }}
        />
        <SelectField
          label="Role"
          value={filters.role ?? ''}
          options={[{ value: '', label: 'All roles' }, ...ROLE_OPTIONS]}
          onChange={(e) => {
            const value = e.target.value;
            setFilters((f) => {
              const next = { ...f };
              if (value) next.role = value as Role;
              else delete next.role;
              return next;
            });
            setCursors([undefined]);
          }}
        />
      </div>
      <DataTable
        caption="Users"
        captionHidden
        columns={columns}
        rows={users.data?.items}
        rowKey={(u) => u.id}
        loading={users.isPending}
        busy={users.isFetching && !users.isPending}
        error={users.error ?? undefined}
        onRetry={() => void users.refetch()}
        emptyTitle="No users match these filters"
      />
      <div className="mt-3 flex justify-end gap-2">
        <Button
          size="sm"
          disabled={cursors.length <= 1}
          icon={<Icon name="chevronLeft" size={16} />}
          onClick={() => {
            setCursors((all) => all.slice(0, -1));
          }}
        >
          Previous
        </Button>
        <Button
          size="sm"
          disabled={!nextCursor}
          onClick={() => {
            if (nextCursor) setCursors((all) => [...all, nextCursor]);
          }}
        >
          Next
          <Icon name="chevronRight" size={16} />
        </Button>
      </div>
      <p className="mt-4 rounded-md border border-line bg-canvas px-3 py-2 text-body-sm text-fg-muted">
        Every user change is written to the Host&apos;s structured logs as an audit event (who,
        whom, what, when). User changes are not yet stored in the audit table (it records AI
        provider changes only), so this screen cannot show a change history.
      </p>
      {action?.kind === 'create' ? <CreateUserDialog onClose={close} /> : null}
      {action?.kind === 'role' ? <RoleDialog user={action.user} onClose={close} /> : null}
      {action?.kind === 'deactivate' || action?.kind === 'reactivate' ? (
        <StatusDialog user={action.user} kind={action.kind} onClose={close} />
      ) : null}
    </Card>
  );
}
