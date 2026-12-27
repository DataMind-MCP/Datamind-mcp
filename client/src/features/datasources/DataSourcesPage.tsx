import type { ReactNode } from 'react';
import { useOverview, useSystemStatus } from '../../api/queries';
import type { OverviewData, SystemStatusData } from '../../api/schemas/dashboard';
import { DataModeBadge } from '../../components/data/DataModeBadge';
import { PageHeader } from '../../components/layout/PageHeader';
import { ApiErrorState } from '../../components/states/ApiErrorState';
import { Badge, type BadgeTone } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { Icon } from '../../components/ui/Icon';
import { SkeletonLines } from '../../components/ui/Skeleton';
import { table } from '../../lib/cn';
import { formatCount, formatDate, MISSING } from '../../lib/format';
import {
  ComponentList,
  componentOf,
  type ComponentRow,
  type ComponentState,
} from '../overview/SystemStatusPanel';

/** Status is re-checked every 30 s while the page is open (each call runs fresh checks on the Host). */
export const STATUS_REFRESH_MS = 30_000;

interface DatabaseInfo {
  readonly id: 'hostDatabase' | 'businessPostgres' | 'mongodb';
  readonly database: string;
  readonly label: string;
  readonly purpose: string;
  readonly access: string;
}

/** The three internal stores (fixed descriptions; the status API returns no names, hosts or URLs). */
const DATABASES: readonly DatabaseInfo[] = [
  {
    id: 'hostDatabase',
    database: 'datamind_host',
    label: 'Host PostgreSQL',
    purpose: 'Users, refresh tokens, query sessions, execution traces and tool audit records',
    access: 'Read and write (Host application role)',
  },
  {
    id: 'businessPostgres',
    database: 'datamind_business',
    label: 'Business PostgreSQL',
    purpose:
      'Customers, subscriptions, transactions, customer metrics, stored churn predictions and dataset metadata',
    access: 'Read only at runtime (analytics role, read-only transactions)',
  },
  {
    id: 'mongodb',
    database: 'datamind_activity',
    label: 'MongoDB',
    purpose:
      'Customer activity events (logins, page views, exports, support tickets, billing updates)',
    access: 'Read only at runtime (activity reader role)',
  },
];

const SERVICES: readonly ComponentRow[] = [
  { id: 'mcpServer', label: 'MCP server', role: 'Analytics tools and the business store checks' },
  { id: 'redis', label: 'Redis', role: 'Optional, shared rate limits' },
];

const STATE_TONE = table<ComponentState['status'], BadgeTone>({
  up: 'success',
  down: 'danger',
  unknown: 'neutral',
  not_configured: 'warning',
});
const STATE_LABEL = table<ComponentState['status'], string>({
  up: 'Connected',
  down: 'Not reachable',
  unknown: 'State not reported',
  not_configured: 'Not configured',
});

/** Fixed, sanitized guidance: the status API carries no error text, so nothing raw can leak. */
export const DOWN_MESSAGE =
  'The last check could not reach this database. Check that the database service is running and that the Host (for datamind_host) or the MCP server (for the business stores) is configured for it. Details are in the server logs.';
export const UNKNOWN_MESSAGE =
  'The MCP server did not report this database: the MCP server is unreachable or did not answer the status check.';
export const NOT_CONFIGURED_MESSAGE =
  'No connection settings are configured for this database on the server that reaches it, so it was not checked.';

const localTime = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'medium' });
const formatLocal = (iso: string) => localTime.format(new Date(iso));

function Row({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5 py-2">
      <dt className="text-body-sm text-fg-muted">{label}</dt>
      <dd className="text-body-md break-words text-fg">{children}</dd>
    </div>
  );
}

/** Events in the overview window (sum of `activity.daily[].counts`), from `GET /analytics/overview`. */
function ActivityAvailability() {
  const overview = useOverview();
  if (overview.isPending) return <span className="text-fg-muted">Checking activity data…</span>;
  if (overview.isError) {
    return (
      <span className="text-fg-muted">Not available: the analytics overview request failed.</span>
    );
  }
  return <span>{activityText(overview.data)}</span>;
}

export function activityText(data: OverviewData): string {
  const days = data.activity.days;
  if (data.dataMode === 'demo') {
    return 'Not read from MongoDB: the Host is in demo mode, so activity figures are demo data.';
  }
  const total = data.activity.daily.reduce(
    (sum, day) => sum + Object.values(day.counts).reduce((s, n) => s + n, 0),
    0,
  );
  return total > 0
    ? `${formatCount(total)} events in the last ${String(days)} days up to the as-of date`
    : `No events in the last ${String(days)} days`;
}

