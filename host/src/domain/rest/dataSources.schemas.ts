/**
 * Zod mirrors of the External Data Sources Extension `$defs` of
 * docs/contracts/rest-api-contract.json (REST 1.2.0). Strict objects
 * everywhere. `SourcePassword` appears in request bodies only; no response
 * schema here can carry a password, ciphertext, nonce, tag or key version
 * (the internal `SealedSecret` travels between Python and the Host only).
 */
import { z } from 'zod';
import { dataSourceProvenanceSchema, isoDate, isoTimestamp, uuid } from './restContract.schemas.js';

const count = z.number().int().min(0);
const version = z.number().int().min(1).max(2147483647);
const NAME63 = /^[A-Za-z_][A-Za-z0-9_$-]{0,62}$/;
const FIELD_PATH = /^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*){0,7}$/;
const CONCEPT_FIELD = /^(customer|subscription|transaction|payment|activity_event)\.[a-z][a-z0-9_]{0,47}$/;
const TIME_ZONE = /^(UTC|[A-Za-z]+(\/[A-Za-z0-9_+-]+){1,2})$/;
const LOOPBACK_HOST = /^(localhost|127\.0\.0\.1|\[?::1\]?)(:[0-9]{1,5})?$/;
const MONGO_HOST = /^(?![^:]*\+srv)([A-Za-z0-9][A-Za-z0-9.-]*|\[[0-9A-Fa-f:.]+\])(:[0-9]{1,5})?$/;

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
export const CONCEPTS = ['customer', 'subscription', 'transaction', 'payment', 'activity_event'] as const;

export const capabilitySchema = z.enum(CAPABILITIES);
export const sourceEngineSchema = z.enum(SOURCE_ENGINES);
export const sourceStatusSchema = z.enum(SOURCE_STATUSES);
export const sourceCheckStatusSchema = z.enum(SOURCE_CHECK_STATUSES);
export const sourceNameSchema = z.string().min(1).max(80).regex(/^[^\u0000-\u001f]+$/);
export const sourcePasswordSchema = z.string().min(1).max(1024);
const roleSchema = z.enum(['ADMIN', 'DATA_ANALYST', 'VIEWER']);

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
const caBundleId = z.string().regex(/^[a-z0-9-]{1,40}$/).nullable();
const host = z.string().min(1).max(253).regex(/^[A-Za-z0-9][A-Za-z0-9.:-]*$/);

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
  .refine((s) => s.tlsMode !== 'disable' || LOOPBACK_HOST.test(s.host), {
    path: ['tlsMode'],
    message: 'TLS may be disabled only for a loopback host',
  });
/**
 * Supabase presets (P9-20, mirrors Python `supabase_profile_problem`): direct
 * and dedicated-pooler connections use db.<ref>.supabase.co and the plain role;
 * the shared pooler uses aws-<index>-<region>.pooler.supabase.com and
 * "<role>.<ref>"; built-in Supabase roles are refused.
 */
export const SUPABASE_RESERVED_ROLES = [
  'postgres',
  'service_role',
  'authenticated',
  'anon',
  'supabase_admin',
  'supabase_auth_admin',
  'supabase_storage_admin',
  'authenticator',
  'dashboard_user',
  'pgbouncer',
] as const;
const SUPABASE_POOLER_HOST = /^aws-[0-9]{1,2}-[a-z0-9-]{3,30}\.pooler\.supabase\.com$/;

export function supabaseProfileProblem(mode: string, host: string, username: string, projectRef: string): string | undefined {
  const directHost = `db.${projectRef}.supabase.co`;
  const shared = SUPABASE_POOLER_HOST.test(host.toLowerCase());
  const suffix = `.${projectRef}`;
  let role: string;
  if (mode === 'direct' || (mode === 'transaction_pooler' && !shared)) {
    if (host.toLowerCase() !== directHost) return `use the host ${directHost} for this connection mode`;
    if (username.endsWith(suffix)) return 'direct and dedicated-pooler connections use the plain role name';
    role = username;
  } else {
    if (!shared) return 'use the shared pooler host aws-<index>-<region>.pooler.supabase.com';
    if (!username.endsWith(suffix) || username.length === suffix.length) {
      return `shared pooler connections use the username <role>${suffix}`;
    }
    role = username.slice(0, -suffix.length);
  }
  if ((SUPABASE_RESERVED_ROLES as readonly string[]).includes(role.toLowerCase())) {
    return 'use a dedicated read-only role, not a built-in Supabase role';
  }
  return undefined;
}

