/**
 * Zod mirrors of the `data` schemas in docs/contracts/rest-api-contract.json
 * (REST contract 1.0.0). Strict objects everywhere: an unknown key is an
 * error, in both directions. `tests/restContract.schemas.test.ts` parses every
 * contract example with these schemas, so a drift between the JSON and the
 * Host shows up as a failing test.
 */
import { z } from 'zod';

export const isoTimestamp = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$/, 'ISO timestamp with offset');
export const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'ISO date');
export const isoMonth = z.string().regex(/^\d{4}-\d{2}$/, 'ISO month');
export const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/, 'uuid');
const count = z.number().int().min(0);

export const sessionStatusSchema = z.enum(['running', 'completed', 'failed', 'aborted']);
export const traceStatusSchema = z.enum(['success', 'error', 'timeout', 'denied', 'invalid']);

const sessionSummaryShape = {
  id: uuid,
  question: z.string().max(255),
  status: sessionStatusSchema,
  errorCode: z.string().max(64).nullable(),
  createdAt: isoTimestamp,
  finishedAt: isoTimestamp.nullable(),
};

export const sessionSummarySchema = z.strictObject(sessionSummaryShape);

export const sessionListDataSchema = z.strictObject({
  items: z.array(sessionSummarySchema).max(50),
  nextCursor: uuid.nullable(),
});

export const sessionDetailDataSchema = z.strictObject({
  ...sessionSummaryShape,
  durationMs: count.nullable(),
  toolCalls: z
    .array(
      z.strictObject({
        tool: z.string().min(1).max(100),
        status: traceStatusSchema,
        durationMs: count,
        at: isoTimestamp,
      }),
    )
    .max(50),
});

const seq = z.number().int().min(1);
export const traceEventSchema = z.discriminatedUnion('type', [
  z.strictObject({
    seq,
    at: isoTimestamp,
    type: z.literal('progress'),
    stage: z.enum(['started', 'tools_discovered', 'thinking', 'answering']),
    step: z.number().int().min(1).optional(),
    tools: z.array(z.string().max(100)).max(10).optional(),
  }),
  z.strictObject({
    seq,
    at: isoTimestamp,
    type: z.literal('tool'),
    step: z.number().int().min(1),
    tool: z.string().min(1).max(100),
    status: traceStatusSchema,
    durationMs: count,
    summary: z.string().max(200),
  }),
  z.strictObject({ seq, at: isoTimestamp, type: z.literal('completed') }),
  z.strictObject({
    seq,
    at: isoTimestamp,
    type: z.literal('error'),
    status: z.number().int().min(400).max(599),
    code: z.string().max(64),
  }),
]);

export const sessionTraceDataSchema = z.strictObject({
  sessionId: uuid,
  status: sessionStatusSchema,
  available: z.boolean(),
  truncated: z.boolean(),
  events: z.array(traceEventSchema).max(100),
});

// --- P6-07 user administration ------------------------------------------------

export const adminUserSchema = z.strictObject({
  id: uuid,
  email: z.string().max(254).regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/),
  role: z.enum(['ADMIN', 'DATA_ANALYST', 'VIEWER']),
  isActive: z.boolean(),
  createdAt: isoTimestamp,
  updatedAt: isoTimestamp,
});

export const adminUserDataSchema = z.strictObject({ user: adminUserSchema });

export const adminUserListDataSchema = z.strictObject({
  items: z.array(adminUserSchema).max(100),
  nextCursor: uuid.nullable(),
});

// --- P6-05 business data (live from /internal/v1, or demo fixtures) -------------

export const dataModeSchema = z.enum(['live', 'demo']);
export const planTierSchema = z.enum(['starter', 'growth', 'enterprise']);
export const industrySchema = z.enum(['fintech', 'healthcare', 'retail', 'manufacturing', 'logistics', 'education', 'saas']);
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
export const customerIdSchema = z.string().regex(/^CUST-[0-9]{4,}$/);
export const entityIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const maskedEmail = z.string().max(254).regex(/^[^\s@]\*\*\*@[^\s@]+\.[^\s@]+$/);
const probability = z.number().min(0).max(1);
const money = z.number().min(0);
const modelVersion = z.string().regex(/^[A-Za-z0-9_.-]{1,64}$/);
const riskDistribution = z.strictObject({ low: count, medium: count, high: count });
const sourceCounts = z.strictObject({ model: count, rule: count });
const eventCounts = z.partialRecord(activityEventTypeSchema, count);

