# DataMind MCP data dictionary

## 1. Purpose, status and conventions

This document is the single agreed definition of the business data. The PostgreSQL migrations, the dataset generator, the loaders, the materialiser and the repositories implement it. It implements Requirement 4 of the spec `.kiro/specs/phase3-business-data` (task P3-02).

Status: documentation only. It follows the decisions D5 to D8 of `CONTRACT_DECISIONS.md`, approved by the Project Owner on 2026-12-23, when MCP contract v1.1.0 was frozen. Proposals FC-01 to FC-05 are not approved. `churn_risk_source` is therefore not part of the contract output. It is an internal service attribute only (the D10 REST layer may expose `churnRiskSource` in Phase 6).

All data in this dictionary is synthetic. No real personal data exists in it.

Sources are cited inline: `(D7 9.3)` is decision D7, section 9.3 of `CONTRACT_DECISIONS.md`. `(Req 4.18)` is acceptance criterion 18 of Requirement 4. `(design 7.4)` is section 7.4 of `design.md`.

Conventions:

| Item | Convention |
|---|---|
| Time zone | Every date and timestamp is UTC. Date windows are evaluated on the UTC calendar date of a timestamp (Req 4.18). |
| As_Of_Date `A` | `dataset_metadata.as_of_date`. Every time-relative field is computed against `A`, never against wall-clock time (D7). |
| Snapshot_Date `T` | `T = A − 90 days` (D8). |
| Notation | `d` is a UTC calendar date. `sub` is a subscription row. "Id_Sequence" is the integer in an id. |
| Contract | MCP contract v1.1.0, file `docs/contracts/mcp-tool-contract.json` (read only). |
| Source | A value copied from `design.md` that `requirements.md` does not state is marked "(design)". |

## 2. Stores and ownership

Decision D9 splits the data into three stores. This document covers the first two.

| Store | Contents | Owner of changes | Runtime access |
|---|---|---|---|
| PostgreSQL `datamind_business`, schema `public` | `customers`, `subscriptions`, `transactions`, `customer_metrics`, `churn_predictions`, `dataset_metadata`, and `migration_history` (runner-owned) | Python/data layer, SQL migrations in `server/migrations/postgresql/` | `datamind_analytics_ro` only (`SELECT`, read-only default, statement timeout) |
| MongoDB `datamind_activity` | collection `activity_events` with a JSON Schema validator | Python/data layer | `activity_reader` only (`read`) |
| Host PostgreSQL `datamind_host` | Host tables. Not part of this dictionary. | Host (Prisma) | Host only |

- The running Python server connects only as `datamind_analytics_ro` and `activity_reader`. Loader, scoring, owner and test roles are used by command-line scripts only (D9 rule 2).
- Shared `customer_id` keys link the two business stores (D9 rule 5).
- The Host never receives business-database credentials, and Python never receives Host credentials (D9 rule 1).

## 3. Identifier formats

| Entity | Format | Minimum digits | Where |
|---|---|---|---|
| Customer (Customer_Id_Format) | `^CUST-[0-9]{4,}$` | 4 | `customers.id`, every `customer_id` column, MongoDB `customer_id` |
| Subscription (Subscription_Id_Format) | `^SUB-[0-9]{6,}$` | 6 | `subscriptions.id`, `transactions.subscription_id` |
| Transaction (Transaction_Id_Format) | `^TXN-[0-9]{6,}$` | 6 | `transactions.id`, `metadata.transaction_id` of purchase events |
| Event (Event_Id_Format) | `^EVT-[0-9]{8,}$` | 8 | MongoDB `event_id`. Never output. |

Rules:

- The number in an id is the Id_Sequence. It is a positive integer, zero-padded to the minimum width, and it widens to more digits only when the number needs it (`CUST-9999`, then `CUST-10000`, then `CUST-100000`).
- There is no 9,999 limit. The generator accepts 1 to 100,000 customers. That range is a generator safeguard, not a wire-schema change (Req 4.9).
- The Generator assigns Id_Sequences in generation order, gap-free from 1 (Req 7.1):
  - customers: customer index order.
  - subscriptions: by customer index, then `start_date`, then creation order (design 7.7).
  - transactions: by customer index, then `transaction_date` (design 7.7).
  - events: by (`timestamp` in milliseconds, customer index, creation order) (design 7.7).
- Ids are compared lexicographically only within the same digit width. The canonical sort order of every Dataset_File and every "by id" repository result is by the numeric Id_Sequence (Req 4.19). In SQL the numeric order uses `substr(id, 6)::numeric` for `CUST-` and `substr(id, 5)::numeric` for `SUB-` and `TXN-` (design 3.1.1).
- Every id also matches the contract `ENTITY_ID_PATTERN` `^[A-Za-z0-9_-]{1,64}$`.

## 4. PostgreSQL tables

Types and constraints follow the DDL of design 3.1.2 (file `0001_business_schema.sql`). The last column states the contract v1.1.0 field from D7 9.1 or "not exposed by v1.1.0". Enum columns are `text` with a named `CHECK` (design 3.1.1). Money is `numeric(12,2)`, and `total_spending` is `numeric(14,2)`. Calendar facts are `date`. Instants are `timestamptz`.

### 4.1 `customers`

| Column | PostgreSQL type | Null | Allowed values / range / CHECK | Contract v1.1.0 field |
|---|---|---|---|---|
| `id` | `text` PRIMARY KEY | no | `customers_id_format`: `^CUST-[0-9]{4,}$` and `^[A-Za-z0-9_-]{1,64}$` | `customer_id` |
| `name` | `text` | no | `customers_name_ck`: at least one non-space character, at most 200 characters, no control characters | `company_name` |
| `contact_name` | `text` | no | `customers_contact_name_ck`: same rule as `name` | `contact_name` (shortened on output) |
| `email` | `text` | no | `customers_email_ck`: at most 254 characters, matches `^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$` | `contact_email` (masked on output) |
| `segment` | `text` | no | `customers_segment_ck`: `starter`, `growth`, `enterprise` | `plan_tier` |
| `industry` | `text` | no | `customers_industry_ck`: 7 values (section 5) | `industry` |
| `region` | `text` | no | `customers_region_ck`: 4 values (section 5) | `region` |
| `seats` | `integer` | no | `customers_seats_ck`: `seats >= 0` | `seats` |
| `status` | `text` | no | `customers_status_ck`: `active`, `at_risk`, `churned` | `status` |
| `created_at` | `date` | no | any valid date, not after `A` (generator rule, Req 7.4) | `signup_date` |
| `churned_at` | `date` | yes | `customers_churn_after_signup_ck`: NULL or `>= created_at` | not exposed by v1.1.0 (labels only, never a feature) |

