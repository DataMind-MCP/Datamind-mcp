/** P6-05 request schemas (REST contract 1.0.0). Strict: unknown keys are 400. */
import { z } from 'zod';
import {
  activityEventTypeSchema,
  churnRiskSchema,
  customerIdSchema,
  customerStatusSchema,
  entityIdSchema,
  industrySchema,
  isoTimestamp,
  planTierSchema,
  regionSchema,
} from '../../../domain/rest/restContract.schemas.js';
import { queryInt, safeText } from '../validateRequest.js';

export const SORT_KEYS = [
  'customerId',
  'companyName',
  'monthlySpend',
  'totalSpending',
  'lastLoginDays',
  'churnProbability',
  'signupDate',
] as const;

const customerParams = z.strictObject({ customerId: customerIdSchema });

export const overviewSchemas = {
  query: z.strictObject({ months: queryInt(1, 24).optional(), activityDays: queryInt(7, 90).optional() }),
};

export const customerListSchemas = {
  query: z.strictObject({
    search: safeText(100).optional(),
    planTier: planTierSchema.optional(),
    industry: industrySchema.optional(),
    region: regionSchema.optional(),
    status: customerStatusSchema.optional(),
    churnRisk: churnRiskSchema.optional(),
    sort: z.enum(SORT_KEYS).optional(),
    order: z.enum(['asc', 'desc']).optional(),
    page: queryInt(1, 1_000_000).optional(),
    pageSize: queryInt(1, 100).optional(),
  }),
};

export const customerDetailSchemas = { params: customerParams, query: z.strictObject({}) };

/** `eventTypes` is comma-separated: 1-9 distinct contract event types. */
const eventTypes = z
  .string()
  .transform((value) => value.split(','))
  .pipe(
    z
      .array(activityEventTypeSchema)
      .min(1)
      .max(9)
      .refine((list) => new Set(list).size === list.length, 'Event types must be unique'),
  );

export const customerActivitySchemas = {
  params: customerParams,
  query: z.strictObject({
    eventTypes: eventTypes.optional(),
    from: isoTimestamp.optional(),
    to: isoTimestamp.optional(),
    limit: queryInt(1, 100).optional(),
    cursor: z.string().min(1).max(200).regex(/^[A-Za-z0-9_-]+$/, 'Invalid cursor').optional(),
  }),
};

export const churnPredictSchemas = {
  query: z.strictObject({}),
  body: z.strictObject({
    customerIds: z
      .array(entityIdSchema)
      .min(1)
      .max(50)
      .refine((list) => new Set(list).size === list.length, 'Customer ids must be unique'),
  }),
};

export const churnOverviewSchemas = { query: z.strictObject({ top: queryInt(1, 50).optional() }) };

export const emptySchemas = { query: z.strictObject({}) };
