/**
 * One external data source (ADMIN, route /data-sources/:sourceId): connection
 * and credential versions, test, rotation, access grants, the AI-processing
 * permission, lifecycle, schema discovery, mapping and activation.
 * Settings are shown without the password; nothing here stores a secret.
 */
import { useState, type ReactNode, type SubmitEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useCapabilities, useDataSource, useDataSourceMutations } from '../../../api/queries';
import type { DataSourceDetail, SourceGrants } from '../../../api/schemas/dataSources';
import { PageHeader } from '../../../components/layout/PageHeader';
import { ApiErrorState } from '../../../components/states/ApiErrorState';
import { Badge } from '../../../components/ui/Badge';
import { Button } from '../../../components/ui/Button';
import { Card } from '../../../components/ui/Card';
import { Dialog } from '../../../components/ui/Dialog';
import { TextField } from '../../../components/ui/Field';
import { Icon } from '../../../components/ui/Icon';
import { SkeletonLines } from '../../../components/ui/Skeleton';
import { useToast } from '../../../components/toast/Toast';
import { formatTimestamp } from '../../../lib/format';
import { llmProviderLabel } from '../../../lib/labels';
import { ConnectionFields, draftFromSettings, settingsFromDraft } from './ConnectionForm';
import { SourceErrorNotice } from './ExternalSources';
import { DiscoverySection } from './DiscoverySection';
import { MappingSection } from './MappingSection';
import {
  CAPABILITY_LABEL,
  ENGINE_LABEL,
  STATUS_LABEL,
  STATUS_TONE,
  checkLabel,
  sourceErrorMessage,
} from './sourceText';

function Row({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5 py-2">
      <dt className="text-body-sm text-fg-muted">{label}</dt>
      <dd className="text-body-md break-words text-fg">{children}</dd>
    </div>
  );
}

function settingsRows(source: DataSourceDetail) {
  const s = source.settings;
  if (s.engine === 'mongodb') {
    return (
      <>
        <Row label="Hosts">
          <span className="font-mono text-mono-code">{s.hosts.join(', ')}</span>
        </Row>
        <Row label="Database">{s.database}</Row>
        <Row label="User">{s.username}</Row>
        <Row label="TLS">
          {s.tls ? 'Required, certificate and host name verified' : 'Off (loopback test database)'}
        </Row>
      </>
    );
  }
  return (
    <>
      <Row label="Host">
        <span className="font-mono text-mono-code">{`${s.host}:${String(s.port)}`}</span>
      </Row>
      {s.engine === 'supabase' ? <Row label="Connection mode">{s.connectionMode}</Row> : null}
      <Row label="Database">{s.database}</Row>
      <Row label="User">{s.username}</Row>
      <Row label="TLS">
        {s.tlsMode === 'verify-full'
          ? 'verify-full (certificate and host name)'
          : 'Off (loopback test database)'}
      </Row>
    </>
  );
}

