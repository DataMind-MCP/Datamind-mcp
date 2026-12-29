import type { ReactNode } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { formatCount, formatDate, formatMonth, formatPercent } from '../../lib/format';
import { errorView } from '../states/ApiErrorState';
import { Table, TBody, Td, Th, THead, Tr } from '../ui/Table';
import { ChartFrame, type ChartState } from './ChartFrame';
import { ChartLegend, ChartTooltipContent } from './ChartTooltip';
import { CHART_COLORS, CHART_HEIGHT, axisProps, gridProps, seriesColor } from './chartTheme';

/**
 * Recharts wrappers. Every wrapper takes data that already passed the API
 * schemas (see apiSeries.ts for the adapters), formats every number with
 * lib/format.ts, and renders inside ChartFrame: loading, empty and safe error
 * states, an accessible summary, a legend, and a "Show data table" alternative
 * with exactly the plotted values. Animations are off. No wrapper has default
 * data: with nothing to show it shows the empty state.
 *
 * `accessibilityLayer={false}`: Recharts 3 otherwise makes the SVG a focusable
 * `role="application"`, which is a focus trap inside the aria-hidden plot
 * (axe `aria-hidden-focus`, found by e2e/charts.spec.ts). Keyboard and screen
 * reader users get the summary and the data table instead.
 */

export type ValueFormat = (value: number | null | undefined) => string;

export interface ChartSeries {
  readonly key: string;
  readonly label: string;
  readonly color?: string;
}

/** One x position with a value per series key (`null` = no value, drawn as a gap). */
export interface SeriesPoint {
  readonly x: string;
  readonly values: ReadonlyMap<string, number | null>;
}

export interface QueryLike {
  readonly isPending: boolean;
  readonly error: unknown;
}

/** Chart state from a TanStack query: loading, safe error (with reference id), empty or ready. */
export function chartState(query: QueryLike, isEmpty: boolean): ChartState {
  if (query.error !== null && query.error !== undefined) {
    const view = errorView(query.error);
    return { status: 'error', message: view.message, referenceId: view.referenceId };
  }
  if (query.isPending) return { status: 'loading' };
  return isEmpty ? { status: 'empty' } : { status: 'ready' };
}

const colorOf = (series: ChartSeries, index: number) => series.color ?? seriesColor(index);

const toRows = (points: readonly SeriesPoint[]) =>
  points.map(
    (point) => Object.fromEntries([['x', point.x], ...point.values]) as Record<string, unknown>,
  );

interface CommonProps {
  readonly title: string;
  readonly description?: ReactNode;
  readonly state: ChartState;
  readonly format: ValueFormat;
  /** Short axis ticks (defaults to `format`). */
  readonly axisFormat?: (value: number) => string;
  readonly height?: number;
  readonly actions?: ReactNode;
  readonly emptyTitle?: string;
}

function SeriesTable({
  title,
  xHeader,
  xLabel,
  series,
  points,
  format,
}: {
  readonly title: string;
  readonly xHeader: string;
  readonly xLabel: (x: string) => string;
  readonly series: readonly ChartSeries[];
  readonly points: readonly SeriesPoint[];
  readonly format: ValueFormat;
}) {
  return (
    <Table caption={`${title} data`}>
      <THead>
        <tr>
          <Th>{xHeader}</Th>
          {series.map((s) => (
            <Th key={s.key} numeric>
              {s.label}
            </Th>
          ))}
        </tr>
      </THead>
      <TBody>
        {points.map((point, index) => (
          <Tr key={`${point.x}-${String(index)}`}>
            <Th scope="row" className="font-normal text-fg">
              {xLabel(point.x)}
            </Th>
            {series.map((s) => (
              <Td key={s.key} numeric>
                {format(point.values.get(s.key))}
              </Td>
            ))}
          </Tr>
        ))}
      </TBody>
    </Table>
  );
}