Indexes: `customers_segment_idx`, `customers_industry_idx`, `customers_region_idx`, `customers_status_idx`, `customers_created_at_idx`. Column `created_at` keeps the D7 name although it holds a date.

### 4.2 `subscriptions`

| Column | PostgreSQL type | Null | Allowed values / range / CHECK | Contract v1.1.0 field |
|---|---|---|---|---|
| `id` | `text` PRIMARY KEY | no | `subscriptions_id_format`: `^SUB-[0-9]{6,}$` | not exposed by v1.1.0 |
| `customer_id` | `text` FK | no | `subscriptions_customer_id_format`: `^CUST-[0-9]{4,}$`. FK to `customers (id)` `ON DELETE RESTRICT` | not exposed (source of `contract_months`, `monthly_spend`) |
| `subscription_type` | `text` | no | `subscriptions_type_ck`: `monthly`, `annual`, `multi_year` | not exposed by v1.1.0 |
| `term_months` | `smallint` | no | `subscriptions_term_ck`: 1, 12, 24, 36 | `contract_months` (most recent subscription) |
| `monthly_price` | `numeric(12,2)` | no | `subscriptions_price_ck`: 0 to 1,000,000 | `monthly_spend` (active subscription) |
| `start_date` | `date` | no | any valid date | not exposed by v1.1.0 |
| `end_date` | `date` | yes | `subscriptions_end_after_start_ck`: NULL or `>= start_date`. Inclusive. | not exposed by v1.1.0 |
| `status` | `text` | no | `subscriptions_status_ck`: `active`, `cancelled`, `expired`. `subscriptions_cancelled_status_ck`: `status <> 'cancelled' OR cancelled_at IS NOT NULL` | not exposed by v1.1.0 |
| `cancelled_at` | `date` | yes | `subscriptions_cancel_after_start_ck`: NULL or `>= start_date` | not exposed by v1.1.0 |

Additional constraint `subscriptions_type_term_ck`: `monthly` with 1, `annual` with 12, `multi_year` with 24 or 36. Index: `subscriptions_customer_id_idx`.

### 4.3 `transactions`

| Column | PostgreSQL type | Null | Allowed values / range / CHECK | Contract v1.1.0 field |
|---|---|---|---|---|
| `id` | `text` PRIMARY KEY | no | `transactions_id_format`: `^TXN-[0-9]{6,}$` | not exposed by v1.1.0 |
| `customer_id` | `text` FK | no | `transactions_customer_id_format`: `^CUST-[0-9]{4,}$`. FK to `customers (id)` `ON DELETE RESTRICT` | not exposed by v1.1.0 |
| `subscription_id` | `text` FK | no | `transactions_subscription_id_format`: `^SUB-[0-9]{6,}$`. FK to `subscriptions (id)` `ON DELETE RESTRICT` | not exposed by v1.1.0 |
| `amount` | `numeric(12,2)` | no | `transactions_amount_ck`: 0 to 1,000,000 | not exposed (source of `total_spending`) |
| `transaction_date` | `timestamptz(3)` | no | UTC instant with millisecond precision. Equals the timestamp of its purchase event. | not exposed by v1.1.0 |
| `transaction_status` | `text` | no | `transactions_status_ck`: `completed`, `refunded`, `failed` | not exposed by v1.1.0 |

Indexes: `transactions_customer_id_idx`, `transactions_subscription_id_idx`. The transaction's `customer_id` must equal the `customer_id` of its subscription. This is a generator property and an integration test, not a composite key (design 3.1.2).

### 4.4 `customer_metrics`

Materialised by the Metrics_Materializer at `A` (D7 9.2).

| Column | PostgreSQL type | Null | Allowed values / range / CHECK | Contract v1.1.0 field |
|---|---|---|---|---|
| `id` | `bigint GENERATED ALWAYS AS IDENTITY` PRIMARY KEY | no | generated | not exposed by v1.1.0 |
| `customer_id` | `text` UNIQUE FK | no | `customer_metrics_customer_id_format`: `^CUST-[0-9]{4,}$`. Unique. FK to `customers (id)` `ON DELETE RESTRICT` | not exposed (row key) |
| `as_of_date` | `date` | no | equals `dataset_metadata.as_of_date` | not exposed by v1.1.0 |
| `purchase_count` | `integer` | no | `customer_metrics_counts_ck`: `>= 0` | not exposed by v1.1.0 |
| `total_spending` | `numeric(14,2)` | no | `customer_metrics_counts_ck`: `>= 0` | not exposed by v1.1.0 |
| `last_activity_date` | `date` | yes | NULL when the customer has no event | not exposed by v1.1.0 |
| `last_login_date` | `date` | yes | NULL when the customer never logged in | `last_login_days` (derived) |
| `login_frequency` | `numeric(8,2)` | no | `customer_metrics_counts_ck`: `>= 0` | not exposed by v1.1.0 |
| `support_requests` | `integer` | no | `customer_metrics_counts_ck`: `>= 0` | `support_tickets_90d` |
| `usage_score` | `numeric(5,2)` | no | `customer_metrics_usage_ck`: 0 to 100 | `usage_score` |
| `rule_churn_risk` | `text` | no | `customer_metrics_risk_ck`: `low`, `medium`, `high` | `churn_risk` when no model prediction exists |

### 4.5 `churn_predictions`

Written only by the batch-scoring role (D9). Empty in Phase 3.

| Column | PostgreSQL type | Null | Allowed values / range / CHECK | Contract v1.1.0 field |
|---|---|---|---|---|
| `customer_id` | `text` FK, part of PRIMARY KEY | no | `churn_predictions_customer_id_format`: `^CUST-[0-9]{4,}$`. FK to `customers (id)` `ON DELETE RESTRICT` | `customer_id` (predict_churn) |
| `model_version` | `text`, part of PRIMARY KEY | no | `churn_predictions_model_version_ck`: at least one non-space character, at most 64 characters | not exposed by v1.1.0 |
| `churn_probability` | `numeric(5,4)` | no | `churn_predictions_probability_ck`: 0 to 1 | `churn_probability` (predict_churn) |
| `churn_risk` | `text` | no | `churn_predictions_risk_ck`: `low`, `medium`, `high` | `churn_risk` when the active model has a row |
| `will_churn` | `boolean` | no | `true`, `false` | `will_churn` (predict_churn) |
| `scored_at` | `timestamptz` | no | UTC instant | not exposed by v1.1.0 |

