/**
 * REST 1.2.0 External Data Sources Extension response schemas (strict) and
 * request body types. Mirrors host/src/domain/rest/dataSources.schemas.ts; no
 * response can carry a password or sealed credential. The password exists only
 * in the bodies of `create` and `connectionVersion`.
 */
import { z } from 'zod';
import { count, isoDate, isoTimestamp, roleSchema, uuid } from './common';

const version = z.number().int().min(1).max(2147483647);
const NAME63 = /^[A-Za-z_][A-Za-z0-9_$-]{0,62}$/;
/*
 * Patterns with nested or alternated quantifiers are written as small
 * functions (no backtracking; the security lint flags such regexes). The Host
 * validates every request body with the exact contract patterns.
 */
const SEGMENT = /^[A-Za-z_][A-Za-z0-9_]*$/;
const isFieldPath = (s: string) => {
  const parts = s.split('.');
  return s.length <= 128 && parts.length <= 8 && parts.every((part) => SEGMENT.test(part));
};
const noControl = (s: string) => {
  for (let i = 0; i < s.length; i += 1) if (s.charCodeAt(i) < 0x20) return false;
  return true;
};
const CONCEPT_NAMES = new Set([
  'customer',
  'subscription',
  'transaction',
  'payment',
  'activity_event',
]);
const isConceptField = (s: string) => {
  const [concept, field, ...rest] = s.split('.');
  return (
    rest.length === 0 &&
    CONCEPT_NAMES.has(concept ?? '') &&
    /^[a-z][a-z0-9_]{0,47}$/.test(field ?? '')
  );
};
const TZ_PART = /^[A-Za-z0-9_+-]+$/;
const isTimeZone = (s: string) => {
  if (s === 'UTC') return true;
  const [area, ...rest] = s.split('/');
  return (
    /^[A-Za-z]+$/.test(area ?? '') &&
    rest.length >= 1 &&
    rest.length <= 2 &&
    rest.every((p) => TZ_PART.test(p))
  );
};
const LOOPBACK = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);
const isLoopbackHost = (h: string) => {
  if (LOOPBACK.has(h)) return true;
  const cut = h.lastIndexOf(':');
  return cut > 0 && /^[0-9]{1,5}$/.test(h.slice(cut + 1)) && LOOPBACK.has(h.slice(0, cut));
};
const HOSTNAME = /^[A-Za-z0-9][A-Za-z0-9.-]*$/;
const V6 = /^\[[0-9A-Fa-f:.]+\]$/;
const isMongoHost = (h: string) => {
  if (h.length > 260 || h.includes('+')) return false;
  const v6 = h.startsWith('[');
  const end = v6 ? h.indexOf(']') + 1 : h.includes(':') ? h.indexOf(':') : h.length;
  const host = h.slice(0, end);
  const port = h.slice(end);
  return (v6 ? V6.test(host) : HOSTNAME.test(host)) && (port === '' || /^:[0-9]{1,5}$/.test(port));
};

export const CAPABILITIES = [
  'customer.list',
  'customer.segment_compare',
  'revenue.by_period',
  'transaction.analysis',
  'subscription.mrr',
  'activity.trend',
  'support.trend',
  'churn.rule_bands',
  'churn.prediction',
  'data_quality',
] as const;
export const SOURCE_ENGINES = ['postgresql', 'supabase', 'mongodb'] as const;
export const SOURCE_STATUSES = ['draft', 'active', 'disabled', 'deleted'] as const;
export const SOURCE_CHECK_STATUSES = [
  'ok',
  'unreachable',
  'timeout',
  'auth_failed',
  'tls_required',
  'tls_failed',
  'permission_denied',
  'not_read_only',
  'egress_refused',
  'capacity',
  'error',
] as const;
export const CONCEPTS = [
  'customer',
  'subscription',
  'transaction',
  'payment',
  'activity_event',
] as const;

export const capabilitySchema = z.enum(CAPABILITIES);
export const sourceEngineSchema = z.enum(SOURCE_ENGINES);
export const sourceStatusSchema = z.enum(SOURCE_STATUSES);
export const sourceCheckStatusSchema = z.enum(SOURCE_CHECK_STATUSES);
export const sourceNameSchema = z.string().min(1).max(80).refine(noControl);
export const sourcePasswordSchema = z.string().min(1).max(1024);