export const supabaseSettingsSchema = z
  .strictObject({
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
  })
  .superRefine((s, ctx) => {
    if ((s.connectionMode === 'transaction_pooler') !== (s.port === 6543)) {
      ctx.addIssue({ code: 'custom', path: ['port'], message: 'the transaction pooler uses port 6543, the other modes 5432' });
    }
    const problem = supabaseProfileProblem(s.connectionMode, s.host, s.username, s.projectRef);
    if (problem) ctx.addIssue({ code: 'custom', path: ['host'], message: problem });
  });
export const mongoSettingsSchema = z
  .strictObject({
    engine: z.literal('mongodb'),
    hosts: z
      .array(z.string().max(260).regex(MONGO_HOST))
      .min(1)
      .max(5)
      .refine((hosts) => new Set(hosts).size === hosts.length, 'hosts must not repeat'),
    database: z.string().regex(NAME63),
    username: z.string().regex(NAME63),
    authSource: z.string().regex(NAME63),
    tls: z.boolean(),
    replicaSet: z.string().regex(/^[A-Za-z0-9_.-]{1,64}$/).nullable(),
    ...timeouts,
  })
  .refine((s) => s.tls || s.hosts.every((h) => LOOPBACK_HOST.test(h)), {
    path: ['tls'],
    message: 'TLS may be disabled only when every host is loopback',
  });
export const connectionSettingsSchema = z.union([postgresSettingsSchema, supabaseSettingsSchema, mongoSettingsSchema]);

export const inspectionSchema = z.strictObject({
  status: sourceCheckStatusSchema,
  reachable: z.boolean(),
  readOnly: z.boolean().nullable(),
  violations: z.array(z.string().regex(/^[a-z_]+(:[A-Za-z_]+)?$/)).max(50),
  tls: z.enum(['verify-full', 'tls', 'disable']),
  latencyMs: count.nullable(),
  checkedAt: isoTimestamp,
});