Primary key: (`customer_id`, `model_version`).

### 4.6 `dataset_metadata`

Exactly one row. The PG_Loader writes it at load time.

| Column | PostgreSQL type | Null | Allowed values / range / CHECK | Contract v1.1.0 field |
|---|---|---|---|---|
| `id` | `smallint` PRIMARY KEY DEFAULT 1 | no | `dataset_metadata_single_row_ck`: `id = 1` | not exposed by v1.1.0 |
| `dataset_version` | `text` | no | `dataset_metadata_version_ck`: `^ds-[0-9a-f]{12}$` | not exposed by v1.1.0 |
| `generator_version` | `text` | no | `dataset_metadata_generator_ck`: at least one non-space character | not exposed by v1.1.0 |
| `seed` | `bigint` | no | `dataset_metadata_seed_ck`: 0 to 4,294,967,295 | not exposed by v1.1.0 |
| `as_of_date` | `date` | no | the As_Of_Date `A` | not exposed (basis of every derived field) |
| `snapshot_date` | `date` | no | `dataset_metadata_snapshot_ck`: `snapshot_date = as_of_date - 90` | not exposed by v1.1.0 |
| `generated_at` | `timestamptz` | no | set by the PG_Loader at load time, never in a file | not exposed by v1.1.0 |
| `customer_count` | `integer` | no | `dataset_metadata_counts_ck`: `>= 0` | not exposed by v1.1.0 |
| `subscription_count` | `integer` | no | `dataset_metadata_counts_ck`: `>= 0` | not exposed by v1.1.0 |
| `transaction_count` | `integer` | no | `dataset_metadata_counts_ck`: `>= 0` | not exposed by v1.1.0 |
| `dataset_checksum` | `text` | no | `dataset_metadata_checksum_ck`: `^[0-9a-f]{64}$` | not exposed by v1.1.0 |

`dataset_version` is `ds-` plus the first 12 hex characters of `dataset_checksum`. It is the same value as in the manifest.

### 4.7 `migration_history` (runner-owned, not a business table)

Created by the Migration_Runner as the Owner_Role (design 6, runner step 6). It records which migration files were applied. No application role other than the owner has any privilege on it.

| Column | PostgreSQL type | Null | Allowed values / range / CHECK | Contract v1.1.0 field |
|---|---|---|---|---|
| `version` | `integer` PRIMARY KEY | no | `CHECK (version BETWEEN 1 AND 9999)` | not exposed by v1.1.0 |
| `filename` | `text` UNIQUE | no | unique | not exposed by v1.1.0 |
| `sha256` | `text` | no | `CHECK (sha256 ~ '^[0-9a-f]{64}$')` | not exposed by v1.1.0 |
| `applied_at` | `timestamptz` | no | DEFAULT `now()` | not exposed by v1.1.0 |

Migration file names match `^[0-9]{4}_[a-z0-9]+(_[a-z0-9]+)*\.sql$`. Keep them with LF line endings: the runner refuses a file that contains `\r`. The migration advisory lock key is `0x444D4D4947` (decimal 293354686791) (design 6).

### 4.8 Foreign keys and ON DELETE behaviour

| Foreign key | References | ON DELETE |
|---|---|---|
| `subscriptions.customer_id` | `customers (id)` | RESTRICT |
| `transactions.customer_id` | `customers (id)` | RESTRICT |
| `transactions.subscription_id` | `subscriptions (id)` | RESTRICT |
| `customer_metrics.customer_id` | `customers (id)` | RESTRICT |
| `churn_predictions.customer_id` | `customers (id)` | RESTRICT |

Nothing deletes business rows. The only emptying path is `TRUNCATE` of all six tables in one statement by the Owner_Role inside the Reset_Command (design 3.1.2).

### 4.9 Named constraints (complete list)

| Table | Constraints |
|---|---|
| `customers` | `customers_id_format`, `customers_name_ck`, `customers_contact_name_ck`, `customers_email_ck`, `customers_segment_ck`, `customers_industry_ck`, `customers_region_ck`, `customers_status_ck`, `customers_seats_ck`, `customers_churn_after_signup_ck` |
| `subscriptions` | `subscriptions_id_format`, `subscriptions_customer_id_format`, `subscriptions_type_ck`, `subscriptions_term_ck`, `subscriptions_type_term_ck`, `subscriptions_price_ck`, `subscriptions_status_ck`, `subscriptions_end_after_start_ck`, `subscriptions_cancel_after_start_ck`, `subscriptions_cancelled_status_ck` |
| `transactions` | `transactions_id_format`, `transactions_customer_id_format`, `transactions_subscription_id_format`, `transactions_amount_ck`, `transactions_status_ck` |
| `customer_metrics` | `customer_metrics_customer_id_format`, `customer_metrics_counts_ck`, `customer_metrics_usage_ck`, `customer_metrics_risk_ck` |
| `churn_predictions` | `churn_predictions_customer_id_format`, `churn_predictions_model_version_ck`, `churn_predictions_probability_ck`, `churn_predictions_risk_ck` |
| `dataset_metadata` | `dataset_metadata_single_row_ck`, `dataset_metadata_version_ck`, `dataset_metadata_generator_ck`, `dataset_metadata_seed_ck`, `dataset_metadata_snapshot_ck`, `dataset_metadata_counts_ck`, `dataset_metadata_checksum_ck` |

Constraints beyond the literal list of Req 5.7 and 5.8, added by the design as strict tightenings that the generator already satisfies (design 3.1.2): `subscriptions_type_term_ck`, `subscriptions_cancel_after_start_ck`, the upper bound 1,000,000 on `monthly_price` and `amount`, the control-character ban in `customers_name_ck` and `customers_contact_name_ck` (so a CSV needs no escaping beyond commas and quotes), the email format check in `customers_email_ck` (it guarantees a valid Masked_Email), and the format checks of `dataset_metadata`.

### 4.10 Invariants that are not database constraints

| Invariant | Mechanism |
|---|---|
| At most one active subscription per customer on any date | Consistency_Checker check 7, generator tests, integration tests. A database guarantee would need the `btree_gist` extension (design 3.1.3). |
| `subscriptions.status` agrees with the Active_Predicate at `A` | Consistency_Checker check 6, generator tests, integration tests |
| `customers.churned_at` equals `cancelled_at` of the last subscription when that one is cancelled | Consistency_Checker check 6 |
| `customers.status` equals the Status_Rules result | The materialiser writes it. The PG_Loader round trip proves it does not change. |
| Transaction and purchase event correspond one to one, support counts agree, no orphan events | Consistency_Checker checks 1 to 4 |

