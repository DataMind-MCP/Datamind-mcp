/**
 * Display labels for the REST contract enums. Unknown values (a newer Host)
 * fall back to the raw value, which the schemas have already limited.
 */
import { table } from './cn';

const INDUSTRY = table<string, string>({
  fintech: 'Fintech',
  healthcare: 'Healthcare',
  retail: 'Retail',
  manufacturing: 'Manufacturing',
  logistics: 'Logistics',
  education: 'Education',
  saas: 'SaaS',
});
const REGION = table<string, string>({
  north_america: 'North America',
  europe: 'Europe',
  apac: 'APAC',
  middle_east: 'Middle East',
});
const PLAN = table<string, string>({
  starter: 'Starter',
  growth: 'Growth',
  enterprise: 'Enterprise',
});
const STATUS = table<string, string>({ active: 'Active', at_risk: 'At risk', churned: 'Churned' });
const SUBSCRIPTION = table<string, string>({
  monthly: 'Monthly',
  annual: 'Annual',
  multi_year: 'Multi-year',
});
const EVENT = table<string, string>({
  login: 'Login',
  logout: 'Logout',
  page_view: 'Page view',
  report_export: 'Report export',
  dashboard_view: 'Dashboard view',
  api_call: 'API call',
  support_ticket: 'Support ticket',
  billing_update: 'Billing update',
  feature_usage: 'Feature usage',
});
const RISK = table<string, string>({ low: 'Low', medium: 'Medium', high: 'High' });

const from = (map: ReadonlyMap<string, string>) => (value: string | null | undefined) =>
  value === null || value === undefined ? '—' : (map.get(value) ?? value);

export const industryLabel = from(INDUSTRY);
export const regionLabel = from(REGION);
export const planTierLabel = from(PLAN);
export const customerStatusLabel = from(STATUS);
export const subscriptionLabel = from(SUBSCRIPTION);
export const eventTypeLabel = from(EVENT);
export const riskLabel = from(RISK);

/** LLM providers (MCP 1.2.0 `meta.llmProvider`, REST `$defs.LlmProvider`). */
const LLM_PROVIDER = table<string, string>({
  xai: 'xAI (Grok)',
  anthropic: 'Anthropic (Claude)',
  openai: 'OpenAI',
  gemini: 'Google Gemini',
  groq: 'Groq',
  openrouter: 'OpenRouter',
  ollama: 'Ollama',
  'local-rule': 'Offline rule engine (not a language model)',
});

/** Fixed provider check statuses (REST 1.1.0); upstream text is never shown. */
const PROVIDER_STATUS = table<string, string>({
  ok: 'Working',
  auth_failed: 'Key rejected',
  model_unavailable: 'Model not available',
  rate_limited: 'Rate limited',
  timeout: 'Timed out',
  unavailable: 'Provider unavailable',
  bad_response: 'Unexpected response',
  error: 'Check failed',
});

export const llmProviderLabel = from(LLM_PROVIDER);
/** Unknown statuses read as a failed check rather than as raw text. */
export const providerStatusLabel = (value: string | null | undefined) =>
  value === null || value === undefined ? '—' : (PROVIDER_STATUS.get(value) ?? 'Check failed');
