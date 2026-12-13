/**
 * Deterministic sample dataset behind the MockMcpClient (DEMO_FALLBACK_MODE).
 *
 * Shared contract fixture: every record conforms to the canonical result
 * schemas, so the Python teammate can use the same rows as golden examples.
 * Contact details are pre-masked exactly as the server must mask them.
 * Nothing here is real data; every response built from it carries
 * demoFallbackMode: true.
 */
import type {
  ActivityEvent,
  ActivityEventType,
  ChurnRisk,
  CustomerRecord,
  DomainContextEntry,
} from '../../../domain/analytics/analytics.schemas.js';
import { MCP_RESOURCE_URIS, type McpResourceContent } from '../../../domain/interfaces/IMcpClient.js';

/** "Today" for the dataset: event recency is relative to this instant. */
export const DEMO_REFERENCE_TIME = '2026-11-30T12:00:00.000Z';
export const DEMO_MODEL_VERSION = 'demo-logistic-v1';

// ---------------------------------------------------------------------------
// Demo churn model (a fixed logistic formula, not a trained model)
// ---------------------------------------------------------------------------

type Features = Pick<
  CustomerRecord,
  'tenure_months' | 'monthly_spend' | 'support_tickets_90d' | 'last_login_days' | 'contract_months' | 'usage_score'
>;

/** Probability of churn, rounded to 3 decimals. Inactivity is capped at 60 days. */
export function demoChurnProbability(features: Features): number {
  const z =
    1.5 +
    0.25 * features.support_tickets_90d +
    0.06 * Math.min(features.last_login_days, 60) -
    0.045 * features.usage_score -
    0.03 * features.tenure_months -
    0.05 * features.contract_months;
  return Math.round((1 / (1 + Math.exp(-z))) * 1000) / 1000;
}

/** Risk bands: < 0.33 low, < 0.66 medium, otherwise high. */
export const churnRiskBand = (probability: number): ChurnRisk =>
  probability < 0.33 ? 'low' : probability < 0.66 ? 'medium' : 'high';

export const CHURN_DECISION_THRESHOLD = 0.5;

// ---------------------------------------------------------------------------
// Customers (PostgreSQL in the live system)
// ---------------------------------------------------------------------------

