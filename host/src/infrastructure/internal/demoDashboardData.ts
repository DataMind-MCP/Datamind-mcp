/**
 * Demo DashboardDataSource (DEMO_FALLBACK_MODE=true, OD-P6-13).
 *
 * Deterministic: built only from the fixed demo dataset of the MockMcpClient
 * (12 fictitious customers, their seeded events, as-of 2026-11-30) and fixed
 * derivation rules below; no clock, no randomness, no I/O. Labelled: every
 * business response carries `dataMode: 'demo'` and the envelope says demo.
 * Isolated: wired instead of the live client, never beside it, and nothing
 * is ever written to a store.
 *
 * Churn bands and probabilities come from the fixed demo formula
 * `demo-logistic-v1` (not a trained model), so model metrics report
 * `not_trained`: no metric is invented.
 */
import type {
  ActivityQuery,
  CustomerListQuery,
  DashboardDataSource,
  OverviewQuery,
} from '../../application/ports/dashboardData.port.js';
import type { CustomerRecord } from '../../domain/analytics/analytics.schemas.js';
import { NotFoundError } from '../../domain/errors/AppError.js';
import { invalidCursorError } from './cursorError.js';
import type {
  ChurnOverviewData,
  ChurnPredictData,
  CustomerActivityData,
  CustomerDetailData,
  CustomerListData,
  CustomerSummary,
  InternalStatusData,
  ModelMetricsData,
  OverviewData,
} from '../../domain/rest/restContract.schemas.js';
import {
  CHURN_DECISION_THRESHOLD,
  DEMO_ACTIVITY_EVENTS,
  DEMO_CUSTOMERS,
  DEMO_MODEL_VERSION,
  DEMO_REFERENCE_TIME,
  churnRiskBand,
  demoChurnProbability,
} from '../mcp/fixtures/demoDataset.js';

export const DEMO_AS_OF_DATE = DEMO_REFERENCE_TIME.slice(0, 10);
export const DEMO_DATASET_VERSION = 'demo-fixtures-v1';
/** Scored "at" the reference time; fixed. */
const DEMO_SCORED_AT = DEMO_REFERENCE_TIME;
const DAY_MS = 86_400_000;
const PLAN_TIERS = ['starter', 'growth', 'enterprise'] as const;
const RISKS = ['low', 'medium', 'high'] as const;

const subscriptionTypeOf = (months: number): 'monthly' | 'annual' | 'multi_year' =>
  months === 1 ? 'monthly' : months === 12 ? 'annual' : 'multi_year';
const termOf = (months: number): 1 | 12 | 24 | 36 => (months === 12 || months === 24 || months === 36 ? months : 1);

interface DemoRow {
  readonly record: CustomerRecord;
  readonly probability: number;
  readonly risk: (typeof RISKS)[number];
  readonly lastActivityAt: string | null;
  readonly loginsLast30: number;
}

const ROWS: readonly DemoRow[] = DEMO_CUSTOMERS.map((record) => {
  const probability = demoChurnProbability(record);
  const events = DEMO_ACTIVITY_EVENTS.filter((e) => e.user_id === record.customer_id);
  const cutoff = Date.parse(DEMO_REFERENCE_TIME) - 30 * DAY_MS;
  return {
    record,
    probability,
    risk: churnRiskBand(probability),
    lastActivityAt: events[0]?.timestamp ?? null,
    loginsLast30: events.filter((e) => e.event_type === 'login' && Date.parse(e.timestamp) >= cutoff).length,
  };
});

const live = (row: DemoRow) => row.record.status !== 'churned';

