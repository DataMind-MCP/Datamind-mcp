/**
 * Mapping wizard (REST 1.2.0 createMapping, validateMapping, testMapping,
 * activate). An ADMIN maps physical tables, collections and fields to the
 * DataMind business concepts (customer, subscription, transaction, payment,
 * activity event), with value maps, the time zone, the as-of policy and the
 * history limits (EDS-3). Every saved mapping is a new version; an active
 * mapping is never overwritten. Unmapped values are reported by validation,
 * never guessed.
 */
import { useMemo, useState } from 'react';
import { useDataSourceMutations, useDiscovery } from '../../../api/queries';
import {
  CONCEPT_FIELDS,
  type ConceptName,
  type DataSourceDetail,
  type DiscoveryItem,
  type FieldMapping,
  type MappingDocument,
  type Probe,
  type ValidationReport,
} from '../../../api/schemas/dataSources';
import { Badge } from '../../../components/ui/Badge';
import { Button } from '../../../components/ui/Button';
import { Card } from '../../../components/ui/Card';
import { SelectField, TextField } from '../../../components/ui/Field';
import { useToast } from '../../../components/toast/Toast';
import { table } from '../../../lib/cn';
import { formatTimestamp } from '../../../lib/format';
import { relationLabel } from './DiscoverySection';
import { CAPABILITY_LABEL, sourceErrorMessage } from './sourceText';

type SemanticType = Exclude<FieldMapping, { derive: string }>['type'];

const CONCEPT_LABEL = table<ConceptName, string>({
  customer: 'Customer (required)',
  subscription: 'Subscription',
  transaction: 'Transaction',
  payment: 'Payment',
  activity_event: 'Activity event',
});

/** Default semantic type of each business field. */
const FIELD_TYPE = table<string, SemanticType>({
  company_name: 'text',
  contact_name: 'text',
  contact_email: 'email',
  plan_tier: 'enum',
  industry: 'enum',
  region: 'enum',
  status: 'enum',
  signup_at: 'timestamp',
  seats: 'integer',
  churned_at: 'timestamp',
  last_login_at: 'timestamp',
  usage_score: 'number',
  support_tickets_90d: 'integer',
  churn_risk: 'enum',
  start_at: 'timestamp',
  end_at: 'timestamp',
  monthly_price: 'money',
  term_months: 'integer',
  subscription_type: 'enum',
  amount: 'money',
  occurred_at: 'timestamp',
  subscription_id: 'id',
  paid_at: 'timestamp',
  method: 'text',
  event_type: 'enum',
});

/** Allowed DataMind values for enum fields (the value map targets). */
const ENUM_TARGETS = table<string, string>({
  'customer.plan_tier': 'starter, growth, enterprise',
  'customer.industry': 'fintech, healthcare, retail, manufacturing, logistics, education, saas',
  'customer.region': 'north_america, europe, apac, middle_east',
  'customer.status': 'active, at_risk, churned',
  'customer.churn_risk': 'low, medium, high',
  'subscription.status': 'active, cancelled, expired',
  'subscription.subscription_type': 'monthly, annual, multi_year',
  'transaction.status': 'completed, refunded, failed',
  'payment.status': 'completed, refunded, failed',
  'activity_event.event_type':
    'login, logout, page_view, report_export, dashboard_view, api_call, support_ticket, billing_update, feature_usage',
});

interface FieldDraft {
  readonly path: string;
  readonly valueMap: string;
  readonly cents: boolean;
  /** churn_risk only: derive the band with Rule_V1 instead of mapping a field. */
  readonly derive?: boolean;
}
interface ConceptDraft {
  readonly enabled: boolean;
  readonly relation: string;
  readonly primaryKey: string;
  readonly customerLink: string;
  readonly fields: ReadonlyMap<string, FieldDraft>;
}

const CONCEPTS: readonly ConceptName[] = [
  'customer',
  'subscription',
  'transaction',
  'payment',
  'activity_event',
];
const EMPTY_CONCEPT: ConceptDraft = {
  enabled: false,
  relation: '',
  primaryKey: '',
  customerLink: '',
  fields: new Map(),
};
const FIELDS_OF = table<ConceptName, readonly string[]>(CONCEPT_FIELDS);
type ConceptDrafts = ReadonlyMap<ConceptName, ConceptDraft>;