function seriesSummary(
  series: readonly ChartSeries[],
  points: readonly SeriesPoint[],
  xLabel: (x: string) => string,
  format: ValueFormat,
): string {
  const first = points[0];
  const last = points.at(-1);
  if (!first || !last) return '';
  const parts = [
    `${formatCount(points.length)} points from ${xLabel(first.x)} to ${xLabel(last.x)}.`,
  ];
  for (const s of series) {
    let best: SeriesPoint | undefined;
    for (const point of points) {
      const value = point.values.get(s.key);
      if (typeof value !== 'number') continue;
      const bestValue = best?.values.get(s.key);
      if (typeof bestValue !== 'number' || value > bestValue) best = point;
    }
    if (!best) {
      parts.push(`${s.label}: no values.`);
      continue;
    }
    parts.push(
      `${s.label}: highest ${format(best.values.get(s.key))} (${xLabel(best.x)}), last ${format(last.values.get(s.key))}.`,
    );
  }
  return parts.join(' ');
}

function tooltipFor(
  series: readonly ChartSeries[],
  xLabel: (x: string) => string,
  format: ValueFormat,
) {
  const labels = new Map(series.map((s, i) => [s.key, { label: s.label, color: colorOf(s, i) }]));
  return function SeriesTooltip({
    active,
    payload,
    label,
  }: {
    readonly active?: boolean;
    readonly payload?: readonly { readonly dataKey?: unknown; readonly value?: unknown }[];
    readonly label?: unknown;
  }) {
    if (!active || !payload || payload.length === 0) return null;
    return (
      <ChartTooltipContent
        label={xLabel(typeof label === 'string' ? label : String(label))}
        rows={payload.map((item) => {
          const key = typeof item.dataKey === 'string' ? item.dataKey : '';
          const meta = labels.get(key);
          return {
            name: meta?.label ?? key,
            value: format(typeof item.value === 'number' ? item.value : null),
            color: meta?.color,
          };
        })}
      />
    );
  };
}

const xLabelFor = (kind: 'month' | 'date' | 'category') =>
  kind === 'month'
    ? (x: string) => formatMonth(x)
    : kind === 'date'
      ? (x: string) => formatDate(x)
      : (x: string) => x;

const xTickFor = (kind: 'month' | 'date' | 'category') =>
  kind === 'month'
    ? (x: string) => formatMonth(x, { short: true })
    : kind === 'date'
      ? (x: string) => formatDate(x).replace(/ \d{4}$/, '')
      : (x: string) => x;

export interface TimeSeriesChartProps extends CommonProps {
  readonly series: readonly ChartSeries[];
  readonly points: readonly SeriesPoint[];
  readonly xKind: 'month' | 'date' | 'category';
  /** Header of the first table column (default Month or Date). */
  readonly xHeader?: string;
  readonly variant?: 'line' | 'area';
  readonly stacked?: boolean;
}