### 4.11 Role privileges (migration `0002_table_privileges.sql`, P3-04)

One file, one checksum, both databases: it selects the development or the test role map by `current_database()` and refuses any other database or a login that is not the database owner (design 3.1.5). PUBLIC holds no privilege on any table, on the sequence or on schema `public`. No application role is a superuser.

| Role (development / test) | Schema `public` | `customers`, `subscriptions`, `transactions`, `customer_metrics`, `dataset_metadata` | `churn_predictions` | `migration_history` | `customer_metrics_id_seq` |
|---|---|---|---|---|---|
| `datamind_owner` / `datamind_test_owner` | owner of the database (DDL) | owner | owner | owner | owner |
| `datamind_loader` / `datamind_test_loader` | `USAGE` | `SELECT`, `INSERT`, `UPDATE` (no `DELETE`, no `TRUNCATE`) | none | none | `USAGE` |
| `datamind_scoring` / `datamind_test_scoring` | `USAGE` | `SELECT` | `SELECT`, `INSERT`, `UPDATE`, `DELETE` | none | none |
| `datamind_analytics_ro` / `datamind_test_analytics_ro` | `USAGE` | `SELECT` | `SELECT` | none | none |

Role-level settings (provisioning, design 3.1.6): every role has `search_path = public, pg_catalog` in its own database; the analytics roles also have `statement_timeout = 5s` and `default_transaction_read_only = on`. A login of one set has no `CONNECT` on the other set's database, on `datamind_host` or on `postgres`. `template1` keeps PostgreSQL's default PUBLIC `CONNECT`, so isolation from it is not claimed.

## 5. Enumerations

| Column | Values | Contract check |
|---|---|---|
| `customers.segment` (contract `plan_tier`) | `starter`, `growth`, `enterprise` | equals `CUSTOMER_FILTER_VALUES.plan_tier` |
| `customers.industry` | `fintech`, `healthcare`, `retail`, `manufacturing`, `logistics`, `education`, `saas` | equals `CUSTOMER_FILTER_VALUES.industry` |
| `customers.region` | `north_america`, `europe`, `apac`, `middle_east` | equals `CUSTOMER_FILTER_VALUES.region` |
| `customers.status` | `active`, `at_risk`, `churned` | equals `CUSTOMER_FILTER_VALUES.status` |
| `customer_metrics.rule_churn_risk`, `churn_predictions.churn_risk` | `low`, `medium`, `high` | equals `CUSTOMER_FILTER_VALUES.churn_risk` |
| `subscriptions.subscription_type` | `monthly`, `annual`, `multi_year` | not in the contract |
| `subscriptions.status` | `active`, `cancelled`, `expired` | not in the contract |
| `transactions.transaction_status` | `completed`, `refunded`, `failed` | not in the contract |
| `activity_events.event_type` | `login`, `logout`, `page_view`, `report_export`, `dashboard_view`, `api_call`, `support_ticket`, `billing_update`, `feature_usage` | equals `ACTIVITY_EVENT_TYPES` |

`plan_tier` is `customers.segment`. The PRD calls the column "segment". The stored values are the contract values (D7 9.1). The illustrative label "Mid-Market" of the Stitch design is not a contract value.

`inactive` is not a status value. It is a derived figure (section 11).

## 6. Contract field mapping

### 6.1 `get_customer_metrics` customer object (17 fields)

Every time-relative field is computed against `A`. Rules are in sections 8 to 11.

| # | Contract field | Source | Rule |
|---|---|---|---|
| 1 | `customer_id` | `customers.id` | Customer_Id_Format |
| 2 | `company_name` | `customers.name` | 1 to 200 characters |
| 3 | `contact_name` | `customers.contact_name` | Shortened on output (section 13) |
| 4 | `contact_email` | `customers.email` | Masked on output (section 13). Contract pattern `^[^\s@]\*\*\*@[^\s@]+\.[^\s@]+$`, at most 254 characters. |
| 5 | `industry` | `customers.industry` | 7 values |
| 6 | `plan_tier` | `customers.segment` | 3 values |
| 7 | `region` | `customers.region` | 4 values |
| 8 | `status` | `customers.status` | Section 11 |
| 9 | `churn_risk` | `churn_predictions.churn_risk` for the active model, otherwise `customer_metrics.rule_churn_risk` | In Phase 3 the active model version is `None`, so the source is always `rule` (section 11) |
| 10 | `signup_date` | `customers.created_at` | UTC date |
| 11 | `seats` | `customers.seats` | Integer, 0 or more |
| 12 | `tenure_months` | derived | Section 9. Contract range 0 to 600. |
| 13 | `monthly_spend` | derived from `subscriptions.monthly_price` | Section 9. Contract range 0 to 1,000,000. |
| 14 | `support_tickets_90d` | `customer_metrics.support_requests` | Section 9. Contract range 0 to 1,000. |
| 15 | `last_login_days` | derived from `customer_metrics.last_login_date` | Section 9. Contract range 0 to 3,650. |
| 16 | `contract_months` | `subscriptions.term_months` of the most recent subscription | 1, 12, 24 or 36 |
| 17 | `usage_score` | `customer_metrics.usage_score` | Section 10. Contract range 0 to 100. |

`churn_risk_source` (`model` or `rule`) is not one of the 17 fields. The Customer_Service returns it as a separate attribute beside the contract-shaped result (Req 22.5). It never appears in the contract output (FC-01 is not approved).

Summary fields cover every matching customer before `limit` (D7 9.1): `customers` (count), `total_monthly_spend` (exact sum), `avg_monthly_spend` and `avg_usage_score` (mean to two decimals, `null` when nothing matches) and `by_status` (counts for all three statuses). Rows are ordered by numeric `customer_id` ascending. The default limit is 20 and the maximum is 50 (contract).

Columns not exposed by v1.1.0 (`subscription_type`, transactions, `purchase_count`, `total_spending`, `last_activity_date`, `login_frequency`) feed the D10 REST APIs, charts and ML features (D7 9.2).

### 6.2 `search_activity_logs` event object (D5)

| Wire field | Stored as | Rule |
|---|---|---|
| `user_id` (argument, result and each event) | `customer_id` | The business customer id in Customer_Id_Format, the same value as `customer_id` of `get_customer_metrics`. Example `CUST-0001`. |
| `event_type` | `event_type` | One of the nine values |
| `timestamp` | `timestamp` (BSON date) | ISO-8601 UTC with `Z` |
| `metadata` | `metadata` | Section 12 |
| not output | `event_id` | Internal. The strict result schema would reject it. |

