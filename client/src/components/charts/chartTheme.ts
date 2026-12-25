/**
 * Chart styling shared by every Recharts wrapper. SVG presentation attributes
 * cannot read CSS custom properties, so the token colours are repeated here as
 * literals; chartTheme.test.ts fails if they drift from tokens.css.
 */
export const CHART_COLORS = {
  series: ['#3b82f6', '#8b5cf6', '#10b981', '#f59e0b', '#f43f5e'] as const,
  /** Churn bands: low emerald, medium amber, high rose (data palette). */
  risk: { low: '#10b981', medium: '#f59e0b', high: '#f43f5e' } as const,
  grid: '#232a3b',
  axis: '#64748b',
  tick: '#94a3b8',
  surface: '#161b26',
  cursor: '#1c2230',
} as const;

/** Series colour by index, cycling through the data palette. */
export function seriesColor(index: number): string {
  const palette = CHART_COLORS.series;
  return palette[((index % palette.length) + palette.length) % palette.length] ?? palette[0];
}

/** Axis props for every chart: muted mono ticks, strong axis line, no tick lines. */
export const axisProps = {
  stroke: CHART_COLORS.axis,
  tick: { fill: CHART_COLORS.tick, fontSize: 11, fontFamily: 'JetBrains Mono Variable, monospace' },
  tickLine: false,
} as const;

export const gridProps = {
  stroke: CHART_COLORS.grid,
  strokeDasharray: '3 3',
  vertical: false,
} as const;

/** Default plot height (px); charts are responsive in width. */
export const CHART_HEIGHT = 260;
