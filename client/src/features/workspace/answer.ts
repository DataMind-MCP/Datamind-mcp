/**
 * Adapters from a validated final answer (`FinalResponse`, MCP contract
 * `finalResponse`) to the table and chart components. They only reshape what
 * the Host sent: no value is added, estimated or rounded away.
 */
import type { FinalResponse } from '../../api/schemas/stream';
import type { ChartSeries, SeriesPoint } from '../../components/charts/charts';
import { formatNumber, MISSING } from '../../lib/format';
import { maskEmail } from '../../lib/mask';

export type AnswerTable = NonNullable<FinalResponse['tableData']>;
export type AnswerRow = AnswerTable['rows'][number];
export type AnswerCell = AnswerRow[string];

/** Display text of one answer cell; anything named like an email is masked again. */
export function formatAnswerCell(key: string, value: AnswerCell | undefined): string {
  if (value === null || value === undefined) return MISSING;
  if (typeof value === 'number') return formatNumber(value);
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  return /e-?mail/i.test(key) ? maskEmail(value) : value;
}

/** Value of `key` in a row, read without computed property access on arbitrary keys. */
export function cellOf(row: AnswerRow, key: string): AnswerCell | undefined {
  return new Map(Object.entries(row)).get(key);
}

export interface AnswerChart {
  readonly type: NonNullable<FinalResponse['chartConfig']>['type'];
  readonly title: string;
  readonly xLabel: string;
  readonly series: readonly ChartSeries[];
  readonly points: readonly SeriesPoint[];
}

/**
 * Chart input from `chartConfig` and `tableData`. Series keys are replaced by
 * `s0`, `s1`... so a column name can never be read as a Recharts data path;
 * labels come from the table's column labels. Non-numeric values are gaps.
 */
export function answerChart(result: FinalResponse): AnswerChart | null {
  const config = result.chartConfig;
  const table = result.tableData;
  if (!config || !table || table.rows.length === 0) return null;
  const labels = new Map(table.columns.map((c) => [c.key, c.label]));
  const series = config.yKeys.map((key, index) => ({
    key: `s${String(index)}`,
    label: labels.get(key) ?? key,
  }));
  const points = table.rows.map((row) => {
    const x = cellOf(row, config.xKey);
    return {
      x: x === null || x === undefined ? MISSING : String(x),
      values: new Map(
        config.yKeys.map((key, index): [string, number | null] => {
          const value = cellOf(row, key);
          return [`s${String(index)}`, typeof value === 'number' ? value : null];
        }),
      ),
    };
  });
  return {
    type: config.type,
    title: config.title,
    xLabel: labels.get(config.xKey) ?? config.xKey,
    series,
    points,
  };
}

/** The ` [unverified]` markers the Host adds to figures it could not check (kept visible). */
export const UNVERIFIED = '[unverified]';

export function splitUnverified(
  text: string,
): { readonly text: string; readonly unverified: boolean }[] {
  const parts: { text: string; unverified: boolean }[] = [];
  let rest = text;
  for (;;) {
    const index = rest.indexOf(UNVERIFIED);
    if (index < 0) break;
    if (index > 0) parts.push({ text: rest.slice(0, index), unverified: false });
    parts.push({ text: UNVERIFIED, unverified: true });
    rest = rest.slice(index + UNVERIFIED.length);
  }
  if (rest) parts.push({ text: rest, unverified: false });
  return parts;
}

/** Plain-text copy of an answer (summary, then the table as tab-separated lines). */
export function answerText(result: FinalResponse): string {
  const lines = [result.summary];
  const table = result.tableData;
  if (table && table.rows.length > 0) {
    lines.push('', table.columns.map((c) => c.label).join('\t'));
    for (const row of table.rows) {
      lines.push(table.columns.map((c) => formatAnswerCell(c.key, cellOf(row, c.key))).join('\t'));
    }
  }
  return lines.join('\n');
}
