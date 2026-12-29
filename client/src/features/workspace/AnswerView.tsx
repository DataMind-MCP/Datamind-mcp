import { useMemo } from 'react';
import type { FinalResponse } from '../../api/schemas/stream';
import { BarSeriesChart, DonutChart, TimeSeriesChart } from '../../components/charts/charts';
import { DataTable, type Column } from '../../components/data/DataTable';
import { DemoNotice } from '../../components/states/StateViews';
import { Badge } from '../../components/ui/Badge';
import { formatNumber, formatTimestamp } from '../../lib/format';
import { llmProviderLabel } from '../../lib/labels';
import { answerChart, cellOf, formatAnswerCell, splitUnverified, type AnswerRow } from './answer';

const number = (value: number | null | undefined) => formatNumber(value);
const ready = { status: 'ready' } as const;

/** Summary text with the Host's ` [unverified]` markers kept and made visible. */
function Summary({ text }: { readonly text: string }) {
  return (
    <p className="break-words whitespace-pre-line text-body-lg text-fg">
      {splitUnverified(text).map((part, index) =>
        part.unverified ? (
          <span
            // Static split of an immutable string; the index is a stable key.
            key={index}
            className="mx-0.5 rounded bg-warning-surface px-1 font-mono text-mono-label text-warning"
            title="The Host could not verify this figure against the tool results"
          >
            {part.text}
          </span>
        ) : (
          <span key={index}>{part.text}</span>
        ),
      )}
    </p>
  );
}

function AnswerChartView({ result }: { readonly result: FinalResponse }) {
  const chart = useMemo(() => answerChart(result), [result]);
  if (!chart) return null;
  if (chart.type === 'bar') {
    return (
      <BarSeriesChart
        title={chart.title}
        categoryHeader={chart.xLabel}
        state={ready}
        series={chart.series}
        categories={chart.points}
        format={number}
      />
    );
  }
  if (chart.type === 'line' || chart.type === 'area') {
    return (
      <TimeSeriesChart
        title={chart.title}
        state={ready}
        series={chart.series}
        points={chart.points}
        xKind="category"
        xHeader={chart.xLabel}
        variant={chart.type}
        format={number}
      />
    );
  }
  if (chart.type === 'pie') {
    const first = chart.series[0];
    return first ? (
      <DonutChart
        title={chart.title}
        categoryHeader={chart.xLabel}
        totalLabel={first.label}
        state={ready}
        slices={chart.points.map((point, index) => ({
          key: `${point.x}-${String(index)}`,
          label: point.x,
          value: Math.max(0, point.values.get(first.key) ?? 0),
        }))}
        format={number}
      />
    ) : null;
  }
  // Scatter: the values are in the table below; no chart type is invented for them.
  return (
    <p className="text-body-sm text-fg-muted">
      {`${chart.title}: shown as a table (scatter charts are not drawn in this release).`}
    </p>
  );
}

/**
 * D8 / EDS-4: where the answer came from, as the Host recorded it for the run.
 * External answers say "External source: <name>" with the mapping version and
 * as-of time; without `meta.dataSource` the answer is from the internal dataset.
 */
export function Provenance({ result }: { readonly result: FinalResponse }) {
  const source = result.meta.dataSource;
  if (!source || source.kind === 'internal') {
    return (
      <p className="text-body-sm text-fg-muted" data-testid="answer-source">
        Source: <span className="text-fg">DataMind internal dataset</span>
      </p>
    );
  }
  return (
    <p
      className="flex flex-wrap items-center gap-2 text-body-sm text-fg-muted"
      data-testid="answer-source"
    >
      <Badge tone="info" className="max-w-full">
        <span className="min-w-0 truncate" title={source.label}>
          {`External source: ${source.label}`}
        </span>
      </Badge>
      <span className="font-mono text-mono-label">
        {`mapping v${String(source.mappingVersion ?? '')} · as of ${formatTimestamp(source.asOf)}`}
      </span>
    </p>
  );
}

/** The final answer: demo label, executive summary, chart and table exactly as the Host sent them. */
export function AnswerView({ result }: { readonly result: FinalResponse }) {
  const table = result.tableData;
  const columns = useMemo<readonly Column<AnswerRow>[]>(
    () =>
      (table?.columns ?? []).map((column) => ({
        id: column.key,
        header: column.label,
        cell: (row: AnswerRow) => formatAnswerCell(column.key, cellOf(row, column.key)),
        numeric: table?.rows.some((row) => typeof cellOf(row, column.key) === 'number') ?? false,
        sortable: true,
        sortValue: (row: AnswerRow) => {
          const value = cellOf(row, column.key);
          return typeof value === 'number' || typeof value === 'string' ? value : null;
        },
      })),
    [table],
  );
  const keyed = useMemo(
    () => (table?.rows ?? []).map((row, index) => ({ row, key: String(index) })),
    [table],
  );
  const rowKeys = useMemo(() => new Map(keyed.map((k) => [k.row, k.key])), [keyed]);

  return (
    <div className="flex flex-col gap-6">
      {result.meta.demoFallbackMode ? <DemoNotice /> : null}
      <div className="flex flex-col gap-2">
        <span className="font-mono text-mono-label text-fg-muted uppercase">Executive summary</span>
        <Summary text={result.summary} />
      </div>
      <AnswerChartView result={result} />
      {table ? (
        <DataTable
          caption="Answer data"
          columns={columns}
          rows={table.rows}
          rowKey={(row) => rowKeys.get(row) ?? ''}
          emptyTitle="The tools returned no rows"
          clientPageSize={25}
        />
      ) : null}
      <Provenance result={result} />
      <p className="flex flex-wrap items-center gap-2 text-body-sm text-fg-muted">
        Answered by
        <span className="text-fg">
          {`${llmProviderLabel(result.meta.llmProvider)}${result.meta.modelId ? ` · ${result.meta.modelId}` : ''}`}
        </span>
        {result.meta.demoFallbackMode ? (
          <Badge tone="warning" mono>
            Demo data
          </Badge>
        ) : null}
      </p>
    </div>
  );
}
