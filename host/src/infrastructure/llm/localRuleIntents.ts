/**
 * Question intents the offline rule engine answers itself, and the honest
 * explanations it gives when the MCP tools cannot answer a question.
 *
 * The capability answer is built from the tools the caller may use (the tools
 * the orchestrator offered), so a VIEWER is never told about activity logs or
 * churn prediction. Fixed texts contain no figures: the Host's number check
 * would flag any figure that is not in the tool data.
 */
import { CUSTOMER_FILTER_VALUES } from '../../domain/analytics/analytics.schemas.js';
import type { McpToolName } from '../../domain/policies/rbac.policy.js';
import { normalizePrompt } from './BaselineKeywordRouter.js';

export type ComparableField = 'plan_tier' | 'region' | 'industry';

export type LocalIntent =
  | { readonly kind: 'capabilities' }
  | { readonly kind: 'revenue_history' }
  | { readonly kind: 'support_trend' }
  | { readonly kind: 'activity_trend' }
  | { readonly kind: 'compare'; readonly field: ComparableField; readonly values: readonly string[]; readonly mentionsActivity: boolean };

/** At most this many segments are compared (one get_customer_metrics call each, in one step). */
export const MAX_COMPARED_SEGMENTS = 4;

const CAPABILITY_RE =
  /\b(what (else )?can (you|i) (do|ask)|what do you do|what are you able|how can you help|what can you help|what (kind of |sort of |types? of )?questions|capabilit|help me get started)\b|^(help|hi|hello|hey)[\s!?.]*$/;
const REVENUE_RE = /\b(revenue|income|sales|billing|billed|mrr|arr|earn(ed|ings)?)\b/;
const PERIOD_RE =
  /\b((last|previous|this|past|per|by|each|every|over the) (month|quarter|year|week)s?|monthly revenue|month[- ]over[- ]month|year[- ]over[- ]year|history|historical|over time|trend\w*|growing|grew|declin\w*|increas\w*|decreas\w*|drop(ped)?)\b/;
// "growth" is a plan tier, so only "growing" and "grew" count as a trend word.
const TREND_RE =
  /\b(increas\w*|decreas\w*|reduc\w*|declin\w*|drop(ped|ping)?|growing|grew|rising|rose|fall(ing)?|fell|trend\w*|over time|more than before|less than before|slow(ed|ing) down)\b/;
const SUPPORT_RE = /\b(support|ticket|tickets|complaint|complaints|help ?desk)\b/;
const ACTIVITY_RE = /\b(activ\w*|usage|engag\w*|login|logins|log ?ins|logged|sessions?|events?)\b/;
const COMPARE_RE = /\b(compar\w*|vs\.?|versus|between|differ\w*|against|relative to)\b/;

const SYNONYMS: Readonly<Record<string, readonly string[]>> = {
  apac: ['asia pacific', 'asia-pacific'],
  saas: ['software'],
  north_america: ['north america'],
  middle_east: ['middle east'],
};

const phraseRe = (phrase: string): RegExp => new RegExp(`\\b${phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/[ _]/g, '[\\s_-]+')}\\b`);

function namedValues(text: string, field: ComparableField): string[] {
  return CUSTOMER_FILTER_VALUES[field].filter((value) =>
    [value, ...(SYNONYMS[value] ?? [])].some((phrase) => phraseRe(phrase).test(text)),
  );
}

/** The intent of a question, or undefined for the keyword router. */
export function detectIntent(prompt: string): LocalIntent | undefined {
  const text = normalizePrompt(prompt);
  if (CAPABILITY_RE.test(text)) return { kind: 'capabilities' };
  if (COMPARE_RE.test(text)) {
    for (const field of ['plan_tier', 'region', 'industry'] as const) {
      const values = namedValues(text, field);
      if (values.length >= 2) {
        return { kind: 'compare', field, values: values.slice(0, MAX_COMPARED_SEGMENTS), mentionsActivity: ACTIVITY_RE.test(text) };
      }
    }
  }
  if (REVENUE_RE.test(text) && PERIOD_RE.test(text)) return { kind: 'revenue_history' };
  if (TREND_RE.test(text) && SUPPORT_RE.test(text)) return { kind: 'support_trend' };
  if (TREND_RE.test(text) && ACTIVITY_RE.test(text)) return { kind: 'activity_trend' };
  return undefined;
}