export const healthStateSchema = z.strictObject({
  status: z.enum(['up', 'down', 'unknown', 'not_configured']),
  latencyMs: count.nullable(),
  checkedAt: isoTimestamp.nullable(),
  lastUpAt: isoTimestamp.nullable(),
});

const timeouts = {
  connectTimeoutMs: z.number().int().min(1000).max(60000),
  queryTimeoutMs: z.number().int().min(100).max(120000),
  poolMaxSize: z.number().int().min(1).max(5),
};
const caBundleId = z
  .string()
  .regex(/^[a-z0-9-]{1,40}$/)
  .nullable();
const host = z
  .string()
  .min(1)
  .max(253)
  .regex(/^[A-Za-z0-9][A-Za-z0-9.:-]*$/);

export const postgresSettingsSchema = z
  .strictObject({
    engine: z.literal('postgresql'),
    host,
    port: z.number().int().min(1).max(65535),
    database: z.string().regex(NAME63),
    username: z.string().regex(NAME63),
    tlsMode: z.enum(['verify-full', 'disable']),
    caBundleId,
    ...timeouts,
  })
  .refine((s) => s.tlsMode !== 'disable' || isLoopbackHost(s.host), {
    path: ['tlsMode'],
    error: 'TLS may be disabled only for a loopback host',
  });
export const supabaseSettingsSchema = z.strictObject({
  engine: z.literal('supabase'),
  host,
  port: z.union([z.literal(5432), z.literal(6543)]),
  database: z.string().regex(NAME63),
  username: z.string().regex(/^[A-Za-z_][A-Za-z0-9_$.-]{0,90}$/),
  tlsMode: z.literal('verify-full'),
  caBundleId,
  connectionMode: z.enum(['direct', 'session_pooler', 'transaction_pooler']),
  projectRef: z.string().regex(/^[a-z0-9]{20}$/),
  ...timeouts,
});
export const mongoSettingsSchema = z
  .strictObject({
    engine: z.literal('mongodb'),
    hosts: z
      .array(z.string().max(260).refine(isMongoHost))
      .min(1)
      .max(5)
      .refine((hosts) => new Set(hosts).size === hosts.length, 'hosts must not repeat'),
    database: z.string().regex(NAME63),
    username: z.string().regex(NAME63),
    authSource: z.string().regex(NAME63),
    tls: z.boolean(),
    replicaSet: z
      .string()
      .regex(/^[A-Za-z0-9_.-]{1,64}$/)
      .nullable(),
    ...timeouts,
  })
  .refine((s) => s.tls || s.hosts.every(isLoopbackHost), {
    path: ['tls'],
    error: 'TLS may be disabled only when every host is loopback',
  });
export const connectionSettingsSchema = z.union([
  postgresSettingsSchema,
  supabaseSettingsSchema,
  mongoSettingsSchema,
]);

export const inspectionSchema = z.strictObject({
  status: sourceCheckStatusSchema,
  reachable: z.boolean(),
  readOnly: z.boolean().nullable(),
  violations: z
    .array(
      z
        .string()
        .max(80)
        .refine((s) => /^[a-z_]+$/.test(s.split(':')[0] ?? '') && s.split(':').length <= 2),
    )
    .max(50),
  tls: z.enum(['verify-full', 'tls', 'disable']),
  latencyMs: count.nullable(),
  checkedAt: isoTimestamp,
});

export const relationRefSchema = z.strictObject({
  schema: z.string().regex(NAME63).nullable(),
  name: z
    .string()
    .min(1)
    .max(128)
    .refine((s) => noControl(s) && !s.includes('.') && !s.includes('$')),
});

export const sourceGrantsSchema = z.strictObject({
  roles: z
    .array(roleSchema)
    .max(3)
    .refine((r) => new Set(r).size === r.length, 'unique'),
  userIds: z
    .array(uuid)
    .max(100)
    .refine((u) => new Set(u).size === u.length, 'unique'),
});

