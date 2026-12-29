import { useEffect, useId, useRef, useState, type KeyboardEvent, type SubmitEvent } from 'react';
import { Link } from 'react-router';
import { useCapabilities, useSessions } from '../../api/queries';
import { PageHeader } from '../../components/layout/PageHeader';
import { SessionStatusBadge } from '../../components/data/StatusBadges';
import { ApiErrorState } from '../../components/states/ApiErrorState';
import { EmptyState } from '../../components/states/StateViews';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Icon } from '../../components/ui/Icon';
import { SkeletonLines } from '../../components/ui/Skeleton';
import { formatCount, formatTimestamp } from '../../lib/format';
import { SourcePicker } from './SourcePicker';
import { TurnCard } from './TurnCard';
import { INTERNAL_SOURCE, useConversation, type WorkspaceSource } from './useConversation';

/** Suggested questions from the Stitch reference (static copy, not data). */
export const SUGGESTIONS = [
  'Which customers have reduced their activity?',
  'What was our revenue last month?',
  'Identify customers at high risk of churn.',
  'Compare customer activity across segments.',
  'Show customers with increasing support requests.',
] as const;

const DEFAULT_MAX_CHARS = 8000;

function RecentSessions() {
  const sessions = useSessions({ limit: 8 });
  return (
    <section
      aria-labelledby="recent-sessions"
      className="rounded-xl border border-line bg-surface p-5"
    >
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 id="recent-sessions" className="text-title-md text-fg">
          Recent sessions
        </h2>
        <Link to="/history" className="text-label-md text-primary hover:underline">
          View all
        </Link>
      </div>
      {sessions.isPending ? <SkeletonLines label="Loading recent sessions" lines={4} /> : null}
      {sessions.error ? (
        <ApiErrorState compact error={sessions.error} onRetry={() => void sessions.refetch()} />
      ) : null}
      {sessions.data?.items.length === 0 ? (
        <EmptyState compact title="No questions yet" message="Your questions appear here." />
      ) : null}
      {sessions.data && sessions.data.items.length > 0 ? (
        <ul className="flex flex-col divide-y divide-line">
          {sessions.data.items.map((s) => (
            <li key={s.id} className="py-2.5">
              <Link to={`/traces/${s.id}`} className="group flex flex-col gap-1">
                <span className="truncate text-body-sm text-fg group-hover:text-primary">
                  {s.question}
                </span>
                <span className="flex min-w-0 flex-wrap items-center gap-2 text-body-sm text-fg-muted">
                  <SessionStatusBadge status={s.status} />
                  {s.dataSource ? (
                    // Source names run to 80 characters: never wider than the panel.
                    <Badge mono className="max-w-full">
                      <span className="min-w-0 truncate" title={s.dataSource.label}>
                        {`External: ${s.dataSource.label}`}
                      </span>
                    </Badge>
                  ) : null}
                  <span className="font-mono text-mono-label">{formatTimestamp(s.createdAt)}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

function RoleTools() {
  const capabilities = useCapabilities();
  const data = capabilities.data;
  return (
    <section aria-labelledby="role-tools" className="rounded-xl border border-line bg-surface p-5">
      <h2 id="role-tools" className="mb-1 text-title-md text-fg">
        Tools for your role
      </h2>
      <p className="mb-3 text-body-sm text-fg-muted">
        The Host lets the assistant call only these MCP tools for your account.
      </p>
      {capabilities.isPending ? <SkeletonLines label="Loading tools" lines={2} /> : null}
      {capabilities.error ? <ApiErrorState compact error={capabilities.error} /> : null}
      {data ? (
        <ul className="flex flex-wrap gap-2">
          {data.allowedTools.map((tool) => (
            <li key={tool}>
              <Badge tone="ai" mono>
                {tool}
              </Badge>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

/**
 * AI Analytics Workspace (Stitch `ai_analytics_workspace`, P6-12). Questions
 * go to the real Host stream; the answer card shows only what the frames and
 * the final result contain. Illustrative Stitch content (fixed KPIs, invented
 * accounts) is not shown (OD-P6-12). The data source selector (External Data
 * Sources Extension) lists only the sources the Host offers this user.
 */
export function WorkspacePage() {
  const { turns, ask, cancel, streaming } = useConversation();
  const capabilities = useCapabilities();
  const [prompt, setPrompt] = useState('');
  const [source, setSource] = useState<WorkspaceSource>(INTERNAL_SOURCE);
  const inputId = useId();
  const counterId = useId();
  const input = useRef<HTMLTextAreaElement>(null);
  const end = useRef<HTMLDivElement>(null);
  const maxChars = capabilities.data?.limits.maxQuestionChars ?? DEFAULT_MAX_CHARS;
  const tooLong = prompt.length > maxChars;
  const latest = turns.at(-1);

  useEffect(() => {
    // Bring the newest turn into view (smooth scrolling is off with reduced motion via CSS).
    end.current?.scrollIntoView({ block: 'end' });
  }, [turns.length]);

  const submit = (text: string) => {
    if (streaming || !text.trim() || text.length > maxChars) return;
    void ask(text, source);
    setPrompt('');
  };

  const onSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    submit(prompt);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    // Enter sends; Shift+Enter adds a line.
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      submit(prompt);
    }
  };

  return (
    <>
      <PageHeader
        title="AI Analytics Workspace"
        description="Ask questions in plain language. The Host answers with the MCP tools your role may use and shows every tool call it made."
        eyebrow={
          capabilities.data ? (
            <>
              <Badge mono>{`LLM: ${capabilities.data.llmProvider}`}</Badge>
              <Badge mono>{`${formatCount(capabilities.data.allowedTools.length)} tools`}</Badge>
            </>
          ) : null
        }
      />

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="flex min-w-0 flex-col gap-6">
          <SourcePicker value={source} onChange={setSource} disabled={streaming} />

          <form
            aria-label="Ask a question"
            onSubmit={onSubmit}
            className="flex flex-col gap-3 rounded-xl border border-line bg-surface p-3"
          >
            <div className="flex items-start gap-3 px-2 pt-1">
              <Icon name="sparkles" size={22} className="mt-2 shrink-0 text-primary" />
              <label htmlFor={inputId} className="sr-only">
                Your question
              </label>
              <textarea
                ref={input}
                id={inputId}
                rows={2}
                value={prompt}
                disabled={streaming}
                aria-describedby={counterId}
                aria-invalid={tooLong || undefined}
                placeholder="Ask anything about your business data…"
                onChange={(event) => {
                  setPrompt(event.target.value);
                }}
                onKeyDown={onKeyDown}
                className="min-h-12 w-full resize-y border-0 bg-transparent py-2 text-body-lg text-fg placeholder:text-fg-muted focus-visible:rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:opacity-60"
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 px-2">
              <span
                id={counterId}
                className={tooLong ? 'text-body-sm text-danger' : 'text-body-sm text-fg-muted'}
              >
                {`${formatCount(prompt.length)} / ${formatCount(maxChars)} characters · Enter to send, Shift+Enter for a new line`}
              </span>
              {streaming ? (
                <Button variant="secondary" icon={<Icon name="close" size={16} />} onClick={cancel}>
                  Cancel
                </Button>
              ) : (
                <Button type="submit" variant="primary" disabled={!prompt.trim() || tooLong}>
                  Ask DataMind
                  <Icon name="arrowRight" size={16} />
                </Button>
              )}
            </div>
          </form>

          <div
            className="flex flex-wrap items-center gap-2"
            aria-label="Suggested questions"
            role="group"
          >
            {SUGGESTIONS.map((suggestion) => (
              <button
                key={suggestion}
                type="button"
                disabled={streaming}
                onClick={() => {
                  setPrompt(suggestion);
                  input.current?.focus();
                }}
                className="rounded-lg border border-line bg-surface px-3 py-1.5 text-body-sm text-fg-muted transition-colors hover:border-accent hover:text-fg disabled:opacity-60"
              >
                {suggestion}
              </button>
            ))}
          </div>

          <div className="flex flex-col gap-8" aria-label="Conversation" role="log">
            {turns.length === 0 ? (
              <EmptyState
                title="No questions in this workspace yet"
                message="Answers stay on this page until you leave it or sign out; the Host keeps the session and its trace."
              />
            ) : (
              turns.map((turn) => (
                <TurnCard
                  key={turn.id}
                  turn={turn}
                  canRetry={!streaming}
                  onCancel={cancel}
                  onRetry={(text) => {
                    submit(text);
                  }}
                />
              ))
            )}
            <div ref={end} />
          </div>
          <p className="sr-only" aria-live="polite">
            {latest?.status === 'completed'
              ? 'Answer received.'
              : latest?.status === 'failed'
                ? 'The question could not be answered.'
                : latest?.status === 'cancelled'
                  ? 'Question cancelled.'
                  : ''}
          </p>
        </div>

        <aside className="flex flex-col gap-6" aria-label="Workspace sessions and tools">
          <RecentSessions />
          <RoleTools />
        </aside>
      </div>
    </>
  );
}
