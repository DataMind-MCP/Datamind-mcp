import type { ReactNode } from 'react';
import { cn } from '../../lib/cn';
import { MISSING } from '../../lib/format';
import { Skeleton } from '../ui/Skeleton';

interface MetricCardProps {
  readonly label: string;
  /** Already formatted (see lib/format.ts); `null` shows the missing marker. */
  readonly value: string | null;
  /** Short context under the value, e.g. "as of 23 Dec 2026" or "model: 50, rule: 1,621". */
  readonly detail?: ReactNode;
  /** Optional badge next to the label (e.g. source or demo). */
  readonly badge?: ReactNode;
  readonly loading?: boolean;
  readonly className?: string;
}

/**
 * DESIGN.md "Predictive Metric Card": a mono KPI value with a label and context.
 * There is no delta or sparkline unless the caller has real data for it; the
 * card never shows a trend it was not given.
 */
export function MetricCard({
  label,
  value,
  detail,
  badge,
  loading = false,
  className,
}: MetricCardProps) {
  return (
    <div className={cn('rounded-lg border border-line bg-surface p-5', className)}>
      <div className="flex items-center justify-between gap-2">
        <p className="text-label-md text-fg-muted">{label}</p>
        {badge}
      </div>
      {loading ? (
        <div role="status" className="mt-3">
          <span className="sr-only">{`Loading ${label}`}</span>
          <Skeleton className="h-8 w-28" />
        </div>
      ) : (
        <p className="mt-2 font-mono text-mono-metric text-fg tabular">{value ?? MISSING}</p>
      )}
      {detail && !loading ? <div className="mt-1 text-body-sm text-fg-muted">{detail}</div> : null}
    </div>
  );
}
