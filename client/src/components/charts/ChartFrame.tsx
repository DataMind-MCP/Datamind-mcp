import { useId, useState, type ReactNode } from 'react';
import { EmptyState, ErrorState } from '../states/StateViews';
import { Skeleton } from '../ui/Skeleton';
import { CHART_HEIGHT } from './chartTheme';

export type ChartState =
  | { readonly status: 'loading' }
  | {
      readonly status: 'error';
      readonly message?: string;
      readonly referenceId?: string | undefined;
    }
  | { readonly status: 'empty'; readonly message?: string }
  | { readonly status: 'ready' };

interface ChartFrameProps {
  readonly title: string;
  readonly description?: ReactNode;
  readonly state: ChartState;
  /** Summary read by screen readers instead of the SVG (e.g. "Revenue for 12 months, highest Dec 2026"). */
  readonly summary: string;
  /** The Recharts element; rendered only when `state` is ready. */
  readonly children?: ReactNode;
  /** Data table with the same values (Requirement 9.2); toggled by a button under the chart. */
  readonly table?: ReactNode;
  readonly actions?: ReactNode;
  /** Shown under the chart when ready (outside the hidden SVG, so it is read too). */
  readonly legend?: ReactNode;
  readonly height?: number;
  readonly emptyTitle?: string;
}

/**
 * The card every chart sits in: title, loading skeleton, empty and error states
 * (safe text and a reference id only), an accessible summary, and a
 * "Show data table" toggle with the same numbers as the chart. The SVG itself
 * is hidden from assistive technology; the summary and the table carry the data.
 */
export function ChartFrame({
  title,
  description,
  state,
  summary,
  children,
  table,
  actions,
  legend,
  height = CHART_HEIGHT,
  emptyTitle = 'No data for this period',
}: ChartFrameProps) {
  const headingId = useId();
  const tableId = useId();
  const [showTable, setShowTable] = useState(false);

  let body: ReactNode;
  if (state.status === 'loading') {
    body = (
      <div role="status" style={{ height }} className="flex flex-col justify-end gap-2">
        <span className="sr-only">{`Loading ${title}`}</span>
        <Skeleton className="h-1/3 w-full" />
        <Skeleton className="h-4 w-1/2" />
      </div>
    );
  } else if (state.status === 'error') {
    body = <ErrorState compact message={state.message} referenceId={state.referenceId} />;
  } else if (state.status === 'empty') {
    body = <EmptyState compact title={emptyTitle} message={state.message} />;
  } else {
    body = (
      <>
        <p className="sr-only">{summary}</p>
        <div aria-hidden="true" style={{ height }} className="w-full">
          {children}
        </div>
        {legend}
      </>
    );
  }

  return (
    <section aria-labelledby={headingId} className="rounded-lg border border-line bg-surface p-6">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id={headingId} className="text-headline-sm text-fg">
            {title}
          </h2>
          {description ? <p className="mt-1 text-body-sm text-fg-muted">{description}</p> : null}
        </div>
        {actions ? <div className="flex items-center gap-2">{actions}</div> : null}
      </div>
      {body}
      {state.status === 'ready' && table ? (
        <div className="mt-4">
          <button
            type="button"
            aria-expanded={showTable}
            aria-controls={tableId}
            onClick={() => {
              setShowTable((value) => !value);
            }}
            className="text-label-md text-primary hover:underline"
          >
            {showTable ? 'Hide data table' : 'Show data table'}
          </button>
          <div id={tableId} hidden={!showTable} className="mt-3">
            {table}
          </div>
        </div>
      ) : null}
    </section>
  );
}
