import { useEffect, useId } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { isApiError } from '../../api/errors';
import { useQuerySession, useSessions, useSessionTrace } from '../../api/queries';
import type { SessionDetailData, SessionTraceData } from '../../api/schemas/sessions';
import { MetricCard } from '../../components/data/MetricCard';
import { SessionStatusBadge, ToolCallPill } from '../../components/data/StatusBadges';
import { PageHeader } from '../../components/layout/PageHeader';
import { ApiErrorState } from '../../components/states/ApiErrorState';
import { EmptyState, LoadingState } from '../../components/states/StateViews';
import { Badge } from '../../components/ui/Badge';
import { Icon } from '../../components/ui/Icon';
import { SkeletonLines } from '../../components/ui/Skeleton';
import { cn } from '../../lib/cn';
import { formatCount, formatDuration, formatTimestamp } from '../../lib/format';
import { progressText } from '../workspace/progressText';
import { sessionErrorText } from '../history/sessionFormat';

type TraceEvent = SessionTraceData['events'][number];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function eventTitle(event: TraceEvent): string {
  switch (event.type) {
    case 'progress':
      return progressText(event);
    case 'tool':
      return `MCP tool call: ${event.tool}`;
    case 'completed':
      return 'Answer sent';
    case 'error':
      return 'Run ended with an error';
  }
}

function dotClass(event: TraceEvent): string {
  if (event.type === 'completed') return 'bg-success';
  if (event.type === 'error') return 'bg-danger';
  if (event.type === 'tool') return event.status === 'success' ? 'bg-ai' : 'bg-warning';
  return 'bg-line-strong';
}

/** One stored trace event: only what the Host sent over SSE (no parameters, no model text). */
function TraceEventCard({ event }: { readonly event: TraceEvent }) {
  return (
    <li className="relative rounded-lg border border-line bg-surface p-4">
      <span
        aria-hidden="true"
        className={cn(
          'absolute top-5 -left-[1.4rem] h-3 w-3 rounded-full ring-4 ring-canvas',
          dotClass(event),
        )}
      />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <span className="font-mono text-mono-label text-fg-muted">
            {String(event.seq).padStart(2, '0')}
          </span>
          <h3 className="min-w-0 break-words text-title-md text-fg">{eventTitle(event)}</h3>
        </div>
        <span className="font-mono text-mono-label text-fg-muted">
          {formatTimestamp(event.at, { seconds: true })}
        </span>
      </div>
      {event.type === 'tool' ? (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <Badge mono>{`Step ${String(event.step)}`}</Badge>
          <ToolCallPill tool={event.tool} status={event.status} durationMs={event.durationMs} />
          <span className="text-body-sm text-fg-muted">{event.summary}</span>
        </div>
      ) : null}
      {event.type === 'error' ? (
        <p className="mt-2 text-body-sm text-danger">
          {`${sessionErrorText(event.code) ?? 'The run failed.'} (HTTP ${String(event.status)}, ${event.code})`}
        </p>
      ) : null}
    </li>
  );
}

function stageLabel(stage: 'started' | 'tools_discovered' | 'thinking' | 'answering'): string {
  switch (stage) {
    case 'started':
      return 'Question';
    case 'tools_discovered':
      return 'Discovery';
    case 'thinking':
      return 'Tool choice';
    case 'answering':
      return 'Answer';
  }
}

/** The observable stages actually seen in this trace, in order (the Stitch pipeline strip, from data). */
function StageStrip({ events }: { readonly events: readonly TraceEvent[] }) {
  const labels: string[] = [];
  for (const event of events) {
    const label =
      event.type === 'progress'
        ? stageLabel(event.stage)
        : event.type === 'tool'
          ? event.tool
          : event.type === 'completed'
            ? 'Completed'
            : 'Error';
    if (labels.at(-1) !== label) labels.push(label);
  }
  if (labels.length === 0) return null;
  return (
    <ol
      aria-label="Observed stages"
      className="mb-6 hidden flex-wrap items-center gap-2 rounded-lg border border-line bg-surface px-4 py-3 text-label-md text-fg-muted lg:flex"
    >
      {labels.map((label, index) => (
        <li key={`${label}-${String(index)}`} className="flex items-center gap-2">
          {index > 0 ? <span aria-hidden="true">→</span> : null}
          <span
            className={
              label === 'Error' ? 'text-danger' : label === 'Completed' ? 'text-success' : undefined
            }
          >
            {`${String(index + 1)}. ${label}`}
          </span>
        </li>
      ))}
    </ol>
  );
}