const TOPICS: Readonly<Record<McpToolName, string>> = {
  get_customer_metrics:
    'customer metrics: lists of customers filtered by industry, plan tier, region, lifecycle status or churn risk, with the number of matching customers, their current monthly subscription spend, average usage score and counts by status',
  search_activity_logs:
    "activity-log analysis: one customer's recent events (logins, page views, exports, support tickets, billing updates) and counts by event type, when you name a customer id",
  predict_churn:
    'churn prediction: the trained model\u2019s churn probability and risk band for named customer ids (or for the customers a metrics question returns)',
  retrieve_domain_context:
    'business-rule explanations: how churn risk, the Rule_V1 bands, the metrics and the guardrails are defined',
  describe_data_source: 'the data source of the conversation: its as-of time, history and which analyses it supports',
  analyze_metric:
    'aggregate metrics over the selected data source: customer counts, revenue, transactions, MRR and activity, by period or by segment',
};

const label = (tool: McpToolName): string => tool.replace(/_/g, ' ');

/** "What can you do?": the caller's tools, the supported topics and the limits. No tool is called. */
export function capabilitiesAnswer(allowed: readonly McpToolName[], all: readonly McpToolName[]): string {
  const tools = all.filter((tool) => allowed.includes(tool));
  const missing = all.filter((tool) => !allowed.includes(tool));
  const parts = [
    'This answer comes from the offline rule engine (local-rule), not from a language model: it matches keywords in your question to the analytics tools and writes a fixed summary from their results. Hosted AI is not configured.',
    `With your role I can answer questions about ${tools.map((tool) => TOPICS[tool]).join('; ')}.`,
  ];
  if (tools.includes('get_customer_metrics')) {
    parts.push(
      'I can compare customer segments when you name two or more plan tiers, regions or industries, for example "Compare Starter and Enterprise customers".',
    );
    parts.push(
      'I can analyse churn risk by risk band (for example "Show high churn risk customers"); customers without a stored model prediction carry a Rule_V1 band, which is a fixed rule, not a prediction.',
    );
  }
  if (missing.length > 0) parts.push(`Not available for your role: ${missing.map(label).join(', ')}.`);
  parts.push(
    'Limits: the tools hold current snapshots, so I cannot report revenue per month or other periods (the Overview dashboard shows monthly revenue from transactions), trends such as increasing support requests or declining activity, or activity totals across many customers. All figures come from the synthetic development dataset.',
  );
  return parts.join(' ');
}

export const REVENUE_HISTORY_NOTE =
  'Revenue for a past period is not available to the assistant: the MCP tools hold each customer\u2019s current monthly subscription price, not billed revenue per month, so this question cannot be answered here. The Overview dashboard\u2019s Monthly revenue chart shows completed transactions per month (the latest month runs only to the dataset as-of date).';

export const SUPPORT_TREND_NOTE =
  'Support-request trends are not available: the data holds one support-ticket count per customer for the last ninety days and no earlier period to compare it with, so "increasing" cannot be determined. A single customer\u2019s support_ticket events can be listed when you name the customer id, for example "Show support tickets for CUST-0042".';

export const ACTIVITY_TREND_NOTE =
  'Changes in activity over time are not available: last-login days and the usage score are current values with no earlier period to compare with, and activity events can be searched only for one named customer at a time. The Customer Analytics screen can sort all customers by days since their last login.';

export const COMPARE_ACTIVITY_NOTE =
  'Activity event counts per segment are not available to the assistant (activity logs are searched per customer); the usage score above is the closest per-customer activity measure.';

export const UNSUPPORTED_NOTE =
  'This question did not match a supported analysis, and no business definition matched it. Ask "What can you do?" to see the questions I can answer.';
