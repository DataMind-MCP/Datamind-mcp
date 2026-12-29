import { useId, useState } from 'react';
import { Link } from 'react-router';
import { ApiErrorState } from '../../components/states/ApiErrorState';
import { ToolCallPill } from '../../components/data/StatusBadges';
import { Button } from '../../components/ui/Button';
import { Icon, Spinner } from '../../components/ui/Icon';
import { cn } from '../../lib/cn';
import { formatCount, formatDuration } from '../../lib/format';
import { answerText } from './answer';
import { AnswerView } from './AnswerView';
import { progressText } from './progressText';
import type { Turn } from './useConversation';

function StatusPill({ turn }: { readonly turn: Turn }) {
  const calls = turn.result?.executionTrace.length ?? turn.tools.length;
  const tools = `${formatCount(calls)} MCP tool ${calls === 1 ? 'call' : 'calls'}`;
  const elapsed = formatDuration(turn.elapsedMs);
  const content =
    turn.status === 'streaming'
      ? { dot: null, text: 'Running', tone: 'text-info' }
      : turn.status === 'completed'
        ? { dot: 'bg-success', text: `Completed in ${elapsed} • ${tools}`, tone: 'text-fg-muted' }
        : turn.status === 'cancelled'
          ? { dot: 'bg-warning', text: `Cancelled after ${elapsed}`, tone: 'text-warning' }
          : { dot: 'bg-danger', text: `Failed after ${elapsed}`, tone: 'text-danger' };
  return (
    <span
      className={cn(
        'inline-flex items-center gap-2 rounded-lg border border-line bg-surface-raised px-2.5 py-1 font-mono text-mono-label',
        content.tone,
      )}
    >
      {content.dot ? (
        <span aria-hidden="true" className={cn('h-1.5 w-1.5 rounded-full', content.dot)} />
      ) : (
        <Spinner size={12} />
      )}
      {content.text}
    </span>
  );
}

/**
 * "Data Source References & MCP Tool Execution": the observable trace of this
 * run. While streaming it comes from the `progress` and `tool` frames; after
 * the result it is the result's `executionTrace` (the same calls). The step
 * being worked on is shown as running; finished calls show their real status.
 */
function ExecutionPanel({ turn }: { readonly turn: Turn }) {
  const [open, setOpen] = useState(true);
  const panelId = useId();
  const calls = turn.result?.executionTrace ?? turn.tools;
  const current = turn.status === 'streaming' ? turn.stages.at(-1) : undefined;
  return (
    <div className="border-t border-line bg-nav">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => {
          setOpen((value) => !value);
        }}
        className="flex w-full items-center justify-between gap-3 px-6 py-3 text-left hover:bg-surface"
      >
        <span className="flex items-center gap-2.5 text-label-md text-fg">
          <Icon name="trace" size={18} className="text-ai-text" />
          MCP tool execution
        </span>
        <Icon name={open ? 'chevronUp' : 'chevronDown'} size={18} className="text-fg-muted" />
      </button>
      <div id={panelId} hidden={!open} className="flex flex-col gap-3 px-6 pt-1 pb-4">
        {calls.length === 0 && !current ? (
          <p className="text-body-sm text-fg-muted">No tool was called for this question.</p>
        ) : null}
        {calls.length > 0 ? (
          <ol aria-label="Tool calls" className="flex flex-col gap-2">
            {calls.map((call) => (
              <li
                key={`${String(call.step)}-${call.tool}`}
                className="flex flex-wrap items-center gap-3"
              >
                <span className="w-12 font-mono text-mono-label text-fg-muted">{`Step ${String(call.step)}`}</span>
                <ToolCallPill tool={call.tool} status={call.status} durationMs={call.durationMs} />
                <span className="text-body-sm text-fg-muted">{call.summary}</span>
              </li>
            ))}
          </ol>
        ) : null}
        {current ? (
          <p className="flex items-center gap-2 text-body-sm text-info">
            <Spinner size={14} />
            {progressText(current)}
          </p>
        ) : null}
      </div>
    </div>
  );
}

