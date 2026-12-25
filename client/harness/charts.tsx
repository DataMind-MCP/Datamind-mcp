/**
 * Test-only page for e2e/charts.spec.ts: renders the chart and table wrappers
 * in a real browser under the production CSP (vite.harness.config.ts serves it
 * with the production headers on port 4174). It is a separate build
 * (`dist-harness/`), never part of the app bundle, and its data are the REST
 * contract examples, labelled as fixtures on the page.
 */
// Same first import as src/main.tsx: Zod's `new Function` probe would break the CSP.
import '../src/lib/zodConfig';
import '@fontsource-variable/inter';
import '@fontsource-variable/jetbrains-mono';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import contract from '../../docs/contracts/rest-api-contract.json';
import {
  churnOverviewDataSchema,
  customerListDataSchema,
  overviewDataSchema,
} from '../src/api/schemas/dashboard';
import {
  activitySeries,
  probabilityBins,
  revenuePoints,
  REVENUE_SERIES,
  riskByPlan,
  riskSlices,
} from '../src/components/charts/apiSeries';
import { BarSeriesChart, DonutChart, TimeSeriesChart } from '../src/components/charts/charts';
import { DataTable } from '../src/components/data/DataTable';
import { ChurnRiskBadge } from '../src/components/data/StatusBadges';
import { formatCount, formatMoney } from '../src/lib/format';
import { maskEmail } from '../src/lib/mask';
import '../src/styles/index.css';

interface Endpoint {
  readonly examples: readonly { readonly data: unknown }[];
}
const endpoints = new Map(
  Object.entries((contract as unknown as { endpoints: Record<string, Endpoint> }).endpoints),
);
const example = (name: string, index = 0) => endpoints.get(name)?.examples.at(index)?.data;

// The same strict schemas as the app: the harness fails loudly if an example drifts.
const overview = overviewDataSchema.parse(example('analytics.overview'));
const churn = churnOverviewDataSchema.parse(example('churn.overview'));
const customers = customerListDataSchema.parse(example('customers.list', 1));
const activity = activitySeries(overview.activity.daily);
const byPlan = riskByPlan(churn.byPlanTier);
const ready = { status: 'ready' } as const;
const money = (v: number | null | undefined) => formatMoney(v);
const count = (v: number | null | undefined) => formatCount(v);

function Harness() {
  return (
    <main className="mx-auto flex max-w-content flex-col gap-6 px-4 py-6">
      <h1 className="text-headline-md text-fg">Chart harness</h1>
      <p className="text-body-sm text-fg-muted">
        Test fixture page: REST contract examples, not business data.
      </p>
      <TimeSeriesChart
        title="Revenue"
        state={ready}
        series={REVENUE_SERIES}
        points={revenuePoints(overview.revenue.monthly)}
        xKind="month"
        variant="area"
        format={money}
        axisFormat={(v) => formatMoney(v, { compact: true })}
      />
      <TimeSeriesChart
        title="Activity"
        state={ready}
        series={activity.series}
        points={activity.points}
        xKind="date"
        format={count}
      />
      <div className="grid gap-6 lg:grid-cols-2">
        <DonutChart
          title="Risk distribution"
          categoryHeader="Risk band"
          totalLabel="Customers"
          state={ready}
          slices={riskSlices(churn.distribution)}
          format={count}
        />
        <BarSeriesChart
          title="Risk by plan"
          categoryHeader="Plan"
          stacked
          state={ready}
          series={byPlan.series}
          categories={byPlan.categories}
          format={count}
        />
      </div>
      <BarSeriesChart
        title="Churn probability"
        categoryHeader="Probability"
        histogram
        state={ready}
        series={[{ key: 'customers', label: 'Customers' }]}
        categories={probabilityBins(churn.probabilityHistogram)}
        format={count}
      />
      <DataTable
        caption="Customers"
        columns={[
          { id: 'id', header: 'Customer', mono: true, cell: (c) => c.customerId },
          {
            id: 'company',
            header: 'Company',
            cell: (c) => c.companyName,
            sortable: true,
            sortValue: (c) => c.companyName,
          },
          {
            id: 'email',
            header: 'Contact',
            cell: (c) => maskEmail(c.contactEmail),
            hideBelow: 'md',
          },
          {
            id: 'spend',
            header: 'Monthly spend',
            numeric: true,
            cell: (c) => formatMoney(c.monthlySpend),
            sortable: true,
            sortValue: (c) => c.monthlySpend,
          },
          { id: 'risk', header: 'Risk', cell: (c) => <ChurnRiskBadge risk={c.churnRisk} /> },
        ]}
        rows={customers.items}
        rowKey={(c) => c.customerId}
        pagination={{
          page: customers.page,
          pageSize: customers.pageSize,
          total: customers.total,
          onPageChange: () => undefined,
        }}
      />
    </main>
  );
}

const root = document.getElementById('root');
if (!root) throw new Error('missing #root');
createRoot(root).render(
  <StrictMode>
    <Harness />
  </StrictMode>,
);