const summaryShape = {
  id: uuid,
  name: sourceNameSchema,
  engine: sourceEngineSchema,
  status: sourceStatusSchema,
  currentConnectionVersion: version.nullable(),
  currentMappingVersion: version.nullable(),
  health: healthStateSchema,
  capabilities: z.array(capabilitySchema).max(10),
  legacyProfile: z.boolean(),
  createdAt: isoTimestamp,
  updatedAt: isoTimestamp,
  disabledAt: isoTimestamp.nullable(),
  aiProcessing: z.boolean(),
};
export const dataSourceSummarySchema = z.strictObject(summaryShape);
export const dataSourceDetailSchema = z.strictObject({
  ...summaryShape,
  settings: connectionSettingsSchema,
  inspection: inspectionSchema.nullable(),
  connectionVersions: z
    .array(
      z.strictObject({
        version,
        createdAt: isoTimestamp,
        inspectionStatus: sourceCheckStatusSchema.nullable(),
      }),
    )
    .max(200),
  mappingVersions: z
    .array(
      z.strictObject({
        version,
        connectionVersion: version,
        validatedAt: isoTimestamp.nullable(),
        testedAt: isoTimestamp.nullable(),
        legacyProfile: z.boolean(),
      }),
    )
    .max(200),
  grants: sourceGrantsSchema,
});

export const egressPolicySchema = z.strictObject({
  allowedCidrs: z.array(z.string().regex(/^[0-9A-Fa-f:.]+\/[0-9]{1,3}$/)).max(50),
  loopbackForTests: z.boolean(),
  mongodbHostnames: z.boolean(),
});
export const internalSourceStatusSchema = z.strictObject({
  databases: z
    .array(
      z.strictObject({
        component: z.enum(['hostDatabase', 'businessPostgres', 'mongodb']),
        database: z.enum(['datamind_host', 'datamind_business', 'datamind_activity']),
        health: healthStateSchema,
      }),
    )
    .length(3),
});
export const dataSourceListDataSchema = z.strictObject({
  internal: internalSourceStatusSchema,
  sources: z.array(dataSourceSummarySchema).max(100),
  egress: egressPolicySchema,
});

const fieldPath = z.string().min(1).max(128).refine(isFieldPath);
export const discoveryFieldSchema = z.strictObject({
  path: fieldPath,
  type: z.string().min(1).max(64),
  nullable: z.boolean().nullable(),
  primaryKey: z.boolean(),
  presence: z.number().min(0).max(1).nullable(),
});
export const discoveryItemSchema = z.strictObject({
  relation: relationRefSchema,
  kind: z.enum(['table', 'view', 'materialized_view', 'foreign_table', 'collection']),
  estimatedRows: count.nullable(),
  fields: z.array(discoveryFieldSchema).max(200),
  foreignKeys: z
    .array(
      z.strictObject({
        fields: z.array(fieldPath).min(1).max(8),
        target: relationRefSchema,
        targetFields: z.array(fieldPath).min(1).max(8),
      }),
    )
    .max(50),
  indexes: z
    .array(z.strictObject({ fields: z.array(fieldPath).min(1).max(8), unique: z.boolean() }))
    .max(50),
});
export const discoveryItemsSchema = z.array(discoveryItemSchema).max(200);
const discoverySummaryShape = {
  id: uuid,
  connectionVersion: version,
  partial: z.boolean(),
  relations: count,
  fields: count,
  createdAt: isoTimestamp,
};
export const discoverySummarySchema = z.strictObject(discoverySummaryShape);
export const discoverySnapshotSchema = z.strictObject({
  ...discoverySummaryShape,
  items: discoveryItemsSchema,
});

export const previewDataSchema = z.strictObject({
  columns: z.array(fieldPath).max(200),
  rows: z
    .array(z.record(fieldPath, z.union([z.string().max(200), z.number(), z.boolean(), z.null()])))
    .max(10),
  masked: z.array(fieldPath).max(200),
  hidden: z.array(fieldPath).max(200),
});

