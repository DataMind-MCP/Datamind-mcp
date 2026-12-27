# MCP contract 1.3.0 — draft (not in force)

Status: draft, 2026-12-27. Approved in direction by the Project Owner (EDS-2 / DS-2 and EDS-10). The contract in force is `docs/contracts/mcp-tool-contract.json` 1.2.0 (SHA-256 `bd5881b590aab2f1252e4e6c9f5ae84303e13e74a0ebcfaa1a381eb78e7f88d7`). This draft becomes the contract only through the approved contract commit of task P9-14 (stage 5): Host schemas first, `npm run contract:export`, fake server, Python models, `contract:verify`, pins updated in the same commit (change-control rule 2).

## 1. Unchanged

- Transport (Streamable HTTP at `/mcp`), errors (`INVALID_TOOL_ARGUMENTS`, `FORBIDDEN_ROLE`, `UNKNOWN_TOOL`, `TOOL_FAILED`), strictness, privacy and masking rules.
- The four tools `get_customer_metrics`, `search_activity_logs`, `predict_churn`, `retrieve_domain_context`: names, argument and result schemas, constants and semantic rules, byte-identical to 1.2.0 (a test compares the tool sections with the 1.2.0 freeze hash `4db3a4cc…b589a`).
- The three resource URIs (D4).
- `finalResponse` and SSE frames, except the optional `meta.dataSource` of section 4.

## 2. Token rules (`docs/contracts/README.md` §2)

Added after the required claims:

| Claim | Rule |
|---|---|
| `dms` (optional) | Object with exactly `id` (UUID, lowercase), `cv` (integer ≥ 1, connection version), `mv` (integer ≥ 1, mapping version). Any other key, type or value: 401. Present: the request is bound to that external source; absent: the internal stores. Never on connection-level requests (`initialize`, `ping`, stream, delete). Set only by the Host after authorising the caller for that source. |

Python additionally answers `503` with `{"code": "SOURCE_NOT_LOADED"}` on the internal API and `TOOL_FAILED` with the fixed message "The data source is not loaded" on MCP when it holds no loaded `(id, cv, mv)`; the Host then pushes the source (`/internal/v1/sources/load`) and retries once.

## 3. New tools

Both are read-only (`annotations.readOnlyHint: true`), available to `ADMIN`, `DATA_ANALYST` and `VIEWER`, and work for the internal source (through a built-in internal mapping) and for bound external sources. They return aggregates and source metadata only, never per-customer rows, so they do not widen what a VIEWER can see (the dashboards already show these aggregates to every role).

### 3.1 `describe_data_source`

Arguments: `{}` (strict empty object).

Result (strict):

```json
{
  "source": {
    "kind": "internal | external",
    "label": "1-80 chars",
    "as_of": "ISO-8601 timestamp with offset",
    "as_of_policy": "dataset | request_time | mapped_field",
    "mapping_version": "integer >= 1 | null (internal)"
  },
  "capabilities": [
    { "id": "<Capability>", "available": true, "missing": ["<concept>.<field>", "… at most 20"] }
  ],
  "concepts": [
    { "concept": "customer | subscription | transaction | payment | activity_event", "mapped": true, "missing_optional": ["<field>", "… at most 30"] }
  ],
  "data_quality": [
    { "code": "<DataQualityCode>", "concept": "<concept>", "field": "<field> | null", "count": "integer >= 0 | null", "share": "0..1 | null" }
  ]
}
```

- `Capability` enum: `customer.list`, `customer.segment_compare`, `revenue.by_period`, `transaction.analysis`, `subscription.mrr`, `activity.trend`, `support.trend`, `churn.rule_bands`, `churn.prediction`, `data_quality`. `capabilities` lists every value exactly once.
- `DataQualityCode` enum: `unmapped_values`, `null_values`, `orphan_rows`, `excluded_rows`, `duplicate_keys`, `unverified_check`, `partial_discovery`. At most 50 entries.
- Field names are DataMind concept field names (`plan_tier`, `amount`, `occurred_at`, …), never physical table, column or collection names.
- `churn.prediction` is `available: false` for every external source (D3 amendment).

