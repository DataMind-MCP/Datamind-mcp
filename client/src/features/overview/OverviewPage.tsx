import { Link } from 'react-router';
import { useModelMetrics, useOverview, useSessions } from '../../api/queries';
import {
  activitySeries,
  planLabel,
  revenuePoints,
  REVENUE_SERIES,
  riskSlices,
} from '../../components/charts/apiSeries';
import { chartState, DonutChart, TimeSeriesChart } from '../../components/charts/charts';
import { DataModeBadge } from '../../components/data/DataModeBadge';
import { MetricCard } from '../../components/data/MetricCard';
import { ChurnSourceBadge, SessionStatusBadge } from '../../components/data/StatusBadges';
import { PageHeader } from '../../components/layout/PageHeader';
import { ApiErrorState } from '../../components/states/ApiErrorState';
import { EmptyState, ModelUnavailableState } from '../../components/states/StateViews';
import { Badge } from '../../components/ui/Badge';
import { Card } from '../../components/ui/Card';
import { Icon } from '../../components/ui/Icon';
import { SkeletonLines } from '../../components/ui/Skeleton';
import { useCurrentUser } from '../../app/ServicesProvider';
import {
  formatCount,
  formatDate,
  formatMoney,
  formatPercent,
  formatProbability,
  formatTimestamp,
} from '../../lib/format';
import { SystemStatusPanel } from './SystemStatusPanel';

const count = (v: number | null | undefined) => formatCount(v);
const money = (v: number | null | undefined) => formatMoney(v);

function Kpis() {
  const overview = useOverview();
  const data = overview.data;
  if (overview.error) {
    return <ApiErrorState error={overview.error} onRetry={() => void overview.refetch()} />;
  }
  const loading = overview.isPending;
  const c = data?.customers;
  return (
    <section
      aria-label="Key figures"
      className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4"
    >
      <MetricCard
        loading={loading}
        label="Total customers"
        value={c ? formatCount(c.total) : null}
        detail={
          c ? `${formatCount(c.churned)} churned · ${formatCount(c.inactive)} inactive` : null
        }
      />
      <MetricCard
        loading={loading}
        label="Active customers"
        value={c ? formatCount(c.active) : null}
        detail={c && c.total > 0 ? `${formatPercent(c.active / c.total)} of all customers` : null}
      />
      <MetricCard
        loading={loading}
        label="At-risk customers"
        value={c ? formatCount(c.atRisk) : null}
        detail="customer status at risk"
      />
      <MetricCard
        loading={loading}
        label="Predicted churn rate"
        value={
          data?.churn.predictedChurnRate === null
            ? null
            : formatPercent(data?.churn.predictedChurnRate)
        }
        detail={
          data
            ? data.churn.predictedChurnRate === null
              ? 'no stored model predictions'
              : `among the ${formatCount(data.churn.sourceCounts.model)} customers with a stored prediction`
            : null
        }
      />
    </section>
  );
}

function Charts() {
  const overview = useOverview();
  const data = overview.data;
  const monthly = data?.revenue.monthly ?? [];
  const activity = activitySeries(data?.activity.daily ?? []);
  const segments = data?.segments ?? [];
  const segmentTotal = segments.reduce((sum, s) => sum + s.customers, 0);
  return (
    <>
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="min-w-0 lg:col-span-8">
          <TimeSeriesChart
            title="Revenue"
            description={
              data
                ? `Monthly revenue in USD · current MRR ${formatMoney(data.revenue.currentMrr)}`
                : 'Monthly revenue in USD'
            }
            state={chartState(overview, monthly.length === 0)}
            series={REVENUE_SERIES}
            points={revenuePoints(monthly)}
            xKind="month"
            variant="area"
            format={money}
            axisFormat={(v) => formatMoney(v, { compact: true })}
            emptyTitle="No revenue months in this period"
          />
        </div>
        <div className="min-w-0 lg:col-span-4">
          <DonutChart
            title="Customer segmentation"
            description="Customers by plan tier"
            categoryHeader="Plan tier"
            totalLabel="Customers"
            state={chartState(overview, segmentTotal === 0)}
            slices={segments.map((s) => ({
              key: s.planTier,
              label: planLabel(s.planTier),
              value: s.customers,
            }))}
            format={count}
          />
        </div>
      </div>
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="min-w-0 lg:col-span-8">
          <TimeSeriesChart
            title="Customer activity"
            description={
              data
                ? `Daily events by type, last ${formatCount(data.activity.days)} days`
                : 'Daily events by type'
            }
            state={chartState(overview, activity.points.length === 0)}
            series={activity.series}
            points={activity.points}
            xKind="date"
            format={count}
            emptyTitle="No activity events in this period"
          />
        </div>
        <div className="min-w-0 lg:col-span-4">
          <ChurnRisk />
        </div>
      </div>
    </>
  );
}

/** Risk bands with the per-customer source (OD-P6-11): model where a stored prediction exists, else Rule_V1. */
function ChurnRisk() {
  const overview = useOverview();
  const churn = overview.data?.churn;
  const total = churn
    ? churn.distribution.low + churn.distribution.medium + churn.distribution.high
    : 0;
  return (
    <div className="flex flex-col gap-3">
      <DonutChart
        title="Churn risk distribution"
        description="Customers by risk band"
        categoryHeader="Risk band"
        totalLabel="Customers"
        state={chartState(overview, total === 0)}
        slices={churn ? riskSlices(churn.distribution) : []}
        format={count}
      />
      {churn ? (
        <p className="flex flex-wrap items-center gap-2 text-body-sm text-fg-muted">
          <ChurnSourceBadge source="model" />
          {`${formatCount(churn.sourceCounts.model)} by the model`}
          <ChurnSourceBadge source="rule" />
          {`${formatCount(churn.sourceCounts.rule)} by Rule_V1 (rule-based band, not a prediction)`}
          {churn.modelVersion ? <Badge mono>{churn.modelVersion}</Badge> : null}
          {churn.scoredAt ? <span>{`scored ${formatTimestamp(churn.scoredAt)}`}</span> : null}
        </p>
      ) : null}
    </div>
  );
}

