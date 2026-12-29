import type { ReactNode } from 'react';

export interface TooltipRow {
  readonly name: string;
  readonly value: string;
  readonly color?: string | undefined;
}

interface ChartTooltipContentProps {
  readonly label?: ReactNode;
  readonly rows: readonly TooltipRow[];
}

/**
 * Tooltip body used by every chart (rendered by Recharts' `<Tooltip content>`).
 * Values arrive already formatted by the chart wrapper. The same values are
 * always available in the chart's table alternative, so the tooltip is never
 * the only way to read a number.
 */
export function ChartTooltipContent({ label, rows }: ChartTooltipContentProps) {
  if (rows.length === 0) return null;
  return (
    <div className="rounded-md border border-line bg-surface-raised px-3 py-2 text-body-sm">
      {label ? <p className="mb-1 font-mono text-mono-label text-fg-muted">{label}</p> : null}
      <ul className="flex flex-col gap-0.5">
        {rows.map((row) => (
          <li key={row.name} className="flex items-center gap-2">
            {row.color ? (
              <span
                aria-hidden="true"
                className="h-2 w-2 rounded-sm"
                style={{ backgroundColor: row.color }}
              />
            ) : null}
            <span className="text-fg-muted">{row.name}</span>
            <span className="ml-auto pl-3 font-mono text-fg tabular">{row.value}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

interface LegendItem {
  readonly name: string;
  readonly color: string;
}

/** Legend as plain HTML (keyboard and screen readers read it as a list). */
export function ChartLegend({ items }: { readonly items: readonly LegendItem[] }) {
  return (
    <ul
      aria-label="Legend"
      className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-body-sm text-fg-muted"
    >
      {items.map((item) => (
        <li key={item.name} className="flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className="h-2.5 w-2.5 rounded-sm"
            style={{ backgroundColor: item.color }}
          />
          {item.name}
        </li>
      ))}
    </ul>
  );
}