const RAW_CUSTOMERS: readonly Omit<CustomerRecord, 'churn_risk'>[] = [
  { customer_id: 'CUST-0001', company_name: 'Northwind Analytics', contact_name: 'Priya S.', contact_email: 'p***@northwind.example', industry: 'saas', plan_tier: 'enterprise', region: 'north_america', status: 'active', signup_date: '2023-02-14', seats: 120, tenure_months: 45, monthly_spend: 8400, support_tickets_90d: 2, last_login_days: 1, contract_months: 24, usage_score: 88 },
  { customer_id: 'CUST-0002', company_name: 'Bluepeak Health', contact_name: 'Jonas M.', contact_email: 'j***@bluepeak.example', industry: 'healthcare', plan_tier: 'enterprise', region: 'europe', status: 'at_risk', signup_date: '2024-05-03', seats: 80, tenure_months: 30, monthly_spend: 6100, support_tickets_90d: 9, last_login_days: 34, contract_months: 12, usage_score: 31 },
  { customer_id: 'CUST-0003', company_name: 'Cedar Retail Group', contact_name: 'Amira K.', contact_email: 'a***@cedarretail.example', industry: 'retail', plan_tier: 'growth', region: 'europe', status: 'at_risk', signup_date: '2025-01-20', seats: 25, tenure_months: 22, monthly_spend: 1450, support_tickets_90d: 7, last_login_days: 21, contract_months: 1, usage_score: 38 },
  { customer_id: 'CUST-0004', company_name: 'Atlas Freight', contact_name: 'Chen W.', contact_email: 'c***@atlasfreight.example', industry: 'logistics', plan_tier: 'growth', region: 'apac', status: 'active', signup_date: '2024-09-11', seats: 40, tenure_months: 27, monthly_spend: 2300, support_tickets_90d: 5, last_login_days: 12, contract_months: 12, usage_score: 55 },
  { customer_id: 'CUST-0005', company_name: 'Lumen Learning', contact_name: 'Sara L.', contact_email: 's***@lumenlearning.example', industry: 'education', plan_tier: 'starter', region: 'north_america', status: 'active', signup_date: '2025-06-30', seats: 8, tenure_months: 17, monthly_spend: 290, support_tickets_90d: 1, last_login_days: 6, contract_months: 1, usage_score: 64 },
  { customer_id: 'CUST-0006', company_name: 'Ironbridge Manufacturing', contact_name: 'Omar H.', contact_email: 'o***@ironbridge.example', industry: 'manufacturing', plan_tier: 'enterprise', region: 'middle_east', status: 'active', signup_date: '2022-11-07', seats: 150, tenure_months: 49, monthly_spend: 9900, support_tickets_90d: 4, last_login_days: 2, contract_months: 36, usage_score: 81 },
  { customer_id: 'CUST-0007', company_name: 'Quantia Pay', contact_name: 'Lea B.', contact_email: 'l***@quantiapay.example', industry: 'fintech', plan_tier: 'enterprise', region: 'europe', status: 'at_risk', signup_date: '2024-02-19', seats: 60, tenure_months: 33, monthly_spend: 5200, support_tickets_90d: 8, last_login_days: 27, contract_months: 12, usage_score: 42 },
  { customer_id: 'CUST-0008', company_name: 'Harbor Clinics', contact_name: 'Diego R.', contact_email: 'd***@harborclinics.example', industry: 'healthcare', plan_tier: 'growth', region: 'north_america', status: 'churned', signup_date: '2024-03-01', seats: 15, tenure_months: 20, monthly_spend: 980, support_tickets_90d: 11, last_login_days: 95, contract_months: 1, usage_score: 9 },
  { customer_id: 'CUST-0009', company_name: 'Sprout Commerce', contact_name: 'Mei T.', contact_email: 'm***@sproutcommerce.example', industry: 'retail', plan_tier: 'starter', region: 'apac', status: 'active', signup_date: '2025-08-15', seats: 5, tenure_months: 15, monthly_spend: 180, support_tickets_90d: 0, last_login_days: 3, contract_months: 1, usage_score: 70 },
  { customer_id: 'CUST-0010', company_name: 'Vertex Ledger', contact_name: 'Noah P.', contact_email: 'n***@vertexledger.example', industry: 'fintech', plan_tier: 'growth', region: 'north_america', status: 'active', signup_date: '2023-10-23', seats: 35, tenure_months: 37, monthly_spend: 2750, support_tickets_90d: 2, last_login_days: 5, contract_months: 24, usage_score: 77 },
  { customer_id: 'CUST-0011', company_name: 'Orbit Logistics', contact_name: 'Hana Y.', contact_email: 'h***@orbitlogistics.example', industry: 'logistics', plan_tier: 'enterprise', region: 'apac', status: 'at_risk', signup_date: '2023-07-09', seats: 90, tenure_months: 41, monthly_spend: 7300, support_tickets_90d: 6, last_login_days: 18, contract_months: 12, usage_score: 47 },
  { customer_id: 'CUST-0012', company_name: 'Meridian Academy', contact_name: 'Yusuf A.', contact_email: 'y***@meridian.example', industry: 'education', plan_tier: 'growth', region: 'middle_east', status: 'churned', signup_date: '2024-01-12', seats: 20, tenure_months: 22, monthly_spend: 640, support_tickets_90d: 10, last_login_days: 120, contract_months: 1, usage_score: 6 },
];

/** churn_risk is derived from the demo model, so records and predictions always agree. */
export const DEMO_CUSTOMERS: readonly CustomerRecord[] = Object.freeze(
  RAW_CUSTOMERS.map((customer) => ({ ...customer, churn_risk: churnRiskBand(demoChurnProbability(customer)) })),
);

// ---------------------------------------------------------------------------
// Activity events (MongoDB in the live system)
// ---------------------------------------------------------------------------

/** mulberry32: tiny seeded PRNG so the generated events never change between runs. */
function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

const EVENT_MIX: readonly ActivityEventType[] = [
  'login', 'login', 'login', 'page_view', 'page_view', 'dashboard_view', 'report_export',
  'api_call', 'feature_usage', 'support_ticket', 'billing_update', 'logout',
];
const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

/**
 * 4-14 events per customer (more for higher usage), spread over the 60 days
 * before their last login, which is the most recent event.
 */