function ModelStatus() {
  const metrics = useModelMetrics();
  const data = metrics.data;
  return (
    <Card
      title="Churn model"
      actions={
        <Link to="/churn" className="text-label-md text-primary hover:underline">
          Model details
        </Link>
      }
    >
      {metrics.isPending ? <SkeletonLines label="Loading model status" lines={3} /> : null}
      {metrics.error ? (
        <ApiErrorState compact error={metrics.error} onRetry={() => void metrics.refetch()} />
      ) : null}
      {data?.status === 'not_trained' ? <ModelUnavailableState /> : null}
      {data?.status === 'trained' ? (
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="ai" mono>
              {data.modelVersion ?? 'unknown version'}
            </Badge>
            {data.algorithm ? <Badge mono>{data.algorithm}</Badge> : null}
            {data.syntheticData ? (
              <Badge tone="warning" mono>
                Synthetic data
              </Badge>
            ) : null}
          </div>
          <dl className="grid grid-cols-2 gap-3">
            <div>
              <dt className="text-label-md text-fg-muted">Holdout PR-AUC</dt>
              <dd className="font-mono text-mono-metric text-fg tabular">
                {formatProbability(data.testMetrics?.prAuc)}
              </dd>
            </div>
            <div>
              <dt className="text-label-md text-fg-muted">Holdout ROC-AUC</dt>
              <dd className="font-mono text-mono-metric text-fg tabular">
                {formatProbability(data.testMetrics?.rocAuc)}
              </dd>
            </div>
          </dl>
          <p className="text-body-sm text-fg-muted">
            {`Evaluated on a synthetic holdout set of ${formatCount(data.split?.test)} customers; trained ${formatTimestamp(data.trainedAt)}. Not production performance.`}
          </p>
        </div>
      ) : null}
    </Card>
  );
}

function RecentQueries() {
  const sessions = useSessions({ limit: 5 });
  return (
    <Card
      title="Recent AI questions"
      actions={
        <Link to="/history" className="text-label-md text-primary hover:underline">
          All questions
        </Link>
      }
    >
      {sessions.isPending ? <SkeletonLines label="Loading recent questions" lines={3} /> : null}
      {sessions.error ? (
        <ApiErrorState compact error={sessions.error} onRetry={() => void sessions.refetch()} />
      ) : null}
      {sessions.data?.items.length === 0 ? (
        <EmptyState
          compact
          title="No questions yet"
          message="Ask one in the AI Analytics Workspace."
        />
      ) : null}
      {sessions.data && sessions.data.items.length > 0 ? (
        <ul className="flex flex-col divide-y divide-line">
          {sessions.data.items.map((s) => (
            <li key={s.id} className="flex items-center justify-between gap-3 py-2.5">
              <Link
                to={`/traces/${s.id}`}
                className="min-w-0 truncate text-body-md text-fg hover:text-primary"
              >
                {s.question}
              </Link>
              <span className="flex shrink-0 items-center gap-2">
                <SessionStatusBadge status={s.status} />
                <span className="hidden font-mono text-mono-label text-fg-muted sm:inline">
                  {formatTimestamp(s.createdAt)}
                </span>
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </Card>
  );
}

/**
 * Overview Dashboard (Stitch `overview_dashboard`, P6-14). Every figure comes
 * from a validated Host response: `/analytics/overview` (customers, revenue,
 * segments, activity, churn bands), `/churn/model-metrics`, `/analytics/sessions`
 * and, for ADMIN only, `/system/status`. Stitch values without a source (named
 * greeting, "LAST SYNC", deltas, ARR, "XGBOOST-CHURN-V4", "LIVE STREAM",
 * connectivity chips for other roles) are not shown (OD-P6-11, OD-P6-12).
 */
export function OverviewPage() {
  const user = useCurrentUser();
  const overview = useOverview();
  const data = overview.data;
  return (
    <>
      <PageHeader
        title="Overview"
        description="Customers, revenue, activity and churn risk from the business data stores."
        eyebrow={
          data ? (
            <>
              <DataModeBadge mode={data.dataMode} />
              <Badge mono>{`As of ${formatDate(data.asOfDate)}`}</Badge>
            </>
          ) : null
        }
        actions={
          <Link
            to="/workspace"
            className="inline-flex h-10 items-center gap-2 rounded-lg border border-transparent bg-primary-solid px-4 text-label-md text-on-primary hover:bg-primary-solid-hover"
          >
            <Icon name="sparkles" size={16} />
            New AI question
          </Link>
        }
      />
      <div className="flex flex-col gap-6">
        <Kpis />
        {overview.error ? null : <Charts />}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="min-w-0 lg:col-span-7">
            <RecentQueries />
          </div>
          <div className="min-w-0 lg:col-span-5">
            <ModelStatus />
          </div>
        </div>
        {user.role === 'ADMIN' ? <SystemStatusPanel /> : null}
      </div>
    </>
  );
}