const conceptField = z.string().refine(isConceptField);
export const fieldMappingSchema = z.union([
  z.strictObject({
    path: fieldPath,
    type: z.enum([
      'id',
      'text',
      'email',
      'integer',
      'number',
      'money',
      'boolean',
      'date',
      'timestamp',
      'enum',
    ]),
    optional: z.boolean().optional(),
    pii: z.boolean().optional(),
    valueMap: z
      .record(z.string().max(200), z.string().regex(/^[a-z][a-z0-9_]{0,47}$/))
      .refine((m) => Object.keys(m).length <= 500, 'at most 500 values')
      .optional(),
    scale: z.union([z.literal(1), z.literal(10), z.literal(100), z.literal(1000)]).optional(),
    timeZone: z.string().min(1).max(64).refine(isTimeZone).optional(),
  }),
  z.strictObject({
    derive: z.enum([
      'status_rules',
      'rule_v1_churn_risk',
      'tenure_months',
      'last_login_days',
      'support_tickets_90d',
      'usage_score',
    ]),
  }),
]);
export const CONCEPT_FIELDS = {
  customer: [
    'company_name',
    'contact_name',
    'contact_email',
    'plan_tier',
    'industry',
    'region',
    'status',
    'signup_at',
    'seats',
    'churned_at',
    'last_login_at',
    'usage_score',
    'support_tickets_90d',
    'churn_risk',
  ],
  subscription: [
    'start_at',
    'end_at',
    'monthly_price',
    'term_months',
    'status',
    'subscription_type',
  ],
  transaction: ['amount', 'occurred_at', 'status', 'subscription_id'],
  payment: ['amount', 'paid_at', 'status', 'method'],
  activity_event: ['event_type', 'occurred_at'],
} as const;
const conceptSchema = (fields: readonly [string, ...string[]]) =>
  z.strictObject({
    relation: relationRefSchema,
    primaryKey: fieldPath,
    relationships: z
      .strictObject({ customer: z.strictObject({ path: fieldPath }).optional() })
      .optional(),
    // partialRecord: z.record with an enum key requires every key in Zod 4.
    fields: z
      .partialRecord(z.enum(fields), fieldMappingSchema)
      .refine((f) => Object.keys(f).length >= 1, 'at least one field'),
  });
export const mappingDocumentSchema = z.strictObject({
  mappingSchema: z.literal(1),
  asOf: z
    .strictObject({
      policy: z.enum(['request_time', 'mapped_field']),
      field: conceptField.nullable(),
      timeZone: z.string().min(1).max(64).refine(isTimeZone),
      timestampFields: z
        .array(conceptField)
        .min(1)
        .max(20)
        .refine((f) => new Set(f).size === f.length, 'unique'),
      history: z.strictObject({
        earliest: isoDate.nullable(),
        latest: isoDate.nullable(),
        maxRangeDays: z.number().int().min(1).max(365),
      }),
    })
    .refine((a) => (a.policy === 'mapped_field') === (a.field !== null), {
      path: ['field'],
      error: 'mapped_field needs a field; request_time takes none',
    }),
  currency: z.string().regex(/^[A-Z]{3}$/),
  concepts: z.strictObject({
    customer: conceptSchema(CONCEPT_FIELDS.customer),
    subscription: conceptSchema(CONCEPT_FIELDS.subscription).optional(),
    transaction: conceptSchema(CONCEPT_FIELDS.transaction).optional(),
    payment: conceptSchema(CONCEPT_FIELDS.payment).optional(),
    activity_event: conceptSchema(CONCEPT_FIELDS.activity_event).optional(),
  }),
});

export const mappingIssueSchema = z.strictObject({
  code: z.enum([
    'missing_required_field',
    'unknown_relation',
    'unknown_field',
    'type_mismatch',
    'missing_primary_key',
    'duplicate_keys',
    'unmapped_values',
    'invalid_timestamp',
    'missing_time_zone',
    'pii_not_flagged',
    'orphan_rows',
    'null_values',
    'unverified_check',
    'probe_failed',
    'history_boundary',
  ]),
  concept: z.enum(CONCEPTS).nullable(),
  field: z
    .string()
    .regex(/^[a-z][a-z0-9_]{0,47}$/)
    .nullable(),
  count: count.nullable(),
});
export const validationReportSchema = z.strictObject({
  blocking: z.array(mappingIssueSchema).max(200),
  warnings: z.array(mappingIssueSchema).max(200),
  unverified: z.array(mappingIssueSchema).max(200),
  capabilities: z
    .array(
      z.strictObject({
        id: capabilitySchema,
        available: z.boolean(),
        missing: z.array(conceptField).max(20),
      }),
    )
    .max(10),
  legacyProfile: z.boolean(),
});
export const probeSchema = z.strictObject({
  capability: capabilitySchema,
  status: z.enum(['ok', 'failed', 'skipped']),
  count: count.nullable(),
  latencyMs: count.nullable(),
  code: z
    .string()
    .regex(/^[a-z_]{1,48}$/)
    .nullable(),
});
export const probesDataSchema = z.strictObject({ probes: z.array(probeSchema).max(10) });
export const mappingVersionSchema = z.strictObject({
  version,
  connectionVersion: version,
  discoveryId: uuid,
  mapping: mappingDocumentSchema,
  validation: validationReportSchema.nullable(),
  capabilities: z.array(capabilitySchema).max(10),
  legacyProfile: z.boolean(),
  validatedAt: isoTimestamp.nullable(),
  testedAt: isoTimestamp.nullable(),
  createdAt: isoTimestamp,
});