function summary(row: DemoRow, viewer: boolean): CustomerSummary {
  const c = row.record;
  return {
    customerId: c.customer_id,
    companyName: c.company_name,
    contactName: c.contact_name,
    contactEmail: c.contact_email,
    industry: c.industry,
    planTier: c.plan_tier,
    region: c.region,
    status: c.status,
    subscriptionType: subscriptionTypeOf(c.contract_months),
    signupDate: c.signup_date,
    seats: c.seats,
    monthlySpend: c.monthly_spend,
    totalSpending: c.monthly_spend * c.tenure_months,
    lastActivityAt: row.lastActivityAt,
    lastLoginDays: c.last_login_days,
    loginFrequency: Math.round((row.loginsLast30 * 7 * 100) / 30) / 100,
    supportTickets90d: c.support_tickets_90d,
    usageScore: c.usage_score,
    churnRisk: row.risk,
    churnRiskSource: 'model',
    churnProbability: viewer ? null : row.probability,
  };
}

const SORT_KEY: Record<string, (row: DemoRow) => number | string> = {
  customerId: (r) => Number(r.record.customer_id.slice(5)),
  companyName: (r) => r.record.company_name,
  monthlySpend: (r) => r.record.monthly_spend,
  totalSpending: (r) => r.record.monthly_spend * r.record.tenure_months,
  lastLoginDays: (r) => r.record.last_login_days,
  churnProbability: (r) => r.probability,
  signupDate: (r) => r.record.signup_date,
};

function distribution(rows: readonly DemoRow[]) {
  const counts = { low: 0, medium: 0, high: 0 };
  for (const row of rows) counts[row.risk] += 1;
  return counts;
}

const willChurnShare = (rows: readonly DemoRow[]): number | null =>
  rows.length === 0 ? null : Math.round((rows.filter((r) => r.probability >= CHURN_DECISION_THRESHOLD).length / rows.length) * 10_000) / 10_000;