const customerSummaryShape = {
  customerId: customerIdSchema,
  companyName: z.string().min(1).max(200),
  contactName: z.string().max(200),
  contactEmail: maskedEmail,
  industry: industrySchema,
  planTier: planTierSchema,
  region: regionSchema,
  status: customerStatusSchema,
  subscriptionType: subscriptionTypeSchema.nullable(),
  signupDate: isoDate,
  seats: count,
  monthlySpend: money,
  totalSpending: money,
  lastActivityAt: isoTimestamp.nullable(),
  lastLoginDays: z.number().int().min(0).max(3650),
  loginFrequency: z.number().min(0),
  supportTickets90d: z.number().int().min(0).max(1000),
  usageScore: z.number().min(0).max(100),
  churnRisk: churnRiskSchema,
  churnRiskSource: churnRiskSourceSchema,
  churnProbability: probability.nullable(),
};
const termMonths = z.union([z.literal(1), z.literal(12), z.literal(24), z.literal(36)]);

export const overviewDataSchema = z.strictObject({
  dataMode: dataModeSchema,
  asOfDate: isoDate,
  customers: z.strictObject({ total: count, active: count, atRisk: count, churned: count, inactive: count }),
  revenue: z.strictObject({
    currency: z.literal('USD'),
    currentMrr: money,
    monthly: z.array(z.strictObject({ month: isoMonth, revenue: money })).max(24),
  }),
  segments: z.array(z.strictObject({ planTier: planTierSchema, customers: count, mrr: money })).max(3),
  activity: z.strictObject({
    days: z.number().int().min(7).max(90),
    daily: z.array(z.strictObject({ date: isoDate, counts: eventCounts })).max(90),
  }),
  churn: z.strictObject({
    source: churnRiskSourceSchema,
    modelVersion: modelVersion.nullable(),
    scoredAt: isoTimestamp.nullable(),
    distribution: riskDistribution,
    sourceCounts,
    predictedChurnRate: probability.nullable(),
  }),
});

export const customerSummarySchema = z.strictObject(customerSummaryShape);

export const customerListDataSchema = z.strictObject({
  dataMode: dataModeSchema,
  asOfDate: isoDate,
  items: z.array(customerSummarySchema).max(100),
  page: z.number().int().min(1),
  pageSize: z.number().int().min(1).max(100),
  total: count,
});

export const customerDetailDataSchema = z.strictObject({
  dataMode: dataModeSchema,
  asOfDate: isoDate,
  customer: z.strictObject({
    ...customerSummaryShape,
    tenureMonths: z.number().int().min(0).max(600),
    contractMonths: termMonths,
    purchaseCount: count,
    subscription: z
      .strictObject({
        subscriptionType: subscriptionTypeSchema,
        termMonths,
        monthlyPrice: money,
        startDate: isoDate,
        endDate: isoDate.nullable(),
        status: z.enum(['active', 'cancelled', 'expired']),
      })
      .nullable(),
  }),
  churn: z.strictObject({
    source: churnRiskSourceSchema,
    risk: churnRiskSchema,
    probability: probability.nullable(),
    willChurn: z.boolean().nullable(),
    modelVersion: modelVersion.nullable(),
    scoredAt: isoTimestamp.nullable(),
  }),
});

const metadataValue = z.union([z.string().max(200), z.number(), z.boolean(), z.null()]);
export const customerActivityDataSchema = z.strictObject({
  dataMode: dataModeSchema,
  customerId: customerIdSchema,
  eventCounts,
  items: z
    .array(
      z.strictObject({
        eventType: activityEventTypeSchema,
        timestamp: isoTimestamp,
        metadata: z
          .record(z.string().max(64), metadataValue)
          .refine((value) => Object.keys(value).length <= 10, 'at most 10 metadata keys'),
      }),
    )
    .max(100),
  nextCursor: z.string().max(200).nullable(),
});

export const churnPredictDataSchema = z.strictObject({
  dataMode: dataModeSchema,
  modelVersion,
  predictions: z
    .array(
      z.strictObject({
        customerId: customerIdSchema,
        churnProbability: probability,
        churnRisk: churnRiskSchema,
        willChurn: z.boolean(),
      }),
    )
    .max(50),
  notFound: z.array(entityIdSchema).max(50),
});