### 3.2 `analyze_metric`

Arguments (strict):

| Key | Type | Rule |
|---|---|---|
| `metric` | enum | `customer_count`, `active_customers`, `churned_customers`, `revenue`, `transaction_count`, `transaction_amount`, `mrr`, `event_count`, `active_accounts`, `support_tickets` |
| `group_by` | enum, optional | `period`, `plan_tier`, `region`, `industry`, `status`, `event_type` |
| `period` | enum, optional | `day`, `week`, `month`, `quarter`; required when `group_by` is `period`, refused otherwise |
| `date_range` | `{ start_date, end_date }`, optional | ISO dates, `start_date ≤ end_date`, at most 365 days (`MAX_DATE_RANGE_DAYS`) |
| `filters` | object, optional | `plan_tier`, `region`, `industry`, `status`: the whitelisted `CUSTOMER_FILTER_VALUES` (exact match) |
| `limit` | integer, optional | 1-50 groups (default 24) |

Semantic rules: `event_type` grouping only with `event_count`; `event_count`, `active_accounts`, `support_tickets` read Activity Events; `revenue` reads Payments (or completed Transactions when Payment is not mapped); `mrr` reads Subscriptions at the as-of instant; refused combinations return `available: false` (not an error) so the model can explain them.

Metric → capability: `customer_count`, `active_customers`, `churned_customers` → `customer.list` (grouped by an enum: `customer.segment_compare`); `revenue` → `revenue.by_period`; `transaction_count`, `transaction_amount` → `transaction.analysis`; `mrr` → `subscription.mrr`; `event_count`, `active_accounts` → `activity.trend`; `support_tickets` → `support.trend`.

Result (strict):

```json
{
  "metric": "<metric>",
  "unit": "count | currency | events",
  "currency": "ISO 4217 code | null",
  "group_by": "<group_by> | null",
  "period": "<period> | null",
  "date_range": { "start_date": "YYYY-MM-DD", "end_date": "YYYY-MM-DD" },
  "available": true,
  "unavailable_reason": "capability_unavailable | unsupported_grouping | unsupported_filter | null",
  "missing": ["<concept>.<field>", "… at most 20"],
  "rows": [ { "key": "1-64 chars", "value": "number", "count": "integer >= 0" } ],
  "total": { "value": "number", "count": "integer >= 0" },
  "coverage": { "considered": "integer >= 0", "excluded": "integer >= 0", "reasons": [ { "code": "<DataQualityCode>", "count": "integer >= 0" } ] },
  "as_of": "ISO-8601 timestamp with offset",
  "capability": "<Capability> | null"
}
```

- `date_range` is the window actually used (null when the metric has none); `rows` has at most `limit` entries; `total` is null when `available` is false.
- Period keys: `YYYY-MM-DD` (day, and the Monday of a week), `YYYY-MM` (month), `YYYY-Qn` (quarter); enum keys are the DataMind enum values.
- `available: false` implies `rows: []`, `total: null` and a non-null `unavailable_reason`; `missing` names what the mapping lacks.
- Number verification on the Host treats `rows[].value`, `rows[].count`, `total` and `coverage` as tool data, as today.

## 4. Answer metadata

`finalResponse.meta` and the `result` SSE frame gain an optional strict object:

```json
"dataSource": { "kind": "internal | external", "label": "1-80 chars", "mappingVersion": "integer >= 1 | null", "asOf": "ISO-8601 timestamp with offset" }
```

The Host sets it from the run's source snapshot; it never contains an id, a host or a physical name.

## 5. RBAC and Host effects

- `MCP_TOOLS` grows to six; `allowedToolsFor`: ADMIN and DATA_ANALYST all six, VIEWER `get_customer_metrics`, `retrieve_domain_context`, `describe_data_source`, `analyze_metric`.
- For a bound external source Python advertises `describe_data_source`, `analyze_metric`, `retrieve_domain_context` always; `get_customer_metrics` and `search_activity_logs` only for a Legacy_Profile mapping; `predict_churn` never.
- `contract:verify` gains checks for the two tools (schema, RBAC, `available: false` path) and for a malformed `dms` (401).
