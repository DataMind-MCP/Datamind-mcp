import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http } from 'msw';
import { describe, expect, it } from 'vitest';
import { ApiError } from '../../api/errors';
import { useChurnOverview, useOverview } from '../../api/queries';
import { formatCount, formatMoney } from '../../lib/format';
import { API, fail } from '../../test/fakeHost';
import { renderSignedIn } from '../../test/renderApp';
import {
  activitySeries,
  probabilityBins,
  revenuePoints,
  REVENUE_SERIES,
  riskByPlan,
  riskSlices,
  segmentCustomerBars,
  sourceSlices,
} from './apiSeries';
import { BarSeriesChart, chartState, DonutChart, TimeSeriesChart } from './charts';
import { CHART_COLORS } from './chartTheme';

const money = (v: number | null | undefined) => formatMoney(v);
const count = (v: number | null | undefined) => formatCount(v);

async function openTable(title: string) {
  const region = screen.getByRole('region', { name: title });
  await userEvent.setup().click(within(region).getByRole('button', { name: 'Show data table' }));
  return within(region).getByRole('table', { name: `${title} data` });
}

/** Overview charts from the real hook and client; data are the REST contract examples via MSW. */
function OverviewCharts() {
  const overview = useOverview();
  const data = overview.data;
  const activity = activitySeries(data?.activity.daily ?? []);
  return (
    <>
      <TimeSeriesChart
        title="Revenue"
        state={chartState(overview, !data?.revenue.monthly.length)}
        series={REVENUE_SERIES}
        points={revenuePoints(data?.revenue.monthly ?? [])}
        xKind="month"
        variant="area"
        format={money}
        axisFormat={(v) => formatMoney(v, { compact: true })}
      />
      <TimeSeriesChart
        title="Activity"
        state={chartState(overview, activity.points.length === 0)}
        series={activity.series}
        points={activity.points}
        xKind="date"
        format={count}
      />
      <BarSeriesChart
        title="Customers by plan"
        categoryHeader="Plan"
        state={chartState(overview, !data?.segments.length)}
        series={[{ key: 'customers', label: 'Customers' }]}
        categories={segmentCustomerBars(data?.segments ?? [])}
        format={count}
      />
      <DonutChart
        title="Churn source"
        categoryHeader="Source"
        totalLabel="Customers"
        state={chartState(overview, !data)}
        slices={data ? sourceSlices(data.churn.sourceCounts) : []}
        format={count}
      />
    </>
  );
}

function ChurnCharts() {
  const churn = useChurnOverview();
  const data = churn.data;
  const byPlan = riskByPlan(data?.byPlanTier ?? []);
  const bins = probabilityBins(data?.probabilityHistogram ?? null);
  return (
    <>
      <DonutChart
        title="Risk distribution"
        categoryHeader="Risk band"
        totalLabel="Customers"
        state={chartState(churn, !data)}
        slices={data ? riskSlices(data.distribution) : []}
        format={count}
      />
      <BarSeriesChart
        title="Risk by plan"
        categoryHeader="Plan"
        stacked
        state={chartState(churn, byPlan.categories.length === 0)}
        series={byPlan.series}
        categories={byPlan.categories}
        format={count}
      />
      <BarSeriesChart
        title="Churn probability"
        categoryHeader="Probability"
        histogram
        state={chartState(churn, bins.length === 0)}
        series={[{ key: 'customers', label: 'Customers' }]}
        categories={bins}
        format={count}
        emptyTitle="No model probabilities"
      />
    </>
  );
}