- Only the Activity_Service maps `user_id` to `customer_id` on input and back on output.
- The service token `sub` (a Host user UUID or `datamind-host`) is never used as a data filter and never fills `user_id`. Python uses it only for logging and correlation, and uses `role` for RBAC.
- Output events hold only `user_id`, `event_type`, `timestamp` and `metadata`. Results are ordered by `timestamp` descending, with equal timestamps ordered by `event_id` ascending (Req 15.10). `returned` equals the number of events. `event_counts` comes from an aggregation over every matching event, not the returned page.

## 7. Subscription lifecycle and the Active_Predicate

### 7.1 Active_Predicate

A subscription is active on UTC date `D` if and only if:

```text
start_date <= D
AND (end_date IS NULL OR end_date >= D)
AND (cancelled_at IS NULL OR cancelled_at > D)
```

`end_date` is inclusive. `cancelled_at` is the date on which the cancellation takes effect, so a cancelled subscription is not active on its `cancelled_at` date (Req 4.15).

This one predicate is used by `monthly_spend`, `customers.status`, the `churned` rule and the D8 eligibility at `T`.

It has exactly two implementations:

| Implementation | Location |
|---|---|
| Python reference `is_active_on(sub, day)` | `server/app/domain/status_rules.py` (Status_Rules module) |
| SQL constant `ACTIVE_ON_DATE_SQL`, alias `s`, parameter `%(day)s` | `server/app/domain/sql_fragments.py` |

The Customer_Repository, the Consistency_Checker and any exporter or materialiser SQL that needs the predicate import the SQL constant. No other module holds a copy. Two drift tests enforce this (Req 4.15, design 11.2):

1. A unit test without a database scans `server/app/`, `server/scripts/` and `server/migrations/` by AST (Python imports) and text search (Python, SQL and JSON files). It asserts that each module that needs the predicate imports `ACTIVE_ON_DATE_SQL`, and that no file other than `sql_fragments.py` and `status_rules.py` contains the column pattern of the predicate (`start_date <=`, `end_date IS NULL`, `cancelled_at IS NULL` or `cancelled_at >` in one expression).
2. A database parity test evaluates the SQL constant and `is_active_on` on a table of edge cases (start = D, end = D, end = D−1, cancelled_at = D, cancelled_at = D+1, start = D+1, and every combination of NULL `end_date` and NULL `cancelled_at`) and asserts identical results row by row.

For the overlap check the SQL fragment `EFF_END` gives the exclusive effective end of a row: `COALESCE(LEAST(end_date + 1, cancelled_at), 'infinity'::date)`.

### 7.2 Lifecycle

| Change | Current row | New row | Event (`billing_action`) |
|---|---|---|---|
| Start (first row of a customer) | none | opened with `start_date` = start date | `subscription_started` |
| Renewal | `end_date` = change date − 1 day, `status` = `expired` | opened with `start_date` = change date and the new `term_months`, `monthly_price`, `subscription_type` | `renewed` |
| Upgrade | same as renewal | same as renewal | `upgraded` |
| Downgrade | same as renewal | same as renewal | `downgraded` |
| Cancellation | `cancelled_at` = change date, `status` = `cancelled` | none | `cancelled` |

- Each change emits exactly one `billing_update` event, dated on the change date, with the matching `billing_action` (Req 4.16).
- `customers.churned_at` equals `cancelled_at` of the customer's last subscription (highest `start_date`, then numeric `id`) when that subscription is cancelled. Otherwise it is NULL.
- At most one subscription per customer is active on any UTC date.

### 7.3 `subscriptions.status` at `A`

| Value | Rule |
|---|---|
| `active` | if and only if the Active_Predicate holds on `A` |
| `cancelled` | if and only if `cancelled_at` is not NULL and `cancelled_at <= A` |
| `expired` | every other case |

Both invariants of this section are checked by a test and by the Consistency_Checker checks 6 and 7 (Req 4.17).

## 8. Time windows

All timestamps are UTC. Every date window is evaluated on the UTC calendar date of the timestamp (Req 4.18). `A` is the As_Of_Date.

| Window | Dates `d` | Used by |
|---|---|---|
| 90-day | `A − 90 days < d <= A` (A inclusive, A − 90 days exclusive) | `support_tickets_90d`, `support_requests` |
| 30-day | `A − 30 days < d <= A` | `login_frequency`, `usage_score`, the `at_risk` failed-payment and downgrade test |
| Nothing after `A` | no event, transaction or subscription change dated after `A` is counted by any derived value (metrics, statuses, Rule_V1, label, checks) | every derived field and check |

In date terms the first date of the 90-day window is `A − 89 days` and of the 30-day window `A − 29 days` (design 10.1, `Windows`).

`last_login_days`:

```text
last_login_days = min(3650, max(0, A - date(latest login event on or before A)))
                  or, when the customer never logged in,
                  min(3650, max(0, A - signup_date))
```

Other window rules:

- These windows are the single definition used by the Status_Rules module, the Metrics_Materializer, the Customer_Repository and the Consistency_Checker.
- The signup `date_range` filter of `get_customer_metrics` is inclusive and independent of `A`. Each bound is optional, as in the contract (Phase 4 decision UI-1, 2026-12-24):
  - `start` only keeps `signup_date >= start`;
  - `end` only keeps `signup_date <= end`;
  - both keep `signup_date` between them, and then the range may span at most 365 days with `start` not after `end`;
  - `{}` applies no date filter.
  - An explicit `null` bound is refused. The echoed `date_range` holds exactly the supplied bounds (`null` when no range was supplied).
- Activity `timestamp_range` (D6, Req 15.8):
  - Both supplied bounds are inclusive. A bound without an offset is UTC. A bound with an offset is converted to UTC.
  - When `timestamp_range` is absent, only events at or before 23:59:59.999 UTC on `A` match (the as-of cap). This is how the Activity_Repository reads D6's "full history up to the as-of time": the as-of time is the end of the UTC day `A`.
  - An empty `timestamp_range` (`{}`) has no bound and is read exactly like an absent range, with the as-of cap (Phase 4 decision UI-2, 2026-12-24).
  - When `timestamp_range` is supplied with at least one bound, only the supplied bounds apply and there is no implicit as-of cap. A range without `end` has no upper limit. Python adds no stricter range limit than the contract. This read path returns stored events; it computes no derived value, so the "Nothing after `A`" rule above does not apply to it. The generator writes no event after `A`, so on a generated dataset both readings return the same events.