export const relationRefSchema = z.strictObject({
  schema: z.string().regex(NAME63).nullable(),
  name: z.string().min(1).max(128).regex(/^[^\u0000-\u001f.$]+$/),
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
    .array(z.strictObject({ version, createdAt: isoTimestamp, inspectionStatus: sourceCheckStatusSchema.nullable() }))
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

const fieldPath = z.string().min(1).max(128).regex(FIELD_PATH);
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
  indexes: z.array(z.strictObject({ fields: z.array(fieldPath).min(1).max(8), unique: z.boolean() })).max(50),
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
export const discoverySnapshotSchema = z.strictObject({ ...discoverySummaryShape, items: discoveryItemsSchema });

export const previewDataSchema = z.strictObject({
  columns: z.array(fieldPath).max(200),
  rows: z.array(z.record(fieldPath, z.union([z.string().max(200), z.number(), z.boolean(), z.null()]))).max(10),
  masked: z.array(fieldPath).max(200),
  hidden: z.array(fieldPath).max(200),
});

const conceptField = z.string().regex(CONCEPT_FIELD);
export const fieldMappingSchema = z.union([
  z.strictObject({
    path: fieldPath,
    type: z.enum(['id', 'text', 'email', 'integer', 'number', 'money', 'boolean', 'date', 'timestamp', 'enum']),
    optional: z.boolean().optional(),
    pii: z.boolean().optional(),
    valueMap: z
      .record(z.string().max(200), z.string().regex(/^[a-z][a-z0-9_]{0,47}$/))
      .refine((m) => Object.keys(m).length <= 500, 'at most 500 values')
      .optional(),
    scale: z.union([z.literal(1), z.literal(10), z.literal(100), z.literal(1000)]).optional(),
    timeZone: z.string().min(1).max(64).regex(TIME_ZONE).optional(),
  }),
  z.strictObject({
    derive: z.enum(['status_rules', 'rule_v1_churn_risk', 'tenure_months', 'last_login_days', 'support_tickets_90d', 'usage_score']),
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
  subscription: ['start_at', 'end_at', 'monthly_price', 'term_months', 'status', 'subscription_type'],
  transaction: ['amount', 'occurred_at', 'status', 'subscription_id'],
  payment: ['amount', 'paid_at', 'status', 'method'],
  activity_event: ['event_type', 'occurred_at'],
} as const;
const conceptSchema = (fields: readonly [string, ...string[]]) =>
  z.strictObject({
    relation: relationRefSchema,
    primaryKey: fieldPath,
    relationships: z.strictObject({ customer: z.strictObject({ path: fieldPath }).optional() }).optional(),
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
      timeZone: z.string().min(1).max(64).regex(TIME_ZONE),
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
      message: 'mapped_field needs a field; request_time takes none',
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
  field: z.string().regex(/^[a-z][a-z0-9_]{0,47}$/).nullable(),
  count: count.nullable(),
});
export const validationReportSchema = z.strictObject({
  blocking: z.array(mappingIssueSchema).max(200),
  warnings: z.array(mappingIssueSchema).max(200),
  unverified: z.array(mappingIssueSchema).max(200),
  capabilities: z
    .array(z.strictObject({ id: capabilitySchema, available: z.boolean(), missing: z.array(conceptField).max(20) }))
    .max(10),
  legacyProfile: z.boolean(),
});
export const probeSchema = z.strictObject({
  capability: capabilitySchema,
  status: z.enum(['ok', 'failed', 'skipped']),
  count: count.nullable(),
  latencyMs: count.nullable(),
  code: z.string().regex(/^[a-z_]{1,48}$/).nullable(),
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
export const selectableSourcesDataSchema = z.strictObject({ items: z.array(selectableSourceSchema).max(101) });
/** Defined beside SessionSummary (restContract.schemas.ts), which carries it. */
export { dataSourceProvenanceSchema };

// --- request bodies ---------------------------------------------------------
export const dataSourceCreateBodySchema = z.strictObject({
  name: sourceNameSchema,
  settings: connectionSettingsSchema,
  password: sourcePasswordSchema,
});
export const connectionVersionBodySchema = z
  .strictObject({ settings: connectionSettingsSchema.optional(), password: sourcePasswordSchema.optional() })
  .refine((b) => b.settings !== undefined || b.password !== undefined, 'settings or password is required');
export const aiProcessingBodySchema = z.strictObject({ allow: z.boolean() });
export const previewBodySchema = z.strictObject({
  discoveryId: uuid,
  relation: relationRefSchema,
  limit: z.number().int().min(1).max(10),
});
export const createMappingBodySchema = z.strictObject({ discoveryId: uuid, mapping: mappingDocumentSchema });
export const activateBodySchema = z.strictObject({ connectionVersion: version, mappingVersion: version });

// --- internal (Python) -------------------------------------------------------
export const sealedSecretSchema = z.strictObject({
  ciphertext: z.string().min(4).max(8192).regex(/^[A-Za-z0-9+/]+={0,2}$/),
  nonce: z.string().regex(/^[A-Za-z0-9+/]{16}$/),
  tag: z.string().regex(/^[A-Za-z0-9+/]{22}==$/),
  keyVersion: z.string().regex(/^[A-Za-z0-9_-]{1,32}$/),
});
export const sealResponseSchema = z.strictObject({ inspection: inspectionSchema, sealed: sealedSecretSchema.nullable() });
export const internalHealthSchema = z.strictObject({
  items: z.array(z.strictObject({ sourceId: uuid, health: healthStateSchema })),
  egress: egressPolicySchema,
});
export const resealResponseSchema = z.strictObject({
  items: z.array(z.strictObject({ sourceId: uuid, connectionVersion: version, sealed: sealedSecretSchema })),
  unknownKeyVersions: z.array(z.strictObject({ sourceId: uuid, connectionVersion: version })),
});
export const discoverResponseSchema = z.strictObject({ partial: z.boolean(), items: discoveryItemsSchema });
export const loadResponseSchema = z.strictObject({
  loaded: z.literal(true),
  capabilities: z.array(capabilitySchema),
  legacyProfile: z.boolean(),
});

export type ConnectionSettings = z.infer<typeof connectionSettingsSchema>;
export type Inspection = z.infer<typeof inspectionSchema>;
export type HealthState = z.infer<typeof healthStateSchema>;
export type SourceGrants = z.infer<typeof sourceGrantsSchema>;
export type DataSourceSummary = z.infer<typeof dataSourceSummarySchema>;
export type DataSourceDetail = z.infer<typeof dataSourceDetailSchema>;
export type DataSourceListData = z.infer<typeof dataSourceListDataSchema>;
export type EgressPolicy = z.infer<typeof egressPolicySchema>;
export type SealedSecret = z.infer<typeof sealedSecretSchema>;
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