describe('charts with validated API data (MSW contract examples)', () => {
  it('revenue: SVG drawn, summary and table carry the API values', async () => {
    const { container } = await renderSignedIn(<OverviewCharts />, 'VIEWER');
    const region = await screen.findByRole('region', { name: 'Revenue' });
    await within(region).findByText(/Revenue: highest/);
    expect(within(region).getByText(/2 points from Nov 2026 to Dec 2026/)).toHaveClass('sr-only');
    expect(
      within(region).getByText(/highest \$150,000\.00 \(Dec 2026\), last \$150,000\.00/),
    ).toBeInTheDocument();
    const svgs = [...container.querySelectorAll('svg.recharts-surface')];
    expect(svgs.length).toBeGreaterThanOrEqual(3);
    // The hidden plot is never focusable (no role="application", no tabindex >= 0).
    for (const svg of svgs) {
      expect(svg).not.toHaveAttribute('role', 'application');
      for (const el of [svg, ...svg.querySelectorAll('[tabindex]')]) {
        expect(Number(el.getAttribute('tabindex') ?? '-1')).toBeLessThan(0);
      }
    }
    const tableEl = await openTable('Revenue');
    const rows = within(tableEl).getAllByRole('row').slice(1);
    expect(rows.map((r) => r.textContent)).toEqual(['Nov 2026$148,000.00', 'Dec 2026$150,000.00']);
  });

  it('activity: one series per event type present, missing types not invented', async () => {
    await renderSignedIn(<OverviewCharts />, 'DATA_ANALYST');
    const region = await screen.findByRole('region', { name: 'Activity' });
    const legend = await within(region).findByRole('list', { name: 'Legend' });
    expect(
      within(legend)
        .getAllByRole('listitem')
        .map((i) => i.textContent),
    ).toEqual(['Login', 'Page view']);
    const tableEl = await openTable('Activity');
    expect(within(tableEl).getAllByRole('row')[1]?.textContent).toBe('23 Dec 2026410900');
  });

  it('segments and churn source: bars and donut with totals and shares', async () => {
    await renderSignedIn(<OverviewCharts />, 'ADMIN');
    await screen.findByText(/Customers: highest 1,100 \(Starter\)/);
    const donut = screen.getByRole('region', { name: 'Churn source' });
    // The total in the middle of the donut (the hidden table repeats it).
    expect(within(donut).getAllByText('1,671')[0]).toHaveClass('text-mono-metric');
    expect(within(donut).getByText(/Model 50 \(3\.0%\), Rule_V1 1,621 \(97\.0%\)/)).toHaveClass(
      'sr-only',
    );
    const tableEl = await openTable('Churn source');
    expect(
      within(tableEl)
        .getAllByRole('row')
        .map((r) => r.textContent),
    ).toEqual(['SourceCustomersShare', 'Model503.0%', 'Rule_V11,62197.0%', 'Total1,671100.0%']);
  });

  it('churn: risk donut in band colours, stacked plan bars, probability histogram', async () => {
    const { container } = await renderSignedIn(<ChurnCharts />, 'DATA_ANALYST');
    await screen.findByText(/Low 1,200 \(71\.8%\), Medium 350 \(20\.9%\), High 121 \(7\.2%\)/);
    const fills = [...container.querySelectorAll('.recharts-pie-sector path')].map((p) =>
      p.getAttribute('fill'),
    );
    expect(fills).toEqual([
      CHART_COLORS.risk.low,
      CHART_COLORS.risk.medium,
      CHART_COLORS.risk.high,
    ]);
    const plan = await openTable('Risk by plan');
    expect(within(plan).getAllByRole('row')[1]?.textContent).toBe('Starter60025090');
    const hist = await openTable('Churn probability');
    expect(
      within(hist)
        .getAllByRole('row')
        .slice(1)
        .map((r) => r.textContent),
    ).toEqual(['0.00–0.1032', '0.10–0.2011', '0.20–0.307']);
  });

  it('a Host failure shows the safe error with the reference id in every chart', async () => {
    await renderSignedIn(<ChurnCharts />, 'VIEWER', {
      overrides: [http.get(`${API}/churn/overview`, () => fail(403, 'FORBIDDEN_ROLE'))],
    });
    const region = await screen.findByRole('region', { name: 'Risk by plan' });
    const alert = await within(region).findByRole('alert');
    expect(alert).toHaveTextContent('Your account does not have access to this.');
    expect(alert).toHaveTextContent('Reference: trace-error-0001');
    expect(alert).not.toHaveTextContent('raw server text');
  });
});

describe('chart states without data', () => {
  it('chartState maps a query to loading, error, empty and ready', () => {
    expect(chartState({ isPending: true, error: null }, true)).toEqual({ status: 'loading' });
    expect(
      chartState(
        {
          isPending: false,
          error: new ApiError({
            kind: 'http',
            status: 503,
            code: 'MCP_UNAVAILABLE',
            traceId: 't-1',
          }),
        },
        true,
      ),
    ).toEqual({
      status: 'error',
      message: 'The analytics service is unavailable right now. Try again shortly.',
      referenceId: 't-1',
    });
    expect(chartState({ isPending: false, error: null }, true)).toEqual({ status: 'empty' });
    expect(chartState({ isPending: false, error: null }, false)).toEqual({ status: 'ready' });
  });

  it('a ready chart with no points shows the empty state, never a default series', () => {
    const { container } = render(
      <>
        <TimeSeriesChart
          title="Revenue"
          state={{ status: 'ready' }}
          series={REVENUE_SERIES}
          points={[]}
          xKind="month"
          format={money}
        />
        <DonutChart
          title="Risk"
          categoryHeader="Band"
          totalLabel="Customers"
          state={{ status: 'ready' }}
          slices={riskSlices({ low: 0, medium: 0, high: 0 })}
          format={count}
        />
        <BarSeriesChart
          title="Histogram"
          categoryHeader="Probability"
          state={{ status: 'ready' }}
          series={[{ key: 'customers', label: 'Customers' }]}
          categories={probabilityBins(null)}
          format={count}
          emptyTitle="No model probabilities"
        />
      </>,
    );
    expect(screen.getAllByText('No data for this period')).toHaveLength(2);
    expect(screen.getByText('No model probabilities')).toBeInTheDocument();
    expect(container.querySelector('svg.recharts-surface')).toBeNull();
  });

  it('a null value is a gap, shown as an em dash in the table', async () => {
    render(
      <TimeSeriesChart
        title="Revenue"
        state={{ status: 'ready' }}
        series={REVENUE_SERIES}
        points={[
          { x: '2026-11', values: new Map([['revenue', null]]) },
          { x: '2026-12', values: new Map([['revenue', 10]]) },
        ]}
        xKind="month"
        format={money}
      />,
    );
    const tableEl = await openTable('Revenue');
    expect(within(tableEl).getAllByRole('row')[1]?.textContent).toBe('Nov 2026—');
  });
});
