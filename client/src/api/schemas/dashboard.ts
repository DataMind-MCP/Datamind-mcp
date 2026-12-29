import { z } from 'zod';
import {
  accountEmail,
  activityEventTypeSchema,
  churnRiskSchema,
  churnRiskSourceSchema,
  count,
  customerId,
  customerStatusSchema,
  dataModeSchema,
  entityId,
  eventCountsSchema,
  industrySchema,
  isoDate,
  isoMonth,
  isoTimestamp,
  llmProviderSchema,
  maskedEmail,
  modelVersion,
  money,
  planTierSchema,
  probability,
  regionSchema,
  riskDistributionSchema,
  roleSchema,
  sourceCountsSchema,
  subscriptionTypeSchema,
  uuid,
} from './common';

export const overviewDataSchema = z.strictObject({
  dataMode: dataModeSchema,
  asOfDate: isoDate,
  customers: z.strictObject({
    total: count,
    active: count,
    atRisk: count,
    churned: count,
    inactive: count,
  }),
  revenue: z.strictObject({
    currency: z.literal('USD'),
    currentMrr: money,
    monthly: z.array(z.strictObject({ month: isoMonth, revenue: money })).max(24),
  }),
  segments: z
    .array(z.strictObject({ planTier: planTierSchema, customers: count, mrr: money }))
    .max(3),
  activity: z.strictObject({
    days: z.number().int().min(7).max(90),
    daily: z.array(z.strictObject({ date: isoDate, counts: eventCountsSchema })).max(90),
  }),
  churn: z.strictObject({
    source: churnRiskSourceSchema,
    modelVersion: modelVersion.nullable(),
    scoredAt: isoTimestamp.nullable(),
    distribution: riskDistributionSchema,
    sourceCounts: sourceCountsSchema,
    predictedChurnRate: probability.nullable(),
  }),
});

const customerSummaryShape = {
  customerId,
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
  customerId,
  eventCounts: eventCountsSchema,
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
        customerId,
        churnProbability: probability,
        churnRisk: churnRiskSchema,
        willChurn: z.boolean(),
      }),
    )
    .max(50),
  notFound: z.array(entityId).max(50),
});

export const churnOverviewDataSchema = z.strictObject({
  dataMode: dataModeSchema,
  asOfDate: isoDate,
  source: churnRiskSourceSchema,
  modelVersion: modelVersion.nullable(),
  scoredAt: isoTimestamp.nullable(),
  distribution: riskDistributionSchema,
  sourceCounts: sourceCountsSchema,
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
        customerId,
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
  thresholds: z
    .strictObject({ decision: probability, mediumFrom: probability, highFrom: probability })
    .nullable(),
  testMetrics: z
    .strictObject({ ...thresholdMetrics, rocAuc: probability, prAuc: probability })
    .nullable(),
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

/** REST 1.2.0: server-side check times and `not_configured` (P9-01). */
const componentState = z.strictObject({
  status: z.enum(['up', 'down', 'unknown', 'not_configured']),
  latencyMs: z.number().int().min(0).nullable(),
  checkedAt: isoTimestamp.nullable(),
  lastUpAt: isoTimestamp.nullable(),
});

export const systemStatusDataSchema = z.strictObject({
  mode: dataModeSchema,
  contractVersion: z.string().max(20),
  llm: z.strictObject({
    provider: llmProviderSchema,
    model: z.string().max(100).nullable(),
    configured: z.boolean(),
  }),
  components: z.strictObject({
    hostDatabase: componentState,
    redis: componentState,
    mcpServer: componentState,
    businessPostgres: componentState,
    mongodb: componentState,
  }),
  dataset: z.strictObject({
    asOfDate: isoDate.nullable(),
    datasetVersion: z.string().max(64).nullable(),
    generatorVersion: z.string().max(64).nullable(),
    seed: z.number().int().nullable(),
    customerCount: count.nullable(),
    generatedAt: isoTimestamp.nullable(),
  }),
  model: z.strictObject({
    status: z.enum(['trained', 'not_trained', 'unknown']),
    modelVersion: modelVersion.nullable(),
  }),
});

export const adminUserSchema = z.strictObject({
  id: uuid,
  email: accountEmail,
  role: roleSchema,
  isActive: z.boolean(),
  createdAt: isoTimestamp,
  updatedAt: isoTimestamp,
});
export const adminUserDataSchema = z.strictObject({ user: adminUserSchema });
export const adminUserListDataSchema = z.strictObject({
  items: z.array(adminUserSchema).max(100),
  nextCursor: uuid.nullable(),
});

export type OverviewData = z.infer<typeof overviewDataSchema>;
export type CustomerSummary = z.infer<typeof customerSummarySchema>;
export type CustomerListData = z.infer<typeof customerListDataSchema>;
export type CustomerDetailData = z.infer<typeof customerDetailDataSchema>;
export type CustomerActivityData = z.infer<typeof customerActivityDataSchema>;
export type ChurnPredictData = z.infer<typeof churnPredictDataSchema>;
export type ChurnOverviewData = z.infer<typeof churnOverviewDataSchema>;
export type ModelMetricsData = z.infer<typeof modelMetricsDataSchema>;
export type SystemStatusData = z.infer<typeof systemStatusDataSchema>;
export type AdminUser = z.infer<typeof adminUserSchema>;
export type AdminUserListData = z.infer<typeof adminUserListDataSchema>;
