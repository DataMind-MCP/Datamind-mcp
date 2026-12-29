/**
 * The Host's Zod mirrors parse every example of docs/contracts/rest-api-contract.json
 * (REST contract 1.0.0), and refuse unknown keys. Endpoints are added here as
 * they are implemented (P6-05 to P6-07).
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { ZodType } from 'zod';
import * as rest from '../src/domain/rest/restContract.schemas.js';

interface Example {
  readonly name: string;
  readonly role: string;
  readonly data?: unknown;
}
interface Endpoint {
  readonly examples: readonly Example[];
}

const CONTRACT = JSON.parse(
  readFileSync(path.resolve(__dirname, '..', '..', 'docs', 'contracts', 'rest-api-contract.json'), 'utf8'),
) as { readonly version: string; readonly endpoints: Record<string, Endpoint> };

/** Endpoint id -> the Host schema of its `data`. */
const DATA_SCHEMAS: Record<string, ZodType> = {
  'analytics.sessions.list': rest.sessionListDataSchema,
  'analytics.sessions.detail': rest.sessionDetailDataSchema,
  'analytics.sessions.trace': rest.sessionTraceDataSchema,
  'admin.users.list': rest.adminUserListDataSchema,
  'admin.users.create': rest.adminUserDataSchema,
  'admin.users.setRole': rest.adminUserDataSchema,
  'admin.users.deactivate': rest.adminUserDataSchema,
  'admin.users.reactivate': rest.adminUserDataSchema,
  'analytics.overview': rest.overviewDataSchema,
  'customers.list': rest.customerListDataSchema,
  'customers.detail': rest.customerDetailDataSchema,
  'customers.activity': rest.customerActivityDataSchema,
  'churn.predict': rest.churnPredictDataSchema,
  'churn.overview': rest.churnOverviewDataSchema,
  'churn.modelMetrics': rest.modelMetricsDataSchema,
  'system.status': rest.systemStatusDataSchema,
};

describe('REST contract mirrors', () => {
  it('track contract version 1.0.0', () => {
    expect(CONTRACT.version).toBe('1.0.0');
  });

  const cases = Object.entries(DATA_SCHEMAS).flatMap(([id, schema]) =>
    (CONTRACT.endpoints[id]?.examples ?? []).filter((e) => e.data !== undefined).map((e) => [id, e.name, schema, e.data] as const),
  );

  it('cover at least one example per mirrored endpoint', () => {
    for (const id of Object.keys(DATA_SCHEMAS)) {
      expect(cases.some(([name]) => name === id)).toBe(true);
    }
  });

  it.each(cases)('%s example "%s" parses', (_id, _name, schema, data) => {
    const parsed = schema.safeParse(data);
    expect(parsed.success ? [] : parsed.error.issues).toEqual([]);
  });

  it.each(cases)('%s example "%s" with an extra key is refused', (_id, _name, schema, data) => {
    expect(schema.safeParse({ ...(data as object), extra: 1 }).success).toBe(false);
  });
});