/** Line or area chart over months or days. */
export function TimeSeriesChart({
  title,
  description,
  state,
  series,
  points,
  xKind,
  xHeader,
  variant = 'line',
  stacked = false,
  format,
  axisFormat,
  height = CHART_HEIGHT,
  actions,
  emptyTitle,
}: TimeSeriesChartProps) {
  const xLabel = xLabelFor(xKind);
  const ready = state.status === 'ready' && points.length > 0;
  const frameState: ChartState =
    state.status === 'ready' && points.length === 0 ? { status: 'empty' } : state;
  const SeriesTooltip = tooltipFor(series, xLabel, format);
  const data = toRows(points);
  const common = (
    <>
      <CartesianGrid {...gridProps} />
      <XAxis dataKey="x" {...axisProps} tickFormatter={xTickFor(xKind)} minTickGap={16} />
      <YAxis {...axisProps} width={64} tickFormatter={axisFormat ?? ((v: number) => format(v))} />
      <Tooltip cursor={{ stroke: CHART_COLORS.axis }} content={SeriesTooltip} />
    </>
  );
  return (
    <ChartFrame
      title={title}
      description={description}
      state={frameState}
      height={height}
      actions={actions}
      {...(emptyTitle ? { emptyTitle } : {})}
      summary={ready ? seriesSummary(series, points, xLabel, format) : ''}
      legend={
        series.length > 1 ? (
          <ChartLegend items={series.map((s, i) => ({ name: s.label, color: colorOf(s, i) }))} />
        ) : null
      }
      table={
        <SeriesTable
          title={title}
          xHeader={
            xHeader ?? (xKind === 'month' ? 'Month' : xKind === 'date' ? 'Date' : 'Category')
          }
          xLabel={xLabel}
          series={series}
          points={points}
          format={format}
        />
      }
    >
      <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 640, height }}>
        {variant === 'area' ? (
          <AreaChart
            data={data}
            accessibilityLayer={false}
            margin={{ top: 8, right: 8, bottom: 0, left: 0 }}
          >
            {common}
            {series.map((s, i) => (
              <Area
                key={s.key}
                type="monotone"
                dataKey={s.key}
                name={s.label}
                stroke={colorOf(s, i)}
                fill={colorOf(s, i)}
                fillOpacity={0.15}
                strokeWidth={2}
                {...(stacked ? { stackId: 'stack' } : {})}
                isAnimationActive={false}
                connectNulls={false}
              />
            ))}
          </AreaChart>
        ) : (
          <LineChart
            data={data}
            accessibilityLayer={false}
            margin={{ top: 8, right: 8, bottom: 0, left: 0 }}
          >
            {common}
            {series.map((s, i) => (
              <Line
                key={s.key}
                type="monotone"
                dataKey={s.key}
                name={s.label}
                stroke={colorOf(s, i)}
                strokeWidth={2}
                // A single point has no line to draw: show it as a dot.
                dot={points.length === 1 ? { r: 3, fill: colorOf(s, i), strokeWidth: 0 } : false}
                isAnimationActive={false}
                connectNulls={false}
              />
            ))}
          </LineChart>
        )}
      </ResponsiveContainer>
    </ChartFrame>
  );
}

export interface BarSeriesChartProps extends CommonProps {
  readonly series: readonly ChartSeries[];
  /** One bar group per category; `x` is the display label. */
  readonly categories: readonly SeriesPoint[];
  readonly stacked?: boolean;
  /** Header of the first table column. */
  readonly categoryHeader: string;
  /** Histogram look: bars touch. */
  readonly histogram?: boolean;
}

/** Grouped, stacked or histogram bars over categories. */
export function BarSeriesChart({
  title,
  description,
  state,
  series,
  categories,
  stacked = false,
  categoryHeader,
  histogram = false,
  format,
  axisFormat,
  height = CHART_HEIGHT,
  actions,
  emptyTitle,
}: BarSeriesChartProps) {
  const xLabel = xLabelFor('category');
  const ready = state.status === 'ready' && categories.length > 0;
  const frameState: ChartState =
    state.status === 'ready' && categories.length === 0 ? { status: 'empty' } : state;
  const SeriesTooltip = tooltipFor(series, xLabel, format);
  return (
    <ChartFrame
      title={title}
      description={description}
      state={frameState}
      height={height}
      actions={actions}
      {...(emptyTitle ? { emptyTitle } : {})}
      summary={ready ? seriesSummary(series, categories, xLabel, format) : ''}
      legend={
        series.length > 1 ? (
          <ChartLegend items={series.map((s, i) => ({ name: s.label, color: colorOf(s, i) }))} />
        ) : null
      }
      table={
        <SeriesTable
          title={title}
          xHeader={categoryHeader}
          xLabel={xLabel}
          series={series}
          points={categories}
          format={format}
        />
      }
    >
      <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 640, height }}>
        <BarChart
          accessibilityLayer={false}
          data={toRows(categories)}
          margin={{ top: 8, right: 8, bottom: 0, left: 0 }}
          barCategoryGap={histogram ? 1 : '20%'}
        >
          <CartesianGrid {...gridProps} />
          <XAxis dataKey="x" {...axisProps} interval="preserveStartEnd" />
          <YAxis
            {...axisProps}
            width={64}
            tickFormatter={axisFormat ?? ((v: number) => format(v))}
          />
          <Tooltip cursor={{ fill: CHART_COLORS.cursor }} content={SeriesTooltip} />
          {series.map((s, i) => (
            <Bar
              key={s.key}
              dataKey={s.key}
              name={s.label}
              fill={colorOf(s, i)}
              radius={stacked || histogram ? 0 : [3, 3, 0, 0]}
              {...(stacked ? { stackId: 'stack' } : {})}
              isAnimationActive={false}
            />
          ))}
        </BarChart>
      </ResponsiveContainer>
    </ChartFrame>
  );
}