function eventsFor(customer: CustomerRecord, index: number): ActivityEvent[] {
  const random = seededRandom(1_000 + index);
  const lastLogin = Date.parse(DEMO_REFERENCE_TIME) - customer.last_login_days * DAY_MS;
  const total = Math.min(14, 4 + Math.floor(customer.usage_score / 10));
  const events: ActivityEvent[] = [
    { user_id: customer.customer_id, event_type: 'login', timestamp: new Date(lastLogin).toISOString(), metadata: { channel: 'web' } },
  ];
  for (let n = 1; n < total; n += 1) {
    const offset = Math.floor(random() * 60) * DAY_MS + Math.floor(random() * 10) * HOUR_MS + HOUR_MS;
    const eventType = EVENT_MIX[Math.floor(random() * EVENT_MIX.length)] ?? 'page_view';
    events.push({
      user_id: customer.customer_id,
      event_type: eventType,
      timestamp: new Date(lastLogin - offset).toISOString(),
      metadata: { channel: eventType === 'api_call' ? 'api' : 'web' },
    });
  }
  return events;
}

/** Newest first. */
export const DEMO_ACTIVITY_EVENTS: readonly ActivityEvent[] = Object.freeze(
  DEMO_CUSTOMERS.flatMap(eventsFor).sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp)),
);

// ---------------------------------------------------------------------------
// Domain context and resources
// ---------------------------------------------------------------------------

export const DEMO_DOMAIN_CONTEXT: readonly DomainContextEntry[] = Object.freeze([
  {
    id: 'CTX-CHURN-01',
    topic: 'churn',
    title: 'Churn risk bands',
    content:
      'Churn probability below 0.33 is low risk, from 0.33 up to 0.66 is medium risk, and 0.66 or above is high risk. ' +
      'A customer is predicted to churn when the probability is 0.5 or more.',
  },
  {
    id: 'CTX-CHURN-02',
    topic: 'churn',
    title: 'Churn model features',
    content:
      'The churn model uses tenure_months, monthly_spend, support_tickets_90d, last_login_days, contract_months and usage_score. ' +
      'The server loads these from the database; callers pass customer ids only.',
  },
  {
    id: 'CTX-SCHEMA-01',
    topic: 'schema',
    title: 'Customer table',
    content:
      'customers (PostgreSQL): customer_id, company_name, industry, plan_tier, region, status, signup_date, seats and the model feature columns. ' +
      'Contact details are masked before they leave the server.',
  },
  {
    id: 'CTX-SCHEMA-02',
    topic: 'schema',
    title: 'Activity events',
    content:
      'activity_events (MongoDB): user_id, event_type, timestamp and optional metadata. Event types: login, logout, page_view, ' +
      'report_export, dashboard_view, api_call, support_ticket, billing_update and feature_usage.',
  },
  {
    id: 'CTX-METRICS-01',
    topic: 'metrics',
    title: 'Spend and usage metrics',
    content:
      'monthly_spend is recurring revenue per month in USD. usage_score is an engagement index from 0 to 100 over the last 30 days. ' +
      'last_login_days counts days since the most recent login.',
  },
  {
    id: 'CTX-GUARD-01',
    topic: 'guardrails',
    title: 'Query guardrails',
    content:
      'All tools are read-only. Results are capped at 50 rows, date ranges at 365 days and churn batches at 50 customer ids. ' +
      'Filters accept whitelisted values only.',
  },
]);

export const DEMO_RESOURCES: Readonly<Record<McpResourceContent['uri'], McpResourceContent>> = Object.freeze({
  [MCP_RESOURCE_URIS.postgresSchema]: {
    uri: MCP_RESOURCE_URIS.postgresSchema,
    mimeType: 'text/markdown',
    text: '# customers (demo)\ncustomer_id, company_name, contact_name, contact_email (masked), industry, plan_tier, region, status, signup_date, seats, tenure_months, monthly_spend, support_tickets_90d, last_login_days, contract_months, usage_score',
  },
  [MCP_RESOURCE_URIS.mongoSchema]: {
    uri: MCP_RESOURCE_URIS.mongoSchema,
    mimeType: 'text/markdown',
    text: '# activity_events (demo)\nuser_id, event_type, timestamp (ISO-8601, UTC), metadata (optional, primitives only)',
  },
  [MCP_RESOURCE_URIS.churnModelMetadata]: {
    uri: MCP_RESOURCE_URIS.churnModelMetadata,
    mimeType: 'application/json',
    text: JSON.stringify({
      model_version: DEMO_MODEL_VERSION,
      kind: 'fixed logistic formula (demo only, not trained)',
      risk_bands: { low: '< 0.33', medium: '0.33 - 0.66', high: '>= 0.66' },
      decision_threshold: CHURN_DECISION_THRESHOLD,
    }),
  },
});