## 9. Derived fields

Rounding follows section 15. `A` is the As_Of_Date.

| Field | Formula | Rounding |
|---|---|---|
| `tenure_months` | `min(600, max(0, whole_months(created_at, min(coalesce(churned_at, A), A))))` | integer |
| `monthly_spend` | `monthly_price` of the subscription active on `A` under the Active_Predicate, ordered by (`start_date` DESC, numeric id DESC) with limit 1. 0 when none is active. | `Decimal`, two decimals, no SQL rounding |
| `support_tickets_90d` | `customer_metrics.support_requests` = count of the customer's `support_ticket` events in the 90-day window | integer |
| `last_login_days` | section 8 | integer |
| `contract_months` | `term_months` of the subscription with the highest (`start_date`, numeric `id`) | integer: 1, 12, 24 or 36 |
| `last_login_date` | date of the latest `login` event on or before `A`, or NULL | date |
| `last_activity_date` | date of the latest event of any type on or before `A`, or NULL | date |
| `login_frequency` | `login_30 * 7 / 30`, where `login_30` is the count of `login` events in the 30-day window (logins per week) | exact integer arithmetic, then `ROUND_HALF_EVEN` once to two decimals |
| `purchase_count` | count of the customer's transactions with `transaction_status = 'completed'` and `transaction_date` on a UTC date `<= A`. 0 when none. | integer |
| `total_spending` | sum of `amount` of the same transactions. 0 when none. | exact `Decimal` sum, two decimals |

`whole_months` (design 10.1):

```python
def whole_months(start: date, end: date) -> int:
    m = (end.year - start.year) * 12 + end.month - start.month
    return max(0, m - (1 if end.day < start.day else 0))
```

`login_frequency` in code (design 10.1):

```python
login_frequency = Decimal(div_round_half_even(login_30 * 7 * 100, 30)).scaleb(-2)
```

The cap of 600 on `tenure_months` is the contract maximum (design 11.3).

## 10. `usage_score`

An engagement index from 0 to 100 over the 30-day window (D7 9.1). The weights and the constant `K` are the initial values of design 10.1, fixed here as required by Req 4.4 and D7 9.3.

Event weights (events of these five types only, counted in the 30-day window):

| Event type | Weight |
|---|---|
| `page_view` | 1 |
| `dashboard_view` | 2 |
| `report_export` | 5 |
| `api_call` | 1 |
| `feature_usage` | 3 |

`login`, `logout`, `support_ticket` and `billing_update` events have no weight.

```text
points = sum(weight[event_type] for each such event in the 30-day window)
K      = 60
usage_score = 100 * points / (points + K)
```

Exact computation (design 10.1, 8.2):

```python
USAGE_WEIGHTS = {"page_view": 1, "dashboard_view": 2, "report_export": 5, "api_call": 1, "feature_usage": 3}
USAGE_K = 60
def usage_score(points: int) -> Decimal:
    hundredths = min(10000, div_round_half_even(10000 * points, points + USAGE_K))
    return Decimal(hundredths).scaleb(-2)      # for example Decimal("45.45")
```

| Item | Value |
|---|---|
| Window | 30-day window of section 8 |
| Rounding | `ROUND_HALF_EVEN`, once, to two decimals. The ratio is an exact integer division, so no float or decimal-context precision is involved. |
| Zero events | `points = 0` gives `0.00` |
| Clamp | Result is limited to 0 to 100 (`min(10000, ...)` in hundredths). The formula never exceeds 100, so the clamp is a guard. |

## 11. Status rules and Rule_V1

The Status_Rules module (`server/app/domain/status_rules.py`) is the single implementation of `customers.status`, `usage_score`, `last_login_days` and Rule_V1. The Generator and the Metrics_Materializer both import it. No other module re-implements these rules (Req 4.5).

### 11.1 Customer status at `A` (D7 9.3)

| Status | Rule |
|---|---|
| `churned` | no subscription is active on `A` under the Active_Predicate. `churned_at` is the date the cancellation took effect. |
| `at_risk` | an active subscription, plus a `failed` transaction dated in the 30-day window, or a `billing_update` event with `billing_action = 'downgraded'` in the 30-day window |
| `active` | every other customer with an active subscription |

"Inactive" (PRD FR-02 dashboard figure) is a non-churned customer with `last_login_days` above 30. It is derived and never stored as a status.

### 11.2 Rule_V1 (`rule-v1`, D7 9.3)

```text
high   : last_login_days > 30 OR support_tickets_90d >= 8
medium : last_login_days > 14 OR support_tickets_90d >= 4 OR usage_score < 40
low    : otherwise
```

`high` is tested first, then `medium`. `support_tickets_90d` here is `support_requests` of the materialiser.

- Rule_V1 is an interim, documented rule. It is never presented as an ML prediction. The schema resource, the domain context and the REST field `churnRiskSource` call its source `rule`.
- In Phase 3 `active_model_version` is `None` until a model is promoted in Phase 5. No `churn_predictions` row matches, so the `churn_risk` of every customer comes from `customer_metrics.rule_churn_risk` and its source is always `rule`.
- After batch scoring with a promoted model, the effective `churn_risk` comes from `churn_predictions` and the source switches to `model`. That wire field is FC-01, which is not approved.
- Design note (design): with the daily means of design 7.6 an average customer scores near 45 to 50, so the threshold 40 separates the lower tail. This is a design target, not a result.

## 12. MongoDB `activity_events`

### 12.1 Document shape

```json
{
  "_id": "<ObjectId, generated by the server>",
  "event_id": "EVT-00000001",
  "customer_id": "CUST-0001",
  "event_type": "login",
  "timestamp": "<BSON date, UTC, millisecond precision>",
  "metadata": { "channel": "web" }
}
```

| Field | Type | Rule |
|---|---|---|
| `event_id` | string | Event_Id_Format, at most 64 characters, unique. Never output. |
| `customer_id` | string | Customer_Id_Format. Carried on the wire as `user_id` (D5). |
| `event_type` | string | one of the nine values |
| `timestamp` | BSON date | UTC, millisecond precision. Output as ISO-8601 with `Z`. |
| `metadata` | object | rules in 12.3 |

### 12.2 Event types and required metadata (D6, Req 4.6)