export const sourceIdSchema = z.union([z.literal('internal'), uuid]);
export const selectableSourceSchema = z.strictObject({
  id: sourceIdSchema,
  label: sourceNameSchema,
  kind: z.enum(['internal', 'external']),
  capabilities: z.array(capabilitySchema).max(10),
  aiProcessing: z.boolean(),
});
export const selectableSourcesDataSchema = z.strictObject({
  items: z.array(selectableSourceSchema).max(101),
});
export const dataSourceProvenanceSchema = z.strictObject({
  id: sourceIdSchema,
  label: sourceNameSchema,
  kind: z.enum(['internal', 'external']),
  connectionVersion: version.nullable(),
  mappingVersion: version.nullable(),
  asOf: isoTimestamp.nullable(),
});

// --- request bodies ---------------------------------------------------------
export const dataSourceCreateBodySchema = z.strictObject({
  name: sourceNameSchema,
  settings: connectionSettingsSchema,
  password: sourcePasswordSchema,
});
export const connectionVersionBodySchema = z
  .strictObject({
    settings: connectionSettingsSchema.optional(),
    password: sourcePasswordSchema.optional(),
  })
  .refine(
    (b) => b.settings !== undefined || b.password !== undefined,
    'settings or password is required',
  );
export const aiProcessingBodySchema = z.strictObject({ allow: z.boolean() });
export const previewBodySchema = z.strictObject({
  discoveryId: uuid,
  relation: relationRefSchema,
  limit: z.number().int().min(1).max(10),
});
export const createMappingBodySchema = z.strictObject({
  discoveryId: uuid,
  mapping: mappingDocumentSchema,
});
export const activateBodySchema = z.strictObject({
  connectionVersion: version,
  mappingVersion: version,
});

export type ConnectionSettings = z.infer<typeof connectionSettingsSchema>;
export type Inspection = z.infer<typeof inspectionSchema>;
export type HealthState = z.infer<typeof healthStateSchema>;
export type SourceGrants = z.infer<typeof sourceGrantsSchema>;
export type DataSourceSummary = z.infer<typeof dataSourceSummarySchema>;
export type DataSourceDetail = z.infer<typeof dataSourceDetailSchema>;
export type DataSourceListData = z.infer<typeof dataSourceListDataSchema>;
export type EgressPolicy = z.infer<typeof egressPolicySchema>;
export type DiscoveryItem = z.infer<typeof discoveryItemSchema>;
export type DiscoverySummary = z.infer<typeof discoverySummarySchema>;
export type DiscoverySnapshot = z.infer<typeof discoverySnapshotSchema>;
export type PreviewData = z.infer<typeof previewDataSchema>;
export type MappingDocument = z.infer<typeof mappingDocumentSchema>;
export type ValidationReport = z.infer<typeof validationReportSchema>;
export type Probe = z.infer<typeof probeSchema>;
export type MappingVersion = z.infer<typeof mappingVersionSchema>;
export type SelectableSource = z.infer<typeof selectableSourceSchema>;
export type DataSourceProvenance = z.infer<typeof dataSourceProvenanceSchema>;
export type Capability = z.infer<typeof capabilitySchema>;
export type SourceEngine = z.infer<typeof sourceEngineSchema>;
export type SourceStatus = z.infer<typeof sourceStatusSchema>;
export type SourceCheckStatus = z.infer<typeof sourceCheckStatusSchema>;

export type DataSourceCreateBody = z.infer<typeof dataSourceCreateBodySchema>;
export type ConnectionVersionBody = z.infer<typeof connectionVersionBodySchema>;
export type PreviewBody = z.infer<typeof previewBodySchema>;
export type CreateMappingBody = z.infer<typeof createMappingBodySchema>;
export type ActivateBody = z.infer<typeof activateBodySchema>;
export type FieldMapping = z.infer<typeof fieldMappingSchema>;
export type ConceptName = (typeof CONCEPTS)[number];
export type MappingIssue = z.infer<typeof mappingIssueSchema>;
export type ProbesData = z.infer<typeof probesDataSchema>;
export type SelectableSourcesData = z.infer<typeof selectableSourcesDataSchema>;
export type DataSourceListDataT = DataSourceListData;
