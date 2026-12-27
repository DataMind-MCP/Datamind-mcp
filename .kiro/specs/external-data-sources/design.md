# Design: External data sources with schema discovery and mapping

Status: approved by the Project Owner, 2026-12-27 (Stage 0 final; see the approval status below). Nothing here is implemented except the read-only connector library `server/app/datasources/` (`236ad96`) and the internal monitoring screen (`56a7a14`). No contract in force, migration or credential has been changed for this design; `CONTRACT_DECISIONS.md` carries the approved amendments as dated blocks that take effect with the implementing tasks.

## 1. Overview

```mermaid
flowchart LR
  B[Browser] -->|same origin, Bearer| H[Host API]
  H -->|Prisma| HD[(datamind_host: sources, versions, mappings, grants, audit, sessions)]
  H -->|service token + signed dms claim| P[Python MCP server]
  P -->|ContextVar binding per request| R[Source resolver]
  R --> I[(Internal stores: datamind_business, datamind_activity)]
  R --> SP[SourcePools per source and version]
  SP --> E1[(External PostgreSQL / Supabase)]
  SP --> E2[(External MongoDB)]
  P -->|tool results| H
  H -->|LLM sees tools, masked results, capabilities| L[Active AI provider]
```

Principles:
- Python is the only component that connects to business data, internal or external.
- The Host owns source metadata, versions, mappings, grants, sessions and audit. It stores credentials only as ciphertext it cannot decrypt.
- Every Host-to-Python request names its source in a signed claim; no claim means the internal source.
- The LLM sees tool descriptors, the capability vocabulary and masked results. It never sees names of physical tables, query text, hosts or credentials, and it cannot choose a source.
- Queries are built by Python from a validated mapping (semantic query layer). No LLM-written SQL.

## 2. Decisions requested from the Project Owner

These supersede DS-1 to DS-8 of `docs/architecture/EXTERNAL_CONNECTOR_DECISIONS.md` where they differ; the recommendations there are kept unless stated.

