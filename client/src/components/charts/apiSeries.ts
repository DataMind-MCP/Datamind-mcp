/**
 * Adapters from validated API data (src/api/schemas) to chart input. They only
 * reshape and label values the Host sent; they never add, estimate or fill in
 * figures. The one interpretation: a missing key in `EventCounts` (a partial
 * record by contract) means zero events of that type that day.
 */
import type { ChurnOverviewData, OverviewData } from '../../api/schemas/dashboard';
import { table } from '../../lib/cn';
import { formatProbability } from '../../lib/format';
import type { ChartSeries, DonutSlice, SeriesPoint } from './charts';
import { CHART_COLORS, seriesColor } from './chartTheme';

type PlanTier = OverviewData['segments'][number]['planTier'];
type EventType = keyof OverviewData['activity']['daily'][number]['counts'];

const PLAN_LABEL = table<PlanTier, string>({
  starter: 'Starter',
  growth: 'Growth',
  enterprise: 'Enterprise',
});
export const planLabel = (tier: PlanTier): string => PLAN_LABEL.get(tier) ?? tier;

/** Contract order of activity event types, with display labels. */
const EVENT_TYPES: readonly (readonly [EventType, string])[] = [
  ['login', 'Login'],
  ['logout', 'Logout'],
  ['page_view', 'Page view'],
  ['dashboard_view', 'Dashboard view'],
  ['report_export', 'Report export'],
  ['api_call', 'API call'],
  ['feature_usage', 'Feature usage'],
  ['support_ticket', 'Support ticket'],
  ['billing_update', 'Billing update'],
];

const RISK_SERIES: readonly ChartSeries[] = [
  { key: 'low', label: 'Low', color: CHART_COLORS.risk.low },
  { key: 'medium', label: 'Medium', color: CHART_COLORS.risk.medium },
  { key: 'high', label: 'High', color: CHART_COLORS.risk.high },
];

export const REVENUE_SERIES: readonly ChartSeries[] = [{ key: 'revenue', label: 'Revenue' }];

/** `overview.revenue.monthly` → one series by month. */
export function revenuePoints(monthly: OverviewData['revenue']['monthly']): SeriesPoint[] {
  return monthly.map((m) => ({ x: m.month, values: new Map([['revenue', m.revenue]]) }));
}

/** `overview.activity.daily` → one series per event type that occurs at least once. */
export function activitySeries(daily: OverviewData['activity']['daily']): {
  readonly series: ChartSeries[];
  readonly points: SeriesPoint[];
} {
  const days = daily.map((d) => ({ x: d.date, counts: new Map(Object.entries(d.counts)) }));
  const present = EVENT_TYPES.filter(([type]) => days.some((d) => (d.counts.get(type) ?? 0) > 0));
  const series = present.map(([key, label], i) => ({ key, label, color: seriesColor(i) }));
  const points = days.map((d) => ({
    x: d.x,
    values: new Map(present.map(([type]) => [type, d.counts.get(type) ?? 0])),
  }));
  return { series, points };
}

/** `overview.segments` → customers per plan tier. */
export function segmentCustomerBars(segments: OverviewData['segments']): SeriesPoint[] {
  return segments.map((s) => ({
    x: planLabel(s.planTier),
    values: new Map([['customers', s.customers]]),
  }));
}

/** `overview.segments` → MRR per plan tier. */
export function segmentMrrBars(segments: OverviewData['segments']): SeriesPoint[] {
  return segments.map((s) => ({ x: planLabel(s.planTier), values: new Map([['mrr', s.mrr]]) }));
}

/** Risk distribution (`{ low, medium, high }`) → donut slices in band colours. */
export function riskSlices(distribution: OverviewData['churn']['distribution']): DonutSlice[] {
  return [
    { key: 'low', label: 'Low', value: distribution.low, color: CHART_COLORS.risk.low },
    { key: 'medium', label: 'Medium', value: distribution.medium, color: CHART_COLORS.risk.medium },
    { key: 'high', label: 'High', value: distribution.high, color: CHART_COLORS.risk.high },
  ];
}

/** Per-customer churn source counts (OD-P6-11) → donut slices. */
export function sourceSlices(counts: OverviewData['churn']['sourceCounts']): DonutSlice[] {
  return [
    { key: 'model', label: 'Model', value: counts.model, color: CHART_COLORS.series[1] },
    { key: 'rule', label: 'Rule_V1', value: counts.rule, color: CHART_COLORS.axis },
  ];
}

/** `churnOverview.byPlanTier` → stacked risk bars per plan tier. */
export function riskByPlan(byPlanTier: ChurnOverviewData['byPlanTier']): {
  readonly series: readonly ChartSeries[];
  readonly categories: SeriesPoint[];
} {
  return {
    series: RISK_SERIES,
    categories: byPlanTier.map((row) => ({
      x: planLabel(row.planTier),
      values: new Map([
        ['low', row.low],
        ['medium', row.medium],
        ['high', row.high],
      ]),
    })),
  };
}

/** `churnOverview.probabilityHistogram` (null without a model) → histogram bars. */
export function probabilityBins(
  histogram: ChurnOverviewData['probabilityHistogram'],
): SeriesPoint[] {
  return (histogram ?? []).map((bin) => ({
    x: `${formatProbability(bin.from, 2)}–${formatProbability(bin.to, 2)}`,
    values: new Map([['customers', bin.customers]]),
  }));
}
