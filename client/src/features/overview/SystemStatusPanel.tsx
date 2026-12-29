import { useSystemStatus } from '../../api/queries';
import type { SystemStatusData } from '../../api/schemas/dashboard';
import { ApiErrorState } from '../../components/states/ApiErrorState';
import { Badge, type BadgeTone } from '../../components/ui/Badge';
import { Card } from '../../components/ui/Card';
import { SkeletonLines } from '../../components/ui/Skeleton';
import { cn, table } from '../../lib/cn';
import { formatDate, MISSING } from '../../lib/format';

export type ComponentId = keyof SystemStatusData['components'];
export type ComponentState = SystemStatusData['components'][ComponentId];

export interface ComponentRow {
  readonly id: ComponentId;
  readonly label: string;
  readonly role: string;
}

/** Display names of the components `GET /system/status` reports (no host names or URLs exist in it). */
export const COMPONENTS: readonly ComponentRow[] = [
  { id: 'hostDatabase', label: 'Host database', role: 'Users, sessions, traces' },
  { id: 'redis', label: 'Redis', role: 'Shared rate limits (optional)' },
  { id: 'mcpServer', label: 'MCP server', role: 'Analytics tools' },
  { id: 'businessPostgres', label: 'Business PostgreSQL', role: 'Customers and subscriptions' },
  { id: 'mongodb', label: 'MongoDB', role: 'Activity events' },
];

export function componentOf(data: SystemStatusData, id: ComponentId): ComponentState {
  switch (id) {
    case 'hostDatabase':
      return data.components.hostDatabase;
    case 'redis':
      return data.components.redis;
    case 'mcpServer':
      return data.components.mcpServer;
    case 'businessPostgres':
      return data.components.businessPostgres;
    case 'mongodb':
      return data.components.mongodb;
  }
}

const TONE = table<ComponentState['status'], BadgeTone>({
  up: 'success',
  down: 'danger',
  unknown: 'neutral',
  not_configured: 'warning',
});
const LABEL = table<ComponentState['status'], string>({
  up: 'Up',
  down: 'Down',
  unknown: 'Unknown',
  not_configured: 'Not configured',
});

/** Component state and latency only (the Host never returns error strings, URLs or versions here). */
export function ComponentList({
  data,
  components = COMPONENTS,
}: {
  readonly data: SystemStatusData;
  /** Rows to show (default: all five components). */
  readonly components?: readonly ComponentRow[];
}) {
  return (
    <ul className="flex flex-col divide-y divide-line">
      {components.map((component) => {
        const state = componentOf(data, component.id);
        return (
          <li key={component.id} className="flex items-center justify-between gap-3 py-2.5">
            <span className="flex min-w-0 items-center gap-2.5">
              <span
                aria-hidden="true"
                className={cn(
                  'h-2 w-2 shrink-0 rounded-full',
                  state.status === 'up'
                    ? 'bg-success'
                    : state.status === 'down'
                      ? 'bg-danger'
                      : 'bg-line-strong',
                )}
              />
              <span className="min-w-0">
                <span className="block text-body-md text-fg">{component.label}</span>
                <span className="block text-body-sm text-fg-muted">{component.role}</span>
              </span>
            </span>
            <span className="flex shrink-0 items-center gap-2">
              <span className="font-mono text-mono-label text-fg-muted tabular">
                {state.latencyMs === null ? MISSING : `${String(state.latencyMs)} ms`}
              </span>
              <Badge tone={TONE.get(state.status) ?? 'neutral'} mono>
                {LABEL.get(state.status) ?? state.status}
              </Badge>
            </span>
          </li>
        );
      })}
    </ul>
  );
}

/** ADMIN only: the caller renders it for ADMIN (`system.status` is ADMIN-only on the Host). */
export function SystemStatusPanel() {
  const status = useSystemStatus();
  return (
    <Card title="System status" description="Live readiness of the services behind DataMind MCP.">
      {status.isPending ? <SkeletonLines label="Loading system status" lines={5} /> : null}
      {status.error ? (
        <ApiErrorState compact error={status.error} onRetry={() => void status.refetch()} />
      ) : null}
      {status.data ? (
        <>
          <ComponentList data={status.data} />
          <p className="mt-3 text-body-sm text-fg-muted">
            {`Dataset ${status.data.dataset.datasetVersion ?? MISSING}, as of ${formatDate(status.data.dataset.asOfDate)} · LLM ${status.data.llm.provider}`}
          </p>
        </>
      ) : null}
    </Card>
  );
}