export interface DonutSlice {
  readonly key: string;
  readonly label: string;
  readonly value: number;
  readonly color?: string;
}

export interface DonutChartProps extends Omit<CommonProps, 'axisFormat'> {
  readonly slices: readonly DonutSlice[];
  /** Label of the total in the middle and in the table, e.g. "Customers". */
  readonly totalLabel: string;
  readonly categoryHeader: string;
}

/** Donut with the total in the middle; shares computed from the same values. */
export function DonutChart({
  title,
  description,
  state,
  slices,
  totalLabel,
  categoryHeader,
  format,
  height = 220,
  actions,
  emptyTitle,
}: DonutChartProps) {
  const total = slices.reduce((sum, s) => sum + s.value, 0);
  const frameState: ChartState =
    state.status === 'ready' && total === 0 ? { status: 'empty' } : state;
  const colored = slices.map((s, i) => ({ ...s, fill: s.color ?? seriesColor(i) }));
  const share = (value: number) => (total > 0 ? formatPercent(value / total) : formatPercent(null));
  const summary =
    total > 0
      ? `${totalLabel}: ${format(total)}. ${colored.map((s) => `${s.label} ${format(s.value)} (${share(s.value)})`).join(', ')}.`
      : '';
  return (
    <ChartFrame
      title={title}
      description={description}
      state={frameState}
      height={height}
      actions={actions}
      {...(emptyTitle ? { emptyTitle } : {})}
      summary={summary}
      legend={
        <ChartLegend
          items={colored.map((s) => ({
            name: `${s.label} · ${format(s.value)} (${share(s.value)})`,
            color: s.fill,
          }))}
        />
      }
      table={
        <Table caption={`${title} data`}>
          <THead>
            <tr>
              <Th>{categoryHeader}</Th>
              <Th numeric>{totalLabel}</Th>
              <Th numeric>Share</Th>
            </tr>
          </THead>
          <TBody>
            {colored.map((s) => (
              <Tr key={s.key}>
                <Th scope="row" className="font-normal text-fg">
                  {s.label}
                </Th>
                <Td numeric>{format(s.value)}</Td>
                <Td numeric>{share(s.value)}</Td>
              </Tr>
            ))}
            <Tr>
              <Th scope="row" className="text-fg">
                Total
              </Th>
              <Td numeric>{format(total)}</Td>
              <Td numeric>{total > 0 ? formatPercent(1) : formatPercent(null)}</Td>
            </Tr>
          </TBody>
        </Table>
      }
    >
      <div className="relative h-full">
        <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 320, height }}>
          <PieChart accessibilityLayer={false}>
            <Tooltip
              content={({ active, payload }) => {
                const item = payload.at(0);
                if (!active || !item) return null;
                const value = typeof item.value === 'number' ? item.value : 0;
                return (
                  <ChartTooltipContent
                    rows={[
                      {
                        name: String(item.name ?? ''),
                        value: `${format(value)} (${share(value)})`,
                        color:
                          typeof item.payload === 'object'
                            ? (item.payload as { fill?: string }).fill
                            : undefined,
                      },
                    ]}
                  />
                );
              }}
            />
            <Pie
              data={colored}
              dataKey="value"
              nameKey="label"
              innerRadius="62%"
              outerRadius="88%"
              paddingAngle={1}
              stroke={CHART_COLORS.surface}
              // Not focusable: the plot is aria-hidden (summary and table carry the data).
              rootTabIndex={-1}
              isAnimationActive={false}
            />
          </PieChart>
        </ResponsiveContainer>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
          <span className="font-mono text-mono-metric text-fg tabular">{format(total)}</span>
          <span className="text-label-md text-fg-muted">{totalLabel}</span>
        </div>
      </div>
    </ChartFrame>
  );
}