interface TurnCardProps {
  readonly turn: Turn;
  readonly onRetry: (prompt: string) => void;
  readonly onCancel: () => void;
  readonly canRetry: boolean;
}

/** One question and its streamed answer (Stitch "AI Analyst Response" card). */
export function TurnCard({ turn, onRetry, onCancel, canRetry }: TurnCardProps) {
  const headingId = useId();
  const [copied, setCopied] = useState(false);
  // Copy is offered only where the Clipboard API exists (secure contexts).
  const canCopy = typeof navigator !== 'undefined' && 'clipboard' in navigator;
  const result = turn.result;

  return (
    <article aria-labelledby={headingId} className="flex flex-col gap-3">
      <div className="ml-auto max-w-3xl rounded-xl border border-line bg-surface-raised px-4 py-3">
        <p className="sr-only">You asked:</p>
        <p className="break-words whitespace-pre-line text-body-md text-fg">{turn.prompt}</p>
      </div>
      <section className="overflow-hidden rounded-xl border border-line bg-surface">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-6 py-4">
          <div className="flex items-center gap-3">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg border border-line bg-ai-surface text-ai-text">
              <Icon name="sparkles" size={16} />
            </span>
            <h2 id={headingId} className="text-title-md text-fg">
              AI Analyst Response
            </h2>
          </div>
          <StatusPill turn={turn} />
        </div>

        <div className="p-6" aria-live="polite" aria-busy={turn.status === 'streaming'}>
          {turn.status === 'streaming' ? (
            <p className="text-body-md text-fg-muted">
              {turn.stages.length === 0
                ? 'Sending your question…'
                : progressText(turn.stages.at(-1) ?? { stage: 'started' })}
            </p>
          ) : null}
          {result ? <AnswerView result={result} /> : null}
          {turn.status === 'failed' && turn.error ? (
            <ApiErrorState
              compact
              title="The question could not be answered"
              error={turn.error}
              {...(canRetry
                ? {
                    onRetry: () => {
                      onRetry(turn.prompt);
                    },
                  }
                : {})}
            />
          ) : null}
          {turn.status === 'cancelled' ? (
            <p className="text-body-md text-fg-muted">
              You cancelled this question. The Host stopped the run and recorded it as aborted.
            </p>
          ) : null}
        </div>

        <ExecutionPanel turn={turn} />

        <div className="flex flex-wrap items-center gap-2 border-t border-line px-6 py-3">
          {turn.status === 'streaming' ? (
            <Button
              size="sm"
              variant="secondary"
              icon={<Icon name="close" size={16} />}
              onClick={onCancel}
            >
              Cancel
            </Button>
          ) : null}
          {result && canCopy ? (
            <Button
              size="sm"
              variant="ghost"
              icon={<Icon name={copied ? 'check' : 'copy'} size={16} />}
              onClick={() => {
                void navigator.clipboard.writeText(answerText(result)).then(
                  () => {
                    setCopied(true);
                  },
                  () => {
                    setCopied(false);
                  },
                );
              }}
            >
              {copied ? 'Copied' : 'Copy response'}
            </Button>
          ) : null}
          {turn.status === 'cancelled' && canRetry ? (
            <Button
              size="sm"
              variant="ghost"
              icon={<Icon name="refresh" size={16} />}
              onClick={() => {
                onRetry(turn.prompt);
              }}
            >
              Ask again
            </Button>
          ) : null}
          {turn.sessionId ? (
            <Link
              to={`/traces/${turn.sessionId}`}
              className="ml-auto inline-flex items-center gap-1.5 text-label-md text-primary hover:underline"
            >
              View execution trace
              <Icon name="arrowRight" size={14} />
            </Link>
          ) : turn.status !== 'streaming' ? (
            <Link to="/history" className="ml-auto text-label-md text-primary hover:underline">
              Query history
            </Link>
          ) : null}
        </div>
      </section>
    </article>
  );
}