function RotateDialog({
  source,
  onClose,
}: {
  readonly source: DataSourceDetail;
  readonly onClose: () => void;
}) {
  const { addConnectionVersion } = useDataSourceMutations();
  const toast = useToast();
  const [draft, setDraft] = useState(() => draftFromSettings(source.settings));
  const [password, setPassword] = useState('');
  const [error, setError] = useState<unknown>(null);
  const close = () => {
    setPassword('');
    onClose();
  };
  const onSubmit = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const secret = password;
    setPassword('');
    setError(null);
    try {
      const saved = await addConnectionVersion.mutateAsync({
        sourceId: source.id,
        body: { settings: settingsFromDraft(draft), password: secret },
      });
      toast.notify({
        tone: 'success',
        title: 'Connection version saved',
        message: `${saved.name}: version ${String(saved.currentConnectionVersion ?? '')} is current; the previous credential was removed.`,
      });
      close();
    } catch (caught) {
      setError(caught);
    } finally {
      addConnectionVersion.reset();
    }
  };
  return (
    <Dialog
      open
      title={`New connection version for ${source.name}`}
      description="Rotate the credential or change the settings. The new version is checked before it replaces the current one; the replaced credential is deleted."
      onClose={close}
    >
      <form
        noValidate
        aria-label="New connection version"
        className="flex flex-col gap-4"
        onSubmit={(e) => void onSubmit(e)}
      >
        <ConnectionFields draft={draft} onChange={setDraft} lockEngine />
        <TextField
          label="Password"
          type="password"
          autoComplete="off"
          spellCheck={false}
          maxLength={1024}
          value={password}
          onChange={(e) => {
            setPassword(e.target.value);
          }}
        />
        <SourceErrorNotice error={error} />
        <div className="flex justify-end gap-2">
          <Button onClick={close}>Cancel</Button>
          <Button
            type="submit"
            variant="primary"
            loading={addConnectionVersion.isPending}
            disabled={password.length === 0}
          >
            Check and save
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

const ROLES = [
  { value: 'ADMIN', label: 'Administrators' },
  { value: 'DATA_ANALYST', label: 'Data analysts' },
  { value: 'VIEWER', label: 'Viewers' },
] as const;

function AccessCard({ source }: { readonly source: DataSourceDetail }) {
  const { setGrants, setAiProcessing } = useDataSourceMutations();
  const capabilities = useCapabilities();
  const toast = useToast();
  const [roles, setRoles] = useState<ReadonlySet<string>>(new Set(source.grants.roles));
  const [confirmAi, setConfirmAi] = useState(false);
  const provider = capabilities.data?.llmProvider;
  const hosted = provider !== undefined && provider !== 'local-rule';
  const save = () => {
    const grants: SourceGrants = {
      roles: ROLES.map((r) => r.value).filter((r) => roles.has(r)),
      userIds: [...source.grants.userIds],
    };
    setGrants.mutate(
      { sourceId: source.id, grants },
      {
        onSuccess: () => {
          toast.notify({
            tone: 'success',
            title: 'Access saved',
            message: `${source.name}: who may select it in the AI Workspace was updated.`,
          });
        },
        onError: (error) => {
          toast.notify({
            tone: 'danger',
            title: 'Access not saved',
            message: sourceErrorMessage(error),
          });
        },
      },
    );
  };
  const setAi = (allow: boolean) => {
    setAiProcessing.mutate(
      { sourceId: source.id, allow },
      {
        onSuccess: () => {
          setConfirmAi(false);
          toast.notify({
            tone: 'success',
            title: allow ? 'AI processing allowed' : 'AI processing turned off',
            message: allow
              ? `${source.name}: minimised, masked aggregates may be sent to the active AI provider.`
              : `${source.name}: questions are answered by the local rule engine only.`,
          });
        },
        onError: (error) => {
          toast.notify({
            tone: 'danger',
            title: 'Not changed',
            message: sourceErrorMessage(error),
          });
        },
      },
    );
  };
  return (
    <Card title="Access and AI processing" className="min-w-0">
      <fieldset className="flex flex-col gap-2">
        <legend className="text-body-sm text-fg-muted">
          Roles that may select this source in the AI Workspace
        </legend>
        {ROLES.map((role) => (
          <label key={role.value} className="flex items-center gap-2 text-body-md text-fg">
            <input
              type="checkbox"
              checked={roles.has(role.value)}
              onChange={(e) => {
                const next = new Set(roles);
                if (e.target.checked) next.add(role.value);
                else next.delete(role.value);
                setRoles(next);
              }}
            />
            {role.label}
          </label>
        ))}
      </fieldset>
      <div className="mt-3">
        <Button size="sm" loading={setGrants.isPending} onClick={save}>
          Save access
        </Button>
      </div>
      <div className="mt-6 border-t border-line pt-4">
        <p className="text-body-md text-fg">
          {source.aiProcessing
            ? 'AI processing is allowed for this source.'
            : 'AI processing is off: questions on this source are answered by the local rule engine, and no value from this database is sent to a hosted AI provider.'}
        </p>
        <div className="mt-3">
          {source.aiProcessing ? (
            <Button
              size="sm"
              loading={setAiProcessing.isPending}
              onClick={() => {
                setAi(false);
              }}
            >
              Turn off AI processing
            </Button>
          ) : (
            <Button
              size="sm"
              onClick={() => {
                setConfirmAi(true);
              }}
            >
              Allow AI processing…
            </Button>
          )}
        </div>
      </div>
      {confirmAi ? (
        <Dialog
          open
          role="alertdialog"
          title="Allow AI processing for this source?"
          onClose={() => {
            setConfirmAi(false);
          }}
          actions={
            <>
              <Button
                onClick={() => {
                  setConfirmAi(false);
                }}
              >
                Cancel
              </Button>
              <Button
                variant="primary"
                loading={setAiProcessing.isPending}
                onClick={() => {
                  setAi(true);
                }}
              >
                Allow AI processing
              </Button>
            </>
          }
        >
          <div className="flex flex-col gap-2 text-body-md text-fg">
            <p>
              {`Active AI provider: ${provider ? llmProviderLabel(provider) : 'unknown'}.`}
              {hosted
                ? ' This provider runs on third-party infrastructure.'
                : ' The local rule engine runs on this server.'}
            </p>
            <p>
              What may be sent: the question, the names of mapped business fields, and the aggregate
              results of the approved analyses (counts, sums and averages per group or period).
              Customer records are never sent: emails are masked, names are shortened, sensitive
              fields stay hidden, and the analyses return at most 50 groups.
            </p>
            <p>
              Credentials, host names and table names are never sent. You can turn this off at any
              time.
            </p>
          </div>
        </Dialog>
      ) : null}
    </Card>
  );
}

function LifecycleCard({ source }: { readonly source: DataSourceDetail }) {
  const { disable, enable, remove } = useDataSourceMutations();
  const toast = useToast();
  const navigate = useNavigate();
  const [confirm, setConfirm] = useState<'disable' | 'remove' | null>(null);
  const failed = (title: string) => (error: unknown) => {
    toast.notify({ tone: 'danger', title, message: sourceErrorMessage(error) });
  };
  return (
    <Card title="Lifecycle" className="min-w-0">
      <p className="text-body-md text-fg-muted">
        Disabling refuses new questions at once and closes the connections. Removing deletes the
        stored credential; the history stays for audit. An active source must be disabled before it
        can be removed.
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        {source.status === 'disabled' ? (
          <Button
            size="sm"
            loading={enable.isPending}
            onClick={() => {
              enable.mutate(source.id, {
                onSuccess: () => {
                  toast.notify({ tone: 'success', title: 'Source enabled', message: source.name });
                },
                onError: failed('Not enabled'),
              });
            }}
          >
            Enable
          </Button>
        ) : (
          <Button
            size="sm"
            onClick={() => {
              setConfirm('disable');
            }}
          >
            Disable
          </Button>
        )}
        <Button
          size="sm"
          variant="danger"
          disabled={source.status === 'active'}
          onClick={() => {
            setConfirm('remove');
          }}
        >
          Remove
        </Button>
      </div>
      {confirm ? (
        <Dialog
          open
          role="alertdialog"
          title={confirm === 'disable' ? `Disable ${source.name}?` : `Remove ${source.name}?`}
          onClose={() => {
            setConfirm(null);
          }}
          actions={
            <>
              <Button
                onClick={() => {
                  setConfirm(null);
                }}
              >
                Cancel
              </Button>
              <Button
                variant="danger"
                loading={disable.isPending || remove.isPending}
                onClick={() => {
                  if (confirm === 'disable') {
                    disable.mutate(source.id, {
                      onSuccess: () => {
                        setConfirm(null);
                        toast.notify({
                          tone: 'success',
                          title: 'Source disabled',
                          message: source.name,
                        });
                      },
                      onError: failed('Not disabled'),
                    });
                  } else {
                    remove.mutate(source.id, {
                      onSuccess: () => {
                        toast.notify({
                          tone: 'success',
                          title: 'Source removed',
                          message: source.name,
                        });
                        void navigate('/data-sources');
                      },
                      onError: failed('Not removed'),
                    });
                  }
                }}
              >
                {confirm === 'disable' ? 'Disable' : 'Remove'}
              </Button>
            </>
          }
        >
          <p className="text-body-md text-fg">
            {confirm === 'disable'
              ? 'Questions on this source are refused until it is enabled again.'
              : 'The stored credential is deleted. This cannot be undone.'}
          </p>
        </Dialog>
      ) : null}
    </Card>
  );
}

export function SourceDetailPage() {
  const { sourceId = '' } = useParams();
  const query = useDataSource(sourceId);
  const { test } = useDataSourceMutations();
  const toast = useToast();
  const [rotating, setRotating] = useState(false);
  const [discoveryId, setDiscoveryId] = useState<string | null>(null);
  const source = query.data;
  return (
    <>
      <PageHeader
        eyebrow="Data sources"
        title={source?.name ?? 'Data source'}
        description={
          source ? `${ENGINE_LABEL.get(source.engine) ?? ''} · external source` : undefined
        }
        actions={
          <Link className="text-body-md text-primary underline" to="/data-sources">
            Back to data sources
          </Link>
        }
      />
      {query.isPending ? <SkeletonLines label="Loading data source" lines={6} /> : null}
      {query.error ? (
        <ApiErrorState error={query.error} onRetry={() => void query.refetch()} />
      ) : null}
      {source ? (
        <div className="flex flex-col gap-6">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={STATUS_TONE.get(source.status) ?? 'neutral'}>
              {STATUS_LABEL.get(source.status)}
            </Badge>
            {source.capabilities.map((c) => (
              <Badge key={c} tone="info">
                {CAPABILITY_LABEL.get(c) ?? c}
              </Badge>
            ))}
          </div>
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <Card
              title="Connection"
              className="min-w-0"
              actions={
                <span className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    icon={<Icon name="refresh" size={16} />}
                    loading={test.isPending}
                    onClick={() => {
                      test.mutate(source.id, {
                        onSuccess: (result) => {
                          toast.notify({
                            tone: result.status === 'ok' ? 'success' : 'warning',
                            title: 'Connection tested',
                            message: checkLabel(result.status),
                          });
                        },
                        onError: (error) => {
                          toast.notify({
                            tone: 'danger',
                            title: 'Test failed',
                            message: sourceErrorMessage(error),
                          });
                        },
                      });
                    }}
                  >
                    Test connection
                  </Button>
                  <Button
                    size="sm"
                    onClick={() => {
                      setRotating(true);
                    }}
                  >
                    New version / rotate
                  </Button>
                </span>
              }
            >
              <dl className="divide-y divide-line">
                {settingsRows(source)}
                <Row label="Current connection version">
                  {String(source.currentConnectionVersion ?? '—')}
                </Row>
                <Row label="Last check">
                  {source.inspection
                    ? `${checkLabel(source.inspection.status)} · ${formatTimestamp(source.inspection.checkedAt)}${
                        source.inspection.latencyMs === null
                          ? ''
                          : ` · ${String(source.inspection.latencyMs)} ms`
                      }`
                    : 'Not checked'}
                </Row>
                <Row label="Credential">
                  Encrypted by the MCP server; the Host stores ciphertext only.
                </Row>
                <Row label="Version history">
                  {source.connectionVersions
                    .map(
                      (v) =>
                        `v${String(v.version)} (${v.inspectionStatus ?? 'not checked'}, ${formatTimestamp(v.createdAt)})`,
                    )
                    .join('; ')}
                </Row>
              </dl>
            </Card>
            <AccessCard source={source} />
          </div>
          <DiscoverySection
            source={source}
            discoveryId={discoveryId}
            onDiscovered={setDiscoveryId}
          />
          <MappingSection source={source} discoveryId={discoveryId} />
          <LifecycleCard source={source} />
        </div>
      ) : null}
      {rotating && source ? (
        <RotateDialog
          source={source}
          onClose={() => {
            setRotating(false);
          }}
        />
      ) : null}
    </>
  );
}