**Approval status (2026-12-27, Stage 0 final):** all of EDS-1 to EDS-12 approved; EDS-9 with conditions (test-only loopback flag refused in production, operator-managed CIDR allowlist, validation of every DNS result and of the connected peer address, `verify-full` for remote PostgreSQL, MongoDB fails closed: DNS names only with the operator's OS-level egress attestation `DATA_SOURCE_MONGODB_EGRESS_ENFORCED`, otherwise one IP-literal host with `directConnection`). EDS-3 adds the mapping's time zone, timestamp fields and history boundaries (`outside_history`); EDS-4 adds provenance (source id, name, mapping version, as-of) outside tool results; EDS-11 adds the ten-record masked preview rule. The table below keeps the original wording; where it differs, `docs/architecture/EXTERNAL_DATA_SOURCES_DECISIONS.md` (final decisions, exact D1-D10 amendments, migration DDL with append-only triggers and rollback, role permissions, contract freeze review, stage sequence) wins. Contract drafts: `docs/contracts/drafts/*.delta.schema.json` (authoritative) and `*.draft.md`.

| Id | Decision | Recommendation | Changes |
|---|---|---|---|
| EDS-1 | External business sources may exist; the Host may relay a source credential once; Python connects with per-source read-only logins | Approve | D9 rules 1, 2 and a new rule 6 (section 3) |
| EDS-2 | Source routing through an optional signed `dms` claim in the service token | Approve (only safe option; tool schemas unchanged) | D1 token rules, `docs/contracts/README.md` §2; MCP contract version bump (section 4) |
| EDS-3 | Time-relative fields for external sources use the mapping's as-of policy (default: request time) | Approve | D7 (section 3) |
| EDS-4 | External data is real data, labelled "External source"; D8 applies to the internal dataset only | Approve | D8 scope note |
| EDS-5 | `predict_churn` is not advertised for external sources in the first release | Approve | D3 note |
| EDS-6 | REST contract 1.2.0: source registry, discovery, mapping, grants, selection, status timestamps | Approve | D10, REST contract |
| EDS-7 | Host migration of section 13 | Approve after review | D9 Host table list |
| EDS-8 | Credential encryption: Python-sealed ciphertext stored in `datamind_host`; key `DATA_SOURCE_MASTER_KEYS` in `server/.env` only; `cryptography` dependency | Approve | New dependency, new variable |
| EDS-9 | Egress: public addresses; private ranges only through an ADMIN CIDR allowlist; loopback in development only; metadata and link-local always refused; no `mongodb+srv` | Approve | New variables |
| EDS-10 | First release answers through the four existing tools for Legacy_Profile mappings only; partial mappings need the MCP 1.3.0 semantic tools of section 10.3 | Decide: (a) Legacy_Profile only, (b) also approve 1.3.0 tools | (b) changes the MCP contract |
| EDS-11 | Dashboards (D10 screens) stay on the internal source in the first release; external sources are reached through the AI Workspace and the Data Sources screen | Approve | none |
| EDS-12 | Points and placement: add the stages of section 19 as a new phase in `TASK_BREAKDOWN.md` | Decide (adds about 90 points to the 306 total) | Progress records |

## 3. D1-D10 amendments (exact wording)

Only the decisions below change. D2 (approval process), D4 (resource list), D5, D6 keep their text; notes are added where their meaning for external sources needs saying.

### D1 identity row (`CONTRACT_DECISIONS.md` section 3, table "Technical implications")

Old: "Service token | `Authorization: Bearer <JWT>` on every HTTP request. HS256 only. Key is `INTERNAL_SERVICE_SECRET` (at least 32 characters). Issuer `datamind-host`, audience `datamind-mcp`. Required claims `sub`, `role`, `iat`, `exp`, `jti`. `exp - iat` is at most 60 seconds. 5-second leeway. A failure returns HTTP 401 before any MCP handling."

New: the same text, followed by: "Optional claim `dms` (object, token rules 1.3): `id` is the UUID of an active Host data source, `cv` its connection version and `mv` its mapping version (positive integers). Present: the request reads that source; absent: the internal stores. A malformed `dms` is 401. The claim is set only by the Host after authorising the caller for the source; it is never derived from tool arguments, request bodies or model output."

### D3 last bullet (section 5)

Old: "The tool is **not advertised** until a trained model artifact and its metadata exist. No placeholder or fixed-formula predictions are ever served in live mode."

New: the same text, followed by: "For a request bound to an external source the tool is not advertised, unless a model trained and validated on that source with the same feature schema is loaded for it and the Project Owner has approved that model. The internal model never scores external data."

### D5 (note added, text unchanged)

Note: "`dms` (D1) selects a data source; it is not a data filter on `sub`, so this decision is unchanged. For an external source, `user_id` and `customer_id` carry the source's mapped customer primary key, which must match `^[A-Za-z0-9_-]{1,64}$`."

### D7 opening paragraph (section 9)

Old: "Every time-relative field is computed against `dataset_metadata.as_of_date`, never wall-clock time, so results are reproducible."

New: "For the internal stores, every time-relative field is computed against `dataset_metadata.as_of_date`, never wall-clock time, so results are reproducible. For an external source, the anchor is the as-of policy of its mapping version: the request time (default) or a mapped as-of field; every answer states the anchor used."

### D8 (scope note added at the start of section 10)

Note: "This decision describes the internal dataset. External sources (D9 rule 6) hold the organisation's own data, are labelled 'External source' and are never called synthetic."

### D9 rules (section 11)

Old rule 1: "The Host never receives business-database credentials. Python never receives the Host database credentials. The LLM receives none."

New rule 1: "The Host never receives the credentials of the internal business stores (`datamind_business`, `datamind_activity`). For an ADMIN-registered external source, the Host may receive the source credential once, in memory, in the registration or rotation request, and forwards it to Python without logging or storing it; the Host stores only Python-sealed ciphertext it cannot decrypt. Python never receives the Host database credentials. The LLM receives no credential, connection setting or source identifier."

Old rule 2: "The running Python server uses only `datamind_analytics_ro` and `activity_reader`. Loader and scoring credentials are used by command-line scripts only."

New rule 2: "For the internal stores, the running Python server uses only `datamind_analytics_ro` and `activity_reader`; loader and scoring credentials are used by command-line scripts only. For each active external source it uses only a login that passed the read-only inspection; every runtime session is read-only with a statement timeout."

New rule 6: "External sources are reached only by Python, through `server/app/datasources/`, with TLS for non-loopback hosts, the egress policy of EDS-9, a validated mapping version and the semantic query layer. No component executes SQL or MongoDB queries written by an LLM."

Host database row: add `data_sources`, `data_source_connection_versions`, `data_source_mapping_versions`, `data_source_discoveries`, `data_source_grants`; `admin_audit_events` gains target type `data_source`; `query_sessions` gains the source columns.

### D10 (section 12, first list)

Old bullet: "The Host never queries business databases. MCP v1.1.0 and the LLM's tool list do not change."

New bullet: "The Host never queries business databases, internal or external. The MCP contract version is the one recorded in D2; the dashboards of section 12.2 read the internal stores. External sources are reached by the AI Workspace through MCP and by the ADMIN source endpoints through `/internal/v1/sources/*`."

## 4. Contract changes

| Contract | Change | Breaking for current callers? |
|---|---|---|
| MCP token rules (`docs/contracts/README.md` §2) | Optional `dms` claim (section 11.2) | No: both verifiers ignore unknown claims today; still a frozen-artefact change, so the contract version moves to 1.3.0 (or 1.2.1 if only the README changes) |
| MCP `mcp-tool-contract.json` | None under EDS-10(a). Under EDS-10(b): two new tools (section 10.3) | No for existing tools |
| MCP resources (D4) | Unchanged URIs; for a bound request the schema resources describe the mapped concepts and the model resource reports `not_trained` | Content only |
| REST contract 1.2.0 | Endpoints of section 14; `analytics.query` body optional `dataSourceId`; `system.status` `checkedAt`, `lastUpAt`, `not_configured`; session detail `dataSource`; answer source label | Additive |
| Internal REST | `/internal/v1/sources/*` (section 14.2) | Additive |
| `finalResponse.meta` | Optional `dataSource` `{ kind: 'internal'\|'external', label, mappingVersion, asOf }` | Additive, but `meta` is strict: needs the MCP version bump |

## 5. Connector compatibility matrix

| Capability | PostgreSQL | Supabase PostgreSQL | MongoDB |
|---|---|---|---|
| Versions | 13+ (catalog functions used by the inspector) | Supabase-managed PostgreSQL | 5.0+ (`connectionStatus` privileges, `$dateTrunc` from 5.0) |
| Connection | structured host, port, database, user | presets: direct (`db.<ref>.supabase.co:5432`), session pooler (port 5432) and transaction pooler (port 6543) on `*.pooler.supabase.com`, pooler user `<role>.<project-ref>`; values to be checked against current Supabase documentation | structured host list, replica set, auth source; no `+srv` |
| TLS | `verify-full` default, CA bundle setting | required, Supabase CA bundle | required for remote |
| Read-only proof | role attributes and privileges incl. inherited roles and PUBLIC (built) | same; warn for `postgres`, `service_role`, `authenticated`; require a dedicated role without BYPASSRLS | read allowlist on `connectionStatus` (built) |
| Session settings | startup `options` with read-only and statement timeout (built) | direct and session pooler: as PostgreSQL; transaction pooler: `SET LOCAL` per transaction, `prepare_threshold=None` | `maxTimeMS` per operation, socket timeout |
| Discovery | `pg_catalog`: relations, columns, types, PK, FK, indexes, `reltuples` estimates | same, `public` and other exposed schemas; `auth`, `storage`, `realtime`, `vault`, `extensions` hidden by default | `listCollections` validators, `listIndexes`, bounded `$sample` (200), `estimatedDocumentCount` |
| Relations allowed | tables, views, materialised views, foreign tables | same | collections, views (read-only) |
| Not supported | arbitrary SQL, functions with side effects, `COPY`, temporary tables | Edge Functions, PostgREST, Storage | `$where`, `$function`, `$accumulator`, server-side JS, `$out`, `$merge`, `mapReduce`, change streams in queries |

## 6. Schema mapping specification

A Mapping_Version is a JSON document validated by a strict schema on the Host (Zod) and again on Python (Pydantic). It contains identifiers and rules only, never credentials or row values.

```json
{
  "mappingVersion": 3,
  "engine": "postgresql",
  "asOf": { "policy": "request_time" },
  "currency": "USD",
  "timeZone": "UTC",
  "concepts": {
    "customer": {
      "relation": { "schema": "crm", "name": "accounts" },
      "primaryKey": "account_id",
      "fields": {
        "company_name":  { "path": "legal_name", "type": "text", "pii": false },
        "contact_name":  { "path": "owner_name", "type": "text", "pii": true, "optional": true },
        "contact_email": { "path": "owner_email", "type": "email", "pii": true },
        "plan_tier":     { "path": "tier", "type": "enum", "valueMap": { "basic": "starter", "pro": "growth", "corp": "enterprise" } },
        "industry":      { "path": "sector", "type": "enum", "valueMap": { "fin": "fintech" }, "optional": true },
        "region":        { "path": "geo", "type": "enum", "valueMap": { "EMEA": "europe", "NA": "north_america" } },
        "signup_at":     { "path": "created_at", "type": "timestamp" },
        "seats":         { "path": "licences", "type": "integer", "optional": true },
        "status":        { "derive": "status_rules" }
      }
    },
    "subscription": {
      "relation": { "schema": "billing", "name": "plans" },
      "primaryKey": "id",
      "relationships": { "customer": { "path": "account_id" } },
      "fields": {
        "start_at": { "path": "started", "type": "timestamp" },
        "end_at": { "path": "ended", "type": "timestamp", "optional": true },
        "monthly_price": { "path": "mrr_cents", "type": "money", "scale": 100 },
        "term_months": { "path": "term", "type": "integer" },
        "status": { "path": "state", "type": "enum", "valueMap": { "live": "active", "cancelled": "cancelled", "lapsed": "expired" } }
      }
    },
    "transaction": { "...": "invoices: id, customer, amount, issued_at, status" },
    "payment": { "...": "payments: id, customer, amount, paid_at, status" },
    "activity_event": {
      "relation": { "collection": "events" },
      "primaryKey": "_id",
      "relationships": { "customer": { "path": "account.id" } },
      "fields": {
        "event_type": { "path": "kind", "type": "enum", "valueMap": { "signin": "login", "ticket": "support_ticket" } },
        "occurred_at": { "path": "ts", "type": "timestamp" }
      }
    }
  }
}
```

Rules:
- `relation` names a discovered relation; `path` names a discovered column or a dotted MongoDB path. Both are validated against the Discovery_Snapshot of the same connection version.
- Semantic types: `id`, `text`, `email`, `integer`, `number`, `money` (with `scale`), `boolean`, `date`, `timestamp` (with `timeZone` when the source stores local time), `enum` (with `valueMap`). Type compatibility table: section 7.
- `valueMap` maps source values to DataMind enum values; values not in the map are reported by validation and are excluded from enum-filtered results with an explicit data-quality note.
- `derive` names a fixed DataMind rule (for example `status_rules`, `rule_v1_churn_risk`, `tenure_months`, `last_login_days`, `support_tickets_90d`, `usage_score`) computed by Python from other mapped fields per D7; a derivation is available only when its inputs are mapped.
- `optional: true` fields may be absent; capabilities that need them become unavailable.
- PII flags drive masking in previews and tool results (emails always masked as today).
- The customer primary key must match `^[A-Za-z0-9_-]{1,64}$` (contract `entityId`); otherwise the mapping is not a Legacy_Profile.

## 7. Validation

| Check | Rule | Severity |
|---|---|---|
| Structure | Strict schema; known concepts and fields; at least the Customer concept | Blocking |
| References | Every `relation` and `path` exists in the snapshot; relationships point to a mapped concept's key | Blocking |
| Types | Source type compatible with the semantic type (PostgreSQL: text/varchar/char → text, email; int2/4/8 → integer; numeric/float → number, money; bool → boolean; date → date; timestamp/timestamptz → timestamp; enum types and text → enum. MongoDB: BSON string, int/long, double/decimal, bool, date accordingly) | Blocking |
| Keys | Primary key not null and unique in a bounded check (sample or index evidence) | Blocking if violated, warning if unverified |
| Value maps | Observed distinct values (bounded, top 200) all mapped, or listed as unmapped | Blocking for a Legacy_Profile, warning otherwise |
| Timestamps | Parseable; time zone stated for naive timestamps | Blocking |
| Relationships | Orphan rate measured on a bounded sample | Warning with the rate |
| Nulls | Null rate per mapped field | Warning; a required field with nulls makes affected rows excluded and reported |
| PII | Fields typed `email` are flagged PII | Blocking if not flagged |
| Probes | Every capability probe (section 8) runs read-only with a limit and returns counts | Blocking for the capability |

The report lists blocking errors, warnings, unverified checks and the resulting capability set.

## 8. Capability catalog

| Capability | Required mapped fields | Probe |
|---|---|---|
| `customer.list` | customer: primary key, company_name | count with limit 1 |
| `customer.segment_compare` (per plan tier, region, industry) | customer + the enum field with a value map | grouped count |
| `revenue.by_period` | payment (or transaction with a completed status): amount, timestamp, status value map; currency | sum grouped by month over the last 12 months |
| `transaction.analysis` | transaction: amount, timestamp, status | count and sum |
| `subscription.mrr` | subscription: monthly_price, start_at, end_at or status | sum of active prices at the as-of instant |
| `activity.trend` | activity_event: event_type value map, occurred_at, customer relationship | events per day for 30 days |
| `support.trend` | activity_event with `support_ticket` mapped (or a mapped ticket relation in a later version) | tickets per week, current vs previous 90 days |
| `churn.rule_bands` | the Rule_V1 inputs: last login, support tickets in 90 days, usage score (derived or mapped) | band counts |
| `churn.prediction` | not available for external sources (EDS-5) | none |
| `data_quality` | always | null rates and unmapped values from validation |

Example: payments without a timestamp make `revenue.by_period` unavailable, and the answer says "payment records have no timestamp, so revenue per period is not available for <source>".

## 9. Semantic query layer (Python)

- Input: an operation from the capability catalog with typed parameters (filters on mapped enums, a period, a date range, a limit), the bound source, its Mapping_Version and the as-of anchor.
- PostgreSQL: SQL composed with `psycopg.sql` (`Identifier` for schema, relation and column names taken from the validated mapping; `Literal` never used for caller values; all values bound as parameters); fixed templates per operation (`SELECT ... FROM ... WHERE ... GROUP BY date_trunc(%s, ...) ORDER BY ... LIMIT %s`); executed in `BEGIN READ ONLY` with `SET LOCAL statement_timeout`; joins only along mapped relationships.
- MongoDB: pipelines from fixed templates with field paths taken from the validated mapping and validated against `^[A-Za-z_][A-Za-z0-9_.]{0,127}$` (no `$` prefix); operator allowlist (`$match`, `$group`, `$project`, `$sort`, `$limit`, `$count`, `$dateTrunc`, `$sum`, `$avg`, `$min`, `$max`, `$first`, `$last`, `$addFields` with fixed expressions); `maxTimeMS`; `allowDiskUse: false`; no `$lookup` outside mapped relationships.
- Limits: at most 50 rows per tool result (contract), 200 groups for an aggregate, 365 days per date range, query timeout 5 s by default.
- Output: normalised rows in DataMind field names and units (money converted with `scale`, enums through value maps), plus coverage counts (rows considered, excluded by reason) and the as-of instant.
- The same layer can serve the internal stores, which would close the audit gaps "revenue per month", "activity per segment" and "ticket trends" for the internal source as well once the 1.3.0 tools exist.

## 10. MCP tools for mapped sources

### 10.1 Can the four existing tools serve external sources unchanged?

Only for a **Legacy_Profile** mapping. The v1.2.0 result schemas are strict and every customer field is required:

| Tool | Result fields that must be produced | What the mapping must provide |
|---|---|---|
| `get_customer_metrics` | `customer_id` (entityId pattern), `company_name`, `contact_name` (may be empty), `contact_email` (masked email), `industry`, `plan_tier`, `region`, `status`, `churn_risk` (contract enums), `signup_date`, `seats`, `tenure_months`, `monthly_spend`, `support_tickets_90d`, `last_login_days`, `contract_months`, `usage_score`; summary over every matching customer | Customer with all fields or value maps with full coverage; Subscription (price, term, dates); Activity Event with `login` and `support_ticket` mapped (for `last_login_days`, `support_tickets_90d`, `usage_score` per D7) or those fields mapped directly; derived `status` and `churn_risk` (Rule_V1) |
| `search_activity_logs` | `user_id`, `event_type` (nine enums), `timestamp`, primitive `metadata`; `event_counts` over every matching event | Activity Event with a value map covering every observed event kind |
| `predict_churn` | model predictions | Not advertised (EDS-5) |
| `retrieve_domain_context` | curated definitions | Unchanged; source-independent |

Strictness consequences: a value outside the enums cannot be returned and dropping it would make `summary` and `event_counts` wrong, so a Legacy_Profile needs full value-map coverage (blocking in validation). A missing field cannot be filled. Most real schemas will therefore not reach a Legacy_Profile without views prepared by their DBA.

### 10.2 Advertising per source

For a bound request Python advertises `get_customer_metrics` and `search_activity_logs` only when the mapping is a Legacy_Profile (validated), `retrieve_domain_context` always, `predict_churn` never. The Host already discovers tools per run, so the LLM sees only tools that work for the selected source.

### 10.3 Proposal: semantic tools (MCP 1.3.0, decision EDS-10(b))

| Tool | Arguments (strict) | Result (strict) |
|---|---|---|
| `describe_data_source` | none | `kind` (`internal`/`external`), `label`, `as_of`, `capabilities[]`, `concepts` coverage (mapped, optional fields missing), `data_quality[]` (fixed codes and counts) |
| `analyze_metric` | `metric` (enum: `customer_count`, `active_customers`, `revenue`, `transaction_count`, `transaction_amount`, `mrr`, `event_count`, `active_accounts`, `support_tickets`, `churned_customers`), `group_by` (enum: `period`, `plan_tier`, `region`, `industry`, `status`, `event_type`), `period` (`day`, `week`, `month`, `quarter`), `date_range`, `filters` (whitelisted enums), `limit` (1-50) | `metric`, `unit`, `currency`, `rows[]` `{ key, value, count }`, `coverage` `{ considered, excluded, reasons[] }`, `as_of`, `capability` |

The tools validate the requested capability against the source's capability set and refuse unsupported combinations with a fixed reason the LLM can relay. They would make revenue by period, trends and segment comparisons available for partial mappings and for the internal source.

## 11. Per-session routing

### 11.1 Flow

1. The workspace lists `GET /api/v1/analytics/data-sources` (internal plus active sources the caller is granted).
2. The user selects one; `POST /analytics/query` carries `dataSourceId` (absent = internal).
3. The Host checks: source `active`, grant by role or user (or ADMIN), current connection and mapping versions; refuses with 403 `FORBIDDEN_SOURCE`, 403 `SOURCE_DISABLED` or 404 before any LLM or tool call; records the source and versions on the query session.
4. For every MCP and internal request of that run the Host mints the usual token plus `dms: { id, cv, mv }` (the snapshot taken at run start; a later activation does not change a running question).
5. Python verifies the token, validates `dms`, and the guard sets the `ContextVar` binding for that HTTP request only.
6. `ServicesFor(binding)` returns the internal services (no binding) or a cached per-`(id, cv, mv)` service set built on `SourcePools` leases and the semantic layer.
7. Unknown `(id, cv, mv)` on Python (restart, new version): 503 `SOURCE_NOT_LOADED`; the Host pushes the sealed credential and the mapping through `POST /internal/v1/sources/load` and retries once.

### 11.2 Signed source context

`dms` is inside the HMAC-signed token (60 s, `jti` replay guard). The Host is the only issuer. Python never reads a source id from a body, a header other than `Authorization`, or tool arguments. The connection-level MCP requests (`initialize`, `ping`) carry no `dms`.

### 11.3 Dependency map

```mermaid
flowchart TD
  A[EDS-1 D9 amendment] --> R1[Registry and credential relay]
  B[EDS-8 sealing key and cryptography] --> R1
  C[EDS-7 migration] --> R1
  R1 --> D1[Discovery]
  D1 --> M1[Mapping and validation]
  E[EDS-2 dms claim] --> RT[Session routing]
  M1 --> RT
  F[EDS-6 REST 1.2.0] --> R1
  F --> RT
  RT --> Q1[Semantic layer and adapters]
  G[EDS-9 egress policy] --> R1
  Q1 --> T1[Legacy_Profile tools]
  H[EDS-10 b MCP 1.3.0] --> T2[Semantic tools]
  Q1 --> T2
  T1 --> AI[Capability-aware AI answers]
  T2 --> AI
```

## 12. Credentials and encryption

- Transport: browser → Host (ADMIN request body, HTTPS) → Python (`POST /internal/v1/sources/seal`, service token with role ADMIN). Never logged (pino redaction of `password`, `secret`, `apiKey` paths; Python `SecretStr`).
- Sealing in Python: AES-256-GCM, random 12-byte nonce, 16-byte tag, AAD `datamind-source:v1|<sourceId>|<connectionVersion>|<engine>`; keyring `DATA_SOURCE_MASTER_KEYS` (`<version>:<base64 32 bytes>`, newest first) in `server/.env` or a secret manager; distinct from `LLM_CREDENTIALS_KEYS`, JWT and service secrets (start-up check).
- Storage: the Host stores ciphertext, nonce, tag and key version in `data_source_connection_versions`; it cannot decrypt. The Host database alone yields ciphertext; the Python key alone yields nothing.
- Load: on activation and on `SOURCE_NOT_LOADED`, the Host sends the sealed blob and the mapping to `/internal/v1/sources/load`; Python unseals into `SecretStr` and registers `(id, cv)` in `SourcePools`.
- Key rotation: `POST /internal/v1/sources/reseal` re-wraps every blob with the newest key; unknown key versions are reported, never deleted.
- Credential rotation: a new connection version (inspected) replaces the old; the old pool drains (built); the ADMIN revokes the old login on the database side.

## 13. Persistence and migration proposal (not created)

| Table | Columns (main) | Notes |
|---|---|---|
| `data_sources` | `id` uuid PK, `name` unique, `engine` (`postgresql`, `supabase`, `mongodb`), `status` (`draft`, `active`, `disabled`, `deleted`), `current_connection_version`, `current_mapping_version`, `created_by`, `created_at`, `updated_at`, `disabled_at`, `deleted_at` | No host or secret columns |
| `data_source_connection_versions` | PK (`source_id`, `version`), `settings` jsonb (structured, non-secret), `sealed_secret` bytea, `nonce` bytea, `tag` bytea, `key_version`, `inspection` jsonb (reachable, read_only, violation codes, TLS mode), `inspected_at`, `created_by`, `created_at` | Append-only; CHECK on sealed parts |
| `data_source_discoveries` | PK (`source_id`, `connection_version`, `id`), `snapshot` jsonb (metadata only, capped), `partial` boolean, `created_at` | No row values |
| `data_source_mapping_versions` | PK (`source_id`, `version`), `connection_version`, `mapping` jsonb, `validation` jsonb, `capabilities` text[], `legacy_profile` boolean, `validated_at`, `tested_at`, `created_by`, `created_at` | Append-only |
| `data_source_grants` | `source_id`, `role` or `user_id` (exactly one), `created_by`, `created_at` | ADMIN always allowed |
| `admin_audit_events` (existing) | new `target_type` `data_source`, new actions | Fixed sets in the repository |
| `query_sessions` (existing, additive) | `data_source_id` uuid null, `connection_version` int null, `mapping_version` int null | Null = internal |

Rollback: drop the new tables and the three nullable columns. No existing row changes.

## 14. API endpoints (REST 1.2.0, proposal)

### 14.1 Host (ADMIN unless stated; strict schemas; secrets only in request bodies)

| Method and path | Purpose |
|---|---|
| `GET /admin/data-sources` | Internal and external sources: status, versions, health timestamps, capabilities |
| `POST /admin/data-sources` | Create a draft: engine, name, structured settings, credential → inspection result |
| `GET /admin/data-sources/:id` | Detail without secrets |
| `POST /admin/data-sources/:id/connection-versions` | Edit settings or rotate credential (new version, inspected) |
| `POST /admin/data-sources/:id/test` | Re-run inspection of the current connection version |
| `POST /admin/data-sources/:id/discover` | Run discovery; returns the snapshot id and summary |
| `GET /admin/data-sources/:id/discoveries/:discoveryId` | The metadata snapshot |
| `POST /admin/data-sources/:id/preview` | `{ relation, limit ≤ 10 }`; masked rows; not stored; audited |
| `POST /admin/data-sources/:id/mapping-versions` | Save a mapping (validated) |
| `POST /admin/data-sources/:id/mapping-versions/:v/validate` | Run validation and bounded data checks |
| `POST /admin/data-sources/:id/mapping-versions/:v/test` | Run capability probes |
| `POST /admin/data-sources/:id/activate` | `{ connectionVersion, mappingVersion }`; requires passing results |
| `POST /admin/data-sources/:id/disable`, `/enable` | Lifecycle |
| `DELETE /admin/data-sources/:id` | Soft delete, purge secret |
| `PUT /admin/data-sources/:id/grants` | Roles and users allowed |
| `GET /analytics/data-sources` (all roles) | Selectable sources for the caller |
| `POST /analytics/query` (all roles) | Body gains optional `dataSourceId` |

New error codes: `FORBIDDEN_SOURCE` 403, `SOURCE_DISABLED` 403, `SOURCE_UNAVAILABLE` 503, `SOURCE_CHECK_FAILED` 422 (`details.reason` fixed), `MAPPING_INVALID` 422, `SOURCE_STORAGE_UNAVAILABLE` 503.

### 14.2 Python internal (Host only, service token, role ADMIN for management)

`POST /internal/v1/sources/seal` (inspect + seal), `/load`, `/retire`, `/reseal`, `/discover`, `/preview`, `/validate`, `/probe`; `GET /internal/v1/sources/health`.

## 15. User interface

- Data Sources (ADMIN): internal cards (built) plus an external list with state, health, versions and capabilities; actions: add, test, discover, map, validate, test, activate, disable, enable, rotate, remove, grants.
- Mapping wizard: step 1 connection and inspection; step 2 discovery browser (relations, fields, types, keys); step 3 concept mapping per concept with field pickers, value-map editor (observed values listed), derivation choices and optional flags; step 4 validation report; step 5 capability probes; step 6 activation.
- Workspace: source selector; answer shows "Source: <name> · mapping v<n> · as of <instant>"; unavailable capabilities named in answers.
- Labels: "Live database connection" plus "External source: <name>" for external data; "Synthetic dataset" stays for the internal source.

## 16. Threat model (STRIDE)

| Category | Threat | Control |
|---|---|---|
| Spoofing | Forged source selection | `dms` inside the signed token, minted only after the Host's grant check |
| Spoofing | Replayed internal request | 60 s tokens, `jti` replay guard (built) |
| Tampering | Mapping edited to read another table | Mapping versions are ADMIN-only, append-only, validated against the snapshot, audited; activation needs probes |
| Tampering | Ciphertext moved to another source | AAD binds source, version and engine |
| Repudiation | ADMIN denies a change | `admin_audit_events` with actor and trace id |
| Information disclosure | Credentials in logs, responses, browser, Git | Section 12; no URL fields (built); redaction; tests scan responses and logs |
| Information disclosure | Cross-session leakage | Per-request `ContextVar` binding, per-source pools and caches, no global source (built and tested at library level) |
| Information disclosure | SSRF and private-network probing | Structured hosts, refused address classes (built), CIDR allowlist on resolved addresses, `hostaddr` pinning, no `+srv` |
| Information disclosure | RLS bypass on Supabase | Inspection refuses BYPASSRLS; dedicated role required |
| Information disclosure | PII in previews and to the LLM provider | PII flags, masking, preview limit 10, not stored; the ADMIN screen states that mapped data is sent to the active AI provider |
| Information disclosure | Schema names reveal internal structure to the LLM | The LLM sees concepts and capabilities only, never physical names |
| Denial of service | Expensive queries or many sources | Templates only, limits, statement timeout, `maxTimeMS`, pool caps, source cap, discovery sample caps |
| Elevation of privilege | Write-capable login | Read-only inspection at activation and at pool creation; read-only transactions |
| Elevation of privilege | Prompt injection in external data | Tool data envelope (untrusted), no SQL from the LLM, no source choice by the LLM |
| Elevation of privilege | VIEWER selects a restricted source | Host grant check before every request; Python checks the source is loaded and active |

Residual risks: DNS rebinding for MongoDB (PyMongo resolves itself); a compromised Host process can relay credentials and mint tokens; database-side privilege changes between pool creations; provider-side retention of masked data sent to the AI provider.

## 17. Failure handling

Fixed codes from the library (`unreachable`, `timeout`, `auth_failed`, `tls_required`, `tls_failed`, `permission_denied`, `not_read_only`, `not_conformant`, `disabled`, `unknown_source`, `capacity`, `internal`) map to the REST codes of section 14 with fixed messages. A source failing during a question ends that run with `SOURCE_UNAVAILABLE` and the reason; it never falls back to the internal source.

## 18. Test and acceptance matrix

| Area | Case | Level | Data |
|---|---|---|---|
| Registry | Create, edit, rotate, disable, enable, remove; versions append-only | Host unit + DB | `datamind_host_test` |
| Credentials | Never in responses, logs, audit, browser storage, query cache; AAD binding; key rotation | Unit, e2e, log scan | fake secrets |
| Connection | Invalid credentials, TLS required, unreachable, timeout, read-only enforcement (writable login refused) | Integration | `_test` databases |
| Supabase | Direct and pooler presets; transaction-pooler read-only per transaction; default-role warning | Integration | Owner-provided project only (Requirement 17.2) |
| Discovery | Different schema names, column names, nested Mongo paths, validator vs sampled types, partial snapshot on timeout, no row values stored | Integration | two prepared `_test` schemas with different layouts, two Mongo `_test` databases |
| Mapping | Missing required fields, wrong types, unmapped values, orphan relationships, PII flags, version change | Unit + integration | as above |
| Capabilities | Payment without timestamp disables revenue by period; activity without support mapping disables ticket trends | Unit + integration | as above |
| Routing | Two PostgreSQL sources and two MongoDB sources queried concurrently by different sessions; each answer only from its source | Live integration | two `_test` pairs with different data |
| Authorisation | Unauthorised selection 403 before any tool; VIEWER grant rules; deleted source 404 | Host unit + e2e | |
| Lifecycle | Disable and remove during running queries; mapping version change mid-session (new runs only) | Live integration | |
| Pools | Cleanup after disable, rotation drain, idle eviction, capacity | Built (library) + integration | |
| LLM | LLM cannot set `dms`, cannot see physical names, cannot call `predict_churn` for external sources | Unit (orchestrator with scripted provider) | |
| Regression | No source selected: all existing suites unchanged | All | |
| Contract | Tool schemas byte-identical under EDS-10(a); `contract:verify` | Contract | |

Acceptance for each stage: its rows pass, existing suites pass, secret scans are clean, the MCP checksum changes only in an approved contract commit.

## 19. Implementation stages and points

Points use the project scale (S = 1, M = 3, L = 5). They are not yet in `TASK_BREAKDOWN.md` (EDS-12).

| Stage | Content | Points |
|---|---|---|
| 1 Internal status and metadata | DS-8 timestamps and `not_configured` (M); ADMIN dataset metadata (S) | 4 |
| 2 Registry and secure credentials | Migration (M); Python sealing, keyring, egress resolver (M); Host registry API and audit (L); UI list and add (M) | 14 |
| 3 Schema discovery | PostgreSQL and Supabase discovery (M); MongoDB validator and sampling (M); masked preview (S); discovery UI (M) | 10 |
| 4 Mapping wizard and validation | Mapping schema and validator (L); bounded data checks and probes (M); wizard UI (L) | 13 |
| 5 Session routing | `dms` claim on both sides (M); Python per-binding services (L); Host grants and session binding (M); workspace selector (M) | 14 |
| 6 Adapters | PostgreSQL semantic compiler (L); MongoDB compiler (L); Supabase presets and transaction-pooler mode (M) | 13 |
| 7 Semantic analysis and AI | Legacy_Profile tool backends (L); semantic tools if EDS-10(b) (L); capability-aware prompt and answer labels (M) | 13 |
| 8 Security and integration testing | Isolation and lifecycle suite (L); threat-model tests and scans (M); records (S) | 9 |
| Total | | 90 |

Stages 1 and 3 have no contract dependency beyond REST 1.2.0 for their endpoints; stage 5 needs EDS-2; stage 7 needs EDS-10.

## 20. Risks and open questions

1. Most real schemas will not reach a Legacy_Profile; without EDS-10(b) external sources answer only narrow questions.
2. Derived metrics (`usage_score`, Rule_V1 bands) computed on another organisation's data may not mean what they mean on the internal dataset; answers must state the derivation.
3. Supabase connection details (pooler hosts, user format, IPv6 for direct connections) change over time and must be checked against the current Supabase documentation before stage 6.
4. Live verification needs real external databases; only `_test` databases and an Owner-provided Supabase project may be used.
5. Large schemas: discovery caps may hide relations; the wizard must say when a snapshot is truncated.
6. Sending external data (masked) to a hosted AI provider has privacy implications for the organisation; the ADMIN screen must say so, and the Owner may want a per-source "local-rule only" option.
7. Time zones and currencies: one currency per mapping; mixed-currency data is unsupported.