function parseValueMap(text: string): Record<string, string> | undefined {
  const map: Record<string, string> = {};
  for (const line of text.split('\n')) {
    const at = line.lastIndexOf('=');
    if (at <= 0) continue;
    const from = line.slice(0, at).trim();
    const to = line.slice(at + 1).trim();
    if (from && to) Object.assign(map, { [from]: to });
  }
  return Object.keys(map).length > 0 ? map : undefined;
}

function buildMapping(
  items: readonly DiscoveryItem[],
  concepts: ConceptDrafts,
  asOf: {
    timeZone: string;
    earliest: string;
    latest: string;
    maxRangeDays: string;
    currency: string;
  },
): MappingDocument | null {
  const out: Record<string, unknown> = {};
  const timestampFields: string[] = [];
  for (const concept of CONCEPTS) {
    const draft = concepts.get(concept) ?? EMPTY_CONCEPT;
    if (concept !== 'customer' && !draft.enabled) continue;
    const item = items.find((i) => relationLabel(i) === draft.relation);
    if (!item || !draft.primaryKey) return null;
    const fields: Record<string, FieldMapping> = {};
    for (const [name, f] of draft.fields) {
      if (!f.path && name === 'churn_risk' && f.derive) {
        // The validated derivation: Rule_V1 over last login, support tickets and usage.
        Object.assign(fields, { [name]: { derive: 'rule_v1_churn_risk' } });
        continue;
      }
      if (!f.path) continue;
      const type = FIELD_TYPE.get(name) ?? 'text';
      const valueMap = type === 'enum' ? parseValueMap(f.valueMap) : undefined;
      const mapping: FieldMapping = {
        path: f.path,
        type,
        optional: true,
        ...(type === 'email' || name === 'contact_name' ? { pii: true } : {}),
        ...(valueMap ? { valueMap } : {}),
        ...(type === 'money' ? { scale: f.cents ? 100 : 1 } : {}),
      };
      Object.assign(fields, { [name]: mapping });
      if (type === 'timestamp') timestampFields.push(`${concept}.${name}`);
    }
    if (Object.keys(fields).length === 0) return null;
    Object.assign(out, {
      [concept]: {
        relation: item.relation,
        primaryKey: draft.primaryKey,
        ...(concept !== 'customer' && draft.customerLink
          ? { relationships: { customer: { path: draft.customerLink } } }
          : {}),
        fields,
      },
    });
  }
  if (timestampFields.length === 0) return null;
  return {
    mappingSchema: 1,
    asOf: {
      policy: 'request_time',
      field: null,
      timeZone: asOf.timeZone.trim() || 'UTC',
      timestampFields,
      history: {
        earliest: asOf.earliest.trim() || null,
        latest: asOf.latest.trim() || null,
        maxRangeDays: Math.min(365, Math.max(1, Number(asOf.maxRangeDays) || 365)),
      },
    },
    currency: asOf.currency.trim().toUpperCase() || 'USD',
    concepts: out as MappingDocument['concepts'],
  };
}

