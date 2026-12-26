import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { useSessions } from '../../api/queries';
import type { SessionSummary } from '../../api/schemas/sessions';
import { DataTable, type Column } from '../../components/data/DataTable';
import { SessionStatusBadge } from '../../components/data/StatusBadges';
import { PageHeader } from '../../components/layout/PageHeader';
import { Button } from '../../components/ui/Button';
import { Icon } from '../../components/ui/Icon';
import { cn } from '../../lib/cn';
import { formatCount, formatDuration, formatTimestamp } from '../../lib/format';
import { sessionDurationMs, sessionErrorText } from './sessionFormat';

const PAGE_SIZE = 20;

type StatusFilter = 'all' | 'completed' | 'failed' | 'other';
const STATUS_FILTERS: readonly { readonly id: StatusFilter; readonly label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'completed', label: 'Completed' },
  { id: 'failed', label: 'Failed' },
  { id: 'other', label: 'Running or aborted' },
];

function matchesStatus(session: SessionSummary, filter: StatusFilter): boolean {
  if (filter === 'all') return true;
  if (filter === 'other') return session.status === 'running' || session.status === 'aborted';
  return session.status === filter;
}

const COLUMNS: readonly Column<SessionSummary>[] = [
  {
    id: 'question',
    header: 'Question',
    cell: (s) => (
      <span className="block max-w-md">
        <span className="block truncate font-medium" title={s.question}>
          {s.question}
        </span>
        {s.errorCode ? (
          <span className="block truncate text-body-sm text-fg-muted">
            {sessionErrorText(s.errorCode)}
          </span>
        ) : null}
      </span>
    ),
  },
  {
    id: 'createdAt',
    header: 'Started',
    mono: true,
    cell: (s) => formatTimestamp(s.createdAt),
    sortable: true,
    sortValue: (s) => Date.parse(s.createdAt),
  },
  { id: 'status', header: 'Status', cell: (s) => <SessionStatusBadge status={s.status} /> },
  {
    id: 'duration',
    header: 'Duration',
    numeric: true,
    cell: (s) => formatDuration(sessionDurationMs(s)),
    sortable: true,
    sortValue: (s) => sessionDurationMs(s),
    hideBelow: 'md',
  },
  {
    id: 'action',
    header: 'Trace',
    cell: (s) => (
      <Link
        to={`/traces/${s.id}`}
        className="inline-flex items-center gap-1.5 whitespace-nowrap text-label-md text-primary hover:underline"
        // The visible text starts the accessible name (WCAG 2.5.3).
        aria-label={`View trace: ${s.question}`}
      >
        View trace
        <Icon name="arrowRight" size={14} />
      </Link>
    ),
  },
];

/**
 * Query History (Stitch `query_history`, P6-13): the signed-in user's own
 * sessions (the Host returns only those, for every role), newest first, with
 * cursor pages of 20. The Host has no search or filter parameters (OD-P6-11),
 * so search and status filters work on the loaded page only and say so.
 * Answers are not stored, so "Reopen Result" becomes "View trace".
 */
export function HistoryPage() {
  // Cursor stack: cursors[i] is the cursor of page i (page 0 has none).
  const [cursors, setCursors] = useState<readonly (string | undefined)[]>([undefined]);
  const page = cursors.length - 1;
  const cursor = cursors.at(-1);
  const sessions = useSessions({ limit: PAGE_SIZE, ...(cursor ? { cursor } : {}) });
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<StatusFilter>('all');

  const loaded = sessions.data?.items;
  const filtered = useMemo(() => {
    if (!loaded) return undefined;
    const needle = search.trim().toLowerCase();
    return loaded.filter(
      (s) => matchesStatus(s, status) && (!needle || s.question.toLowerCase().includes(needle)),
    );
  }, [loaded, search, status]);
  const filtering = search.trim() !== '' || status !== 'all';
  const nextCursor = sessions.data?.nextCursor ?? null;

  return (
    <>
      <PageHeader
        title="Query History"
        description="Your past questions, their status and run time. Open a trace to see every MCP tool call."
        actions={
          <Link
            to="/workspace"
            className="inline-flex h-10 items-center gap-2 rounded-lg border border-transparent bg-primary-solid px-4 text-label-md text-on-primary hover:bg-primary-solid-hover"
          >
            <Icon name="sparkles" size={16} />
            New question
          </Link>
        }
      />

      <section
        aria-label="Filters"
        className="mb-4 flex flex-col gap-3 rounded-xl border border-line bg-surface p-4 md:flex-row md:items-center"
      >
        <div className="relative min-w-0 flex-1">
          <Icon
            name="search"
            size={16}
            className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-fg-muted"
          />
          <label htmlFor="history-search" className="sr-only">
            Search loaded questions
          </label>
          <input
            id="history-search"
            type="search"
            value={search}
            maxLength={200}
            placeholder="Search the questions on this page…"
            onChange={(event) => {
              setSearch(event.target.value);
            }}
            className="h-10 w-full rounded-lg border border-line-strong bg-canvas pr-3 pl-9 text-body-md text-fg placeholder:text-fg-muted focus:border-accent focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-focus"
          />
        </div>
        <div
          role="group"
          aria-label="Status filter"
          className="inline-flex flex-wrap rounded-lg border border-line bg-canvas p-1"
        >
          {STATUS_FILTERS.map((option) => (
            <button
              key={option.id}
              type="button"
              aria-pressed={status === option.id}
              onClick={() => {
                setStatus(option.id);
              }}
              className={cn(
                'rounded px-3 py-1 text-label-md',
                status === option.id ? 'bg-surface-raised text-fg' : 'text-fg-muted hover:text-fg',
              )}
            >
              {option.label}
            </button>
          ))}
        </div>
      </section>
      <p className="mb-3 text-body-sm text-fg-muted" aria-live="polite">
        {filtering && loaded && filtered
          ? `Filters apply to the ${formatCount(loaded.length)} sessions loaded on this page only: ${formatCount(filtered.length)} match.`
          : 'Search and filters apply to the sessions loaded on this page only.'}
      </p>

      <DataTable
        caption="Your query sessions"
        columns={COLUMNS}
        rows={filtered}
        rowKey={(s) => s.id}
        loading={sessions.isPending}
        busy={sessions.isPlaceholderData || sessions.isFetching}
        error={sessions.error ?? undefined}
        onRetry={() => void sessions.refetch()}
        emptyTitle={filtering ? 'No loaded session matches' : 'No questions yet'}
        emptyMessage={
          filtering
            ? 'Change the search or the status filter.'
            : 'Ask a question in the AI Analytics Workspace.'
        }
      />

      <nav
        aria-label="Session pages"
        className="mt-3 flex flex-wrap items-center justify-between gap-3"
      >
        <p className="text-body-sm text-fg-muted tabular">
          {loaded ? `Page ${formatCount(page + 1)} · ${formatCount(loaded.length)} sessions` : null}
        </p>
        <div className="flex gap-2">
          <Button
            size="sm"
            disabled={page === 0 || sessions.isFetching}
            icon={<Icon name="chevronLeft" size={16} />}
            onClick={() => {
              setCursors((all) => all.slice(0, -1));
            }}
          >
            Previous
          </Button>
          <Button
            size="sm"
            disabled={!nextCursor || sessions.isFetching}
            onClick={() => {
              if (nextCursor) setCursors((all) => [...all, nextCursor]);
            }}
          >
            Next
            <Icon name="chevronRight" size={16} />
          </Button>
        </div>
      </nav>
    </>
  );
}