| Event type | PRD event (section 10.2) | Required metadata | Notes |
|---|---|---|---|
| `login` | `login` | `channel` in `web`, `api`, `mobile` | Source for `last_login_date` and `login_frequency` |
| `logout` | `logout` | `channel` in `web`, `api`, `mobile` | |
| `page_view` | customer behaviour (PRD 5.4) | `channel` in `web`, `api`, `mobile` | Weighted in `usage_score` |
| `dashboard_view` | customer behaviour | `channel` in `web`, `api`, `mobile` | Weighted in `usage_score` |
| `report_export` | customer behaviour | `channel` in `web`, `api`, `mobile` | Weighted in `usage_score` |
| `api_call` | customer behaviour | `channel` in `web`, `api`, `mobile` | Weighted in `usage_score`. The generator always writes `api` (design 7.6). |
| `feature_usage` | customer behaviour | `feature` (string), `channel` in `web`, `api`, `mobile` | Weighted in `usage_score` |
| `support_ticket` | `support_request` | `ticket_category` (string), `priority` in `low`, `medium`, `high` | Source for `support_tickets_90d`. No free-text body (risk R3). |
| `billing_update`, `billing_action` = `purchase` | `purchase` | `billing_action`, `transaction_id` (`^TXN-[0-9]{6,}$`), `amount` (BSON decimal128, a number on the wire) | One event per `completed` transaction, same timestamp and amount. No event for `refunded` or `failed`. |
| `billing_update`, other `billing_action` | `subscription_activity` | `billing_action` in `subscription_started`, `renewed`, `upgraded`, `downgraded`, `cancelled` | Mirrors `subscriptions` changes. `cancelled` events are excluded from every ML feature (D8). |

Every required key holds a string. A document of a listed event type that lacks its required keys, or holds a value outside the listed values, is refused (Req 4.7, Req 9.17). `ticket_category` has no fixed enum in D6. The generator writes the six values `billing`, `technical`, `account`, `data_quality`, `feature_request`, `outage` (design 7.6). `feature` values written by the generator are `report_builder`, `segment_explorer`, `forecasting`, `alerts`, `data_export`, `dashboards`, `api_console`, `scheduling` (design 7.6).

### 12.3 Metadata rules (D6, Req 4.7)

- Keys: at most 64 characters, counted as Unicode code points, of any kind. The contract sets no minimum length, so the empty key is not refused by the validator (the generator never writes one). The dictionary sets no narrower character set than the contract, and no restriction beyond what MongoDB itself forbids in field names. If MongoDB 8.0.40 refuses a field name, that is a storage constraint, not a contract narrowing. The first integration run records the server's behaviour (see section 16).
- Values: a string of at most 200 characters, a number, a boolean or null.
- No nested objects or arrays. No personal data.
- Anchored patterns only for id formats (`\z` at the end, so `"EVT-12345678\n"` is refused).
- A `purchase` `amount` is stored as BSON decimal128 created from the canonical two-decimal text. Decimal128 keeps the scale, so `99.50` reads back as `99.50`. The pipeline contains no binary float. The service emits it to the wire as a JSON number.
- Timestamps are stored as UTC BSON dates with millisecond precision and output as ISO-8601 strings ending in `Z`.

### 12.4 Indexes

| Name | Key | Options |
|---|---|---|
| `_id_` | `{_id: 1}` | default |
| `customer_id_1_timestamp_-1` | `{customer_id: 1, timestamp: -1}` | |
| `event_type_1_timestamp_-1` | `{event_type: 1, timestamp: -1}` | |
| `event_id_1` | `{event_id: 1}` | `unique: true` |

### 12.5 Validator summary

The validator file is `server/migrations/mongodb/activity_events.validator.json` (written in P3-06 and applied by `python -m scripts.mongo_setup` as `activity_owner`). Users: `activity_owner` holds `dbAdmin`; `activity_loader` holds the custom role `activityEventWriter` (`find`, `insert`, `update`, `remove` on `activity_events` only, because the built-in `readWrite` also grants `createIndex`, `dropIndex` and `dropCollection`); `activity_reader` holds `read`. The design (design 3.2.2) specifies:

- `validationLevel: strict`, `validationAction: error`.
- Top level: required `event_id`, `customer_id`, `event_type`, `timestamp`, `metadata`. No other field except `_id`.
- Id patterns for `event_id` (`^EVT-[0-9]{8,}\z`) and `customer_id` (`^CUST-[0-9]{4,}\z`).
- `event_type` enum of the nine values. `timestamp` has `bsonType: date`.
- `metadata`: every key must match the whole-key pattern `(*UTF)\A[\s\S]{0,64}\z` (the `(*UTF)` verb makes MongoDB count code points, not bytes; section 16 item 1). A key that does not match is refused by `additionalProperties: false`. Values have `bsonType` in string, double, int, long, decimal, bool or null, with `maxLength: 200`.
- `oneOf` with six mutually exclusive branches that require the metadata of section 12.2: (1) `login`, `logout`; (2) `page_view`, `dashboard_view`, `report_export`, `api_call`; (3) `support_ticket`; (4) `billing_update` with a `billing_action` other than `purchase`; (5) `billing_update` with `billing_action` `purchase`; (6) `feature_usage`. A document that satisfies no branch is refused.
- `purchase` `amount` must be `bsonType: decimal`.

## 13. Data minimisation rules (service layer)

Repositories return raw values internally. The services minimise before any data leaves Python (design 12.1, Req 4.14).

| Rule | Definition |
|---|---|
| Masked_Email | first character of the local part, then `***@`, then the domain. The local part is everything before the last `@`. The result must match `^[^\s@]\*\*\*@[^\s@]+\.[^\s@]+$`. Example: `priya.sharma@example.com` becomes `p***@example.com`. |
| Contact-name shortening | Trim and collapse whitespace (split on any whitespace). The last token is the surname, the first token is the given name. Two or more tokens: `"<given> <first letter of surname>."`. Example: `Priya Sharma` becomes `Priya S.`, and `Mary Ann Lee` becomes `Mary L.`. One token: the word only, with no initial. |
| Length limits | The given name is cut to 196 characters so the result stays within the contract limit of 200 (design). A single token is cut to 200 characters (design). |
| Case | Names are not case-changed. |
| Errors | An empty name or an unmaskable email raises an error that carries only the field name. |
| Database guard | An empty `contact_name` after trimming is refused by `customers_contact_name_ck`. The email format check refuses a value that cannot be masked. |

Only emails on `example.com`, `example.org` and `example.net` exist in the synthetic data.

## 14. Canonical file formats

The formats are implemented once in `server/app/domain/formats.py` and `server/app/domain/dataset_files.py`. The Generator, the exporters and the loaders' verification step import them (design 8). Rows of every file are in the order below.