function Summary({ detail }: { readonly detail: SessionDetailData }) {
  const failedCalls = detail.toolCalls.filter((c) => c.status !== 'success').length;
  return (
    <section
      aria-label="Session summary"
      className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4"
    >
      <MetricCard
        label="Total run time"
        value={formatDuration(detail.durationMs)}
        detail={
          detail.finishedAt ? `finished ${formatTimestamp(detail.finishedAt)}` : 'still running'
        }
      />
      <MetricCard
        label="MCP tool calls"
        value={formatCount(detail.toolCalls.length)}
        detail={failedCalls > 0 ? `${formatCount(failedCalls)} not successful` : 'all successful'}
      />
      <MetricCard
        label="Distinct tools"
        value={formatCount(new Set(detail.toolCalls.map((c) => c.tool)).size)}
        detail={[...new Set(detail.toolCalls.map((c) => c.tool))].join(', ') || 'none'}
      />
      <MetricCard
        label="Status"
        value={detail.status}
        badge={<SessionStatusBadge status={detail.status} />}
        detail={
          sessionErrorText(detail.errorCode) ?? `started ${formatTimestamp(detail.createdAt)}`
        }
      />
    </section>
  );
}

function TraceBody({ sessionId }: { readonly sessionId: string }) {
  const detail = useQuerySession(sessionId);
  const trace = useSessionTrace(sessionId);
  const notFound = [detail.error, trace.error].some((e) => isApiError(e) && e.status === 404);

  if (notFound) {
    return (
      <EmptyState
        title="Session not found"
        message="It does not exist, or it belongs to another account. Each user sees only their own sessions."
        action={
          <Link to="/history" className="text-label-md text-primary hover:underline">
            Back to Query History
          </Link>
        }
      />
    );
  }
  if (detail.error)
    return <ApiErrorState error={detail.error} onRetry={() => void detail.refetch()} />;
  if (detail.isPending) return <LoadingState label="Loading session" />;
  const data = detail.data;

  return (
    <>
      <section
        aria-labelledby="trace-question"
        className="mb-6 rounded-xl border border-line bg-surface p-5"
      >
        <h2 id="trace-question" className="mb-1 font-mono text-mono-label text-fg-muted uppercase">
          Question
        </h2>
        <p className="break-words text-body-lg text-fg">{data.question}</p>
        <p className="mt-2 text-body-sm text-fg-muted">
          The Host stores the masked question, the tool calls and the observable trace. The answer
          text is not stored, so it cannot be shown again here.
        </p>
      </section>
      <Summary detail={data} />
      {trace.isPending ? <SkeletonLines label="Loading trace" lines={4} /> : null}
      {trace.error ? (
        <ApiErrorState error={trace.error} onRetry={() => void trace.refetch()} />
      ) : null}
      {trace.data ? <TraceTimeline trace={trace.data} detail={data} /> : null}
    </>
  );
}

