/**
 * External data sources on the ADMIN Data Sources screen (REST 1.2.0
 * admin.dataSources.list and create). The password field lives in this
 * component's state only, is sent once in the create body (relayed by the Host
 * to the MCP server, which seals it) and is cleared after every attempt.
 */
import { useState, type SubmitEvent } from 'react';
import { Link } from 'react-router';
import { isApiError } from '../../../api/errors';
import { useDataSourceMutations, useDataSources } from '../../../api/queries';
import type { DataSourceSummary } from '../../../api/schemas/dataSources';
import { DataTable, type Column } from '../../../components/data/DataTable';
import { ApiErrorState } from '../../../components/states/ApiErrorState';
import { Badge } from '../../../components/ui/Badge';
import { Button } from '../../../components/ui/Button';
import { Card } from '../../../components/ui/Card';
import { Dialog } from '../../../components/ui/Dialog';
import { TextField } from '../../../components/ui/Field';
import { Icon } from '../../../components/ui/Icon';
import { useToast } from '../../../components/toast/Toast';
import { formatTimestamp } from '../../../lib/format';
import {
  ConnectionFields,
  EMPTY_DRAFT,
  settingsFromDraft,
  type SettingsDraft,
} from './ConnectionForm';
import { ENGINE_LABEL, STATUS_LABEL, STATUS_TONE, sourceErrorMessage } from './sourceText';

export function SourceErrorNotice({ error }: { readonly error: unknown }) {
  if (!error) return null;
  const traceId = isApiError(error) ? error.traceId : undefined;
  return (
    <div role="alert" className="flex items-start gap-2 text-body-sm text-danger">
      <Icon name="error" size={16} className="mt-0.5 shrink-0" />
      <div>
        <p>{sourceErrorMessage(error)}</p>
        {traceId ? (
          <p className="mt-1 font-mono text-mono-label text-fg-muted">Reference: {traceId}</p>
        ) : null}
      </div>
    </div>
  );
}

function AddSourceDialog({ onClose }: { readonly onClose: () => void }) {
  const { create } = useDataSourceMutations();
  const toast = useToast();
  const [name, setName] = useState('');
  const [draft, setDraft] = useState<SettingsDraft>(EMPTY_DRAFT);
  // The password lives only here until the dialog closes.
  const [password, setPassword] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [fieldError, setFieldError] = useState<string | undefined>();

  const close = () => {
    setPassword('');
    onClose();
  };

  const onSubmit = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (name.trim().length === 0 || password.length === 0) {
      setFieldError('Enter a name and the password of the read-only login.');
      return;
    }
    setFieldError(undefined);
    setError(null);
    const secret = password;
    setPassword('');
    try {
      const saved = await create.mutateAsync({
        name: name.trim(),
        settings: settingsFromDraft(draft),
        password: secret,
      });
      toast.notify({
        tone: 'success',
        title: 'Data source added',
        message: `${saved.name}: connection checked and the read-only login confirmed. Discover its schema next.`,
      });
      close();
    } catch (caught) {
      setError(caught);
    } finally {
      create.reset();
    }
  };

  return (
    <Dialog
      open
      title="Add an external data source"
      description="The Host relays the password once to the MCP server, which checks the connection (egress policy, TLS, read-only login) and encrypts it. The password is never shown again and never stored in the browser."
      onClose={close}
    >
      <form
        noValidate
        aria-label="Add an external data source"
        className="flex flex-col gap-4"
        onSubmit={(event) => void onSubmit(event)}
      >
        <TextField
          label="Name"
          value={name}
          maxLength={80}
          autoComplete="off"
          onChange={(e) => {
            setName(e.target.value);
          }}
        />
        <ConnectionFields draft={draft} onChange={setDraft} />
        <TextField
          label="Password"
          type="password"
          autoComplete="off"
          spellCheck={false}
          maxLength={1024}
          value={password}
          error={fieldError}
          onChange={(e) => {
            setPassword(e.target.value);
          }}
        />
        <SourceErrorNotice error={error} />
        <div className="flex justify-end gap-2">
          <Button onClick={close}>Cancel</Button>
          <Button type="submit" variant="primary" loading={create.isPending}>
            Check and save
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

const COLUMNS: readonly Column<DataSourceSummary>[] = [
  {
    id: 'name',
    header: 'Source',
    cell: (s) => (
      <Link className="text-primary underline" to={`/data-sources/${s.id}`}>
        {s.name}
      </Link>
    ),
  },
  { id: 'engine', header: 'Type', cell: (s) => ENGINE_LABEL.get(s.engine) ?? s.engine },
  {
    id: 'status',
    header: 'Status',
    cell: (s) => (
      <Badge tone={STATUS_TONE.get(s.status) ?? 'neutral'}>{STATUS_LABEL.get(s.status)}</Badge>
    ),
  },
  {
    id: 'health',
    header: 'Last check',
    cell: (s) =>
      s.health.checkedAt
        ? `${s.health.status === 'up' ? 'Connected' : 'Not connected'} · ${formatTimestamp(s.health.checkedAt)}`
        : 'Not checked',
    hideBelow: 'md',
  },
  {
    id: 'capabilities',
    header: 'Analyses',
    numeric: true,
    cell: (s) => String(s.capabilities.length),
    hideBelow: 'lg',
  },
  {
    id: 'ai',
    header: 'AI processing',
    cell: (s) => (s.aiProcessing ? 'Allowed' : 'Local only'),
    hideBelow: 'lg',
  },
];

export function ExternalSources() {
  const list = useDataSources();
  const [adding, setAdding] = useState(false);
  const data = list.data;
  return (
    <Card
      title="External data sources"
      description="PostgreSQL, Supabase PostgreSQL and MongoDB databases connected with a read-only login. Dashboards keep using the internal databases; external sources are queried in the AI Workspace."
      actions={
        <Button
          variant="primary"
          icon={<Icon name="plus" size={16} />}
          onClick={() => {
            setAdding(true);
          }}
        >
          Add source
        </Button>
      }
    >
      {list.error ? (
        <ApiErrorState error={list.error} onRetry={() => void list.refetch()} compact />
      ) : (
        <DataTable
          caption="External source list"
          columns={COLUMNS}
          rows={data?.sources ?? []}
          rowKey={(s) => s.id}
          loading={list.isPending}
          emptyTitle="No external sources yet"
          emptyMessage="Add a PostgreSQL, Supabase or MongoDB database with a read-only login."
        />
      )}
      {data ? (
        <p className="mt-3 text-body-sm text-fg-muted">
          {`Egress policy (set by the operator, read-only here): private networks ${
            data.egress.allowedCidrs.length > 0 ? data.egress.allowedCidrs.join(', ') : 'none'
          }; MongoDB host names ${data.egress.mongodbHostnames ? 'allowed (egress attested)' : 'not allowed (IP address only)'}${
            data.egress.loopbackForTests ? '; loopback test databases allowed' : ''
          }. Cloud metadata and link-local addresses are always refused.`}
        </p>
      ) : null}
      {adding ? (
        <AddSourceDialog
          onClose={() => {
            setAdding(false);
          }}
        />
      ) : null}
    </Card>
  );
}