function DatabaseCard({
  db,
  data,
}: {
  readonly db: DatabaseInfo;
  readonly data: SystemStatusData;
}) {
  const state = componentOf(data, db.id);
  return (
    <Card
      level={3}
      title={db.label}
      actions={
        <Badge tone={STATE_TONE.get(state.status) ?? 'neutral'} mono>
          {STATE_LABEL.get(state.status) ?? STATE_LABEL.get('unknown')}
        </Badge>
      }
      className="min-w-0"
    >
      <dl className="divide-y divide-line">
        <Row label="Database">
          <span className="font-mono text-mono-code">{db.database}</span>
        </Row>
        <Row label="Purpose">{db.purpose}</Row>
        <Row label="Access">{db.access}</Row>
        <Row label="Latency">
          <span className="font-mono tabular">
            {state.latencyMs === null ? MISSING : `${String(state.latencyMs)} ms`}
          </span>
        </Row>
        <Row label="Checked at">
          {state.checkedAt === null ? 'Not checked yet' : formatLocal(state.checkedAt)}
        </Row>
        <Row label="Last successful check">
          {state.lastUpAt === null
            ? 'Not connected since the server started'
            : formatLocal(state.lastUpAt)}
        </Row>
        {db.id === 'businessPostgres' ? (
          <>
            <Row label="Dataset version">
              <span className="font-mono text-mono-code">
                {data.dataset.datasetVersion ?? MISSING}
              </span>
            </Row>
            <Row label="As-of date">{formatDate(data.dataset.asOfDate)}</Row>
          </>
        ) : null}
        {db.id === 'mongodb' ? (
          <Row label="Activity data">
            <ActivityAvailability />
          </Row>
        ) : null}
      </dl>
      {state.status === 'down' ? (
        <p className="mt-3 rounded-lg border border-danger bg-danger-surface p-3 text-body-sm text-fg">
          {DOWN_MESSAGE}
        </p>
      ) : null}
      {state.status === 'not_configured' ? (
        <p className="mt-3 rounded-lg border border-line bg-surface-raised p-3 text-body-sm text-fg">
          {NOT_CONFIGURED_MESSAGE}
        </p>
      ) : null}
      {state.status === 'unknown' ? (
        <p className="mt-3 rounded-lg border border-line bg-surface-raised p-3 text-body-sm text-fg">
          {UNKNOWN_MESSAGE}
        </p>
      ) : null}
    </Card>
  );
}

function Section({
  id,
  title,
  children,
}: {
  readonly id: string;
  readonly title: string;
  readonly children: ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-4">
      <h2 id={id} className="text-headline-sm text-fg">
        {title}
      </h2>
      {children}
    </section>
  );
}

/**
 * Data sources (ADMIN only; the route is wrapped in RequireRole). Built on
 * `GET /system/status` and `GET /analytics/overview`: the browser never
 * connects to a database. "Checked at" and "last successful check" are the
 * server-side times of REST 1.2.0 (P9-01), kept by the Host and the MCP
 * server, not by this browser.
 */
export function DataSourcesPage() {
  const status = useSystemStatus({ refetchInterval: STATUS_REFRESH_MS });
  const data = status.data;
  return (
    <>
      <PageHeader
        title="Data sources"
        description="Connection state of the databases behind DataMind MCP. The browser never connects to a database: every check runs on the Host and the MCP server."
        actions={
          <Button
            icon={<Icon name="refresh" size={16} />}
            loading={status.isFetching}
            onClick={() => void status.refetch()}
          >
            Check now
          </Button>
        }
      />
      <div className="flex flex-col gap-8">
        <Section id="data-sources-internal" title="Internal databases">
          {status.isPending ? <SkeletonLines label="Loading database status" lines={6} /> : null}
          {status.error ? (
            <ApiErrorState error={status.error} onRetry={() => void status.refetch()} />
          ) : null}
          {data && !status.error ? (
            <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
              {DATABASES.map((db) => (
                <DatabaseCard key={db.id} db={db} data={data} />
              ))}
            </div>
          ) : null}
        </Section>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <Card
            title="Services"
            description="Other services the Host checks. States and latencies only."
            className="min-w-0"
          >
            {status.isPending ? <SkeletonLines label="Loading service status" lines={2} /> : null}
            {data && !status.error ? <ComponentList data={data} components={SERVICES} /> : null}
            {status.error ? (
              <p className="text-body-sm text-fg-muted">Not available: the status check failed.</p>
            ) : null}
          </Card>

          <Card title="Dataset" className="min-w-0">
            {status.isPending ? <SkeletonLines label="Loading dataset" lines={2} /> : null}
            {data && !status.error ? (
              <>
                <div className="mb-3 flex flex-wrap items-center gap-2">
                  <DataModeBadge mode={data.mode} />
                </div>
                <p className="text-body-md text-fg">
                  Generated by the DataMind synthetic data generator (decision D8); it does not
                  describe a real company.
                </p>
                <dl className="mt-3 divide-y divide-line border-t border-line">
                  <Row label="Dataset version">
                    <span className="font-mono text-mono-code">
                      {data.dataset.datasetVersion ?? MISSING}
                    </span>
                  </Row>
                  <Row label="As-of date">{formatDate(data.dataset.asOfDate)}</Row>
                  <Row label="Generator">
                    <span className="font-mono text-mono-code">
                      {data.dataset.generatorVersion ?? MISSING}
                    </span>
                  </Row>
                  <Row label="Seed">
                    <span className="font-mono tabular">
                      {data.dataset.seed === null ? MISSING : String(data.dataset.seed)}
                    </span>
                  </Row>
                  <Row label="Customers">
                    {data.dataset.customerCount === null
                      ? MISSING
                      : formatCount(data.dataset.customerCount)}
                  </Row>
                  <Row label="Generated at">
                    {data.dataset.generatedAt === null
                      ? MISSING
                      : formatLocal(data.dataset.generatedAt)}
                  </Row>
                </dl>
              </>
            ) : null}
            {status.error ? (
              <p className="text-body-sm text-fg-muted">Not available: the status check failed.</p>
            ) : null}
          </Card>
        </div>

        <Card title="External data sources">
          <p className="text-body-md text-fg-muted">
            Not available yet. Adding external PostgreSQL or MongoDB sources needs an approved
            design and contract changes; see{' '}
            <span className="font-mono text-mono-code text-fg">
              docs/architecture/DATA_SOURCE_MANAGEMENT.md
            </span>
            .
          </p>
        </Card>
      </div>
    </>
  );
}