export const churnOverviewDataSchema = z.strictObject({
  dataMode: dataModeSchema,
  asOfDate: isoDate,
  source: churnRiskSourceSchema,
  modelVersion: modelVersion.nullable(),
  scoredAt: isoTimestamp.nullable(),
  distribution: riskDistribution,
  sourceCounts,
  byPlanTier: z
    .array(z.strictObject({ planTier: planTierSchema, low: count, medium: count, high: count }))
    .max(3),
  probabilityHistogram: z
    .array(z.strictObject({ from: probability, to: probability, customers: count }))
    .max(20)
    .nullable(),
  predictedChurnRate: probability.nullable(),
  topAtRisk: z
    .array(
      z.strictObject({
        customerId: customerIdSchema,
        companyName: z.string().min(1).max(200),
        planTier: planTierSchema,
        churnRisk: churnRiskSchema,
        churnProbability: probability,
      }),
    )
    .max(50)
    .nullable(),
});

const thresholdMetrics = {
  accuracy: probability,
  precision: probability,
  recall: probability,
  f1: probability,
};
export const modelMetricsDataSchema = z.strictObject({
  status: z.enum(['trained', 'not_trained']),
  modelVersion: modelVersion.nullable(),
  trainedAt: isoTimestamp.nullable(),
  algorithm: z.string().max(100).nullable(),
  datasetVersion: z.string().max(64).nullable(),
  syntheticData: z.boolean().nullable(),
  labelDefinition: z.string().max(300).nullable(),
  split: z.strictObject({ train: count, test: count, cvFolds: z.number().int().min(2) }).nullable(),
  thresholds: z.strictObject({ decision: probability, mediumFrom: probability, highFrom: probability }).nullable(),
  testMetrics: z.strictObject({ ...thresholdMetrics, rocAuc: probability, prAuc: probability }).nullable(),
  confusionMatrix: z.strictObject({ tp: count, fp: count, tn: count, fn: count }).nullable(),
  candidates: z
    .array(
      z.strictObject({
        name: z.string().min(1).max(64),
        crossValidation: z.strictObject({
          prAucMean: probability,
          prAucStd: z.number().min(0),
          rocAucMean: probability,
          rocAucStd: z.number().min(0),
          threshold: probability,
          ...thresholdMetrics,
        }),
      }),
    )
    .max(10),
  featureImportance: z
    .array(
      z.strictObject({
        feature: z.string().min(1).max(64),
        rank: z.number().int().min(1),
        method: z.string().min(1).max(200),
      }),
    )
    .max(30),
});

export const componentStateSchema = z.strictObject({
  status: z.enum(['up', 'down', 'unknown']),
  latencyMs: z.number().int().min(0).nullable(),
});
const datasetState = z.strictObject({ asOfDate: isoDate.nullable(), datasetVersion: z.string().max(64).nullable() });
const modelState = z.strictObject({
  status: z.enum(['trained', 'not_trained', 'unknown']),
  modelVersion: modelVersion.nullable(),
});

export const internalStatusDataSchema = z.strictObject({
  components: z.strictObject({ businessPostgres: componentStateSchema, mongodb: componentStateSchema }),
  dataset: datasetState,
  model: modelState,
});

export const systemStatusDataSchema = z.strictObject({
  mode: dataModeSchema,
  contractVersion: z.string().max(20),
  llm: z.strictObject({
    provider: z.enum(['openai', 'groq', 'openrouter', 'ollama', 'gemini', 'local-rule']),
    model: z.string().max(100).nullable(),
    configured: z.boolean(),
  }),
  components: z.strictObject({
    hostDatabase: componentStateSchema,
    redis: componentStateSchema,
    mcpServer: componentStateSchema,
    businessPostgres: componentStateSchema,
    mongodb: componentStateSchema,
  }),
  dataset: datasetState,
  model: modelState,
});

export type OverviewData = z.infer<typeof overviewDataSchema>;
export type CustomerSummary = z.infer<typeof customerSummarySchema>;
export type CustomerListData = z.infer<typeof customerListDataSchema>;
export type CustomerDetailData = z.infer<typeof customerDetailDataSchema>;
export type CustomerActivityData = z.infer<typeof customerActivityDataSchema>;
export type ChurnPredictData = z.infer<typeof churnPredictDataSchema>;
export type ChurnOverviewData = z.infer<typeof churnOverviewDataSchema>;
export type ModelMetricsData = z.infer<typeof modelMetricsDataSchema>;
export type InternalStatusData = z.infer<typeof internalStatusDataSchema>;
export type SystemStatusData = z.infer<typeof systemStatusDataSchema>;
export type ComponentState = z.infer<typeof componentStateSchema>;