const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export class DemoDashboardData implements DashboardDataSource {
  readonly mode = 'demo' as const;

  async overview(query: OverviewQuery): Promise<OverviewData> {
    const months = query.months ?? 12;
    const days = query.activityDays ?? 30;
    const current = ROWS.filter(live);
    const mrr = current.reduce((sum, row) => sum + row.record.monthly_spend, 0);
    const asOf = Date.parse(`${DEMO_AS_OF_DATE}T00:00:00.000Z`);
    const monthKeys = Array.from({ length: months }, (_, i) => {
      const d = new Date(asOf);
      d.setUTCDate(1);
      d.setUTCMonth(d.getUTCMonth() - (months - 1 - i));
      return d.toISOString().slice(0, 7);
    });
    const dayKeys = Array.from({ length: days }, (_, i) => isoDay(asOf - (days - 1 - i) * DAY_MS));
    return {
      dataMode: 'demo',
      asOfDate: DEMO_AS_OF_DATE,
      customers: {
        total: ROWS.length,
        active: ROWS.filter((r) => r.record.status === 'active').length,
        atRisk: ROWS.filter((r) => r.record.status === 'at_risk').length,
        churned: ROWS.filter((r) => r.record.status === 'churned').length,
        inactive: current.filter((r) => r.record.last_login_days > 30).length,
      },
      revenue: {
        currency: 'USD',
        currentMrr: mrr,
        // A customer pays its monthly spend in every month since signup.
        monthly: monthKeys.map((month) => ({
          month,
          revenue: current.filter((r) => r.record.signup_date.slice(0, 7) <= month).reduce((s, r) => s + r.record.monthly_spend, 0),
        })),
      },
      segments: PLAN_TIERS.map((planTier) => {
        const tier = current.filter((r) => r.record.plan_tier === planTier);
        return { planTier, customers: tier.length, mrr: tier.reduce((s, r) => s + r.record.monthly_spend, 0) };
      }),
      activity: {
        days,
        daily: dayKeys.map((date) => {
          const counts: Record<string, number> = {};
          for (const e of DEMO_ACTIVITY_EVENTS) if (e.timestamp.slice(0, 10) === date) counts[e.event_type] = (counts[e.event_type] ?? 0) + 1;
          return { date, counts };
        }),
      },
      churn: {
        source: 'model',
        modelVersion: DEMO_MODEL_VERSION,
        scoredAt: DEMO_SCORED_AT,
        distribution: distribution(current),
        sourceCounts: { model: current.length, rule: 0 },
        predictedChurnRate: willChurnShare(current),
      },
    };
  }

  async customers(query: CustomerListQuery, context: { readonly principal: { readonly role: string } }): Promise<CustomerListData> {
    const viewer = context.principal.role === 'VIEWER';
    const search = query.search?.toLowerCase();
    const filtered = ROWS.filter(
      (r) =>
        (!search || r.record.customer_id.toLowerCase().startsWith(search) || r.record.company_name.toLowerCase().includes(search)) &&
        (!query.planTier || r.record.plan_tier === query.planTier) &&
        (!query.industry || r.record.industry === query.industry) &&
        (!query.region || r.record.region === query.region) &&
        (!query.status || r.record.status === query.status) &&
        (!query.churnRisk || r.risk === query.churnRisk),
    );
    const key = SORT_KEY[query.sort ?? 'customerId'] ?? SORT_KEY['customerId']!;
    const direction = query.order === 'desc' ? -1 : 1;
    const sorted = [...filtered].sort((a, b) => {
      const x = key(a);
      const y = key(b);
      const primary = x < y ? -1 : x > y ? 1 : 0;
      return primary * direction || Number(a.record.customer_id.slice(5)) - Number(b.record.customer_id.slice(5));
    });
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 25;
    return {
      dataMode: 'demo',
      asOfDate: DEMO_AS_OF_DATE,
      items: sorted.slice((page - 1) * pageSize, page * pageSize).map((r) => summary(r, viewer)),
      page,
      pageSize,
      total: sorted.length,
    };
  }

  async customer(customerId: string, context: { readonly principal: { readonly role: string } }): Promise<CustomerDetailData> {
    const row = ROWS.find((r) => r.record.customer_id === customerId);
    if (!row) throw new NotFoundError('Customer not found');
    const viewer = context.principal.role === 'VIEWER';
    const c = row.record;
    const term = termOf(c.contract_months);
    const start = new Date(Date.parse(`${DEMO_AS_OF_DATE}T00:00:00.000Z`));
    start.setUTCMonth(start.getUTCMonth() - ((c.tenure_months % term) || 0));
    return {
      dataMode: 'demo',
      asOfDate: DEMO_AS_OF_DATE,
      customer: {
        ...summary(row, viewer),
        tenureMonths: c.tenure_months,
        contractMonths: term,
        purchaseCount: Math.max(1, Math.ceil(c.tenure_months / term)),
        subscription: {
          subscriptionType: subscriptionTypeOf(c.contract_months),
          termMonths: term,
          monthlyPrice: c.monthly_spend,
          startDate: start.toISOString().slice(0, 10),
          endDate: null,
          status: 'active',
        },
      },
      churn: {
        source: 'model',
        risk: row.risk,
        probability: viewer ? null : row.probability,
        willChurn: viewer ? null : row.probability >= CHURN_DECISION_THRESHOLD,
        modelVersion: DEMO_MODEL_VERSION,
        scoredAt: DEMO_SCORED_AT,
      },
    };
  }

  async activity(customerId: string, query: ActivityQuery): Promise<CustomerActivityData> {
    if (!ROWS.some((r) => r.record.customer_id === customerId)) throw new NotFoundError('Customer not found');
    const from = query.from ? Date.parse(query.from) : -Infinity;
    const to = query.to ? Date.parse(query.to) : Infinity;
    const types = query.eventTypes ? new Set(query.eventTypes) : undefined;
    const matching = DEMO_ACTIVITY_EVENTS.filter(
      (e) =>
        e.user_id === customerId &&
        (!types || types.has(e.event_type)) &&
        Date.parse(e.timestamp) >= from &&
        Date.parse(e.timestamp) <= to,
    );
    const offset = query.cursor ? decodeOffset(query.cursor) : 0;
    const limit = query.limit ?? 50;
    const eventCounts: Record<string, number> = {};
    for (const e of matching) eventCounts[e.event_type] = (eventCounts[e.event_type] ?? 0) + 1;
    return {
      dataMode: 'demo',
      customerId,
      eventCounts,
      items: matching.slice(offset, offset + limit).map((e) => ({ eventType: e.event_type, timestamp: e.timestamp, metadata: { ...e.metadata } })),
      nextCursor: offset + limit < matching.length ? encodeOffset(offset + limit) : null,
    };
  }

  async predict(customerIds: readonly string[]): Promise<ChurnPredictData> {
    const found = customerIds.map((id) => ROWS.find((r) => r.record.customer_id === id && live(r)));
    return {
      dataMode: 'demo',
      modelVersion: DEMO_MODEL_VERSION,
      predictions: found
        .filter((r): r is DemoRow => r !== undefined)
        .map((r) => ({
          customerId: r.record.customer_id,
          churnProbability: r.probability,
          churnRisk: r.risk,
          willChurn: r.probability >= CHURN_DECISION_THRESHOLD,
        })),
      notFound: customerIds.filter((_, i) => found[i] === undefined),
    };
  }

  async churnOverview(query: { readonly top?: number }, context: { readonly principal: { readonly role: string } }): Promise<ChurnOverviewData> {
    const current = ROWS.filter(live);
    const bins = Array.from({ length: 10 }, (_, i) => ({ from: i / 10, to: (i + 1) / 10, customers: 0 }));
    for (const r of current) bins[Math.min(9, Math.floor(r.probability * 10))]!.customers += 1;
    return {
      dataMode: 'demo',
      asOfDate: DEMO_AS_OF_DATE,
      source: 'model',
      modelVersion: DEMO_MODEL_VERSION,
      scoredAt: DEMO_SCORED_AT,
      distribution: distribution(current),
      sourceCounts: { model: current.length, rule: 0 },
      byPlanTier: PLAN_TIERS.map((planTier) => ({ planTier, ...distribution(current.filter((r) => r.record.plan_tier === planTier)) })),
      probabilityHistogram: bins,
      predictedChurnRate: willChurnShare(current),
      topAtRisk:
        context.principal.role === 'VIEWER'
          ? null
          : [...current]
              .sort((a, b) => b.probability - a.probability || a.record.customer_id.localeCompare(b.record.customer_id))
              .slice(0, query.top ?? 10)
              .map((r) => ({
                customerId: r.record.customer_id,
                companyName: r.record.company_name,
                planTier: r.record.plan_tier,
                churnRisk: r.risk,
                churnProbability: r.probability,
              })),
    };
  }

  async modelMetrics(): Promise<ModelMetricsData> {
    return {
      status: 'not_trained',
      modelVersion: null,
      trainedAt: null,
      algorithm: null,
      datasetVersion: null,
      syntheticData: null,
      labelDefinition: null,
      split: null,
      thresholds: null,
      testMetrics: null,
      confusionMatrix: null,
      candidates: [],
      featureImportance: [],
    };
  }

  async status(): Promise<InternalStatusData> {
    return {
      components: { businessPostgres: DEMO_UNKNOWN, mongodb: DEMO_UNKNOWN },
      dataset: {
        asOfDate: DEMO_AS_OF_DATE,
        datasetVersion: DEMO_DATASET_VERSION,
        generatorVersion: null,
        seed: null,
        customerCount: null,
        generatedAt: null,
      },
      model: { status: 'not_trained', modelVersion: null },
    };
  }
}

const DEMO_UNKNOWN = { status: 'unknown', latencyMs: null, checkedAt: null, lastUpAt: null } as const;

const encodeOffset = (offset: number) => Buffer.from(`demo:${offset}`, 'utf8').toString('base64url');

function decodeOffset(cursor: string): number {
  const match = /^demo:(\d{1,6})$/.exec(Buffer.from(cursor, 'base64url').toString('utf8'));
  if (!match) throw invalidCursorError();
  return Number(match[1]);
}
