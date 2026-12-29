import { useMemo, useState } from 'react';
import { useChurnOverview, useModelMetrics } from '../../api/queries';
import type { ChurnOverviewData } from '../../api/schemas/dashboard';
import { useCurrentUser } from '../../app/ServicesProvider';
import { probabilityBins, riskByPlan } from '../../components/charts/apiSeries';
import { BarSeriesChart, chartState } from '../../components/charts/charts';
import { DataModeBadge } from '../../components/data/DataModeBadge';
import { DataTable, type Column } from '../../components/data/DataTable';
import { MetricCard } from '../../components/data/MetricCard';
import { ChurnRiskBadge, ChurnSourceBadge } from '../../components/data/StatusBadges';
import { PageHeader } from '../../components/layout/PageHeader';
import { ApiErrorState } from '../../components/states/ApiErrorState';
import { ForbiddenState, ModelUnavailableState } from '../../components/states/StateViews';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { Icon } from '../../components/ui/Icon';
import { SkeletonLines } from '../../components/ui/Skeleton';
import { csvFileName, downloadCsv, toCsv, type CsvColumn } from '../../lib/csv';
import {
  formatCount,
  formatDate,
  formatPercent,
  formatProbability,
  formatTimestamp,
} from '../../lib/format';
import { planTierLabel, riskLabel } from '../../lib/labels';
import { CandidatesPanel, FeaturePanel, PerformancePanel } from './ModelPanels';
import { PredictPanel } from './PredictPanel';

type AtRisk = NonNullable<ChurnOverviewData['topAtRisk']>[number];
const count = (v: number | null | undefined) => formatCount(v);

const AT_RISK_COLUMNS: readonly Column<AtRisk>[] = [
  { id: 'customerId', header: 'Customer ID', mono: true, cell: (r) => r.customerId },
  { id: 'companyName', header: 'Company', cell: (r) => r.companyName },
  { id: 'planTier', header: 'Segment', cell: (r) => planTierLabel(r.planTier), hideBelow: 'md' },
  {
    id: 'churnProbability',
    header: 'Predicted probability',
    numeric: true,
    cell: (r) => formatProbability(r.churnProbability),
    sortable: true,
    sortValue: (r) => r.churnProbability,
  },
  { id: 'churnRisk', header: 'Risk', cell: (r) => <ChurnRiskBadge risk={r.churnRisk} /> },
];

const AT_RISK_CSV: readonly CsvColumn<AtRisk>[] = [
  { header: 'Customer ID', value: (r) => r.customerId },
  { header: 'Company', value: (r) => r.companyName },
  { header: 'Segment', value: (r) => planTierLabel(r.planTier) },
  { header: 'Predicted probability', value: (r) => r.churnProbability },
  { header: 'Risk', value: (r) => riskLabel(r.churnRisk) },
];

function Kpis({ data }: { readonly data: ChurnOverviewData }) {
  const { low, medium, high } = data.distribution;
  const total = low + medium + high;
  const share = (n: number) => (total > 0 ? `${formatPercent(n / total)} of evaluated` : '');
  return (
    <section
      aria-label="Risk bands"
      className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4"
    >
      <MetricCard
        label="Customers evaluated"
        value={formatCount(total)}
        detail={`${formatCount(data.sourceCounts.model)} by the model · ${formatCount(data.sourceCounts.rule)} by Rule_V1`}
      />
      <MetricCard
        label="High risk"
        value={formatCount(high)}
        detail={share(high)}
        badge={<ChurnRiskBadge risk="high" />}
      />
      <MetricCard
        label="Medium risk"
        value={formatCount(medium)}
        detail={share(medium)}
        badge={<ChurnRiskBadge risk="medium" />}
      />
      <MetricCard
        label="Low risk"
        value={formatCount(low)}
        detail={share(low)}
        badge={<ChurnRiskBadge risk="low" />}
      />
    </section>
  );
}

function TopAtRisk({ data }: { readonly data: ChurnOverviewData }) {
  const [filter, setFilter] = useState('');
  const rows = data.topAtRisk;
  const shown = useMemo(() => {
    if (!rows) return [];
    const needle = filter.trim().toUpperCase();
    return needle ? rows.filter((r) => r.customerId.includes(needle)) : rows;
  }, [rows, filter]);

  if (rows === null) {
    // Field rule: topAtRisk is null for VIEWER.
    return (
      <Card title="Customers at highest risk">
        <ForbiddenState message="The ranked list of customers is available to analysts and administrators." />
      </Card>
    );
  }
  return (
    <Card
      title="Customers at highest risk"
      description="Customers with a stored model prediction, ranked by predicted probability."
      actions={
        <Button
          size="sm"
          icon={<Icon name="download" size={16} />}
          disabled={shown.length === 0}
          onClick={() => {
            downloadCsv(
              csvFileName('churn-top-at-risk', data.asOfDate, data.dataMode),
              toCsv(AT_RISK_CSV, shown),
            );
          }}
        >
          Export CSV
        </Button>
      }
    >
      <div className="mb-3 flex flex-col gap-1">
        <label htmlFor="at-risk-filter" className="text-label-md text-fg-muted">
          Filter by customer id (this list only)
        </label>
        <input
          id="at-risk-filter"
          type="search"
          maxLength={20}
          value={filter}
          placeholder="CUST-0003"
          onChange={(event) => {
            setFilter(event.target.value);
          }}
          className="h-10 w-full max-w-xs rounded-lg border border-line-strong bg-canvas px-3 font-mono text-mono-code text-fg placeholder:text-fg-muted focus:border-accent focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-focus"
        />
      </div>
      <DataTable
        caption="Ranked customers"
        captionHidden
        columns={AT_RISK_COLUMNS}
        rows={shown}
        rowKey={(r) => r.customerId}
        emptyTitle={filter ? 'No listed customer matches' : 'No stored predictions'}
      />
    </Card>
  );
}

