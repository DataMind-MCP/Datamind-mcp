/**
 * Shared Zod schemas mirroring `$defs` of docs/contracts/rest-api-contract.json
 * (REST contract 1.1.0). Every object is strict: an unknown key is an error.
 * `contract.test.ts` parses every contract example with these schemas, so a
 * drift between the contract and the client fails a test.
 */
import { z } from 'zod';

const TS_HEAD = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/;
const TS_FRACTION = /^\.\d{1,6}/;
const TS_ZONE = /^(?:Z|[+-]\d{2}:\d{2})$/;

/** `YYYY-MM-DDTHH:MM:SS[.ffffff](Z|±HH:MM)`, checked in parts (no nested quantifiers). */
export function isIsoTimestamp(value: string): boolean {
  const head = TS_HEAD.exec(value);
  if (!head) return false;
  let rest = value.slice(head[0].length);
  const fraction = TS_FRACTION.exec(rest);
  if (fraction) rest = rest.slice(fraction[0].length);
  return TS_ZONE.test(rest);
}

export const isoTimestamp = z.string().max(40).refine(isIsoTimestamp, 'ISO timestamp with offset');
export const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'ISO date');
export const isoMonth = z.string().regex(/^\d{4}-\d{2}$/, 'ISO month');
export const uuid = z
  .string()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/, 'uuid');
export const count = z.number().int().min(0);
export const money = z.number().min(0);
export const probability = z.number().min(0).max(1);
export const modelVersion = z.string().regex(/^[A-Za-z0-9_.-]{1,64}$/);
export const customerId = z.string().regex(/^CUST-[0-9]{4,}$/);
export const entityId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
/** Customer contact emails are always masked by the server (x***@domain). */
export const maskedEmail = z
  .string()
  .max(254)
  .regex(/^[^\s@]\*\*\*@[^\s@]+\.[^\s@]+$/, 'masked email');
/** Staff account emails (own account and ADMIN user administration only). */
export const accountEmail = z
  .string()
  .max(254)
  .regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'email');

export const roleSchema = z.enum(['ADMIN', 'DATA_ANALYST', 'VIEWER']);
export const dataModeSchema = z.enum(['live', 'demo']);
export const llmProviderSchema = z.enum([
  'openai',
  'groq',
  'openrouter',
  'ollama',
  'gemini',
  'xai',
  'anthropic',
  'local-rule',
]);
/** Model ids (MCP 1.2.0 `meta.modelId`, REST `$defs.ModelId`). */
export const modelIdSchema = z
  .string()
  .min(1)
  .max(200)
  .regex(/^[\w.:/@+-]+$/, 'model id');
export const mcpToolSchema = z.enum([
  'get_customer_metrics',
  'search_activity_logs',
  'predict_churn',
  'retrieve_domain_context',
  // MCP 1.3.0 (External Data Sources Extension).
  'describe_data_source',
  'analyze_metric',
]);
export const sessionStatusSchema = z.enum(['running', 'completed', 'failed', 'aborted']);
export const traceStatusSchema = z.enum(['success', 'error', 'timeout', 'denied', 'invalid']);
export const planTierSchema = z.enum(['starter', 'growth', 'enterprise']);
export const industrySchema = z.enum([
  'fintech',
  'healthcare',
  'retail',
  'manufacturing',
  'logistics',
  'education',
  'saas',
]);
export const regionSchema = z.enum(['north_america', 'europe', 'apac', 'middle_east']);
export const customerStatusSchema = z.enum(['active', 'at_risk', 'churned']);
export const churnRiskSchema = z.enum(['low', 'medium', 'high']);
export const churnRiskSourceSchema = z.enum(['model', 'rule']);
export const subscriptionTypeSchema = z.enum(['monthly', 'annual', 'multi_year']);
export const activityEventTypeSchema = z.enum([
  'login',
  'logout',
  'page_view',
  'report_export',
  'dashboard_view',
  'api_call',
  'support_ticket',
  'billing_update',
  'feature_usage',
]);

export const riskDistributionSchema = z.strictObject({ low: count, medium: count, high: count });
export const sourceCountsSchema = z.strictObject({ model: count, rule: count });
export const eventCountsSchema = z.partialRecord(activityEventTypeSchema, count);

export type Role = z.infer<typeof roleSchema>;
export type ChurnRiskSource = z.infer<typeof churnRiskSourceSchema>;
export type DataMode = z.infer<typeof dataModeSchema>;