function ConceptEditor({
  concept,
  draft,
  items,
  onChange,
}: {
  readonly concept: ConceptName;
  readonly draft: ConceptDraft;
  readonly items: readonly DiscoveryItem[];
  readonly onChange: (next: ConceptDraft) => void;
}) {
  const item = items.find((i) => relationLabel(i) === draft.relation);
  const paths = item?.fields.map((f) => f.path) ?? [];
  const pathOptions = [
    { value: '', label: 'Not mapped' },
    ...paths.map((p) => ({ value: p, label: p })),
  ];
  const required = concept === 'customer';
  const enabled = required || draft.enabled;
  return (
    <fieldset className="flex flex-col gap-3 rounded-lg border border-line p-4">
      <legend className="px-1 text-title-sm text-fg">{CONCEPT_LABEL.get(concept)}</legend>
      {required ? null : (
        <label className="flex items-center gap-2 text-body-md text-fg">
          <input
            type="checkbox"
            checked={draft.enabled}
            onChange={(e) => {
              onChange({ ...draft, enabled: e.target.checked });
            }}
          />
          Map this concept
        </label>
      )}
      {enabled ? (
        <>
          <SelectField
            label="Table or collection"
            value={draft.relation}
            options={[
              { value: '', label: 'Choose…' },
              ...items.map((i) => ({ value: relationLabel(i), label: relationLabel(i) })),
            ]}
            onChange={(e) => {
              const next = items.find((i) => relationLabel(i) === e.target.value);
              onChange({
                ...draft,
                relation: e.target.value,
                primaryKey: next?.fields.find((f) => f.primaryKey)?.path ?? '',
                fields: new Map(),
              });
            }}
          />
          {item ? (
            <>
              <SelectField
                label="Primary key"
                value={draft.primaryKey}
                options={pathOptions}
                onChange={(e) => {
                  onChange({ ...draft, primaryKey: e.target.value });
                }}
              />
              {required ? null : (
                <SelectField
                  label="Customer reference (links to the customer primary key)"
                  value={draft.customerLink}
                  options={pathOptions}
                  onChange={(e) => {
                    onChange({ ...draft, customerLink: e.target.value });
                  }}
                />
              )}
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {(FIELDS_OF.get(concept) ?? []).map((name) => {
                  const f = draft.fields.get(name) ?? { path: '', valueMap: '', cents: false };
                  const type = FIELD_TYPE.get(name) ?? 'text';
                  const set = (patch: Partial<FieldDraft>) => {
                    onChange({
                      ...draft,
                      fields: new Map(draft.fields).set(name, { ...f, ...patch }),
                    });
                  };
                  return (
                    <div key={name} className="flex flex-col gap-2">
                      <SelectField
                        label={`${name} (${type})`}
                        value={f.path}
                        options={pathOptions}
                        onChange={(e) => {
                          set({ path: e.target.value });
                        }}
                      />
                      {f.path && type === 'enum' ? (
                        <label className="flex flex-col gap-1 text-body-sm text-fg">
                          {`Value map: one "source value=DataMind value" per line (${ENUM_TARGETS.get(`${concept}.${name}`) ?? ''})`}
                          <textarea
                            className="min-h-20 rounded-md border border-line bg-surface p-2 font-mono text-mono-code"
                            value={f.valueMap}
                            onChange={(e) => {
                              set({ valueMap: e.target.value });
                            }}
                          />
                        </label>
                      ) : null}
                      {!f.path && name === 'churn_risk' ? (
                        <label className="flex items-center gap-2 text-body-sm text-fg">
                          <input
                            type="checkbox"
                            checked={f.derive === true}
                            onChange={(e) => {
                              set({ derive: e.target.checked });
                            }}
                          />
                          Derive with Rule_V1 (last login, support tickets, usage score)
                        </label>
                      ) : null}
                      {f.path && type === 'money' ? (
                        <label className="flex items-center gap-2 text-body-sm text-fg">
                          <input
                            type="checkbox"
                            checked={f.cents}
                            onChange={(e) => {
                              set({ cents: e.target.checked });
                            }}
                          />
                          Stored in cents (divide by 100)
                        </label>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            </>
          ) : null}
        </>
      ) : null}
    </fieldset>
  );
}

function ReportView({ report }: { readonly report: ValidationReport }) {
  const issue = (i: ValidationReport['blocking'][number]) =>
    `${i.code}${i.concept ? ` · ${i.concept}` : ''}${i.field ? `.${i.field}` : ''}${i.count === null ? '' : ` · ${String(i.count)}`}`;
  return (
    <div className="flex flex-col gap-2 text-body-sm text-fg">
      <p>
        {report.blocking.length === 0
          ? 'No blocking issues.'
          : `Blocking issues (fix them before activation): ${report.blocking.map(issue).join('; ')}`}
      </p>
      {report.warnings.length > 0 ? (
        <p>{`Warnings: ${report.warnings.map(issue).join('; ')}`}</p>
      ) : null}
      <p data-testid="legacy-profile">
        <Badge tone={report.legacyProfile ? 'success' : 'neutral'}>
          {report.legacyProfile ? 'Available' : 'Unavailable'}
        </Badge>{' '}
        {report.legacyProfile
          ? 'Legacy_Profile: the customer and activity tools can answer from this source, with the same result fields as for the internal data.'
          : 'Legacy_Profile: only metric analysis is offered for this source. The warnings name the missing or invalid data the customer and activity tools would need.'}
      </p>
      {report.unverified.length > 0 ? (
        <p>{`Not verified: ${report.unverified.map(issue).join('; ')}`}</p>
      ) : null}
      <ul className="flex flex-col gap-1">
        {report.capabilities.map((c) => (
          <li key={c.id}>
            <Badge tone={c.available ? 'success' : 'neutral'}>
              {c.available ? 'Available' : 'Unavailable'}
            </Badge>{' '}
            {CAPABILITY_LABEL.get(c.id) ?? c.id}
            {c.missing.length > 0 ? ` (missing: ${c.missing.join(', ')})` : ''}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function MappingSection({
  source,
  discoveryId,
}: {
  readonly source: DataSourceDetail;
  readonly discoveryId: string | null;
}) {
  const { createMapping, validateMapping, testMapping, activate } = useDataSourceMutations();
  const toast = useToast();
  const discovery = useDiscovery(source.id, discoveryId);
  const items = useMemo(() => discovery.data?.items ?? [], [discovery.data]);
  const [concepts, setConcepts] = useState<ConceptDrafts>(
    () => new Map(CONCEPTS.map((c) => [c, { ...EMPTY_CONCEPT, enabled: c === 'customer' }])),
  );
  const [asOf, setAsOf] = useState({
    timeZone: 'UTC',
    earliest: '',
    latest: '',
    maxRangeDays: '365',
    currency: 'USD',
  });
  const [report, setReport] = useState<ValidationReport | null>(null);
  const [probes, setProbes] = useState<readonly Probe[] | null>(null);
  const latest = source.mappingVersions.at(-1);
  const mapping = buildMapping(items, concepts, asOf);
  const failed = (title: string) => (error: unknown) => {
    toast.notify({ tone: 'danger', title, message: sourceErrorMessage(error) });
  };

  return (
    <Card
      title="Mapping and activation"
      description="Map the discovered schema to DataMind business concepts. Each save creates a new mapping version; the active one is never changed in place."
    >
      {source.mappingVersions.length > 0 ? (
        <ul className="mb-4 flex flex-col gap-1 text-body-sm text-fg">
          {source.mappingVersions.map((m) => (
            <li key={m.version}>
              {`Mapping v${String(m.version)} (connection v${String(m.connectionVersion)}) · validated ${
                m.validatedAt ? formatTimestamp(m.validatedAt) : 'no'
              } · tested ${m.testedAt ? formatTimestamp(m.testedAt) : 'no'}${
                source.currentMappingVersion === m.version ? ' · active' : ''
              }`}
            </li>
          ))}
        </ul>
      ) : null}
      {discoveryId === null ? (
        <p className="text-body-md text-fg-muted">
          Run a schema discovery above to build a mapping.
        </p>
      ) : (
        <div className="flex flex-col gap-4">
          {CONCEPTS.map((concept) => (
            <ConceptEditor
              key={concept}
              concept={concept}
              draft={concepts.get(concept) ?? EMPTY_CONCEPT}
              items={items}
              onChange={(next) => {
                setConcepts((all) => new Map(all).set(concept, next));
              }}
            />
          ))}
          <fieldset className="grid grid-cols-1 gap-3 rounded-lg border border-line p-4 md:grid-cols-2">
            <legend className="px-1 text-title-sm text-fg">Time and money</legend>
            <TextField
              label="Time zone of the timestamps"
              hint="IANA name such as Europe/London, or UTC."
              value={asOf.timeZone}
              onChange={(e) => {
                setAsOf({ ...asOf, timeZone: e.target.value });
              }}
            />
            <TextField
              label="Currency (ISO code)"
              value={asOf.currency}
              maxLength={3}
              onChange={(e) => {
                setAsOf({ ...asOf, currency: e.target.value });
              }}
            />
            <TextField
              label="Earliest supported date (optional)"
              hint="YYYY-MM-DD. Questions before it are reported as outside the history."
              value={asOf.earliest}
              onChange={(e) => {
                setAsOf({ ...asOf, earliest: e.target.value });
              }}
            />
            <TextField
              label="Latest supported date (optional)"
              hint="YYYY-MM-DD, the last day of the data. Needed for the customer and activity tools (Legacy_Profile)."
              value={asOf.latest}
              onChange={(e) => {
                setAsOf({ ...asOf, latest: e.target.value });
              }}
            />
            <TextField
              label="Longest date range in days (1-365)"
              inputMode="numeric"
              value={asOf.maxRangeDays}
              onChange={(e) => {
                setAsOf({ ...asOf, maxRangeDays: e.target.value });
              }}
            />
            <p className="text-body-sm text-fg-muted md:col-span-2">
              As-of policy: the time each question starts (request time). Data outside the history
              limits is never estimated.
            </p>
          </fieldset>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="primary"
              disabled={mapping === null}
              loading={createMapping.isPending}
              onClick={() => {
                if (!mapping || !discoveryId) return;
                createMapping.mutate(
                  { sourceId: source.id, body: { discoveryId, mapping } },
                  {
                    onSuccess: (saved) => {
                      setReport(null);
                      setProbes(null);
                      toast.notify({
                        tone: 'success',
                        title: 'Mapping saved',
                        message: `Mapping version ${String(saved.version)}. Validate it next.`,
                      });
                    },
                    onError: failed('Mapping not saved'),
                  },
                );
              }}
            >
              Save mapping version
            </Button>
            {mapping === null ? (
              <p className="self-center text-body-sm text-fg-muted">
                Choose the customer table, its primary key and at least one timestamp field.
              </p>
            ) : null}
          </div>
        </div>
      )}
      {latest ? (
        <div className="mt-6 flex flex-col gap-3 border-t border-line pt-4">
          <p className="text-body-md text-fg">{`Latest mapping version: v${String(latest.version)}`}</p>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              loading={validateMapping.isPending}
              onClick={() => {
                validateMapping.mutate(
                  { sourceId: source.id, version: latest.version },
                  { onSuccess: setReport, onError: failed('Validation failed') },
                );
              }}
            >
              Validate
            </Button>
            <Button
              size="sm"
              loading={testMapping.isPending}
              onClick={() => {
                testMapping.mutate(
                  { sourceId: source.id, version: latest.version },
                  {
                    onSuccess: (data) => {
                      setProbes(data.probes);
                    },
                    onError: failed('Test failed'),
                  },
                );
              }}
            >
              Test capabilities
            </Button>
            <Button
              size="sm"
              variant="primary"
              disabled={
                source.currentConnectionVersion === null ||
                source.currentMappingVersion === latest.version
              }
              loading={activate.isPending}
              onClick={() => {
                activate.mutate(
                  {
                    sourceId: source.id,
                    body: {
                      connectionVersion: source.currentConnectionVersion ?? 1,
                      mappingVersion: latest.version,
                    },
                  },
                  {
                    onSuccess: (detail) => {
                      toast.notify({
                        tone: 'success',
                        title: 'Source activated',
                        message: `${detail.name} can now be selected in the AI Workspace by granted roles.`,
                      });
                    },
                    onError: failed('Not activated'),
                  },
                );
              }}
            >
              Activate
            </Button>
          </div>
          {report ? <ReportView report={report} /> : null}
          {probes ? (
            <ul className="flex flex-col gap-1 text-body-sm text-fg">
              {probes.map((p) => (
                <li key={p.capability}>
                  <Badge
                    tone={
                      p.status === 'ok' ? 'success' : p.status === 'failed' ? 'danger' : 'neutral'
                    }
                  >
                    {p.status}
                  </Badge>{' '}
                  {CAPABILITY_LABEL.get(p.capability) ?? p.capability}
                  {p.count === null ? '' : ` · ${String(p.count)} rows`}
                  {p.code ? ` · ${p.code}` : ''}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </Card>
  );
}
