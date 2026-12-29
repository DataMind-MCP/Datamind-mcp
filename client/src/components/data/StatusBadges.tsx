import { cn, table } from '../../lib/cn';
import { formatDuration } from '../../lib/format';
import { Badge, type BadgeTone } from '../ui/Badge';

/** Values from the REST contract (`SessionStatus`, `TraceStatus`, `ChurnRisk`, `ChurnRiskSource`). */
export type SessionStatus = 'running' | 'completed' | 'failed' | 'aborted';
export type TraceStatus = 'success' | 'error' | 'timeout' | 'denied' | 'invalid';
export type ChurnRisk = 'low' | 'medium' | 'high';
export type ChurnRiskSource = 'model' | 'rule';

const SESSION = table<SessionStatus, { label: string; tone: BadgeTone }>({
  running: { label: 'Running', tone: 'info' },
  completed: { label: 'Completed', tone: 'success' },
  failed: { label: 'Failed', tone: 'danger' },
  aborted: { label: 'Aborted', tone: 'warning' },
});

const TRACE = table<TraceStatus, { label: string; tone: BadgeTone; dot: string }>({
  success: { label: 'success', tone: 'success', dot: 'bg-success' },
  error: { label: 'error', tone: 'danger', dot: 'bg-danger' },
  timeout: { label: 'timeout', tone: 'warning', dot: 'bg-warning' },
  denied: { label: 'denied', tone: 'warning', dot: 'bg-warning' },
  invalid: { label: 'invalid', tone: 'danger', dot: 'bg-danger' },
});

const RISK = table<ChurnRisk, { label: string; tone: BadgeTone }>({
  low: { label: 'Low', tone: 'success' },
  medium: { label: 'Medium', tone: 'warning' },
  high: { label: 'High', tone: 'danger' },
});

export function SessionStatusBadge({ status }: { readonly status: SessionStatus }) {
  const s = SESSION.get(status);
  return <Badge tone={s?.tone ?? 'neutral'}>{s?.label ?? status}</Badge>;
}

export function ChurnRiskBadge({ risk }: { readonly risk: ChurnRisk }) {
  const r = RISK.get(risk);
  return <Badge tone={r?.tone ?? 'neutral'}>{`${r?.label ?? risk} risk`}</Badge>;
}

/** Per-customer churn source (OD-P6-11): model prediction or Rule_V1 band. */
export function ChurnSourceBadge({ source }: { readonly source: ChurnRiskSource }) {
  return source === 'model' ? (
    <Badge tone="ai" mono>
      Model
    </Badge>
  ) : (
    <Badge mono>Rule</Badge>
  );
}

interface ToolCallPillProps {
  readonly tool: string;
  readonly status: TraceStatus;
  readonly durationMs?: number | undefined;
  readonly className?: string;
}

/**
 * DESIGN.md "MCP Tool Call Pill": mono tool name, a status dot and latency.
 * The status is also written out, so colour is not the only signal.
 */
export function ToolCallPill({ tool, status, durationMs, className }: ToolCallPillProps) {
  const t = TRACE.get(status);
  return (
    <span
      className={cn(
        'inline-flex items-center gap-2 rounded border border-line bg-ai-surface px-2 py-1 font-mono text-mono-label text-ai-text',
        className,
      )}
    >
      <span
        aria-hidden="true"
        className={cn('h-1.5 w-1.5 rounded-full', t?.dot ?? 'bg-fg-muted')}
      />
      <span>{tool}</span>
      <span className="text-fg-muted">{t?.label ?? status}</span>
      {durationMs === undefined ? null : (
        <span className="text-fg-muted tabular">{formatDuration(durationMs)}</span>
      )}
    </span>
  );
}