function TraceTimeline({
  trace,
  detail,
}: {
  readonly trace: SessionTraceData;
  readonly detail: SessionDetailData;
}) {
  const headingId = useId();
  if (!trace.available) {
    // Sessions recorded before P6-06 have no stored events; the tool calls come from the audit rows.
    return (
      <section aria-labelledby={headingId}>
        <h2 id={headingId} className="mb-3 text-headline-sm text-fg">
          Tool calls
        </h2>
        <p className="mb-4 text-body-sm text-fg-muted">
          This session was recorded before step-by-step traces were stored. Its tool calls are
          listed from the audit log.
        </p>
        {detail.toolCalls.length === 0 ? (
          <EmptyState compact title="No tool calls recorded" />
        ) : (
          <ol className="flex flex-col gap-2">
            {detail.toolCalls.map((call, index) => (
              <li
                key={`${call.at}-${String(index)}`}
                className="flex flex-wrap items-center gap-3 rounded-lg border border-line bg-surface p-3"
              >
                <ToolCallPill tool={call.tool} status={call.status} durationMs={call.durationMs} />
                <span className="font-mono text-mono-label text-fg-muted">
                  {formatTimestamp(call.at, { seconds: true })}
                </span>
              </li>
            ))}
          </ol>
        )}
      </section>
    );
  }
  return (
    <section aria-labelledby={headingId}>
      <h2 id={headingId} className="mb-3 text-headline-sm text-fg">
        Execution trace
      </h2>
      <StageStrip events={trace.events} />
      {trace.events.length === 0 ? (
        <EmptyState compact title="No events recorded for this session" />
      ) : null}
      <ol
        aria-label="Execution trace timeline"
        className="relative ml-4 flex flex-col gap-3 border-l border-line pl-6"
      >
        {trace.events.map((event) => (
          <TraceEventCard key={event.seq} event={event} />
        ))}
      </ol>
      {trace.truncated ? (
        <p className="mt-3 text-body-sm text-warning">
          The Host keeps at most 100 events per session; later events were not stored.
        </p>
      ) : null}
    </section>
  );
}

/**
 * Execution Traces (Stitch `execution_traces`, P6-13): one session's stored
 * observable trace (P6-06) and its tool calls. Only the owner can read a
 * session; any other id is 404 from the Host and shown as not found. The
 * Stitch parameters, output previews, token counts and model names are not
 * shown: the Host never returns them.
 */
export function TracesPage() {
  const { sessionId } = useParams();
  const navigate = useNavigate();
  const sessions = useSessions({ limit: 20 });
  const selectId = useId();
  const validId = sessionId && UUID.test(sessionId) ? sessionId : null;
  const newest = sessions.data?.items[0]?.id;

  useEffect(() => {
    // /traces opens the newest session.
    // An automatic redirect: it must not move the keyboard focus (AppShell).
    if (!sessionId && newest)
      void navigate(`/traces/${newest}`, { replace: true, state: { keepFocus: true } });
  }, [sessionId, newest, navigate]);

  const options = sessions.data?.items ?? [];
  const inList = validId ? options.some((s) => s.id === validId) : false;

  return (
    <>
      <PageHeader
        title="Execution Traces"
        eyebrow={
          <Badge tone="ai" mono>
            MCP agent pipeline
          </Badge>
        }
        description="Every observable step of a question: progress, each MCP tool call with its status and time, and how the run ended."
        actions={
          options.length > 0 ? (
            <div className="flex min-w-0 flex-col gap-1">
              <label htmlFor={selectId} className="text-label-md text-fg-muted">
                Session
              </label>
              <div className="relative">
                <select
                  id={selectId}
                  value={validId ?? ''}
                  onChange={(event) => {
                    void navigate(`/traces/${event.target.value}`);
                  }}
                  className="h-10 w-full max-w-[28rem] appearance-none truncate rounded-lg border border-line-strong bg-canvas pr-9 pl-3 text-body-md text-fg focus:border-accent focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-focus sm:w-[28rem]"
                >
                  {validId && !inList ? <option value={validId}>Selected session</option> : null}
                  {options.map((s) => (
                    <option key={s.id} value={s.id}>
                      {`${s.question.slice(0, 60)} • ${s.status} • ${formatTimestamp(s.createdAt)}`}
                    </option>
                  ))}
                </select>
                <Icon
                  name="chevronDown"
                  size={16}
                  className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-fg-muted"
                />
              </div>
            </div>
          ) : null
        }
      />
      {sessionId && !validId ? (
        <EmptyState title="Session not found" message="This is not a session id." />
      ) : validId ? (
        <TraceBody key={validId} sessionId={validId} />
      ) : sessions.isPending ? (
        <LoadingState label="Loading sessions" />
      ) : sessions.error ? (
        <ApiErrorState error={sessions.error} onRetry={() => void sessions.refetch()} />
      ) : (
        <EmptyState
          title="No sessions yet"
          message="Ask a question in the AI Analytics Workspace; its trace appears here."
          action={
            <Link to="/workspace" className="text-label-md text-primary hover:underline">
              Open the workspace
            </Link>
          }
        />
      )}
    </>
  );
}