/**
 * Churn Prediction (Stitch `churn_prediction`, P6-16). Bands and charts from
 * `GET /churn/overview`; every model fact from `GET /churn/model-metrics`,
 * which copies the committed metadata of `churn-rf-ds-6f4f387c9517-v1`
 * (Random Forest, 90-day label, synthetic data); on-demand scoring through
 * `POST /churn/predict` for analysts. Not built: "XGBoost", "Retrain Model",
 * "Run Churn Scan", SHAP values, "Top Risk Driver" and "Recommended Retention
 * Action" (no data or API).
 */
export function ChurnPage() {
  const user = useCurrentUser();
  const overview = useChurnOverview(10);
  const metrics = useModelMetrics();
  const data = overview.data;
  const model = metrics.data;
  const trained = model?.status === 'trained' ? model : null;
  const byPlan = riskByPlan(data?.byPlanTier ?? []);
  const bins = probabilityBins(data?.probabilityHistogram ?? null);
  const stored = bins.reduce((sum, b) => sum + (b.values.get('customers') ?? 0), 0);
  const demo = data?.dataMode === 'demo';

  return (
    <>
      <PageHeader
        title="Churn Prediction"
        description="Risk bands for every customer, the evaluation of the trained model and on-demand scoring."
        eyebrow={
          <>
            {data ? <DataModeBadge mode={data.dataMode} /> : null}
            {trained ? (
              <>
                <Badge tone="ai" mono>
                  {trained.modelVersion ?? 'model'}
                </Badge>
                {trained.algorithm ? <Badge mono>{trained.algorithm}</Badge> : null}
                {trained.syntheticData ? (
                  <Badge tone="warning" mono>
                    Synthetic data
                  </Badge>
                ) : null}
              </>
            ) : null}
            {data ? <Badge mono>{`As of ${formatDate(data.asOfDate)}`}</Badge> : null}
          </>
        }
      />
      <div className="flex flex-col gap-6">
        {overview.isPending ? <SkeletonLines label="Loading churn overview" lines={4} /> : null}
        {overview.error ? (
          <ApiErrorState error={overview.error} onRetry={() => void overview.refetch()} />
        ) : null}
        {data ? (
          <>
            <Kpis data={data} />
            <p className="flex flex-wrap items-center gap-2 text-body-sm text-fg-muted">
              <ChurnSourceBadge source="model" />
              {demo
                ? 'In demo mode the bands come from a fixed demo formula, not from the trained model.'
                : `Customers with a stored prediction of ${data.modelVersion ?? 'the active model'}${data.scoredAt ? ` (scored ${formatTimestamp(data.scoredAt)})` : ''}.`}
              <ChurnSourceBadge source="rule" />
              The others carry a Rule_V1 band: a fixed rule, not a model prediction.
            </p>
          </>
        ) : null}

        {data ? (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <div className="min-w-0">
              <BarSeriesChart
                title="Churn probability distribution"
                description={
                  data.probabilityHistogram === null
                    ? 'Needs stored model predictions.'
                    : `Stored predictions only: ${formatCount(stored)} customers.`
                }
                categoryHeader="Probability"
                histogram
                state={chartState(overview, bins.length === 0)}
                series={[{ key: 'customers', label: 'Customers' }]}
                categories={bins}
                format={count}
                emptyTitle="No stored model predictions"
              />
            </div>
            <div className="min-w-0">
              <BarSeriesChart
                title="Risk by segment"
                description="Customers per band and plan tier (model and Rule_V1 bands together)."
                categoryHeader="Plan tier"
                stacked
                state={chartState(overview, byPlan.categories.length === 0)}
                series={byPlan.series}
                categories={byPlan.categories}
                format={count}
              />
            </div>
          </div>
        ) : null}

        {metrics.isPending ? <SkeletonLines label="Loading model metrics" lines={4} /> : null}
        {metrics.error ? (
          <ApiErrorState error={metrics.error} onRetry={() => void metrics.refetch()} />
        ) : null}
        {model?.status === 'not_trained' ? (
          <Card title="Model performance">
            <ModelUnavailableState
              message={
                demo
                  ? 'Demo mode uses a fixed demo formula; there is no trained model to evaluate.'
                  : 'Model metrics appear here once a verified model is loaded.'
              }
            />
          </Card>
        ) : null}
        {trained ? (
          <>
            {trained.labelDefinition ? (
              <p className="rounded-md border border-line bg-surface px-4 py-3 text-body-sm text-fg-muted">
                <span className="text-fg">Label: </span>
                {trained.labelDefinition}
                {trained.datasetVersion ? ` · dataset ${trained.datasetVersion}` : ''}
                {trained.trainedAt ? ` · trained ${formatTimestamp(trained.trainedAt)}` : ''}
              </p>
            ) : null}
            <PerformancePanel data={trained} />
            <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
              <div className="min-w-0">
                <CandidatesPanel data={trained} />
              </div>
              <div className="min-w-0">
                <FeaturePanel data={trained} />
              </div>
            </div>
          </>
        ) : null}

        {data ? <TopAtRisk data={data} /> : null}
        {user.role === 'VIEWER' ? null : <PredictPanel />}
      </div>
    </>
  );
}