### 14.1 CSV files

Encoding UTF-8 without BOM, LF line endings only, a header row first. Files are written in binary mode with explicit `\n`.

| File | Columns, in order | Row order |
|---|---|---|
| `customers.csv` | `id,name,contact_name,email,segment,industry,region,seats,status,created_at,churned_at` | numeric Id_Sequence of `id` |
| `subscriptions.csv` | `id,customer_id,subscription_type,term_months,monthly_price,start_date,end_date,status,cancelled_at` | numeric Id_Sequence of `id` |
| `transactions.csv` | `id,customer_id,subscription_id,amount,transaction_date,transaction_status` | numeric Id_Sequence of `id` |

Field rules:

| Type | Text |
|---|---|
| NULL | empty unquoted field. A NOT NULL text column is non-empty by `CHECK`, so an empty field always means NULL. |
| Quoting | RFC 4180 quoting only for a field that contains a comma, a quote or a line break. The field is wrapped in `"` and each `"` is doubled. |
| Money and decimals | fixed two-decimal text with `.`, no exponent, no sign, no thousands separator. Example `1234.50`. |
| Integers | base 10, no leading zeros |
| Booleans | `true` or `false`. None of the three CSV files has a boolean column. |
| Dates | `YYYY-MM-DD` |
| Timestamps | UTC `YYYY-MM-DDTHH:MM:SS.mmmZ` with milliseconds. Only `transactions.transaction_date`. |

### 14.2 JSONL file

`activity_events.jsonl`: one JSON object per line.

- Keys per line, sorted: `customer_id`, `event_id`, `event_type`, `metadata`, `timestamp`. (The file uses the stored name `customer_id`, not the wire name `user_id`.)
- Object keys sorted at every level. Separators `,` and `:` with no spaces. `ensure_ascii` true. LF line endings.
- `timestamp` is the canonical UTC string `YYYY-MM-DDTHH:MM:SS.mmmZ`.
- `amount` is a JSON number token with exactly two decimals, written from a `Decimal` by the one shared function (`12.50`, `100.00`, never `12.5`, `100.0`, an exponent or a binary float).
- Event order: (`timestamp`, numeric Id_Sequence of `event_id`).

### 14.3 Manifest

`manifest.json` is defined in `docs/data/dataset.md` section 9.

## 15. Numeric policy

One policy for the Generator, the PG_Loader, the Event_Loader, the Metrics_Materializer, the exporters, the Consistency_Checker and the repositories (Req 4.25, design 8.7).

| Rule | Detail |
|---|---|
| Money type | Every money value (`monthly_price`, `amount`, `monthly_spend`, `total_spending`, `total_monthly_spend`) is a Python `Decimal`. No binary floating-point value is used to generate, store, compare or serialise currency. Floats exist only for probabilities, the Latent_Risk and the activity level. |
| Rounding mode | `ROUND_HALF_EVEN` (banker's rounding), named once as `MONEY_ROUNDING`. It is passed explicitly to every `quantize` call. The thread-global `decimal` context is never relied on. |
| Precision | Internal values keep full precision (exact integers or `Decimal`). Rounding happens once, at the persistence or serialisation boundary: before a SQL parameter is bound, before a file is written, and before a service turns a value into a number. |
| Two decimals | Money, `usage_score`, `login_frequency`, `avg_monthly_spend` and `avg_usage_score` are rounded to two decimals. |
| Ratios | `usage_score` = `div_round_half_even(10000 * points, points + 60)` hundredths. `login_frequency` = `div_round_half_even(login_30 * 7 * 100, 30)` hundredths. Averages = `div_round_half_even(sum_hundredths, customers)`. These are exact integer operations. |
| PostgreSQL | `round()` and the `numeric(p,2)` cast round half away from zero (`0.125` becomes `0.13`), which differs from `ROUND_HALF_EVEN` (`0.12`). PostgreSQL never rounds in Phase 3. No SQL statement rounds, divides or averages money or scores. SQL stores values that Python already quantized, compares them, and computes exact `sum()` and `count()`. A unit test scans the SQL constants for `round(`, `avg(`, `trunc(`, `::numeric(`, `::float` and `/` between money operands. |
| MongoDB | A purchase `amount` is stored as BSON decimal128 built from the canonical two-decimal text. The exporter reads it back with `Decimal128.to_decimal()`. |
| Files | JSONL and CSV text is produced from `Decimal`, never from `float`. The formatter `fmt_money` refuses a float (`TypeError`) and refuses a value that is not exactly two decimals (`ValueError`). |
| JSON numbers | Money becomes a JSON number only at the Customer_Service and Activity_Service output boundary, from the already rounded two-decimal `Decimal` (Req 22.10). |
| Checksum | The Dataset_Checksum cannot depend on floating-point behaviour or on the Python version. |

## 16. Open points

1. **MongoDB field-name behaviour (design Open issue 2), observed on MongoDB 8.0.40 in P3-06 (2026-12-24).** The validator does not narrow the contract. Results of real inserts as `activity_test_loader` into `datamind_activity_test.activity_events`, each read back:
   - Stored and read back intact: `a.b`, `$x`, the empty key `""`, `a$b`, `x.`, `.x`, `$`, `a-b`, `a b`, `ключ`, `キー`, 64 × `é`, 64 × `キ`, 64 emoji.
   - Refused: a key containing NUL (`a\x00b`), by the PyMongo driver before it reaches the server (`InvalidDocument`; BSON field names cannot contain NUL). This is a storage constraint, not a contract narrowing.
   - Key length: MongoDB's `$jsonSchema` `patternProperties` regex counts **bytes** unless the pattern starts with the PCRE verb `(*UTF)`. Without it, 33 × `é` (66 bytes) was refused. The validator therefore uses `(*UTF)\A[\s\S]{0,64}\z`, which counts Unicode code points like the contract: 64 characters of any script pass and 65 are refused. `maxLength` on values already counts code points (200 × `é` accepted, 201 refused).
   - Only Phase 3 code paths with fixed field names read metadata (`metadata.billing_action`, `metadata.transaction_id`, `metadata.amount`); no query builds a path from a metadata key.
2. **Python 3.11 is not verified.** Byte identity of the generator was verified in P3-05 on Python 3.12.10 (server venv) and 3.14.10 (and 3.15.2 for information). Python 3.11 is not installed, so its verification is pending; CI after Phase 6 is the first 3.11 evidence (see `docs/data/dataset.md` section 3.3).
