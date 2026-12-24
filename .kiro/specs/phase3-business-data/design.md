# Design Document: phase3-business-data

Spec: `phase3-business-data`. Branch: `feat/phase3-data` (local only, W-08). Requirements: `requirements.md` (26 requirements). Contract v1.1.0 is unchanged.

Requirement ids are written `(Req N.M)`, meaning Requirement N, acceptance criterion M. "Design target" marks a number chosen here as a starting value. Targets are not results, and every realised figure must be copied from script output (Req 7.12, 20.6).

## 1. Overview

### 1.1 Goals

1. Give the Python service two business stores that agree: PostgreSQL `datamind_business` (customers, subscriptions, transactions, metrics, predictions, dataset metadata) and MongoDB `datamind_activity` (behavioural events), joined by `customer_id` (D5, D7, D9).
2. Make the data reproducible. One seeded generator writes five canonical files with a checksum. Loaders, exporters and a verify command prove that both stores hold exactly those bytes (Req 7, 8, 10).
3. Make the schema and the privileges reproducible with forward-only SQL migrations and one idempotent mongo setup command (Req 5, 6, 9).
4. Give the future MCP tools and REST endpoints one safe read path: repositories return raw records through bound parameters, services shape them into contract DTOs and own masking (Req 14, 15, 22, 23).
5. Keep destructive work away from development data: dedicated test databases, an allowlist harness, and one privileged reset command (Req 12, 25).

### 1.2 Scope

| In Phase 3 | Out of Phase 3 |
|---|---|
| Data dictionary and dataset specification documents | MCP tool registration (Phase 4) |
| PostgreSQL migrations, roles, privileges, role settings | `/internal/v1` REST endpoints and camelCase DTOs (Phase 6) |
| Generator, PG and event loaders, Mongo setup, materialiser, reset, consistency check, verify | ML training, `churn_predictions` content, model registry (Phase 5) |
| Metadata, customer and activity repositories | RBAC (the Host and the Phase 4 adapter) |
| Customer and activity services, DTOs, masking | Frontend |
| Provisioning extension and credential separation | Contract changes, `churn_risk_source` in any contract DTO (FC-01 is not approved) |
| Integration tests on dedicated test databases | Any GitHub operation, push, CI run (W-08) |

The approval edits to planning documents (Req 1 to 3) are documentation work. Section 18 lists them as a checklist. This design does not perform them.

### 1.3 How the design satisfies D5 to D10

| Decision | Where it lands |
|---|---|
| D5 `user_id` ↔ `customer_id` | The Activity_Service is the only place that maps. Mongo stores `customer_id`. No service function accepts a token or `sub` (Req 23.2). Section 12. |
| D6 event enums and metadata rules | `$jsonSchema` validator with an anchored `patternProperties` key rule (no narrower than the contract) and event-type `oneOf` branches (section 3.2.2). Generator emits only the nine types (section 7). |
| D7 tables and fields | DDL in section 3.1. Derived fields come from one SQL view of the customer, built from one shared SQL fragment (section 11.2). Rules live only in `app/domain/status_rules.py`. |
| D8 label and leakage | Dataset_Specification text. The generator makes `churned_at` only in the hazard step and never stores the latent value (section 7.5). |
| D9 stores and roles | Privilege matrix in section 3.1.4. Runtime uses only the Analytics_Role and the Activity_Reader_User. Script credentials sit in `server/.env.scripts`. |
| D10 same service layer for MCP and REST | Services expose plain functions with typed results. Phase 4 and Phase 6 adapters call them (section 12). |

### 1.4 W-08

No design step uses `git fetch`, `pull`, `push`, a pull request or a remote CI run. Everything here is local: files, local databases, local commits. CI (`.github/workflows/ci.yml`, Python 3.11, `flake8 .`, `black --check --diff .`, `mypy`, `pytest`, all in `server/`) will run the new code after Phase 6. The design keeps the code compatible with Python 3.11 syntax and does not edit `ci.yml`, because the existing commands already cover `server/scripts` once `mypy.ini` lists it (section 2.4). W-08 prohibits GitHub operations, not local cross-version testing: section 16.7 verifies the generator on the locally installed interpreters (3.12, 3.14) and, with the Project Owner's authorisation, on a side-by-side Python 3.11, and records an explicit pending verification if 3.11 cannot be installed safely. Integration tests skip when variables are missing, so CI without databases stays green.

### 1.5 Reuse of P3-01 and P3-08

- P3-01: `scripts/dev-db/*.ps1` and `provision.py` stay the only way to create servers, roles, users and databases. Section 4 extends `provision.py` in place and keeps the 15 existing verify checks (two of them change from "empty" to strict allowlists, section 4.5; the total becomes 25).
- P3-08: `app/repositories/connections.py` is not changed. Repositories take a `DatabaseConnections` object and use `connections.postgres` (pool as `datamind_analytics_ro`, `default_transaction_read_only=on`, `statement_timeout` from settings) and `connections.mongo` (client as `activity_reader`). They are synchronous. Async callers use `run_blocking(func, timeout_s)` from that module. Scripts do not use the pool: they open their own short-lived connections with their own roles.

### 1.6 Decision register

Choices the requirements left open, with the section that explains each.

| # | Decision | Section | Satisfies |
|---|---|---|---|
| 1 | Scripts run as `python -m scripts.<name>` from `server/`; shared rules in `app/domain/`; `mypy.ini` adds `scripts` | 2.3, 2.5 | 4.15, 20.3 |
| 2 | Dates are `date` columns; `transaction_date` is `timestamptz(3)`; money is `numeric(12,2)` | 3.1.1 | 4.20, 13.2 |
| 3 | At-most-one-active-subscription is a checker and test invariant, not an exclusion constraint (no `btree_gist`) | 3.1.3 | 4.17 |
| 4 | Role settings per database (`ALTER ROLE ... IN DATABASE`) | 3.1.6 | 6.5, 21.3 |
| 5 | Mongo metadata keys: `patternProperties` `\A[\s\S]{0,64}\z` + `additionalProperties:false`; no character-set narrowing; no `$`/`.` restriction (no code builds a query path from a metadata key); whole-value `\z` anchors | 3.2.2 | 9.4, 9.15 |
| 6 | Provisioning changes a password only when login with the stored one fails | 4.1 | 21.7 |
| 7 | Scripts read variables env, then `.env.scripts`, then `.env` (runtime names only), then the devtools file, which holds the same variable names | 5.2 | 18.1, 5.12 |
| 8 | `--profile dev|test` selects the variable set and allowlist | 5.3 | 25 |
| 9 | Advisory lock key `0x444D4D4947`; scanner refuses transaction-control statements too | 6 | 5.19, 5.23 |
| 10 | History window is the versioned constant `HISTORY_MONTHS = 24`, bound into `generator_version`; no flag, no setting | 7.1, 7.2 | 7.4 |
| 11 | RNG: Mersenne Twister, own helpers, per-customer substreams from SHA-256, no libm functions | 7.2 | 7.22, 7.23 |
| 12 | Ids assigned in a post-pass; event ids follow (timestamp, customer, ordinal) | 7.7 | 7.1, 4.19 |
| 13 | No pre-churn activity decay; behaviour depends on the latent value only | 7.4 | 4.21 |
| 14 | `amount` JSONL text is fixed two-decimal text produced from `Decimal`; stored in MongoDB as BSON decimal128 created from that text (replaces the earlier `repr(float)` / double decision) | 8.3, 3.2.2 | 4.20, 9.16, 10.9 |
| 15 | `dataset_version = "ds-" + first 12 hex of the checksum` | 3.1.2 | 8.4 |
| 16 | Loaders use `COPY` with fixed columns and map errors to table, constraint, id | 9.1 | 8.5, 8.8 |
| 17 | Event loader cleanup deletes by the run's `event_id` set | 9.2 | 10.2 |
| 18 | Mongo setup drops unexpected indexes and recreates one whose options differ | 9.3 | 9.6 |
| 19 | Materialiser streams events from MongoDB sorted by the index and applies `Status_Rules` in Python | 10.1 | 11 |
| 20 | `--seed` and `--as-of` are required for reset | 10.2 | 12.5 |
| 21 | Exit codes 0, 1, 2 for every command | 10 | 13.8 to 13.11 |
| 22 | `verify_dataset` compares exports with the metadata checksum and with a regenerated dataset | 10.4 | 8.7, 10.4 |
| 23 | Customer page and summary: two queries in one `REPEATABLE READ` transaction; derived fields in SQL | 11.3 | 14.12, 14.15 |
| 24 | `by_status` always has the three keys; averages computed in Python from exact SQL sums and rounded once to two decimals with `ROUND_HALF_EVEN` | 11.3, 8.7 | 14.12 |
| 25 | Inner joins on metrics (same As_Of_Date) and subscriptions; gaps surface in the checker | 11.3 | 14.13 |
| 26 | Activity repository entry takes one mapping so unknown keys are detectable | 11.4 | 15.15 |
| 27 | DTO key sets tested against the contract file; `churn_risk_source` returned beside the DTO | 12.2, 12.3 | 22.2, 22.5 |
| 28 | Import boundary extended to `scripts/` and to dynamic imports | 13 | 24 |
| 29 | Standard-library seeded randomized tests, no Hypothesis | 16.2 | 16.2 |
| 30 | Provisioning verify uses strict allowlists (not "empty") for both business databases and both activity databases; the check count is the one printed (30 on 2026-12-23) | 4.5 | 21.10 |
| 31 | One shared SQL Active_Predicate constant `ACTIVE_ON_DATE_SQL` (parameterised on the date) used by repository, checker and any SQL that needs it; Python `is_active_on` is the reference; two drift tests | 11.2 | 4.15, 16.16 |
| 32 | Separate test credentials: PostgreSQL `datamind_test_*` roles and MongoDB `activity_test_*` users; no cross `CONNECT`; role-set selected in migration 0002 by `current_database()` from two literal maps | 3.1.4, 3.1.5, 3.2.4, 4, 5 | 5.16, 6.16, 6.17, 21.2, 25.8 |
| 33 | Reset order: generate to staging, validate, then confirm and destroy; no-change-on-validation-failure; recovery by idempotent re-run | 2.2, 10.2 | 12.3, 12.6, 12.13 to 12.16 |
| 34 | Event-type-specific metadata by `oneOf` branches in the validator | 3.2.2 | 9.17 |
| 35 | Money is `Decimal`, `ROUND_HALF_EVEN` everywhere; SQL never rounds; averages and ratios rounded once at the boundary using exact integer division | 8.7 | 4.25 |
| 36 | Cross-interpreter determinism check (3.12 vs 3.14 now, 3.11 only with owner authorisation, otherwise recorded as pending); generator path is standard-library only | 16.7 | 7.23, 20.9 |
| 37 | Customer count 1 to 100,000 is a generator safeguard; ids widen naturally; no 9,999 limit | 7.1, 8 | 4.9, 4.19 |

## 2. Architecture

### 2.1 Component diagram

```mermaid
flowchart LR
  subgraph Stores["Local servers (scripts/dev-db)"]
    PG[(PostgreSQL 16.16)]
    MG[(MongoDB 8.0.40)]
  end
  subgraph PGdb["PostgreSQL databases"]
    BIZ[datamind_business]
    BIZT[datamind_business_test]
    HOST[datamind_host - Host only]
  end
  subgraph MGdb["MongoDB databases"]
    ACT[datamind_activity]
    ACTT[datamind_activity_test]
  end
  PG --- BIZ & BIZT & HOST
  MG --- ACT & ACTT

  PROV["scripts/dev-db/provision.py (superuser/admin)"] -->|roles, DBs, users, role settings| PG
  PROV -->|users| MG
  PROV -->|writes| ENVS["server/.env.scripts + devtools secrets"]
  PROV -->|writes| ENVR["server/.env (runtime URLs only)"]

  subgraph Scripts["server/scripts (CLI, python -m scripts.NAME)"]
    MIG[migrate]
    GEN[generate_dataset]
    LPG[load_postgres]
    LMG[load_mongo]
    MSET[mongo_setup]
    MAT[materialize_metrics]
    RST[reset_dataset]
    CHK[check_consistency]
    VER[verify_dataset]
  end
  ENVS --> Scripts
  ENVR --> CHK & MAT & VER

  MIG -->|Owner_Role| BIZ
  LPG -->|Loader_Role| BIZ
  MAT -->|Loader_Role| BIZ
  RST -->|Owner_Role TRUNCATE| BIZ
  CHK & VER -->|Analytics_Role| BIZ
  MSET -->|activity_owner dbAdmin| ACT
  LMG & RST -->|activity_loader readWrite| ACT
  MAT & CHK & VER -->|activity_reader read| ACT

  subgraph Domain["app/domain (stdlib only)"]
    SR[status_rules]
    FMT[formats, ids, constants]
    DF[dataset_files]
    SQLF[sql_fragments]
  end
  Scripts --> Domain

  subgraph App["Runtime app (FastAPI, P3-08)"]
    CONN[repositories/connections]
    REPO["repositories: metadata, customers, activity (raw records)"]
    SVC["services: customers, activity, minimisation (DTOs)"]
    FUT["Phase 4 MCP tools / Phase 6 REST (future)"]
  end
  REPO --> Domain
  SVC --> REPO
  FUT -.-> SVC
  REPO --> CONN
  CONN -->|Analytics_Role pool| BIZ
  CONN -->|activity_reader client| ACT
```

### 2.2 Sequence diagram: reset to verify

```mermaid
sequenceDiagram
  autonumber
  participant U as Operator
  participant R as reset_dataset
  participant PGo as PostgreSQL (owner)
  participant MGl as MongoDB (loader)
  participant G as generate_dataset
  participant LP as load_postgres (loader)
  participant LM as load_mongo (loader)
  participant M as materialize_metrics
  participant C as check_consistency
  participant V as verify_dataset

  U->>R: --confirm-business-db NAME --confirm-activity-db NAME --seed --as-of --customers
  R->>R: validate params, load credentials, allowlist (no store touched)
  R->>PGo: read-only pre-flight: current_database() == confirm? Host-table refusal
  R->>G: step 1: generate into staging dir (stores and output dir untouched)
  G-->>R: five staged files + dataset_checksum
  R->>R: step 2: re-read, re-hash, manifest, counts, id formats (any failure: delete staging, exit 1, nothing changed)
  R->>PGo: step 3a: repeat guards, ONE TRUNCATE of six tables RESTART IDENTITY (1 transaction)
  R->>MGl: step 3b: delete_many({}) on activity_events
  R->>LP: step 4: verify checksums, empty check, COPY x3 + dataset_metadata, commit
  R->>LM: step 5: verify checksums, empty check, insert_many ordered batches
  R->>M: step 6: read both stores, Status_Rules, upsert metrics, update status (1 txn)
  M-->>R: rows written, status changes (0 on fresh data)
  R->>C: step 7: seven named checks (Analytics + reader)
  C-->>R: exit 0
  R->>R: step 8: atomic swap of staging dir into the output dir
  R-->>U: counts, checksum, exit 0
  U->>V: later, non-destructive
  V->>V: export both stores, recompute checksum
  V->>V: compare with dataset_metadata and with a regenerated temp dataset
  V-->>U: exit 0 / 1 / 2
```

The destructive step comes last among the checks: nothing is emptied until the staged files exist and validate (Req 12.3, 12.6). A generation or validation failure never empties or modifies either store. The reset is not atomic across the two stores, because PostgreSQL and MongoDB cannot share a transaction. A failure from step 3 on may leave a store empty or partial. The command prints which store is in which state, and a re-run with the same parameters replaces everything with the same outcome (Req 12.13, 12.14; recovery in section 10.2).

### 2.3 Layering rule

| Layer | Location | May import | Returns |
|---|---|---|---|
| Domain | `server/app/domain/` | standard library only | pure functions, constants, frozen dataclasses |
| Scripts | `server/scripts/` | `app.domain`, `app.security.redaction`, drivers, standard library | exit codes and printed reports |
| Repositories | `server/app/repositories/` | `app.domain`, `connections`, drivers | Raw_Records (may hold personal data) |
| Services | `server/app/services/` | `app.repositories`, `app.domain`, pydantic | Contract_DTOs plus side attributes |
| Adapters (future) | `server/app/tools/`, `server/app/api/` | `app.services` only | MCP results, REST bodies |

Rules:

1. Scripts and `app` never import each other's upward layers. `app` never imports `scripts`. `scripts` never import `app.repositories.{metadata,customers,activity}` or `app.services`.
2. Nothing but `app/services` imports the three query repositories (Req 24.1). `app/main.py` and the health module may import `connections` only (Req 24.2).
3. The rules that both scripts and the app need (Status_Rules, id and file formats, the shared SQL fragment) live in `app/domain/`. One package, one implementation.
4. Scripts are CLIs run from `server/` as `python -m scripts.<name>` (decision: module form, because `pytest.ini` already sets `pythonpath = .`, so tests import `scripts.*` the same way and no `sys.path` edits are needed).

### 2.4 Module tree

```text
server/
  mypy.ini                      files = app, main.py, tests, scripts
  migrations/
    postgresql/
      0001_business_schema.sql  six tables, constraints, indexes (no grants)
      0002_table_privileges.sql idempotent REVOKE/GRANT for the role set that matches current_database() (dev or test map, both literal in the file)
    mongodb/
      activity_events.validator.json   $jsonSchema + validationLevel/Action
      activity_events.indexes.json     the three non-_id indexes
  scripts/
    __init__.py
    _cli_core.py      run_cli wrapper, ExitCode, ConfigError (standard library only, so the generator path imports no third-party module)
    _config.py        profiles, credential loading, allowlist guards, timeout parsing
    _db.py            psycopg/pymongo connect helpers, Maintenance_Session, error mapping
    _report.py        redacting printer (uses app.security.redaction) on top of _cli_core; no tracebacks
    _export.py        exporters (PostgreSQL to canonical CSV, MongoDB to canonical JSONL) for verify and tests
    migrate.py        Migration_Runner
    generate_dataset.py   Generator CLI (thin)
    gen/              generator internals
      __init__.py
      rng.py          seeded RNG helpers and substreams
      params.py       Generator_Parameters validation
      lists.py        built-in name, company, feature lists
      simulate.py     per-customer simulation (attributes, lifecycle, transactions, events)
      assemble.py     id assignment, ordering, reference metrics, statistics
    load_postgres.py  PG_Loader
    load_mongo.py     Event_Loader
    mongo_setup.py    Mongo_Setup_Command
    materialize_metrics.py   Metrics_Materializer
    reset_dataset.py  Reset_Command
    check_consistency.py     Consistency_Checker
    verify_dataset.py        repeatability verification
  app/
    domain/
      __init__.py
      constants.py    enums, id patterns, event types, filter values, limits, window sizes, HISTORY_MONTHS, GENERATOR_VERSION, MONEY_ROUNDING
      ids.py          make_id, id_sequence, sort keys
      formats.py      money (Decimal, ROUND_HALF_EVEN), date, timestamp, CSV row, canonical JSONL line
      status_rules.py Active_Predicate, windows, usage_score, Rule_V1, status, EventAccumulator
      sql_fragments.py shared SQL text (ACTIVE_ON_DATE_SQL, numeric id order); the only SQL copy of the Active_Predicate
      dataset_files.py write/read/hash files, manifest, Dataset_Checksum, atomic directory swap
    repositories/
      connections.py  (existing, unchanged)
      errors.py       RepositoryError, RepositoryValidationError
      records.py      frozen Raw_Record dataclasses with redacted repr
      metadata.py     Metadata_Repository
      customers.py    Customer_Repository
      activity.py     Activity_Repository
    services/
      errors.py       ServiceError (category + field only)
      minimisation.py mask_email, shorten_contact_name
      dto.py          strict pydantic Contract_DTOs and result models
      customers.py    Customer_Service
      activity.py     Activity_Service
  pytest.ini          adds `markers = destructive, final_gate` (only change)
  tests/              unit tests flat as today; tests/integration/ for destructive tests (section 16)
docs/data/
  data-dictionary.md  dataset.md  reset-runbook.md   (+ existing local-setup.md, updated)
```

### 2.5 Tooling coverage (Req 20.1, 20.3)

- `mypy.ini` changes `files = app, main.py, tests` to `files = app, main.py, tests, scripts`. `black` and `flake8 .` already walk the whole of `server/`, so `scripts/` needs no change there. `server/migrations/` holds no Python.
- The generator, the loaders and the materialiser contain no `# type: ignore`. Driver stubs: `psycopg` and `pymongo` ship typed packages, so strict mode works. If a driver call needs `Any`, the helper in `scripts/_db.py` hides it.
- `python_version = 3.11` stays. No syntax newer than 3.11 (no `type` statements, no PEP 695 generics, no nested same-quote f-strings).

## 3. Database architecture

### 3.1 PostgreSQL

#### 3.1.1 Type decisions

| Item | Decision | Reason |
|---|---|---|
| Ids | `text` with `CHECK` regexes | Ids are opaque strings in the contract. Ordering by numeric sequence uses `substr(id, 6)::numeric` (customers, prefix `CUST-`) or `substr(id, 5)::numeric` (`SUB-`, `TXN-`). The cast cannot fail because the CHECK guarantees digits. |
| Money | `numeric(12,2)`; `total_spending numeric(14,2)` | Exact cents. Contract caps monthly spend at 1,000,000. Python hands the database values already quantized to two decimals (`ROUND_HALF_EVEN`, section 8.7), so the column typmod never rounds. PostgreSQL `round()` and the `numeric(p,2)` cast round half away from zero, so Phase 3 SQL never rounds, divides or averages money. |
| Calendar facts | `date`: `customers.created_at`, `customers.churned_at`, `subscriptions.start_date`, `end_date`, `cancelled_at`, `customer_metrics.as_of_date`, `last_login_date`, `last_activity_date`, `dataset_metadata.as_of_date`, `snapshot_date` | The Active_Predicate, windows and the label all work on UTC dates. A date has no time-zone ambiguity. The column `created_at` keeps the D7 name although it holds a date. |
| Instants | `timestamptz(3)`: `transactions.transaction_date`; `timestamptz`: `dataset_metadata.generated_at`, `churn_predictions.scored_at`, `migration_history.applied_at` | A transaction must equal its purchase event timestamp to the millisecond (Req 13.2). Mongo dates have millisecond precision. |
| Booleans | `boolean` (`churn_predictions.will_churn`) | |
| Enums | `text` plus named `CHECK ... IN (...)` | Req 5.7. A CHECK is added by migration; a PostgreSQL enum type would need `ALTER TYPE` and is harder to roll forward. |
| Session time zone | Loaders and exporters run `SET TIME ZONE 'UTC'` on their own connection; `timezone = 'UTC'` is already in `postgresql.conf` (P3-01) | Canonical timestamps never depend on the server default. |

#### 3.1.2 DDL (file `0001_business_schema.sql`)

Constraint names are explicit so that tests and error messages can name them. No statement here needs superuser or an extension.

```sql
CREATE TABLE customers (
    id            text    PRIMARY KEY,
    name          text    NOT NULL,
    contact_name  text    NOT NULL,
    email         text    NOT NULL,
    segment       text    NOT NULL,
    industry      text    NOT NULL,
    region        text    NOT NULL,
    seats         integer NOT NULL,
    status        text    NOT NULL,
    created_at    date    NOT NULL,
    churned_at    date,
    CONSTRAINT customers_id_format CHECK (
        id ~ '^CUST-[0-9]{4,}$' AND id ~ '^[A-Za-z0-9_-]{1,64}$'),
    CONSTRAINT customers_name_ck CHECK (
        name ~ '[^[:space:]]' AND char_length(name) <= 200 AND name !~ '[[:cntrl:]]'),
    CONSTRAINT customers_contact_name_ck CHECK (
        contact_name ~ '[^[:space:]]' AND char_length(contact_name) <= 200
        AND contact_name !~ '[[:cntrl:]]'),
    CONSTRAINT customers_email_ck CHECK (
        char_length(email) <= 254
        AND email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'),
    CONSTRAINT customers_segment_ck  CHECK (segment  IN ('starter','growth','enterprise')),
    CONSTRAINT customers_industry_ck CHECK (industry IN
        ('fintech','healthcare','retail','manufacturing','logistics','education','saas')),
    CONSTRAINT customers_region_ck   CHECK (region   IN
        ('north_america','europe','apac','middle_east')),
    CONSTRAINT customers_status_ck   CHECK (status   IN ('active','at_risk','churned')),
    CONSTRAINT customers_seats_ck    CHECK (seats >= 0),
    CONSTRAINT customers_churn_after_signup_ck CHECK (churned_at IS NULL OR churned_at >= created_at)
);
CREATE INDEX customers_segment_idx    ON customers (segment);
CREATE INDEX customers_industry_idx   ON customers (industry);
CREATE INDEX customers_region_idx     ON customers (region);
CREATE INDEX customers_status_idx     ON customers (status);
CREATE INDEX customers_created_at_idx ON customers (created_at);

CREATE TABLE subscriptions (
    id                text         PRIMARY KEY,
    customer_id       text         NOT NULL REFERENCES customers (id) ON DELETE RESTRICT,
    subscription_type text         NOT NULL,
    term_months       smallint     NOT NULL,
    monthly_price     numeric(12,2) NOT NULL,
    start_date        date         NOT NULL,
    end_date          date,
    status            text         NOT NULL,
    cancelled_at      date,
    CONSTRAINT subscriptions_id_format CHECK (id ~ '^SUB-[0-9]{6,}$'),
    CONSTRAINT subscriptions_customer_id_format CHECK (customer_id ~ '^CUST-[0-9]{4,}$'),
    CONSTRAINT subscriptions_type_ck   CHECK (subscription_type IN ('monthly','annual','multi_year')),
    CONSTRAINT subscriptions_term_ck   CHECK (term_months IN (1,12,24,36)),
    CONSTRAINT subscriptions_type_term_ck CHECK (
        (subscription_type = 'monthly'    AND term_months = 1)
     OR (subscription_type = 'annual'     AND term_months = 12)
     OR (subscription_type = 'multi_year' AND term_months IN (24,36))),
    CONSTRAINT subscriptions_price_ck  CHECK (monthly_price >= 0 AND monthly_price <= 1000000),
    CONSTRAINT subscriptions_status_ck CHECK (status IN ('active','cancelled','expired')),
    CONSTRAINT subscriptions_end_after_start_ck CHECK (end_date IS NULL OR end_date >= start_date),
    CONSTRAINT subscriptions_cancel_after_start_ck CHECK (cancelled_at IS NULL OR cancelled_at >= start_date),
    CONSTRAINT subscriptions_cancelled_status_ck CHECK (status <> 'cancelled' OR cancelled_at IS NOT NULL)
);
CREATE INDEX subscriptions_customer_id_idx ON subscriptions (customer_id);

CREATE TABLE transactions (
    id                 text          PRIMARY KEY,
    customer_id        text          NOT NULL REFERENCES customers (id) ON DELETE RESTRICT,
    subscription_id    text          NOT NULL REFERENCES subscriptions (id) ON DELETE RESTRICT,
    amount             numeric(12,2) NOT NULL,
    transaction_date   timestamptz(3) NOT NULL,
    transaction_status text          NOT NULL,
    CONSTRAINT transactions_id_format CHECK (id ~ '^TXN-[0-9]{6,}$'),
    CONSTRAINT transactions_customer_id_format CHECK (customer_id ~ '^CUST-[0-9]{4,}$'),
    CONSTRAINT transactions_subscription_id_format CHECK (subscription_id ~ '^SUB-[0-9]{6,}$'),
    CONSTRAINT transactions_amount_ck CHECK (amount >= 0 AND amount <= 1000000),
    CONSTRAINT transactions_status_ck CHECK (transaction_status IN ('completed','refunded','failed'))
);
CREATE INDEX transactions_customer_id_idx     ON transactions (customer_id);
CREATE INDEX transactions_subscription_id_idx ON transactions (subscription_id);

CREATE TABLE customer_metrics (
    id                 bigint        GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    customer_id        text          NOT NULL UNIQUE REFERENCES customers (id) ON DELETE RESTRICT,
    as_of_date         date          NOT NULL,
    purchase_count     integer       NOT NULL,
    total_spending     numeric(14,2) NOT NULL,
    last_activity_date date,
    last_login_date    date,
    login_frequency    numeric(8,2)  NOT NULL,
    support_requests   integer       NOT NULL,
    usage_score        numeric(5,2)  NOT NULL,
    rule_churn_risk    text          NOT NULL,
    CONSTRAINT customer_metrics_customer_id_format CHECK (customer_id ~ '^CUST-[0-9]{4,}$'),
    CONSTRAINT customer_metrics_counts_ck CHECK (
        purchase_count >= 0 AND support_requests >= 0
        AND total_spending >= 0 AND login_frequency >= 0),
    CONSTRAINT customer_metrics_usage_ck CHECK (usage_score >= 0 AND usage_score <= 100),
    CONSTRAINT customer_metrics_risk_ck  CHECK (rule_churn_risk IN ('low','medium','high'))
);

CREATE TABLE churn_predictions (
    customer_id       text         NOT NULL REFERENCES customers (id) ON DELETE RESTRICT,
    model_version     text         NOT NULL,
    churn_probability numeric(5,4) NOT NULL,
    churn_risk        text         NOT NULL,
    will_churn        boolean      NOT NULL,
    scored_at         timestamptz  NOT NULL,
    PRIMARY KEY (customer_id, model_version),
    CONSTRAINT churn_predictions_customer_id_format CHECK (customer_id ~ '^CUST-[0-9]{4,}$'),
    CONSTRAINT churn_predictions_model_version_ck CHECK (
        model_version ~ '[^[:space:]]' AND char_length(model_version) <= 64),
    CONSTRAINT churn_predictions_probability_ck CHECK (churn_probability >= 0 AND churn_probability <= 1),
    CONSTRAINT churn_predictions_risk_ck CHECK (churn_risk IN ('low','medium','high'))
);

CREATE TABLE dataset_metadata (
    id                 smallint    PRIMARY KEY DEFAULT 1,
    dataset_version    text        NOT NULL,
    generator_version  text        NOT NULL,
    seed               bigint      NOT NULL,
    as_of_date         date        NOT NULL,
    snapshot_date      date        NOT NULL,
    generated_at       timestamptz NOT NULL,
    customer_count     integer     NOT NULL,
    subscription_count integer     NOT NULL,
    transaction_count  integer     NOT NULL,
    dataset_checksum   text        NOT NULL,
    CONSTRAINT dataset_metadata_single_row_ck CHECK (id = 1),
    CONSTRAINT dataset_metadata_version_ck   CHECK (dataset_version ~ '^ds-[0-9a-f]{12}$'),
    CONSTRAINT dataset_metadata_generator_ck CHECK (generator_version ~ '[^[:space:]]'),
    CONSTRAINT dataset_metadata_seed_ck      CHECK (seed BETWEEN 0 AND 4294967295),
    CONSTRAINT dataset_metadata_snapshot_ck  CHECK (snapshot_date = as_of_date - 90),
    CONSTRAINT dataset_metadata_counts_ck    CHECK (
        customer_count >= 0 AND subscription_count >= 0 AND transaction_count >= 0),
    CONSTRAINT dataset_metadata_checksum_ck  CHECK (dataset_checksum ~ '^[0-9a-f]{64}$')
);
```

Notes:

- `dataset_metadata` holds one row by `PRIMARY KEY` plus `CHECK (id = 1)` (Req 8.1, 8.6). The loader inserts `id` implicitly.
- `dataset_version` is `'ds-'` plus the first 12 hex characters of `dataset_checksum`. It is content-addressed, needs no counter and is the same in the manifest.
- Added beyond the literal list in Req 5.7 and 5.8, and therefore to be listed in the Data_Dictionary: `subscriptions_type_term_ck` (type agrees with term), `subscriptions_cancel_after_start_ck`, price and amount upper bounds, `customers_name_ck` and `contact_name_ck` control-character ban (so CSV needs no escaping beyond commas and quotes), the email format check (guarantees a valid Masked_Email) and `dataset_metadata` format checks. Each is a strict tightening that the generator already satisfies.
- `ON DELETE RESTRICT` everywhere. Nothing deletes business rows. The only emptying path is `TRUNCATE` by the Owner_Role listing all six tables in one statement, which does not need cascade.
- `transactions.customer_id` is not tied to `subscriptions.customer_id` by a composite key. Req 5.6 asks for a single-column foreign key to `subscriptions.id`. The agreement is a generator property (section 17, property 12) and an integration test, not a new consistency check.

#### 3.1.3 Which invariants are DB constraints and which are checks

| Invariant | Mechanism | Why |
|---|---|---|
| Enum values, id formats, ranges, non-empty text, FK existence, uniqueness, one `dataset_metadata` row | DB constraints | Cheap, local to a row or key (Req 5.6 to 5.9, 5.11, 5.13). |
| At most one active subscription per customer on any date | Consistency_Checker check 7 plus generator and integration tests | A DB guarantee needs `EXCLUDE USING gist (customer_id WITH =, daterange(...) WITH &&)`. `=` on `text` inside a GiST index needs the `btree_gist` extension. In PostgreSQL 16 `btree_gist` is a trusted extension, but the migration would depend on contrib files in the EnterpriseDB zip and on the Owner_Role holding `CREATE` on the database, and the effective range is an expression of three nullable columns. The requirement allows a test and a checker (Req 4.17), so no extension is used. |
| `subscriptions.status` agrees with the Active_Predicate at the As_Of_Date | Consistency_Checker check 6, generator and integration tests | It depends on the As_Of_Date, which is data, not schema. |
| `customers.churned_at` equals `cancelled_at` of the last subscription when cancelled | Consistency_Checker check 6 | Cross-table. |
| `customers.status` equals the Status_Rules result | Materialiser makes it; PG_Loader round trip proves no change (Req 8.7, 11.7) | Rule logic stays in one module. |
| Transaction ↔ purchase event bijection, support counts, orphan events | Consistency_Checker checks 1 to 4 | Cross-store. |

#### 3.1.4 Privilege matrix

`S` select, `I` insert, `U` update, `D` delete, `T` truncate, `own` owner. Empty means no privilege (Req 6.1 to 6.14).

| Object | Owner | Loader | Scoring | Analytics | PUBLIC |
|---|---|---|---|---|---|
| `customers` | own | S I U | S | S | |
| `subscriptions` | own | S I U | S | S | |
| `transactions` | own | S I U | S | S | |
| `customer_metrics` | own | S I U | S | S | |
| `dataset_metadata` | own | S I U | S | S | |
| `churn_predictions` | own | | S I U D | S | |
| `migration_history` | own | | | | |
| `customer_metrics_id_seq` | own | USAGE | | | |
| schema `public` | `pg_database_owner` (database owner) | USAGE | USAGE | USAGE | none |
| database `datamind_business` (dev set) / `datamind_business_test` (test set) | owner | CONNECT | CONNECT | CONNECT | none (P3-01) |

The matrix is applied twice, once per role set, each to its own database (Req 6.16). The column heads name roles, not logins:

| Matrix column | Development set, in `datamind_business` | Test set, in `datamind_business_test` |
|---|---|---|
| Owner | `datamind_owner` | `datamind_test_owner` |
| Loader | `datamind_loader` | `datamind_test_loader` |
| Scoring | `datamind_scoring` | `datamind_test_scoring` |
| Analytics | `datamind_analytics_ro` | `datamind_test_analytics_ro` |

Cross-set rule (Req 6.17): no development login holds `CONNECT` on `datamind_business_test` or any privilege in it, and no test login holds `CONNECT` on `datamind_business`, `datamind_host`, `postgres` or any other database, except that `template1` keeps its default PUBLIC `CONNECT` (no cluster-wide change, Project Owner decision 2026-12-23); it is reported as a note, and isolation from it is not claimed. Migration 0002 also revokes every privilege of the other set's logins on the tables, sequence and schema of the database it runs in (defence in depth, because `CONNECT` is the primary barrier).

`TRUNCATE` is held only through ownership. `DELETE` exists only for the Scoring_Role on `churn_predictions`. Only the Owner_Role can create, alter or drop objects.

Sequences: the only sequence is the identity sequence of `customer_metrics.id`. PostgreSQL does not check sequence privileges for the implicit `nextval` of an identity column, but the explicit `GRANT USAGE` is harmless and covers Req 6.9 whichever way the server behaves. The Loader integration test inserts a metrics row as the Loader_Role, so the test, not the assumption, settles it.

#### 3.1.5 Privilege migration (file `0002_table_privileges.sql`)

Run by the Owner_Role of each set through the Migration_Runner on `datamind_business` (development set) and on `datamind_business_test` (test set) (Req 5.16, 6.2). It carries no role settings (those are provisioning, Req 6.5) and no `CREATE DATABASE`/`CONNECT` grants (provisioning).

**Mechanism for the role names (decision).** The file is identical for both databases, so its SHA-256 in `migration_history` is identical across profiles. It holds two role-name maps as literals inside one `DO` block and picks the map with `current_database()`, the name the server reports for the connection:

| `current_database()` | Owner (`current_user` must equal it) | Loader | Scoring | Analytics |
|---|---|---|---|---|
| `datamind_business` | `datamind_owner` | `datamind_loader` | `datamind_scoring` | `datamind_analytics_ro` |
| `datamind_business_test` | `datamind_test_owner` | `datamind_test_loader` | `datamind_test_scoring` | `datamind_test_analytics_ro` |
| anything else | `RAISE EXCEPTION` (the file rolls back, nothing is granted) | | | |

Options considered: (a) a custom setting such as `SET datamind.role_prefix` read by the migration; (b) a templated file with placeholders filled by the runner; (c) literal maps selected by `current_database()`. Option (c) is chosen because it needs no input from the runner at all: no setting to forget, no template to render, no per-profile checksum, and no way to hand the migration a role name. Why the role names cannot be abused: they exist only as string literals in the committed file (covered by its checksum), the selector is the server-reported database name and not a user value, an unknown database raises, `current_user` is checked against the matched owner so a wrong login cannot apply the other set's grants, and the names reach SQL only through `format('%I', ...)` inside `EXECUTE` (identifier quoting). A unit test (`test_migration_files.py`) parses the file and asserts that the set of literals in the two maps equals the roles of the provisioning script, and that the file contains no `current_setting` call.

```sql
DO $privileges$
DECLARE
    v_owner text; v_loader text; v_scoring text; v_analytics text;   -- the matched set
    o_owner text; o_loader text; o_scoring text; o_analytics text;   -- the other set (revoked only)
BEGIN
    IF current_database() = 'datamind_business' THEN
        v_owner := 'datamind_owner'; v_loader := 'datamind_loader';
        v_scoring := 'datamind_scoring'; v_analytics := 'datamind_analytics_ro';
        o_owner := 'datamind_test_owner'; o_loader := 'datamind_test_loader';
        o_scoring := 'datamind_test_scoring'; o_analytics := 'datamind_test_analytics_ro';
    ELSIF current_database() = 'datamind_business_test' THEN
        v_owner := 'datamind_test_owner'; v_loader := 'datamind_test_loader';
        v_scoring := 'datamind_test_scoring'; v_analytics := 'datamind_test_analytics_ro';
        o_owner := 'datamind_owner'; o_loader := 'datamind_loader';
        o_scoring := 'datamind_scoring'; o_analytics := 'datamind_analytics_ro';
    ELSE
        RAISE EXCEPTION 'privilege migration refused for this database';
    END IF;
    IF current_user <> v_owner THEN
        RAISE EXCEPTION 'privilege migration must run as the owner of this database';
    END IF;

    EXECUTE 'REVOKE ALL ON SCHEMA public FROM PUBLIC';
    EXECUTE format('REVOKE ALL ON SCHEMA public FROM %I, %I, %I, %I, %I, %I, %I',
        v_loader, v_scoring, v_analytics, o_owner, o_loader, o_scoring, o_analytics);
    EXECUTE format('GRANT USAGE ON SCHEMA public TO %I, %I, %I', v_loader, v_scoring, v_analytics);

    EXECUTE format('REVOKE ALL ON TABLE customers, subscriptions, transactions, customer_metrics,
        churn_predictions, dataset_metadata, migration_history
        FROM PUBLIC, %I, %I, %I, %I, %I, %I, %I',
        v_loader, v_scoring, v_analytics, o_owner, o_loader, o_scoring, o_analytics);
    EXECUTE format('REVOKE ALL ON SEQUENCE customer_metrics_id_seq
        FROM PUBLIC, %I, %I, %I, %I, %I, %I, %I',
        v_loader, v_scoring, v_analytics, o_owner, o_loader, o_scoring, o_analytics);

    EXECUTE format('GRANT SELECT ON customers, subscriptions, transactions, customer_metrics,
        churn_predictions, dataset_metadata TO %I, %I', v_analytics, v_scoring);
    EXECUTE format('GRANT INSERT, UPDATE, DELETE ON churn_predictions TO %I', v_scoring);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON customers, subscriptions, transactions,
        customer_metrics, dataset_metadata TO %I', v_loader);
    EXECUTE format('GRANT USAGE ON SEQUENCE customer_metrics_id_seq TO %I', v_loader);
END
$privileges$;
```

The owner of the matched set is never revoked (it holds its rights through ownership), and the owner of the other set is revoked only so that no stray grant to it survives. The runner's non-transactional scanner is lexical and does not look inside the dollar-quoted body, which is fine here because the body holds only transactional statements.

Why it is idempotent: every `GRANT` and `REVOKE` states a final privilege set. A `REVOKE ALL` first removes whatever earlier runs or manual edits left, then the exact grants are added. Running the file twice yields the same ACLs for either role set (Req 6.11). The integration test executes the file body a second time inside a transaction on each Test_Target database and compares `relacl` before and after. Future migrations must add their own grants; the runner applies `0002` once.

Failure behaviour: if a role does not exist (including a role of the other set), the statement fails with `42704` and the file rolls back, so a missing provisioning step is visible at once. This means provisioning must create all eight PostgreSQL logins before the first migration on either database.

#### 3.1.6 Role-level settings (applied by provisioning, not by migrations)

Applied with `ALTER ROLE <role> IN DATABASE <db> SET ...` (decision: per-database form), each role in its own database only: the development roles in `datamind_business`, the test roles in `datamind_business_test`. The per-database form leaves any other session of the same role untouched, and the test set gets the same behaviour as the development set (Req 6.5, 6.16, 21.3). No setting is applied for a role in a database it cannot connect to.

| Role (development / test) | Database | `statement_timeout` | `default_transaction_read_only` | `search_path` |
|---|---|---|---|---|
| `datamind_analytics_ro` | `datamind_business` | `5000` (ms) | `on` | `public, pg_catalog` |
| `datamind_owner`, `datamind_loader`, `datamind_scoring` | `datamind_business` | not set | not set | `public, pg_catalog` |
| `datamind_test_analytics_ro` | `datamind_business_test` | `5000` (ms) | `on` | `public, pg_catalog` |
| `datamind_test_owner`, `datamind_test_loader`, `datamind_test_scoring` | `datamind_business_test` | not set | not set | `public, pg_catalog` |

`default_transaction_read_only` is defence in depth: a session can run `SET default_transaction_read_only = off`. The boundary that stops writes is the missing table privileges (Req 6.4). The test suite checks both.

### 3.2 MongoDB

#### 3.2.1 Document shape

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

Purchase event metadata: `{"billing_action": "purchase", "transaction_id": "TXN-000001", "amount": NumberDecimal("99.50")}`. `amount` is stored as BSON decimal128 created from the canonical two-decimal text (decision, section 8.3): decimal128 keeps the scale, so `99.50` reads back as `99.50` and the exporter reproduces the JSONL text exactly. A BSON double would store the nearest binary value and force a float round trip.

#### 3.2.2 Validator

File `server/migrations/mongodb/activity_events.validator.json`. `$jsonSchema` does not support `propertyNames`, so the rule "keys of at most 64 characters" cannot be written the way the contract writes it. The design uses `patternProperties` plus `additionalProperties: false`: every key must match the key pattern, and a key that does not match falls into `additionalProperties`, which is refused. This is feasible because MongoDB applies `additionalProperties` to the keys that match neither `properties` nor `patternProperties`.

Decisions:

1. **Key rule, no narrowing (Req 9.15).** The contract allows any string key of at most 64 characters. The validator therefore uses the whole-key pattern `\A[\s\S]{0,64}\z`: one to 64 code points of any character, newline included (`.` would not match a newline, `[\s\S]` does). PCRE in MongoDB runs in UTF-8 mode, so the count is in Unicode code points, the unit of Python `len` and of JSON Schema `maxLength`. There is no `[A-Za-z0-9_]` character set, no ban on `.` or `$`, and no other restriction. A 65-character key matches no pattern and is refused by `additionalProperties: false`. Integration tests prove it: a 65-character key is refused, and keys with punctuation, spaces and non-ASCII letters within 64 characters are accepted (Req 17.2, 17.16).
2. **Why no `$` or `.` restriction.** MongoDB 5.0 and later store field names that contain `.` or start with `$` in embedded documents (with limits on querying them). The only risk would be a query that builds a field path from a metadata key. No Phase 3 code does that: the Activity_Repository filters only on `customer_id`, `event_type` and `timestamp`, and the checker and materialiser read the fixed paths `metadata.billing_action`, `metadata.transaction_id` and `metadata.amount`. So the restriction is not needed for safe querying and would narrow the contract. If MongoDB 8.0.40 itself refuses some field name (for example a NUL character, which BSON cannot hold), that is a storage constraint and not a contract narrowing, and the first integration run records the server's behaviour in the Data_Dictionary (Open issue 2). All keys that D6 defines are snake_case, and the generator emits only those.
3. **Whole-value anchors.** PCRE `$` also matches before a final newline, so ids use `\z` (end of subject): `"EVT-12345678\n"` is refused, and the integration test inserts such a value on purpose. If a server build rejects `\z`, the fallback is `(?![\s\S])`, which every PCRE accepts.
4. **Value types.** The generic rule is `bsonType` in `["string", "double", "int", "long", "decimal", "bool", "null"]` with `maxLength: 200`. `maxLength` constrains only strings. A nested object, an array, a date, an ObjectId, binary data or a regular expression has another type and is refused.
5. **Event-type-specific required metadata (Req 9.17).** A top-level `oneOf` holds six branches, each keyed on `event_type` (and on `billing_action` for `billing_update`). The branches are mutually exclusive, so exactly one matches a valid document. A branch does not repeat the generic key rule, which stays on `properties.metadata`. `purchase` `amount` must be BSON `decimal` (decision 14 in the register): this pins the stored type so that the exporter's decimal path has no float case.

```json
{
  "validationLevel": "strict",
  "validationAction": "error",
  "validator": {
    "$jsonSchema": {
      "bsonType": "object",
      "required": ["event_id", "customer_id", "event_type", "timestamp", "metadata"],
      "additionalProperties": false,
      "properties": {
        "_id": { "bsonType": "objectId" },
        "event_id":    { "bsonType": "string", "pattern": "^EVT-[0-9]{8,}\\z", "maxLength": 64 },
        "customer_id": { "bsonType": "string", "pattern": "^CUST-[0-9]{4,}\\z", "maxLength": 64 },
        "event_type":  { "bsonType": "string", "enum": [
          "login", "logout", "page_view", "report_export", "dashboard_view",
          "api_call", "support_ticket", "billing_update", "feature_usage"] },
        "timestamp":   { "bsonType": "date" },
        "metadata": {
          "bsonType": "object",
          "additionalProperties": false,
          "patternProperties": {
            "\\A[\\s\\S]{1,64}\\z": {
              "bsonType": ["string", "double", "int", "long", "decimal", "bool", "null"],
              "maxLength": 200
            }
          }
        }
      },
      "oneOf": [
        { "description": "login, logout",
          "properties": {
            "event_type": { "enum": ["login", "logout"] },
            "metadata": { "required": ["channel"],
              "properties": { "channel": { "bsonType": "string", "enum": ["web", "api", "mobile"] } } } } },
        { "description": "page_view, dashboard_view, report_export, api_call",
          "properties": {
            "event_type": { "enum": ["page_view", "dashboard_view", "report_export", "api_call"] },
            "metadata": { "required": ["channel"],
              "properties": { "channel": { "bsonType": "string", "enum": ["web", "api", "mobile"] } } } } },
        { "description": "support_ticket",
          "properties": {
            "event_type": { "enum": ["support_ticket"] },
            "metadata": { "required": ["ticket_category", "priority"],
              "properties": { "ticket_category": { "bsonType": "string" },
                              "priority": { "bsonType": "string", "enum": ["low", "medium", "high"] } } } } },
        { "description": "billing_update other than purchase",
          "properties": {
            "event_type": { "enum": ["billing_update"] },
            "metadata": { "required": ["billing_action"],
              "properties": { "billing_action": { "bsonType": "string", "enum": [
                "subscription_started", "renewed", "upgraded", "downgraded", "cancelled"] } } } } },
        { "description": "billing_update purchase",
          "properties": {
            "event_type": { "enum": ["billing_update"] },
            "metadata": { "required": ["billing_action", "transaction_id", "amount"],
              "properties": { "billing_action": { "bsonType": "string", "enum": ["purchase"] },
                              "transaction_id": { "bsonType": "string", "pattern": "^TXN-[0-9]{6,}\\z" },
                              "amount": { "bsonType": "decimal" } } } } },
        { "description": "feature_usage",
          "properties": {
            "event_type": { "enum": ["feature_usage"] },
            "metadata": { "required": ["feature", "channel"],
              "properties": { "feature": { "bsonType": "string" },
                              "channel": { "bsonType": "string", "enum": ["web", "api", "mobile"] } } } } }
      ]
    }
  }
}
```

- A nested object or an array has a type outside the `bsonType` list, so the generic rule refuses it (Req 9.4).
- A 65-character key matches no pattern and falls into `additionalProperties: false` and is refused. A 64-character key and a 200-character string pass (Req 17.2).
- Top-level `additionalProperties: false` (with `_id` listed) refuses unknown fields. The loader writes exactly the five fields. The `oneOf` branches only constrain `event_type` and `metadata` and do not affect that rule.
- `maxLength` counts Unicode code points, the same unit as Python `len`.
- The branches add `required` and enum rules without `additionalProperties`, so extra primitive keys beyond the D6 keys stay allowed under the generic rule. A document that matches no branch (missing key, wrong enum, wrong type, or an unknown `event_type`, which the top-level enum already refuses) is refused (Req 9.17).
- `collMod` replaces the whole validator, so running it again with the same file leaves the same validator (Req 9.7).
- A unit test (`test_mongo_validator_schema.py`) checks the structure offline: the nine event types appear in exactly one branch each (`billing_update` in two, split by `billing_action`), the enums equal the Data_Dictionary, and every pattern is anchored with `\A`/`^` and `\z`. The behaviour is proved by the real-server tests in section 16.3 (Req 17.1, 17.2, 17.15, 17.16).

#### 3.2.3 Indexes

File `activity_events.indexes.json`:

| Name | Key | Options |
|---|---|---|
| `_id_` | `{_id: 1}` | default |
| `customer_id_1_timestamp_-1` | `{customer_id: 1, timestamp: -1}` | |
| `event_type_1_timestamp_-1` | `{event_type: 1, timestamp: -1}` | |
| `event_id_1` | `{event_id: 1}` | `unique: true` |

#### 3.2.4 Users and roles

Users live in the database they act on (`authSource` equals that database). Each user name and password is separate per database: the test users have their own names (`activity_test_*`) and generated passwords, so no development credential is valid on `datamind_activity_test` and no test credential is valid on `datamind_activity` (Req 9.8, 21.2). The development users hold no role on the test database and the test users hold none on `datamind_activity`.

| Database | User | Role | Used by |
|---|---|---|---|
| `datamind_activity` | `activity_owner` | `dbAdmin` | Mongo_Setup_Command only |
| `datamind_activity` | `activity_loader` | `readWrite` | Event_Loader, Reset_Command (delete) |
| `datamind_activity` | `activity_reader` | `read` | Runtime server, Materializer, Consistency_Checker, verify |
| `datamind_activity_test` | `activity_test_owner` | `dbAdmin` | tests (`--profile test`), Mongo_Setup_Command on the test target |
| `datamind_activity_test` | `activity_test_loader` | `readWrite` | tests |
| `datamind_activity_test` | `activity_test_reader` | `read` | tests |
| `admin` | `datamind_admin` | `root` | Provisioning only (existing) |

`dbAdmin` includes `collMod`, `createCollection`, `createIndex`, `dropIndex`, `listIndexes` and `collStats`. It includes no `find`, `insert`, `update` or `remove`, so the owner can change structure but cannot read or write documents (Req 9.8, 17.4). It does include `dropCollection`, which is why only `mongo_setup.py` uses it, and why the Event_Loader never gets it (Req 10.8, 9.10).

## 4. Provisioning extension

Scope: `scripts/dev-db/provision.py` and, only where noted, the `.ps1` files. The Provisioning_Administrator (`postgres`, `datamind_admin`) is used for nothing new except role settings (Req 21.3). Before any edit the integration reason is written to the Progress_Log (Req 20.7, 21.1). Reasons to record:

1. P3-01 verify checks 8 and 15 ("no tables yet", "no collections yet") cannot stay true after P3-03 and P3-05.
2. P3-06 needs the `activity_owner` user. P3-04 needs role settings. Req 21.2 and 25 need test databases with a dedicated Test_Role_Set (four PostgreSQL logins and three MongoDB users), so that no development credential works on a test database and no test credential works on a development database.
3. Credential separation moves script URLs out of `server/.env`.
4. Idempotence (Req 21.7) needs "do not reset a password that already works".

### 4.1 Changes in `provision.py`

| Area | Change |
|---|---|
| `SECRET_KEYS` | Add `MONGO_OWNER_PASSWORD` (development `activity_owner`), `PG_TEST_OWNER_PASSWORD`, `PG_TEST_LOADER_PASSWORD`, `PG_TEST_SCORING_PASSWORD`, `PG_TEST_ANALYTICS_PASSWORD`, `MONGO_TEST_OWNER_PASSWORD`, `MONGO_TEST_LOADER_PASSWORD`, `MONGO_TEST_READER_PASSWORD`. Every test secret is generated independently of its development counterpart. `ensure_secrets` already keeps present keys and generates missing ones. It is changed to keep unknown lines below the `# ---- derived` marker (see 4.3) instead of dropping them. |
| `PG_ROLES` | Add the four test roles `datamind_test_owner`, `datamind_test_loader`, `datamind_test_scoring`, `datamind_test_analytics_ro` (`LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS`, same attributes as the development roles). The development roles are unchanged. |
| `PG_DATABASES` | Add `datamind_business_test`: owner `datamind_test_owner`, `CONNECT` for the four test roles only, revoked from PUBLIC and from every development role. `datamind_business` keeps owner `datamind_owner` and its four development connectors, with `CONNECT` on `datamind_business_test` revoked explicitly for them. No cluster-wide access change is made (Project Owner decision, 2026-12-23): the P3-01 revoke of PUBLIC `CONNECT` on `postgres` stays as it is, and `template1` keeps its default PUBLIC `CONNECT`. The existing loops (create database, revoke from PUBLIC, grant CONNECT, checks) cover the new rows. |
| `MONGO_USERS` | Replace by `MONGO_DATABASES = {db: {user: (secret_key, role)}}`. `datamind_activity`: `activity_owner`, `activity_loader`, `activity_reader`. `datamind_activity_test`: `activity_test_owner`, `activity_test_loader`, `activity_test_reader`. No user appears in two databases. |
| `bootstrap_postgres` | New step `apply_role_settings(conn)` after databases exist: development roles in `datamind_business`, test roles in `datamind_business_test` (section 3.1.6). A role password is set only when the role is new or a login with the stored password fails. `ALTER ROLE ... WITH LOGIN NOSUPERUSER ...` (no `PASSWORD` clause) always runs; it changes nothing when attributes already match. Roles are created before any migration can run (migration 0002 names both sets). |
| `bootstrap_mongo` | Loop over both databases. `ensure_mongo_user` creates the user, or updates it only when its roles differ or authentication with the secrets-file password fails. |
| `write_env` | See 4.3. |
| `verify` | See 4.5. |
| `ping` | Also connect as each development role to `datamind_business` and each test role to `datamind_business_test`, and as each of the three development Mongo users to `datamind_activity` and each test user to `datamind_activity_test`. Prints no values. |
| New command `state-digest` | Prints one SHA-256 over the non-secret state and the credential hashes: role attributes, `pg_db_role_setting`, database owners and ACLs, Mongo `usersInfo` with `showCredentials`. Used by the idempotence test (Req 21.7). It prints only the digest. |

`ALTER ROLE ... IN DATABASE ... SET` cannot take bind parameters. The statement is composed with `psycopg.sql`: role and database names via `sql.Identifier`, values from a constant table via `sql.Literal`, and `search_path` as the constant `sql.SQL("public, pg_catalog")`. No external value reaches the SQL text.

`apply_role_settings` reads `pg_db_role_setting` joined to `pg_roles` and `pg_database`. If the stored `setconfig` already equals the wanted list for a role and database, it issues no statement. Otherwise it runs `ALTER ROLE ... IN DATABASE ... RESET ALL` followed by the wanted `SET` statements. None of these roles has any other per-database setting.

### 4.2 `.ps1` changes

`init.ps1` already runs `ensure-secrets`, `bootstrap`, `write-env`, `verify`. No new call is needed. Only comments change ("creates login roles, users and empty databases only" becomes accurate for the P3-01 part, and a line points to `migrate`). `status.ps1 -Verify` runs `ping` and `verify` and needs no change. `start.ps1` and `stop.ps1` are untouched.

### 4.3 Env files and secrets

`write_env` becomes:

| File | Content after the run |
|---|---|
| `host/.env` | `DATABASE_URL` only (unchanged behaviour). |
| `server/.env` | `BUSINESS_DB_URL`, `MONGODB_URI`, `MONGODB_DB` written. `BUSINESS_DB_LOADER_URL`, `BUSINESS_DB_SCORING_URL` and `MONGODB_LOADER_URI` are removed by a new `remove` argument of `update_env_file`. Other lines stay. |
| `server/.env.scripts` | Created from an in-code template when missing, updated in place otherwise (user lines kept). Holds the development script URLs and the Destructive_Test_Variables of section 5.1 (test credentials only: the `datamind_test_*` logins and `activity_test_*` users), under the header `ENV_HEADER`. |
| devtools `secrets/dev-db.env` | Passwords (as today) plus a derived section: the same script and destructive-test variables as full URLs, so scripts can fall back to it. Written under the marker `# ---- derived (provision.py write-env) ----`. |
| `server/.env.scripts.example` | Committed placeholder file with every variable name and a `<placeholder>` value that differs from every real value (Req 18.6). Not written by provisioning. |

`update_env_file` gets two more rules for idempotence: it computes the new text first and writes only when the text differs, and it calls `assert_git_ignored` for each path (so `server/.env.scripts` must be ignored before it is written). File writes stay atomic (`os.replace`). Nothing prints a URL; the print line lists only variable names.

`.gitignore` additions (the existing `.env.*` rule would also ignore the example file, so a negation is required):

```gitignore
# ---------- Phase 3 data ----------
server/.env.scripts
!server/.env.scripts.example
server/data/
```

`git check-ignore server/.env.scripts` reports the path as ignored and `git check-ignore -v server/.env.scripts.example` reports no match (Req 21.5, 18.6). `server/data/` covers the generator output and its temp siblings (Req 7.20).

### 4.4 Test database set-up

- PostgreSQL: `datamind_business_test` is created like `datamind_business` but with its own owner and logins: owner `datamind_test_owner`, `REVOKE ALL FROM PUBLIC`, `GRANT CONNECT` to the four `datamind_test_*` roles only. Schema objects come from the Migration_Runner with `--profile test`, run as `datamind_test_owner`, so the objects are owned by that role.
- MongoDB: the three `activity_test_*` users are created in `datamind_activity_test`. The database appears when `mongo_setup --profile test` creates the collection. Until then only the users exist.
- Credentials are separate (decision, replacing the earlier shared-login design): no development login can connect to a test database, and no test login can connect to a development database, to `datamind_host` or to `postgres`. Isolation is by credentials and `CONNECT` first, and then by the database-name guard and the allowlist. Section 4.5 verifies it and Req 25.8 tests it.

### 4.5 Extended verify checks

The 15 existing checks stay. Checks 6 and 7 (PUBLIC and owner/outsider checks) iterate `PG_DATABASES` and therefore cover the test database without new code. Two existing checks change from "empty" to a strict allowlist, because "no objects yet" cannot hold after migration (Req 21.10). The total is the count printed by `status.ps1 -Verify`: **30 on 2026-12-23**. The 15 P3-01 checks become 18 (two changed to allowlists, and the owner/outsider check and both allowlists also run on the test databases), plus the 10 new checks below, a real-login write probe for the MongoDB owners and readers, and a check that `server/.env`, `server/.env.scripts` and `host/.env` are accessible only by the current Windows user (`write-env` applies `icacls /inheritance:r /grant:r <user>:F` after every write, because the atomic replace would otherwise inherit the repository folder's access list).

| # | Old check | New check (strict allowlist) |
|---|---|---|
| 8 | `datamind_business` has no schemas or tables yet | For `datamind_business` and `datamind_business_test` separately: the database may contain only the schema `public` (no other user schema; `pg_catalog`, `information_schema` and `pg_toast` are system schemas and ignored) and, in it, only these objects: the six Business_Tables, `migration_history`, the identity sequence `customer_metrics_id_seq`, and exactly the indexes and constraints that the migrations define (names from the constant `EXPECTED_BUSINESS_OBJECTS` in `provision.py`: the five `customers_*_idx` and the two `*_customer_id_idx`/`transactions_subscription_id_idx` indexes, the primary-key and unique indexes, and the named `CHECK` and foreign-key constraints of section 3.1.2). Every object is owned by that database's Owner_Role (`datamind_owner` or `datamind_test_owner`). An unexpected table, view, materialised view, function, sequence, type or schema FAILS. A subset, including an empty database, passes. |
| 15 | `datamind_activity` has no collections yet | For `datamind_activity` and `datamind_activity_test` separately: the database may contain only the collection `activity_events` (`listCollections` with the database's own reader). An unexpected collection FAILS. An absent database passes. |

`EXPECTED_BUSINESS_OBJECTS` is a constant, because `provision.py` cannot run migrations. Drift between it and the migrations is caught by an integration test that runs after `migrate` on the test database and asserts that the catalog's object set EQUALS the constant (not only a subset), and by a unit test that parses `0001_business_schema.sql` for names.

New checks (each prints PASS or FAIL and a name, never a value):

1. `pg_db_role_setting` holds the settings of section 3.1.6 for each role in its own database (development roles in `datamind_business`, test roles in `datamind_business_test`).
2. A real session as `datamind_analytics_ro` (on `datamind_business`) and as `datamind_test_analytics_ro` (on `datamind_business_test`) reports `default_transaction_read_only = on`, `statement_timeout = 5s` and `search_path = public, pg_catalog`. A session as each Owner_Role reports no read-only default and `statement_timeout = 0`.
3. Every MongoDB application user (all databases except `admin`) holds exactly one role, on its own database. `activity_owner` and `activity_test_owner` hold only `dbAdmin`.
4. No application role is a superuser (existing check 4 over `PG_ROLES`, which now includes the four test roles).
5. `datamind_business_test` and `datamind_activity_test` exist, `datamind_business_test` is owned by `datamind_test_owner` and closed to PUBLIC.
6. `server/.env` and `host/.env` contain none of the script or destructive-test variable names.
7. No tracked file contains any secret value (development or test). The check reads each tracked text file (from `git ls-files`) in memory and searches for each secret as a substring. It prints only counts.
8. `server/.env.scripts` is git-ignored.
9. PostgreSQL role-set isolation (Req 6.17, 21.11): for every `datallowconn` database, `has_database_privilege(login, db, 'CONNECT')` is true only for the login's own business database (development logins on `datamind_business`, test logins on `datamind_business_test`, the Host login on `datamind_host`). In particular no development login can connect to `datamind_business_test`, and no test login to `datamind_business`, `datamind_host` or `postgres`. `template1` keeps its default PUBLIC `CONNECT` (no cluster-wide change, Project Owner decision 2026-12-23); it is reported as a note, and isolation from it is not claimed.
10. MongoDB role-set isolation: `usersInfo` shows no development user (`activity_owner`, `activity_loader`, `activity_reader`) with any role on `datamind_activity_test`, and no `activity_test_*` user with any role on `datamind_activity`; each user exists in exactly one database.

### 4.6 Idempotence and re-verification

Idempotence is proven by running `init.ps1` twice and comparing the `state-digest` output and a hash of each env file before and after. The Progress_Log records both digests and the command. After the change the Coding_Agent runs `powershell -ExecutionPolicy Bypass -File scripts\dev-db\status.ps1 -Verify` and, with the server running, `GET http://127.0.0.1:8000/health/ready`, and records the exit status of each (Req 20.7, 21.9). `server/.env` still holds the runtime URLs, so the health check needs no change.

## 5. Credential and configuration design

### 5.1 Variables

| Variable | Login | Used by | Defined in |
|---|---|---|---|
| `BUSINESS_DB_URL` | `datamind_analytics_ro` | Runtime server, Consistency_Checker, verify | `server/.env` |
| `MONGODB_URI`, `MONGODB_DB` | `activity_reader` | Runtime server, Materializer, Consistency_Checker, verify | `server/.env` |
| `BUSINESS_DB_OWNER_URL` | `datamind_owner` | migrate, reset | `server/.env.scripts` |
| `BUSINESS_DB_LOADER_URL` | `datamind_loader` | load_postgres, materialize_metrics | `server/.env.scripts` |
| `BUSINESS_DB_SCORING_URL` | `datamind_scoring` | batch scoring (Phase 5) | `server/.env.scripts` |
| `MONGODB_OWNER_URI` | `activity_owner` | mongo_setup | `server/.env.scripts` |
| `MONGODB_LOADER_URI` | `activity_loader` | load_mongo, reset | `server/.env.scripts` |
| `DATAMIND_DESTRUCTIVE_TEST_BUSINESS_OWNER_URL` | `datamind_test_owner` on `datamind_business_test` | tests, `--profile test` | `server/.env.scripts` |
| `..._BUSINESS_LOADER_URL`, `..._BUSINESS_SCORING_URL`, `..._BUSINESS_ANALYTICS_URL` | `datamind_test_loader`, `datamind_test_scoring`, `datamind_test_analytics_ro` on `datamind_business_test` | tests, `--profile test` | `server/.env.scripts` |
| `..._MONGODB_OWNER_URI`, `..._MONGODB_LOADER_URI`, `..._MONGODB_READER_URI` | `activity_test_owner`, `activity_test_loader`, `activity_test_reader` (`authSource=datamind_activity_test`) | tests, `--profile test` | `server/.env.scripts` |
| `DATAMIND_DESTRUCTIVE_TEST_TARGETS` | none (allowlist) | tests, `--profile test` | `server/.env.scripts` |
| `DATAMIND_TEST_BUSINESS_DB_URL`, `DATAMIND_TEST_MONGODB_URI` | runtime read-only logins | P3-08 health tests (unchanged) | shell environment |
| `DATAMIND_MAINTENANCE_STATEMENT_TIMEOUT_MS` | none | maintenance commands | shell environment |
| `DM_DEVTOOLS` | none | scripts: location of the devtools folder | shell environment |

Rows marked `...` abbreviate the prefix `DATAMIND_DESTRUCTIVE_TEST_`. Every destructive variable also appears in the devtools secrets file (Req 21.4). Three credential families stay separate: runtime (`BUSINESS_DB_URL`, `MONGODB_URI`, `MONGODB_DB` in `server/.env`), development scripts (the `BUSINESS_DB_*_URL` and `MONGODB_*_URI` rows) and destructive-test credentials (the `DATAMIND_DESTRUCTIVE_TEST_*` rows, test logins only). A development login is never valid on a test database and the reverse (section 3.1.4, Req 25.8); the `test` profile reads only `DATAMIND_DESTRUCTIVE_TEST_*` and a unit test asserts that no destructive variable resolves to a development login (Req 25.9).

### 5.2 Precedence and runtime isolation

For each variable a script takes the first value found, in this order (decision):

1. process environment,
2. `server/.env.scripts`,
3. `server/.env` (only `BUSINESS_DB_URL`, `MONGODB_URI`, `MONGODB_DB`),
4. the devtools secrets file (`$DM_DEVTOOLS\secrets\dev-db.env`, default `<repo>\..\.devtools`), which holds the same variable names in its derived section.

Files are read with `dotenv_values` (already pinned as `python-dotenv`). Nothing is exported into `os.environ`, so a script never changes the environment of a child process.

The runtime `Settings` class is not changed. It reads `.env` only (`env_file=".env"`) and has `extra="ignore"`, so extra variables in the shell or in `server/.env` are ignored, and `server/.env.scripts` is never opened by the server (Req 18.2). A unit test builds `Settings` with every script variable present in the environment and asserts that `safe_summary()` and `secret_values()` are unchanged. A second test greps `app/` for the string `.env.scripts` and expects no hit.

### 5.3 `scripts/_config.py`

```python
Role = Literal["owner", "loader", "scoring", "analytics", "mongo_owner", "mongo_loader", "mongo_reader"]

@dataclass(frozen=True)
class Profile:
    name: Literal["dev", "test"]
    variables: Mapping[Role, str]           # role -> variable name (table in 5.1)

class Credentials:                           # repr and str hide every value
    def require(self, role: Role) -> str: ...        # raises ConfigError naming the variable
    def secrets(self) -> tuple[str, ...]: ...        # URLs and URL passwords, for redaction

def load_credentials(profile: Profile, *, env: Mapping[str, str] | None = None) -> Credentials: ...
def parse_statement_timeout(arg: str | None, env: Mapping[str, str]) -> int: ...   # 1000..600000, else ConfigError
def assert_business_target(profile: Profile, database_name: str) -> None: ...
def assert_activity_target(profile: Profile, database_name: str) -> None: ...
```

Target guards (Req 5.15, 12.2, 25.2, 25.3):

| Profile | Business database accepted | Activity database accepted |
|---|---|---|
| `dev` (default) | exactly `datamind_business` | exactly the value of `MONGODB_DB`, default `datamind_activity`, and not a name ending `_test` |
| `test` | name ends `_test` and is listed in `DATAMIND_DESTRUCTIVE_TEST_TARGETS` | same rule |

The guards compare the name reported by the server (`SELECT current_database()`, or the database name the Mongo client uses by default), not the name in the URL. `datamind_host` never matches. The test profile reads only `DATAMIND_DESTRUCTIVE_TEST_*` variables, so a test run cannot pick up a development URL by accident.

Maintenance timeout (Req 5.24, 11.11, 13.12): `parse_statement_timeout` runs before any connection. Command-line value wins over the environment variable, default 60,000, integer in 1,000 to 600,000, otherwise `ConfigError` naming the setting (exit 2). `scripts/_db.py` applies it per connection with `SELECT set_config('statement_timeout', %s, false)` with the value bound. For MongoDB the same number becomes `socketTimeoutMS`; `serverSelectionTimeoutMS` and `connectTimeoutMS` are 30,000 for setup and loaders (Req 9.14, 10.6) and 5,000 for read-only commands.

### 5.4 Output and error hygiene (Req 18.3 to 18.5)

- All output goes through `scripts/_report.py`. Its `Reporter` passes every line through `redact_text(text, credentials.secrets())` from `app.security.redaction`, so a secret that slips into a message is replaced.
- `run_cli(main)` wraps each command. It catches `ConfigError`, `CommandFailure` (domain errors with a fixed message) and every other exception. The last case prints `error: unexpected failure (<ExceptionType>)` and exits 2. It never prints a traceback or an exception message, because driver messages can contain host names, user names or row data.
- Database errors are mapped by `scripts/_db.py` to a fixed vocabulary: `connection`, `authentication`, `timeout`, `permission`, `constraint`, `other`, plus the store name (`business database`, `activity database`) and, for PostgreSQL, the SQLSTATE class (first two characters).
- The test suite runs each command with a deliberately wrong password and a URL that contains a known marker string, captures stdout, stderr and logs, and asserts that the marker never appears (Req 18.4, property 24).

## 6. Migration runner design

Command: `python -m scripts.migrate [--profile dev|test] [--migrations-dir PATH] [--statement-timeout-ms N]`. The `--migrations-dir` option exists so tests can run crafted directories (Req 16.10, 16.13, 16.14). The default is `server/migrations/postgresql/`.

### 6.1 Algorithm

1. Parse the timeout (exit 2 on error). Load credentials for role `owner` (exit 2 naming the variable when absent, Req 5.14).
2. Connect with `psycopg.connect(url, connect_timeout=10, application_name="datamind-script-migrate")`. A failure prints `error: business database: connection` and exits 2.
3. `SET TIME ZONE 'UTC'`, `SET search_path = public, pg_catalog`, and `set_config('statement_timeout', ...)`, on this connection only (Req 5.24).
4. `SELECT current_database()` and check `assert_business_target`. Then run the Host-table refusal: any `pg_class` entry named `users` or `_prisma_migrations` with `relkind = 'r'` makes the command refuse (message names the database, exit 1). This runs before any write (Req 5.15). The runner passes no role names to any migration: migration 0002 chooses its role set from `current_database()` and checks `current_user` itself (section 3.1.5), and the profile guard of step 4 means that the `dev` profile can only reach `datamind_business` and the `test` profile only `datamind_business_test`.
5. Take the advisory lock: loop `SELECT pg_try_advisory_lock(%s)` with the key below, sleeping 0.25 s, for at most 10 s. On failure print `another migration is running` and exit 1 (Req 5.19). The lock is session-level and is released by closing the connection in a `finally` block. Advisory locks are per database, so the dev and test databases do not block each other.
6. Bootstrap, inside the lock, in its own transaction: `CREATE TABLE IF NOT EXISTS public.migration_history (...)` (Req 5.20):

   ```sql
   CREATE TABLE IF NOT EXISTS public.migration_history (
       version    integer     PRIMARY KEY CHECK (version BETWEEN 1 AND 9999),
       filename   text        NOT NULL UNIQUE,
       sha256     text        NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
       applied_at timestamptz NOT NULL DEFAULT now()
   );
   ```

   The table is created by the connected Owner_Role, so the owner is correct. Migration `0002` revokes every other privilege.
7. Discover files in the directory. Validate: each `*.sql` name matches `^[0-9]{4}_[a-z0-9]+(_[a-z0-9]+)*\.sql$`; numbers are unique. Any violation names the file and exits 1 before any change (Req 5.17, 5.18).
8. Read the history rows. For each applied row: the file must exist and its SHA-256 must equal the stored value, otherwise name the file and exit 1 with no migration applied (Req 5.5).
9. Compute the pending list (files without a history row). If any pending number is lower than the highest applied number, name that file and exit 1 (Req 5.18).
10. Scan each pending file for statements that cannot run in a transaction (6.3). On a hit, name the file and exit 1, before executing any pending file (Req 5.23).
11. For each pending file in ascending order: open one transaction, run the file text with `conn.execute(text)` (no parameters, so psycopg uses the simple-query protocol and accepts several statements), insert the history row with bound parameters (`version`, `filename`, `sha256`), commit. On `psycopg.Error`: roll back, print `error: migration <filename>: sqlstate class <cc>` and exit 1. Earlier committed files stay (Req 5.3, 5.4, 5.21, 5.25).
12. Print `applied: <filename>` per file, or `up to date`. Exit 0. Close the connection, which releases the lock.

Lock key: `0x444D4D4947` (ASCII `DMMIG`, decimal 293354686791), recorded in `docs/data/reset-runbook.md` (Req 5.19).

The checksum is `hashlib.sha256(file_bytes)` over the raw bytes, so it does not depend on line-ending conversions in the runner. `.gitattributes` already exists in the repository. The Data_Dictionary tells the developer to keep migration files with LF endings, and the runner refuses a file containing `\r` (so a CRLF checkout fails loudly instead of changing the checksum).

### 6.2 Exit codes

| Code | Meaning |
|---|---|
| 0 | applied or already up to date |
| 1 | refused (naming, order, checksum, non-transactional statement, wrong database, lock busy) or a migration statement failed |
| 2 | configuration, credential or connection failure, bad timeout |

### 6.3 Non-transactional statement scanner

A function `find_non_transactional(sql_text) -> str | None` in `scripts/migrate.py`:

1. Blank out comments (`-- ...` to end of line, nested `/* ... */`), single-quoted strings (including `E'...'` and doubled quotes), double-quoted identifiers, and dollar-quoted bodies (`$tag$ ... $tag$`).
2. Split on `;`. Normalise each statement by upper-casing and collapsing whitespace.
3. Refuse a statement whose normalised start matches any of: `CREATE (UNIQUE )?INDEX CONCURRENTLY`, `DROP INDEX CONCURRENTLY`, `REINDEX .*CONCURRENTLY`, `CREATE DATABASE`, `DROP DATABASE`, `VACUUM`, `ALTER SYSTEM`, `CREATE TABLESPACE`, `DROP TABLESPACE`, and also `BEGIN`, `START TRANSACTION`, `COMMIT`, `ROLLBACK` (they would break the one-transaction-per-file rule; an addition to the list in Req 5.23).

Limits: the scanner is lexical. It does not parse `DO` blocks, `EXECUTE` strings or psql meta-commands. A forbidden statement hidden in a dollar-quoted body is not detected, but PostgreSQL itself refuses most of them inside a transaction (`25001` or `25P02`), so the file rolls back and the run fails with no partial change. The scanner is a fast, early refusal and not the only line of defence.

## 7. Synthetic data generation

Command: `python -m scripts.generate_dataset --seed N [--as-of YYYY-MM-DD] [--customers N] [--output-dir PATH]`. The output directory can also come from `DATAMIND_DATASET_DIR`. Default: `server/data/generated/` (Req 7.20).

### 7.1 Parameters (Req 7.3, 7.5, 7.13, 4.9)

| Parameter | Type | Default | Range | Invalid input |
|---|---|---|---|---|
| `seed` | int | required | 0 to 4,294,967,295 | exit 2, message names `seed`, no file touched |
| `as_of_date` | date | current UTC date | valid `YYYY-MM-DD` | same, names `as_of_date` |
| `customer_count` | int | 2,000 | 1 to 100,000 | same, names `customer_count` |
| `history_months` | constant `HISTORY_MONTHS` | 24 | not a parameter, flag or setting | bound into `generator_version`; recorded in the manifest |

Decision: the history window is the versioned constant `HISTORY_MONTHS = 24` in `app/domain/constants.py`, not a command-line flag, environment variable, function argument or database column (Req 7.4). `GENERATOR_VERSION` is built from it (section 7.2), so a changed window is a changed `generator_version`, which `verify_dataset` already detects and refuses to compare. Changing the constant requires a new `generator_version` entry in `docs/data/dataset.md`.

Customer count: 1 to 100,000 is the approved initial maximum (decision 37). It is a generator safeguard in `params.py` and is not a wire-schema change. Ids are `CUST-` plus the sequence number zero-padded to at least four digits, so they widen naturally (`CUST-9999`, `CUST-10000`, `CUST-100000`). No limit of 9,999 exists anywhere in the design.

Validation lives in `scripts/gen/params.py` (`GeneratorParams.parse(...)`) and runs before any file is opened. The defaults depend on the wall clock only through `as_of_date`, which is written to the manifest, so a later run with the explicit value reproduces the bytes (Req 7.2, 7.5).

### 7.2 Random source (Req 7.22, 7.23)

`scripts/gen/rng.py` wraps one `random.Random`. Only `random()` and `getrandbits(k)` are called. Nothing else from the `random` module is used (not `choice`, `shuffle`, `randint`, `gauss`), because their algorithms changed between Python releases.

```python
RNG_ID = "mt19937-gb-sha256sub-v1"
HISTORY_MONTHS = 24                                   # versioned constant, bound into the version below
GENERATOR_VERSION = f"datamind-gen-1.0.0+hist{HISTORY_MONTHS}+rng-{RNG_ID}"
                                                       # = "datamind-gen-1.0.0+hist24+rng-mt19937-gb-sha256sub-v1"

class Rng:
    def u(self) -> float: ...                       # random(): 53-bit float in [0, 1)
    def below(self, n: int) -> int: ...             # 0 <= x < n; n == 1 returns 0 without a draw;
                                                    # else k = n.bit_length(); redraw getrandbits(k) until < n
    def between(self, lo: int, hi: int) -> int: ... # inclusive, lo + below(hi - lo + 1)
    def chance(self, p: float) -> bool: ...         # u() < p
    def pick(self, items: Sequence[T]) -> T: ...    # items[below(len)]
    def weighted(self, pairs: Sequence[tuple[T, int]]) -> T: ...   # integer weights, one below(total)
    def shuffle(self, items: list[T]) -> None: ...  # Fisher-Yates from the end using below(i + 1)
    def binomial(self, trials: int, p: float) -> int: ...          # count of chance(p) over trials

def substream(seed: int, purpose: str, index: int) -> Rng:
    digest = hashlib.sha256(f"datamind-gen|{seed}|{purpose}|{index}".encode("ascii")).digest()
    return Rng(int.from_bytes(digest[:16], "big"))
```

Decision: per-customer substreams. Customer `i` (1-based) gets four independent streams: `attr`, `life`, `txn`, `evt`. Adding a field to events does not move any subscription or transaction, and adding a customer does not change the others. Cost: four SHA-256 calls per customer, negligible.

Floating-point policy, so that bytes match across Python 3.11 and 3.12 and across operating systems:

- Only `+ - * /`, comparisons, `min`, `max` and `int()` on bounded values. No `math.exp`, `log`, `pow`, `sin`, no `**` with a non-integer exponent (libm results can differ in the last bit between platforms).
- Money is `Decimal` quantized to two decimals with `ROUND_HALF_EVEN` (section 8.7), never a float. Floats exist only for probabilities, the Latent_Risk and the activity level. Dates are `datetime.date` arithmetic. Time of day is integer milliseconds.
- No builtin `hash()` (randomised per process), no iteration over sets, no reliance on dict order other than insertion order.
- Probabilities are literals in code, so a change to one is a change to `GENERATOR_VERSION`.

`RNG_ID` changes whenever a helper algorithm changes. `GENERATOR_VERSION` changes whenever any distribution, table, step below or `HISTORY_MONTHS` changes. Both go into the manifest.

Standard-library-only rule (Req 7.23): `scripts/generate_dataset.py`, `scripts/gen/**`, `scripts/_cli_core.py` and `app/domain/**` import only the standard library and `app.domain`, so a stand-alone interpreter (3.14, or a side-by-side 3.11) can run `python -m scripts.generate_dataset` from `server/` without the server virtual environment. A unit test walks their imports with `ast` and fails on any third-party or `app.security` import. The cross-interpreter check of section 16.7 depends on this. A unit test fixes the first 20 outputs of each helper for a known substream, so a library change that moves them fails the test (Req 7.22).

### 7.3 Customer attributes (`attr` stream)

Initial design parameters (design targets):

| Attribute | Distribution |
|---|---|
| `segment` | starter 55, growth 33, enterprise 12 (integer weights) |
| `industry` | fintech 16, healthcare 12, retail 18, manufacturing 12, logistics 10, education 10, saas 22 |
| `region` | north_america 42, europe 30, apac 20, middle_east 8 |
| `seats` | starter 1 to 10, growth 10 to 60, enterprise 50 to 500, uniform integer |
| company `name` | `"<prefix> <suffix>"` from 40 prefixes and 30 suffixes in `lists.py`, ASCII, at most 200 characters |
| `contact_name` | `"<given> <surname>"` from 60 given names and 60 surnames, ASCII, two tokens |
| `email` | `"<given>.<surname>.<index>@<domain>"`, lower case, `index` is the customer index, domain from `example.com`, `example.org`, `example.net` (Req 7.10) |
| signup date | `W0 + int(max(u1, u2) * span)` days, where `W0` is `As_Of_Date` minus 24 months (day clamped to month length) and `span` is the day count from `W0` to the As_Of_Date. The max of two uniforms favours later signups (growth). |

Latent_Risk `L` (never stored, never printed, Req 7.7): `L = clamp(((u1 + u2 + u3) / 3) + TIER_SHIFT[segment] + INDUSTRY_SHIFT[industry], 0, 1)` with `TIER_SHIFT` starter +0.08, growth 0, enterprise −0.08 and `INDUSTRY_SHIFT` retail +0.04, education +0.03, logistics +0.02, saas −0.02, healthcare −0.03, others 0. `L` is a local variable of the per-customer function and is passed to the lifecycle and event steps, never into a returned record.

### 7.4 Subscription lifecycle (`life` stream)

State per customer: current row, `level` (0, 1, 2 with price factors 0.80, 1.00, 1.25), `term_months`, `term_start_k`. Billing day `b = min(signup_day, 28)`. Billing date `D_0` is the signup date and `D_k` (k ≥ 1) is day `b` of the k-th following month.

Base monthly price (`Decimal`): starter `49.00`, growth `199.00`, enterprise `799.00`. Price = `quantize_money(base * factor[level])` with the `Decimal` factors `0.80`, `1.00`, `1.25` and `ROUND_HALF_EVEN` (these products are exact at two decimals, so the mode never changes a value today; it is stated so that a future price change follows the same rule). Initial `level` is 1 (weight 20 for level 0, 60 for 1, 20 for 2 on start).

Term draw by plan tier (weights, 1 month / 12 months / 24 months / 36 months): starter 75/22/2/1, growth 45/45/6/4, enterprise 15/50/20/15. `subscription_type` follows the term (Req 4.16).

For k = 1, 2, … while `D_k <= As_Of_Date`:

1. `renewal_point = (k - term_start_k) == term_months`.
2. If `renewal_point`, increase `renewal_index` by one (it starts at 0, so the first renewal point has `renewal_index = 1`; it counts renewal points over all of the customer's rows), then compute `p = cancel_probability(L, segment, industry, term_months, renewal_index, noise)` and cancel when `u < p`. On cancel: set `cancelled_at = D_k`, status `cancelled`, stop (Req 4.16). `end_date` stays NULL, because the cancellation date carries the end. The customer has no row after it.
3. Otherwise draw one change: upgrade with probability `0.012 * (1.3 - L)` (only if level < 2), else downgrade with probability `0.004 + 0.03 * L` (only if level > 0), else, if `renewal_point`, a plain renewal, else no change.
4. On a change: set the current row's `end_date = D_k - 1 day`, status `expired`, open a new row with `start_date = D_k`, the new level, and a new term (kept with probability 70%, redrawn otherwise), set `term_start_k = k`. Emit the `billing_update` action `upgraded`, `downgraded` or `renewed`.
5. On a start (k = 0), emit `subscription_started`. On a cancel, emit `cancelled`. Every change emits exactly one event, dated on the change date (Req 7.15).

The hazard function, with exactly the enumerated inputs (Req 4.21, 7.6):

```python
def cancel_probability(latent: float, plan_tier: str, industry: str,
                       term_months: int, renewal_index: int, noise: float) -> float:
    h = 0.008 + 0.055 * latent + TIER_ADJ[plan_tier] + INDUSTRY_ADJ[industry] + (noise - 0.5) * 0.01
    h = min(0.25, max(0.002, h))
    p = h * min(term_months, 12)
    if renewal_index == 1 and term_months >= 12:
        p = p * 1.5
    return min(0.5, p)
```

`TIER_ADJ`: starter +0.010, growth 0, enterprise −0.008. `INDUSTRY_ADJ`: retail +0.006, education +0.004, logistics +0.003, saas +0.002, manufacturing −0.002, healthcare −0.004, fintech 0. The five enumerated inputs of Req 4.21 and 7.6 map to six parameters, because contract renewal timing is two values (`term_months`, `renewal_index`). A unit test checks `inspect.signature(cancel_probability)` has exactly these six parameters. `customers.churned_at` is set in this one place: `churned_at = cancelled_at` of the last row (Req 7.6).

Targets (not results): about 3.5% monthly cancellation for monthly terms (about 10% over 90 days), a total churned share of 20 to 35% at the As_Of_Date, and a 90-day label rate among eligible customers of 6 to 12%. Statistical tuning belongs to P5-01.

Observed behaviour depends on `L` and noise only, not on the future cancellation. There is no pre-churn decay of logins. A customer's activity level in a month never looks at whether a cancellation will follow, which keeps the D8 rule that churn comes from the hazard and features come from `L`.

### 7.5 Transactions (`txn` stream)

One transaction per active billing date `D_k` (including `D_0`), attached to the row active after any change on that date. The cancel date has none. `amount = monthly_price`, `transaction_date = D_k` plus a time of day `2h + below(4h)` in milliseconds. Status: `failed` with probability `0.01 + 0.07 * L`, else `refunded` with probability 0.006, else `completed`. Only `completed` transactions get a `purchase` event with the same timestamp and `amount` (Req 7.9).

### 7.6 Events (`evt` stream)

For each day `d` from the signup date to `min(As_Of_Date, cancelled_at - 1 day)` (to the As_Of_Date when not cancelled):

- Activity level for the month: `a = clamp(1.25 - 1.1 * L + (u - 0.5) * 0.2, 0.1, 1.3)`, drawn once per customer-month.
- Weekday factor `wf`: 1.0 Monday to Friday, 0.25 weekend.
- For each behaviour type with daily mean `m`, the day's count is `binomial(6, min(0.95, m * a * wf / 6))`. Daily means: login 0.30, page_view 0.55, dashboard_view 0.18, report_export 0.035, feature_usage 0.12, api_call `0.14 * API_MULT[segment]` (starter 0.4, growth 1.0, enterprise 2.0).
- Each event time of day is `below(86_400_000)` ms.
- Each login is followed by a logout with probability 0.85, 5 to 240 minutes later, clipped to the end of the same day.
- Support tickets: Bernoulli with `p = (0.15 + 2.4 * L * L) / 30` per day. `ticket_category` weights billing 25, technical 30, account 15, data_quality 12, feature_request 12, outage 6. `priority` weights (low, medium, high): (60, 30, 10) when L < 0.4, (40, 40, 20) when L < 0.7, else (20, 45, 35).
- Metadata: `channel` weights web 70, mobile 20, api 10 on login, logout, page_view, dashboard_view, report_export and feature_usage; always `api` on api_call (Req 4.6, 7.14). `feature` from 8 names (`report_builder`, `segment_explorer`, `forecasting`, `alerts`, `data_export`, `dashboards`, `api_console`, `scheduling`). No free text anywhere (Req 7.8).
- Lifecycle events (`billing_update` with `billing_action`) are added on each change date with a time of day `9h + below(8h)`. Purchase events are added from transactions (section 7.5).

Volume (design target, not a result): the daily means sum to about 1.6 events at `a = 1` and `wf = 1`. At an average `a` near 0.75 and an average weekday factor near 0.79 that is about 0.9 events per active day, so about 300 events per customer over roughly 330 active days. For 2,000 customers that is 0.6 to 0.8 million events, roughly 200 MB of JSONL (section 19, R6). The first run prints the real figure.

### 7.7 Assembly, ids and reference values

1. All customers are simulated in index order into compact per-customer results. No cross-customer state exists.
2. Ids are assigned in a post-pass in this generation order (decision):
   - customers: index order, `CUST-` + zero-padded to at least 4 digits.
   - subscriptions: by customer index, then `start_date`, then creation order; `SUB-` + at least 6 digits.
   - transactions: by customer index, then `transaction_date`; `TXN-` + at least 6 digits.
   - events: by (`timestamp` in ms, customer index, creation order); `EVT-` + at least 8 digits. Event ids therefore rise with time, and the file order (timestamp, numeric id) equals the id order.
   Purchase events carry the final `TXN-` id after step 2 runs for transactions first.
3. `customers.status` comes from `status_rules.derive_customer(...)` over the generated subscriptions, transactions and an `EventAccumulator` fed with the generated events (Req 7.17). `churned_at` was set in 7.4.
4. `reference_metrics(dataset) -> Mapping[str, ReferenceMetrics]` returns per customer the `usage_score`, `rule_churn_risk` and the other `customer_metrics` values from the same function, for tests only (Req 7.18).
5. Memory: events are kept as compact tuples `(timestamp_ms, customer_index, ordinal, type_code, aux)` and turned into JSON lines while writing. Design target: peak below 500 MB for 2,000 customers.

### 7.8 Output (Req 7.11)

On success the command prints, from the data it just wrote: rows per table, the count per Contract_Event_Type, the realised churn rate (customers eligible at T whose `churned_at` is in (T, T+90 days], with the eligible count), and the `dataset_checksum`. It does not print any latent value, any name, any email, or the path of a temporary directory. Exit 0.

## 8. Canonical dataset files and checksums

Implemented once, in `app/domain/formats.py` and `app/domain/dataset_files.py`. The Generator, the exporters and the loaders' verification step import them (Req 4.20, 7.19, 8.7, 10.4).

### 8.1 Files and columns

| File | Columns, in order | Sort |
|---|---|---|
| `customers.csv` | `id,name,contact_name,email,segment,industry,region,seats,status,created_at,churned_at` | numeric sequence of `id` |
| `subscriptions.csv` | `id,customer_id,subscription_type,term_months,monthly_price,start_date,end_date,status,cancelled_at` | numeric sequence of `id` |
| `transactions.csv` | `id,customer_id,subscription_id,amount,transaction_date,transaction_status` | numeric sequence of `id` |
| `activity_events.jsonl` | keys per line: `customer_id,event_id,event_type,metadata,timestamp` (sorted) | (`timestamp`, numeric sequence of `event_id`) |
| `manifest.json` | see 8.4 | n/a |

CSV is UTF-8 without BOM, LF only, header row first. Files are written in binary mode with explicit `\n`, so Windows never converts line endings.

### 8.2 Formatting functions

| Function | Output |
|---|---|
| `fmt_money(d: Decimal)` | `Decimal` to fixed two-decimal text: `Decimal("1234.5")` becomes `1234.50`. The formatter never rounds: it raises `ValueError` when the value is not already exactly a two-decimal value (callers call `quantize_money` first), and a float argument raises `TypeError`. Uses `format(d, "f")`, so no exponent. |
| `quantize_money(d: Decimal)` | `d.quantize(Decimal("0.01"), rounding=ROUND_HALF_EVEN)`. The rounding mode is passed explicitly on every call and the thread-global decimal context is never relied on. |
| `div_round_half_even(n: int, d: int)` | exact integer division rounded half to even: `q, r = divmod(n, d)`, then `q + 1` if `2*r > d`, or if `2*r == d` and `q` is odd. Used for every ratio rounded to two decimals (`usage_score`, `login_frequency`, averages), so no float and no decimal-context precision is involved. |
| `fmt_date(d: date)` | `YYYY-MM-DD` |
| `fmt_ts(dt: datetime)` | aware datetime converted to UTC, `YYYY-MM-DDTHH:MM:SS.mmmZ`; fails on sub-millisecond residue |
| `fmt_int(n)` | base 10, no leading zeros |
| `csv_row(fields)` | `None` becomes an empty unquoted field; a field containing `,`, `"`, `\r` or `\n` is wrapped in quotes with `"` doubled; an empty string for a NOT NULL column raises (the CHECKs make it impossible) |
| `event_line(event)` | `canonical_json(obj) + "\n"`. `canonical_json` is a small recursive writer: object keys sorted, separators `,` and `:`, strings through `json.dumps(s, ensure_ascii=True)`, integers in base 10, `true`/`false`/`null`, and a `Decimal` through `fmt_money` (so `12.50` is written as the JSON number token `12.50`). A `float` raises `TypeError`. The standard `json.dumps` is not used for the whole object because it cannot write a `Decimal`. |

Money from PostgreSQL arrives as `Decimal` and money read back from MongoDB arrives as `Decimal128`, converted with `Decimal128.to_decimal()`. Both go through the same `fmt_money`. No exporter multiplies money by 100 or converts it to a float.

### 8.3 `amount` in JSONL and in MongoDB (decision, replaces the earlier `repr(float)` design)

**Canonical text.** `amount` is a JSON number token with exactly two decimals, produced from a `Decimal` by `fmt_money` through `canonical_json`: `12.50`, `100.00`, `998.75`. It is never the text of a binary float, never `12.5` or `100.0`, and never in exponent form. The Generator, the exporters and the loaders all use that one function. Req 4.20 and Req 7.9 describe the same text.

**Storage type: BSON decimal128, not double (decision).** Options compared:

| | decimal128 | double |
|---|---|---|
| Exact two-decimal value | yes, scale preserved (`99.50` stays `99.50`) | nearest binary value, `99.5` after a round trip |
| Exporter reproduces `99.50` text | yes, `Decimal128.to_decimal()` then `fmt_money` | needs `repr(float)` or a cent conversion, and `100.0` differs from `100.00` |
| Floating point in the pipeline | none | required (parse, store, read) |
| Contract v1.1.0 type `number` | satisfied at the service output (below) | satisfied |
| Validator | `bsonType: "decimal"` | `"double"` |
| Cost | one conversion to a JSON number at the output boundary | none |

Decimal128 is chosen because it keeps the exact cent value and the exact text, and removes every float from the canonical path. The contract is still met: the Activity_Service emits `amount` as a JSON number (a `float` in the DTO, from the already rounded two-decimal `Decimal`, section 12.2), so the contract v1.1.0 output is a number as before. The conversion is made at the service output boundary and for display only. Note for Phase 4: the MCP adapter receives that number from the Activity_Service and emits it as is, so no further conversion is needed there. `purchase` events are the only place a numeric metadata value appears in Phase 3.

**Round trip through MongoDB.** The Event_Loader reads each line with `json.loads(line, parse_float=Decimal)`, so `12.50` becomes `Decimal("12.50")` with no float step. It checks that a fractional number appears only as the `amount` of a `purchase` event and matches `^[0-9]+\.[0-9]{2}$`, and stores `bson.Decimal128(Decimal("12.50"))`. The exporter reads the document (PyMongo returns `Decimal128`), calls `.to_decimal()` and `fmt_money`, and writes `12.50`. Because decimal128 preserves the exponent, the text equals the generated text for every value, and the activity part of the checksum is reproduced. Amounts stay below 1,000,000, within decimal128's 34 digits. A unit test runs every cent value from 0.00 to 20,000.00 through generate, parse with `parse_float=Decimal`, `Decimal128`, `to_decimal` and export, and asserts text equality. An integration test does the same for every `purchase` event of the 200-customer dataset against a real server (Req 17.17).

### 8.4 Manifest

```json
{
  "as_of_date": "2026-12-23",
  "customer_count": 2000,
  "dataset_checksum": "<64 hex>",
  "dataset_version": "ds-<first 12 hex of dataset_checksum>",
  "event_counts": {"api_call": 0, "billing_update": 0, "dashboard_view": 0, "feature_usage": 0,
                   "login": 0, "logout": 0, "page_view": 0, "report_export": 0, "support_ticket": 0},
  "generator_version": "datamind-gen-1.0.0+hist24+rng-mt19937-gb-sha256sub-v1",
  "history_months": 24,
  "row_counts": {"activity_events": 0, "customers": 0, "subscriptions": 0, "transactions": 0},
  "seed": 42,
  "sha256": {"activity_events.jsonl": "<hex>", "customers.csv": "<hex>",
             "subscriptions.csv": "<hex>", "transactions.csv": "<hex>"},
  "snapshot_date": "2026-09-24"
}
```

All nine event types appear in `event_counts`, with 0 when none exist. The file uses `sort_keys=True`, `indent=2`, `ensure_ascii=True`, LF, a final newline, and no time. The numbers above are illustrative placeholders, not results.

### 8.5 Checksum

```python
FILES = ("customers.csv", "subscriptions.csv", "transactions.csv", "activity_events.jsonl")
def part_checksum(sha_by_file, names) -> str:
    text = "".join(f"{sha_by_file[n]}  {n}\n" for n in names)
    return hashlib.sha256(text.encode("utf-8")).hexdigest()
business_checksum  = part_checksum(sha, FILES[:3])
activity_checksum  = part_checksum(sha, FILES[3:])
dataset_checksum   = part_checksum(sha, FILES)
```

File digests are `hashlib.sha256` over the file bytes in 1 MiB chunks. The manifest, `generated_at` and any load time are outside the checksum (Req 4.13).

### 8.6 Atomic write (Req 7.16)

1. Create a sibling directory `<output>.tmp-<pid>` in the same parent (same volume, so rename is a metadata operation). Remove a stale one with the same name first.
2. Write the four data files and then the manifest; `flush()` and `os.fsync()` each file.
3. If the output directory exists, rename it to `<output>.old-<pid>`. Then `os.replace(tmp, output)`. Then delete the old directory with `shutil.rmtree`. A crash between the two renames leaves either the old set (in `.old-*`) or the new set, never a mix.
4. Windows notes: `os.replace` cannot overwrite a non-empty directory, hence the two-step swap. A rename can fail with `PermissionError` while an antivirus scanner or an open Explorer window holds a file. The code retries 5 times with 200 ms sleeps, then fails with `error: generator: could not replace the output directory` and removes its temp directory.
5. Failure while writing prints the file name (`error: generator: write failed: customers.csv`), removes the temp directory and leaves the previous output untouched.
6. The Reset_Command reuses this writer with a staging directory (`server/data/reset-staging-<pid>/`) as the output, validates it (section 10.2 step 2) and promotes it to the Output_Directory only at step 8, with the same two-step swap.

### 8.7 Numeric policy (decision, Req 4.25, 7.24)

One policy, implemented once in `app/domain/formats.py` and `status_rules.py`, and used by the Generator, both loaders, the Metrics_Materializer, the exporters, the Consistency_Checker and the repositories.

| Rule | Detail |
|---|---|
| Money type | `Decimal` everywhere (generator, loaders, materialiser, exporters, repositories, checker). `float` is refused by `fmt_money`, `canonical_json` and `quantize_money` (`TypeError`). Floats exist only for probabilities, the Latent_Risk and the activity level, which are never money. |
| Rounding mode | `ROUND_HALF_EVEN` (banker's rounding), named once as `MONEY_ROUNDING` in `app/domain/constants.py` and passed explicitly to every `quantize` call. The thread-global `decimal` context is never trusted: `quantize_money` takes the mode from the constant, and a unit test sets a different global rounding mode and asserts that results do not change. |
| Where rounding happens | Once, at the persistence or serialisation boundary: before a value is bound as a SQL parameter, before it is written to a file, and before the services turn it into a number. Internal values keep full precision (exact integers or `Decimal`). |
| Ratios | `usage_score` = `div_round_half_even(10000 * points, points + 60)` hundredths. `login_frequency` = `div_round_half_even(login_30 * 7 * 100, 30)` hundredths. Averages (`avg_monthly_spend`, `avg_usage_score`) = `div_round_half_even(sum_hundredths, customers)`. These are exact integer operations, so there is no float and no dependence on decimal context precision. |
| PostgreSQL | `round()` on `numeric` and the `numeric(p,2)` cast round half AWAY from zero (`0.125` becomes `0.13`), which differs from `ROUND_HALF_EVEN` (`0.12`). Decision: no Phase 3 SQL rounds, divides or averages money or scores. SQL stores values that Python already quantized (the typmod then changes nothing), compares them, and computes exact `sum()` and `count()`. A unit test scans every SQL constant in `app/repositories`, `app/domain/sql_fragments.py` and `scripts` for `round(`, `avg(`, `trunc(`, `::numeric(`, `::float` and `/` between money operands and fails on a hit. An integration test (Req 16.17) persists half-way values and checks the stored and read-back values equal the Python results. |
| JSON numbers | Money becomes a JSON number only at the service output boundary (`float(Decimal)` of the already rounded value, which the contract calls a number). The canonical Dataset_Files never contain a float-derived text. |
| Checksum | Canonical CSV and JSONL text is produced from `Decimal` only, so the Dataset_Checksum cannot depend on floating-point behaviour or on Python version (property 33). |

## 9. Loaders

All loaders run in-process from their module's `main(argv)`, so `reset_dataset` and the tests call them directly. Each has no override flag (Req 8.6, 10.3).

### 9.1 PG_Loader (`load_postgres.py`, role `loader`, Req 8)

```text
python -m scripts.load_postgres [--profile dev|test] [--dataset-dir PATH] [--statement-timeout-ms N]
```

1. Verify files (before any connection): the five files exist, each data file's SHA-256 equals `manifest.sha256[name]`, the recomputed `dataset_checksum` equals the manifest value, line counts equal `row_counts`. Any failure names the file or says `checksum mismatch` and exits 1 (Req 8.9).
2. Credentials (`loader`), connect, `SET TIME ZONE 'UTC'`, maintenance timeout, `assert_business_target`.
3. `BEGIN`. `LOCK TABLE customers IN SHARE ROW EXCLUSIVE MODE` (the Loader_Role holds `UPDATE`, which this lock mode needs) so two loaders serialise.
4. Empty check: `SELECT EXISTS (SELECT 1 FROM customers)` and the same for `subscriptions`, `transactions`, `dataset_metadata`. Any row means refuse, roll back, exit 1 (Req 8.6).
5. For each of `customers`, `subscriptions`, `transactions`, in that order (parents first), run `COPY <table> (<fixed column list>) FROM STDIN (FORMAT csv, HEADER true)` through `cursor.copy(...)` and stream the file bytes in 64 KiB blocks. Table and column names come from a constant mapping and are composed with `sql.Identifier`. The header row of the file is compared with the expected column list before the stream starts. COPY CSV reads an unquoted empty field as NULL, which is exactly the canonical form.
6. `INSERT INTO dataset_metadata (dataset_version, generator_version, seed, as_of_date, snapshot_date, generated_at, customer_count, subscription_count, transaction_count, dataset_checksum) VALUES (%s, ..., now(), ...)`, bound values copied from the manifest. `generated_at` is `now()` of the load transaction and appears in no file (Req 8.4). The counts come from `SELECT count(*)` after the COPY steps and are compared with the manifest.
7. `COMMIT`. Print the four counts. Exit 0.
8. Errors (Req 8.5, 8.10): on `psycopg.errors.IntegrityError` or `DataError` the transaction rolls back. The message is `error: load_postgres: table <t>, constraint <name>, row id <id>`. `<t>` and the constraint name come from `exc.diag.table_name` and `exc.diag.constraint_name`. The row id is found by reading the line number from the COPY context text (`line N`), then reading line N of the file and taking its first field only if it matches the id format. The `DETAIL` text of the error (it contains the row values, possibly an email) is never printed. Connection or authentication failure prints `error: business database: connection` or `authentication` and exits 2.
9. It writes no `customer_metrics` and no `churn_predictions` row (Req 8.3). The Loader_Role has no privilege on the second table in any case.

Round trip (Req 8.7) is proved by `verify_dataset` and by the integration test (section 10.5, 16).

### 9.2 Event_Loader (`load_mongo.py`, user `mongo_loader`, Req 10)

```text
python -m scripts.load_mongo [--profile dev|test] [--dataset-dir PATH] [--batch-size 5000]
```

1. Verify files as in 9.1 step 1 (the activity file and manifest are enough; the checksum is recomputed over all four files).
2. Connect with `MongoClient(uri, serverSelectionTimeoutMS=30000, connectTimeoutMS=30000, tz_aware=True)`. Run `ping`. A failure reports `connection` or `authentication` and exits 2 without inserting (Req 10.6). `assert_activity_target` on the client's default database.
3. Empty check: `collection.estimated_document_count()` is not used because it can be stale after unclean shutdowns. Use `collection.find_one({}, projection={"_id": 1})`. A document means exit 1 with `activity collection is not empty` (Req 10.3).
4. Make a validation pass over the JSONL file before the first insert (about 3 s for 700,000 lines; nothing is held in memory). Each line is parsed with `json.loads(line, parse_float=Decimal)` (no float is ever created), and its key set must equal `{customer_id, event_id, event_type, metadata, timestamp}`. A `Decimal` metadata value is accepted only as the `amount` of a `purchase` event and only when its text matches `^[0-9]+\.[0-9]{2}$` (Req 10.9). A bad line means nothing is inserted, and the message names the `event_id` or the line number (Req 10.5). A second pass then does the inserts.
5. Convert `timestamp` to an aware UTC `datetime` (the pattern is the canonical `.mmmZ` form, parsed with a fixed regex and `datetime(..., tzinfo=timezone.utc)`; PyMongo stores milliseconds). Convert the `purchase` `amount` `Decimal` to `bson.Decimal128`, which keeps the two-decimal scale (section 8.3).
6. `insert_many(batch, ordered=True)` in batches of 5,000, collecting each batch's `event_id` list. After each batch the running counts per type are updated.
7. On `BulkWriteError` or any exception: delete the events of this run with `delete_many({"event_id": {"$in": ids}})` in chunks of 5,000 ids for every batch attempted so far (inserted or not, because deleting an id that was not inserted is harmless), as the same loader user. Verify with `find_one` that the collection is empty again. The message is `error: load_mongo: first refused event_id <id>: <reason>`, where `<reason>` is one of `validator` (code 121), `duplicate event_id` (11000) or `other`. The `errInfo` text is not printed. Exit 1.
8. Success: print the count per type and the total, which must equal the manifest `row_counts.activity_events`. Exit 0.
9. The loader never calls `drop`, `drop_collection`, `drop_indexes` or `create_index` (Req 10.8). A unit test greps the module's AST for those attribute names.

### 9.3 Mongo_Setup_Command (`mongo_setup.py`, user `mongo_owner`, Req 9)

```text
python -m scripts.mongo_setup [--profile dev|test]
```

1. Connect with `serverSelectionTimeoutMS=30000` (Req 9.14), `assert_activity_target`. Authentication or connection failure: exit 2, message names the step (`connect`).
2. Load `activity_events.validator.json` and `activity_events.indexes.json` from `server/migrations/mongodb/`.
3. If the collection does not exist: `create_collection("activity_events", validator=..., validationLevel="strict", validationAction="error")`. If it exists: `db.command("collMod", "activity_events", validator=..., validationLevel="strict", validationAction="error")`. A validator that is already identical gives the same result, and stored events are not read or changed (Req 9.7).
4. Indexes: for each expected index, `create_index(keys, name=name, unique=...)`. `create_index` with identical options is a no-op. If an index with the same name or keys exists with different options (for example `event_id_1` without `unique`), drop that index and create it again. Failure to build the unique index (duplicate ids already stored) fails the step.
5. List indexes. Any index not in the expected four is dropped and reported as `dropped unexpected index <name>`. Finally compare the resulting key list with the expected four and exit 1 if they differ (Req 9.6).
6. Print `validator: applied`, the four index names, exit 0.

Why `dbAdmin` is enough: `createCollection`, `collMod`, `createIndex`, `dropIndex` and `listIndexes` are all `dbAdmin` actions. The command needs no read of documents. An integration test asserts that `activity_owner` is refused `insert` and `find` (Req 17.4).

## 10. Materialisation, reset, consistency and verify

Exit-code convention for every command in this section (stated once, used in section 15): 0 success, 1 refused, failed check or mismatch, 2 configuration, credential, connection or timeout problem.

### 10.1 Metrics_Materializer (`materialize_metrics.py`, roles `loader` and `mongo_reader`, Req 11)

```text
python -m scripts.materialize_metrics [--profile dev|test] [--statement-timeout-ms N]
```

1. Parse the timeout first (exit 2). Load `loader` and `mongo_reader`. Connect to PostgreSQL as the Loader_Role, `SET TIME ZONE 'UTC'`, set the maintenance timeout, `assert_business_target`.
2. `BEGIN`. Read `dataset_metadata` (as_of). No row, or `customers` empty: roll back, print `no dataset is loaded`, exit 1 (Req 11.9). Nothing has been written.
3. Read from PostgreSQL: `customers (id, created_at, churned_at, status)`, all `subscriptions`, all `transactions (customer_id, amount, transaction_date, transaction_status)`. At 2,000 customers this is about 45,000 transaction rows, small enough to hold in memory. The 100,000-customer upper bound would be about 2.3 million rows; the command then still works, with higher memory use, and is outside the performance targets.
4. Stream events from MongoDB as `activity_reader`:
   `find({}, {"_id": 0, "customer_id": 1, "event_type": 1, "timestamp": 1, "metadata.billing_action": 1}).sort([("customer_id", 1), ("timestamp", -1)]).batch_size(10000)`. The sort matches the `{customer_id: 1, timestamp: -1}` index, so MongoDB streams in index order with no blocking sort. `itertools.groupby` by `customer_id` feeds one `EventAccumulator` per customer. Events of an unknown customer are skipped (the Consistency_Checker reports them).
5. For each customer, in numeric id order, call `status_rules.derive_customer(customer, subscriptions, transactions, accumulator, as_of)`. This function is the only place that applies Req 4.15, 4.18, 11.2 to 11.6. It returns `purchase_count`, `total_spending`, `last_login_date`, `last_activity_date`, `login_frequency`, `support_requests`, `usage_score`, `rule_churn_risk` and `status`.
6. Upsert with `executemany`:
   `INSERT INTO customer_metrics (customer_id, as_of_date, purchase_count, total_spending, last_activity_date, last_login_date, login_frequency, support_requests, usage_score, rule_churn_risk) VALUES (...) ON CONFLICT (customer_id) DO UPDATE SET as_of_date = EXCLUDED.as_of_date, ...` (all columns except `id` and `customer_id`). The statement text is a constant. Values are bound.
7. Status: `UPDATE customers SET status = %s WHERE id = %s AND status <> %s`. The sum of affected rows is the "status changes" figure.
8. `COMMIT`. Print `customer_metrics rows written: N` and `customer status changes: M`. Exit 0.
9. Failure: any driver error while reading a store or writing rolls the transaction back, prints `error: materialize_metrics: <store>: <kind>` and exits 2 (Req 11.10). The store name is `business database` or `activity database`.

On a freshly loaded dataset `M = 0`, because the Generator set `status` by the same function with the same inputs. A second run writes the same values: the upsert rewrites identical column values, and `id` is unchanged (Req 11.7). The statement `INSERT ... ON CONFLICT` needs `SELECT`, `INSERT` and `UPDATE`, which the Loader_Role holds.

`status_rules` details (Req 4.3 to 4.5, 4.15, 4.18):

```python
@dataclass(frozen=True)
class Windows:
    as_of: date
    first_90: date     # as_of - 89 days  (dates d with as_of - 90 < d <= as_of)
    first_30: date     # as_of - 29 days
    @property
    def utc_90_start(self) -> datetime: ...     # first_90 00:00:00Z
    @property
    def utc_end_exclusive(self) -> datetime: ...# (as_of + 1) 00:00:00Z

def is_active_on(sub: SubscriptionFacts, day: date) -> bool:
    return sub.start_date <= day and (sub.end_date is None or sub.end_date >= day) \
        and (sub.cancelled_at is None or sub.cancelled_at > day)

def whole_months(start: date, end: date) -> int:
    m = (end.year - start.year) * 12 + end.month - start.month
    return max(0, m - (1 if end.day < start.day else 0))

class EventAccumulator:
    def add(self, event_type: str, day: date, billing_action: str | None) -> None: ...
    # ignores day > as_of; keeps last_login, last_activity, login_30, support_90,
    # per-type counts in the 30-day window, downgraded_30

USAGE_WEIGHTS = {"page_view": 1, "dashboard_view": 2, "report_export": 5, "api_call": 1, "feature_usage": 3}
USAGE_K = 60
def usage_score(points: int) -> Decimal:       # 0 points -> 0.00; exact integer ratio, then ROUND_HALF_EVEN (section 8.7)
    hundredths = min(10000, div_round_half_even(10000 * points, points + USAGE_K))
    return Decimal(hundredths).scaleb(-2)      # exponent -2, e.g. Decimal("45.45")
def login_frequency(login_30: int) -> Decimal: # logins per week over 30 days, 2 decimals, ROUND_HALF_EVEN
    return Decimal(div_round_half_even(login_30 * 7 * 100, 30)).scaleb(-2)
def rule_v1(last_login_days: int, support_90: int, usage: Decimal) -> str: ...   # D7 9.3
```

`usage_score` is a saturating share, `100 * p / (p + 60)`, where `p` is the weighted event count in the 30-day window. Zero events give 0, the result never exceeds 100, and the clamp is a guard only. Weights and `K` are initial values that the Data_Dictionary fixes before seeding (Req 4.4). With the section 7.6 daily means an average customer scores near 45 to 50, so the Rule_V1 threshold of 40 separates the lower tail. The status function:

```text
churned  : no subscription with is_active_on(sub, as_of)
at_risk  : active, and (a failed transaction dated in the 30-day window, or a 'downgraded' billing_update in the 30-day window)
active   : otherwise
```

The windows are expressed on the UTC calendar date of the timestamp (Req 4.18). Mongo aggregations that need the same windows (checker) take their datetime bounds from `Windows`, so no second definition exists.

### 10.2 Reset_Command (`reset_dataset.py`, Req 12)

```text
python -m scripts.reset_dataset --confirm-business-db NAME --confirm-activity-db NAME
        --seed N --as-of YYYY-MM-DD [--customers N] [--profile dev|test] [--dataset-dir PATH]
```

Decision: `--seed` and `--as-of` are required for the reset (no wall-clock default), so a reset can be repeated exactly (Req 12.5). `--customers` defaults to 2,000.

**Order (decision, Req 12.3): generate, validate, then destroy.** The earlier order emptied the stores first and generated afterwards, so a generator failure (for example a locked output directory on Windows) left empty stores. The command now builds and validates the whole dataset in a staging directory before it changes anything. Credentials in the table are the Role_Mapping roles of the profile (`datamind_owner` or `datamind_test_owner`, and so on).

Pre-flight, read-only, before any generation (Req 12.1, 12.2, 12.8, 12.16, 5.15):

1. Validate Generator_Parameters (exit 2, naming the parameter).
2. Load credentials: `owner`, `loader`, `mongo_loader`, `analytics`, `mongo_reader` of the profile.
3. Connect as the Owner_Role. Read `current_database()`. It must equal `--confirm-business-db` and pass `assert_business_target`. Refuse when the database holds a table `users` or `_prisma_migrations` in any schema. Issue no write.
4. Connect to MongoDB as the loader. The client's default database name must equal `--confirm-activity-db` and pass `assert_activity_target`.
5. Any refusal prints the database name and exits 1 with no change. The connections stay open (or are reopened) for step 3, where the same checks run again.

Steps (steps 1 and 2 change nothing in either store; from step 3 on, a failure prints `error: reset_dataset: step N (<name>) failed` followed by the state lines below, exit 1):

| Step | Action | Credentials | State if it fails |
|---|---|---|---|
| 1 | Generate into the staging directory `server/data/reset-staging-<pid>/` (atomic write, section 8.6). The Output_Directory is not touched. | none | stores unchanged, output unchanged, staging removed |
| 2 | Validate the staged dataset: re-read each file and re-hash it against `manifest.sha256`; recompute `dataset_checksum`; check the manifest fields against the parameters (`seed`, `as_of_date`, `customer_count`, `history_months` equal to `HISTORY_MONTHS`, `generator_version` equal to `GENERATOR_VERSION`); check line counts against `row_counts` and `event_counts`; check every id against its format regex and the numeric sequence rule (gap-free from 1). A test hook (`ResetHooks.after_generate`, a keyword argument of `main`, not a flag or variable) runs between steps 1 and 2 so a test can corrupt a staged file. | none | stores unchanged, output unchanged, staging removed |
| 3a | Repeat the guards on the Owner connection (`current_database()`, allowlist, Host-table refusal), then in one transaction: `TRUNCATE TABLE customers, subscriptions, transactions, customer_metrics, churn_predictions, dataset_metadata RESTART IDENTITY`. `migration_history` is not listed. | Owner_Role | PostgreSQL rolled back: business store unchanged |
| 3b | `delete_many({})` on `activity_events`, then `find_one` must return nothing. The collection, the validator and the indexes stay. | Activity_Loader_User | business store empty, activity store partly or fully unchanged |
| 4 | PG load from the staging directory (section 9.1). It finds empty tables. | Loader_Role | business store empty (the load is one transaction), activity store empty |
| 5 | Event load from the staging directory (section 9.2). Its own cleanup removes a partial run. | Activity_Loader_User | business store loaded without metrics, activity store empty or partly cleaned up |
| 6 | Materialise (section 10.1), one transaction. | Loader_Role, reader | business store loaded without metrics, activity store loaded |
| 7 | Consistency check (section 10.3). | Analytics_Role, reader | both stores loaded and materialised, a check failed |
| 8 | Atomic swap of the staging directory into the Output_Directory (section 8.6). | none | stores complete, output directory old or absent, staging kept for inspection |

State lines printed on a failure from step 3 on: `business store: unchanged | empty | loaded | materialised` and `activity store: unchanged | empty | loaded` (the strings are those of the table; a store that cannot be inspected is `unknown`). The command never claims a state it did not observe.

**Why PostgreSQL and MongoDB cannot be one atomic unit.** There is no distributed transaction between the two servers. Each PostgreSQL step (3a, 4, 6) is its own transaction and is all-or-nothing. The Event_Loader (5) removes its own partial insert, and step 3b is a bulk delete. So after a failure from step 3 on, the stores can be out of step with each other, but each is in one of the named states.

**Recovery (documented in `docs/data/reset-runbook.md`, Req 12.14).** Re-run the Reset_Command with the same parameters. The run regenerates the same bytes (determinism, section 17 property 1), empties both stores again and loads them, so the outcome is identical whatever state the failure left (idempotent outcome, Req 12.5). Then run `python -m scripts.verify_dataset` to confirm that both stores hold the Dataset_Files bytes (checksum compare, section 10.4). Nothing else needs repair: the schema, the validator and the indexes are never touched by the reset. If step 8 failed, the stores are already correct and the re-run is optional; the staged directory can be moved by hand or the command re-run.

**Test for "no change on validation failure" (Req 12.15, 25.10).** The test runs the reset on the Test_Targets with the hook corrupting one staged file (for example flipping a byte in `transactions.csv`), asserts exit 1 and a message naming the file, and compares before and after: `count(*)` of each Business_Table, the `dataset_metadata` row, the `activity_events` document count and the output directory listing and digests. A second test makes the hook raise an exception, and a third runs with a seed that is valid but a patched `generate` that fails (`OSError`), asserting the same equality. Loaders keep no overwrite bypass: a unit test asserts that `load_postgres.main` and `load_mongo.main` accept no `force`, `overwrite`, `truncate` or `replace` parameter or flag.

The reset passes no flag to the loaders, because they have none. On success it prints the row counts per Business_Table (from `SELECT count(*)` as the Analytics_Role), the total event count and the `dataset_checksum`, then exits 0 (Req 12.9). A second run replaces the dataset, and `dataset_metadata` holds exactly one row (Req 12.10).

The command makes no connection to any other database, and none of its steps before 3a issues a write. A unit test replaces `psycopg.connect` and `pymongo.MongoClient` with recorders, runs the command against fakes and asserts that only the allowlisted database names were requested (property 25, Req 12.7).

### 10.3 Consistency_Checker (`check_consistency.py`, roles `analytics` and `mongo_reader`, Req 13)

```text
python -m scripts.check_consistency [--profile dev|test] [--statement-timeout-ms N]
```

All PostgreSQL reads run in one `REPEATABLE READ READ ONLY` transaction as the Analytics_Role, so the seven checks see one snapshot. The session keeps its read-only default and only sets `statement_timeout` (Req 13.12).

| # | Name | Method |
|---|---|---|
| 1 | `orphan-event` | Mongo `aggregate([{"$group": {"_id": "$customer_id"}}])` gives the set of event customers. Subtract the set `SELECT id FROM customers`. The count is the size of the difference. |
| 2 | `transaction-to-event` | PostgreSQL: `SELECT id, customer_id, amount, floor(extract(epoch from transaction_date) * 1000)::bigint FROM transactions WHERE transaction_status = 'completed'` (`amount` arrives as `Decimal`). Mongo: `find({"event_type": "billing_update", "metadata.billing_action": "purchase"}, projection)`, with `metadata.amount` read as `Decimal128` and converted by `to_decimal()`. Index by `metadata.transaction_id`. A transaction counts as bad when its id has zero or two or more events, or the one event differs in `amount` (exact `Decimal` equality, no multiplication and no rounding) or in timestamp milliseconds (Req 13.2). |
| 3 | `event-to-transaction` | The same two sets, other direction: a purchase event is bad when no completed transaction has its `transaction_id`, or the amounts or timestamps differ (Req 13.3). |
| 4 | `support-ticket` | Mongo `aggregate([{"$match": {"event_type": "support_ticket", "timestamp": {"$gte": W.utc_90_start, "$lt": W.utc_end_exclusive}}}, {"$group": {"_id": "$customer_id", "n": {"$sum": 1}}}])`, with `W = Windows(as_of)` from `dataset_metadata`. Compare with `customer_metrics.support_requests` per customer; a customer with no events counts 0 (Req 13.4). |
| 5 | `metrics-row` | `SELECT c.id FROM customers c LEFT JOIN customer_metrics m ON m.customer_id = c.id GROUP BY c.id HAVING count(m.id) <> 1` (Req 13.5). |
| 6 | `subscription-status` | SQL below (Req 13.6). |
| 7 | `subscription-overlap` | SQL below (Req 13.7). |

Check 6, with `ACTIVE_ON_DATE_SQL` the shared constant of section 11.2 (alias `s`, parameter `%(day)s`; the query binds both `day` and `as_of` to the As_Of_Date):

```sql
SELECT s.customer_id AS customer_id
FROM subscriptions s
WHERE s.status <> CASE
        WHEN <ACTIVE_ON_DATE_SQL> THEN 'active'
        WHEN s.cancelled_at IS NOT NULL AND s.cancelled_at <= %(as_of)s THEN 'cancelled'
        ELSE 'expired' END
UNION
SELECT c.id
FROM customers c
LEFT JOIN LATERAL (
    SELECT s.cancelled_at FROM subscriptions s WHERE s.customer_id = c.id
    ORDER BY s.start_date DESC, substr(s.id, 5)::numeric DESC LIMIT 1) last_sub ON true
WHERE c.churned_at IS DISTINCT FROM
      CASE WHEN last_sub.cancelled_at <= %(as_of)s THEN last_sub.cancelled_at END
```

Check 7, with `eff_end` the first date on which a row is no longer active (`COALESCE(LEAST(end_date + 1, cancelled_at), 'infinity'::date)`; `LEAST` ignores NULLs):

```sql
SELECT DISTINCT a.customer_id
FROM subscriptions a
JOIN subscriptions b ON b.customer_id = a.customer_id
                    AND substr(a.id, 5)::numeric < substr(b.id, 5)::numeric
WHERE a.start_date < <EFF_END(a)> AND b.start_date < <EFF_END(b)>
  AND a.start_date < <EFF_END(b)> AND b.start_date < <EFF_END(a)>
```

Two half-open ranges `[start, eff_end)` overlap exactly when each starts before the other ends, so this finds two rows active on one date. A unit test compares this formula with `is_active_on` over all pairs of generated small date ranges.

Output and exit (Req 13.8 to 13.11): one line per check, `<name> <count>`, in the table order. All zero: exit 0. Otherwise exit 1 and, under each failing check, `  customers: CUST-0007, CUST-0012, ...` with at most 20 ids ascending by numeric sequence. For checks 2 and 3 the affected customer is the transaction's or the event's customer. No `dataset_metadata` row: print `no dataset is loaded`, exit 2, run no check. A connection failure or timeout: print `error: check_consistency: <store>: <kind>` (or `<check name>: timeout`), exit 2, print no counts.

### 10.4 verify_dataset (`verify_dataset.py`, roles `analytics` and `mongo_reader`)

Non-destructive repeatability proof. It never writes to either store.

```text
python -m scripts.verify_dataset [--profile dev|test] [--statement-timeout-ms N] [--work-dir PATH]
```

1. Read `dataset_metadata` (`seed`, `as_of_date`, `generator_version`, `customer_count`, `dataset_checksum`). No row: exit 2.
2. Create a work directory `server/data/verify-<pid>/` (removed in a `finally` block).
3. Export `customers.csv`, `subscriptions.csv`, `transactions.csv` from PostgreSQL in one `REPEATABLE READ READ ONLY` transaction with `scripts/_export.py`, using the same formatting functions as the generator and rows ordered by numeric id. Export `activity_events.jsonl` from MongoDB with `find({}).sort([("timestamp", 1)]).allow_disk_use(True)`, reordering rows with equal timestamps by numeric `event_id` in Python, and `event_line()` for each document.
4. Compute the four SHA-256 values and `dataset_checksum`.
5. Compare: (a) exported checksum against `dataset_metadata.dataset_checksum`; (b) if `generator_version` equals the current constant, regenerate with `(seed, as_of_date, customer_count)` into `<work>/regen/` and compare each of the four file digests with the exports. If the version differs, report `generator version differs (stored ..., current ...)`, skip (b) and fail.
6. Print one PASS or FAIL line per comparison and per file. Exit 0 when all pass, 1 when any fails, 2 on environment errors.

The same exporter runs inside the integration tests for the round-trip properties right after a load and right after materialisation (Req 8.7, 10.4, 17.11).

## 11. Repositories

All repositories are synchronous classes that take a `DatabaseConnections` and use `connections.postgres` or `connections.mongo` (Req 14.1, 14.3, 15.1). If a store is `None` (not configured), they raise `RepositoryError("not_configured")`. Async callers wrap a call in `run_blocking(lambda: repo.method(...), timeout_s)`; the budget is the query timeout plus the pool wait, and a `TimeoutError` from `run_blocking` is mapped by the caller to the same `timeout` category.

### 11.1 Errors and records

```python
RepositoryErrorKind = Literal["no_dataset", "not_configured", "timeout", "unavailable", "database_error"]

class RepositoryError(Exception):             # fixed text per kind, never the driver message
    kind: RepositoryErrorKind
class RepositoryValidationError(ValueError):  # carries only the field name
    field: str
```

Mapping (`errors.py`): `psycopg.errors.QueryCanceled` and `psycopg_pool.PoolTimeout` and pymongo `ExecutionTimeout`, `NetworkTimeout` become `timeout`. `psycopg.OperationalError` (other than cancel), `pymongo.errors.ServerSelectionTimeoutError`, `AutoReconnect` and authentication failures (`OperationFailure` code 13 or 18) become `unavailable`. Every other `psycopg.Error` or `PyMongoError` becomes `database_error`. The original exception is not chained into the message (`raise ... from None`), and logs record only the exception type name (Req 14.16, 15.13).

Raw_Records are frozen dataclasses with `slots=True` and a custom `__repr__` that prints the class name and the customer id (or the event type), never an email, a name or metadata (Req 14.14, 15.16). Nothing in a repository calls `json.dumps`, `print` or a logger with a record.

```python
@dataclass(frozen=True, slots=True, repr=False)
class CustomerRecord:
    customer_id: str; company_name: str; contact_name: str; contact_email: str
    industry: str; plan_tier: str; region: str; status: str
    churn_risk: str; churn_risk_source: Literal["model", "rule"]
    signup_date: date; seats: int; tenure_months: int; monthly_spend: Decimal
    support_tickets_90d: int; last_login_days: int; contract_months: int; usage_score: Decimal

@dataclass(frozen=True, slots=True)
class CustomerSummaryRecord:
    customers: int; total_monthly_spend: Decimal
    avg_monthly_spend: Decimal | None; avg_usage_score: Decimal | None
    by_status: Mapping[str, int]               # always the three keys, 0 when none

@dataclass(frozen=True, slots=True)
class CustomerPage:
    customers: tuple[CustomerRecord, ...]; summary: CustomerSummaryRecord
    filters: Mapping[str, str]; date_range: tuple[date, date] | None; limit: int

@dataclass(frozen=True, slots=True, repr=False)
class ActivityRecord:  customer_id: str; event_type: str; timestamp: datetime; metadata: Mapping[str, object]
@dataclass(frozen=True, slots=True)
class ActivityPage:    events: tuple[ActivityRecord, ...]; event_counts: Mapping[str, int]; limit: int
@dataclass(frozen=True, slots=True)
class DatasetInfo:     as_of_date: date; dataset_version: str; generator_version: str; seed: int
                       snapshot_date: date; customer_count: int; dataset_checksum: str; generated_at: datetime
```

### 11.2 Metadata_Repository and shared SQL fragments

`Metadata_Repository.get_dataset_info() -> DatasetInfo` runs `SELECT ... FROM dataset_metadata LIMIT 2` as the Analytics_Role. Zero rows raise `RepositoryError("no_dataset")`. There is no wall-clock fallback (Req 14.2). A table with two rows (impossible by constraint) raises `database_error`.

`app/domain/sql_fragments.py` holds module-level constant strings only. No function in it takes caller data:

```python
ACTIVE_ON_DATE_SQL = (  # alias s, parameter %(day)s (a date)
    "(s.start_date <= %(day)s::date AND (s.end_date IS NULL OR s.end_date >= %(day)s::date)"
    " AND (s.cancelled_at IS NULL OR s.cancelled_at > %(day)s::date))")
EFF_END = "COALESCE(LEAST({a}.end_date + 1, {a}.cancelled_at), 'infinity'::date)"   # formatted at import for a, b
NUM_SEQ_CUSTOMER = "substr(c.id, 6)::numeric"
NUM_SEQ_SUBSCRIPTION = "substr(s.id, 5)::numeric"
WHOLE_MONTHS = "..."   # the SQL form of status_rules.whole_months
```

This is the one SQL form of the Active_Predicate (decision 31, Req 4.15). The constant is parameterised on the date: callers bind `day`. The Customer_Repository (for `monthly_spend`, Req 4.3), the Consistency_Checker (checks 6 and 7) and any exporter or materialiser SQL that needs the predicate all import `ACTIVE_ON_DATE_SQL` and `EFF_END`. The Python function `status_rules.is_active_on` is the reference implementation. The Metrics_Materializer applies the Python predicate to rows it has read and needs no SQL copy. Two drift tests guard the single definition:

1. **Text and AST test (no database), `test_sql_fragments.py`.** It scans `app/`, `scripts/` and `migrations/` and asserts (a) every module that needs the predicate (`app/repositories/customers.py`, `scripts/check_consistency.py`, any exporter that filters by activity) imports `ACTIVE_ON_DATE_SQL` from `app.domain.sql_fragments`, and (b) no file other than `sql_fragments.py` and `status_rules.py` contains the column pattern of the predicate: the regexes `start_date\s*<=`, `end_date\s+IS\s+NULL`, `cancelled_at\s+IS\s+NULL` and `cancelled_at\s*>` in one expression. The failure message names the file and line. The test file itself and `tests/` are excluded, because they hold the edge-case table.
2. **Database parity test (Req 16.16), `test_it_predicate_parity.py`.** On a Test_Target, in a transaction that is rolled back, the test creates a temporary table of subscription edge cases (start=D, end=D, end=D−1, cancelled_at=D, cancelled_at=D+1, start=D+1, and every combination of NULL `end_date` and NULL `cancelled_at`), evaluates `ACTIVE_ON_DATE_SQL` with `day=D` through a query on the temporary table (alias `s`), evaluates `is_active_on` on the same rows in Python, and asserts identical results row by row. A second case runs the overlap formula `EFF_END` against `is_active_on` day by day. A unit-level variant runs the same table through an in-memory evaluator of the SQL text for CI without a database.

### 11.3 Customer_Repository

```python
class CustomerRepository:
    def list_customers(self, *, as_of_date: date,
                       filter_params: Mapping[str, object] | None = None,
                       date_range: Mapping[str, object] | None = None,
                       limit: object = None,
                       active_model_version: str | None = None) -> CustomerPage: ...
```

Validation (before any SQL; the exception names only the field, Req 14.6 to 14.10):

| Input | Rule | Field named on error |
|---|---|---|
| `as_of_date` | `date` and not `datetime` | `as_of_date` |
| `filter_params` | mapping, keys within `industry`, `plan_tier`, `region`, `status`, `churn_risk` | `filter_params.<key>` |
| each filter value | `type(v) is str` and in `CUSTOMER_FILTER_VALUES[key]`, case-sensitive | `filter_params.<key>` |
| `date_range` | mapping with exactly `start` and `end`; both `str` matching `\d{4}-\d{2}-\d{2}` and a real calendar date (`date.fromisoformat` inside a `try`); `start <= end`; `(end - start).days <= 365` | `date_range.start`, `date_range.end` or `date_range` |
| `limit` | `type(v) is int`, 1 to 50; `None` means 20 | `limit` |
| `active_model_version` | `None` or a non-empty `str` of at most 64 characters | `active_model_version` |

Decision: both `start` and `end` are required here (Req 14.8 states the range is accepted only when both are valid dates). The contract allows the MCP layer to treat an object with one bound as invalid in Phase 4.

Queries (decision: two queries in one transaction, no window functions). The page query returns at most `limit` rows. The summary query groups all matching rows by status. Both read the same CTE text and run inside one `REPEATABLE READ` read-only transaction, so `returned = min(limit, customers)` holds even with concurrent loads (Req 14.15):

```python
with pool.connection() as conn:                       # Analytics_Role, read-only default
    conn.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ")   # first statement of the transaction
    rows = conn.execute(PAGE_SQL, params).fetchall()
    groups = conn.execute(SUMMARY_SQL, params).fetchall()
```

`params` is one dict: `as_of`, `day` (the same date, for the shared predicate constant), `model_version`, `industry`, `plan_tier`, `region`, `status`, `churn_risk`, `date_start`, `date_end`, `limit`. Absent filters are `None`. The SQL text is a module constant with a fixed shape and `%(name)s` placeholders only, so no caller value is ever formatted into it (Req 14.4):

```sql
WITH base AS (
  SELECT c.id AS customer_id, <NUM_SEQ_CUSTOMER> AS id_seq,
         c.name AS company_name, c.contact_name, c.email AS contact_email,
         c.industry, c.segment AS plan_tier, c.region, c.status,
         c.created_at AS signup_date, c.seats,
         LEAST(600, GREATEST(0, <WHOLE_MONTHS>(c.created_at, LEAST(COALESCE(c.churned_at, %(as_of)s::date), %(as_of)s::date)))) AS tenure_months,
         COALESCE(act.monthly_price, 0) AS monthly_spend,
         cm.support_requests AS support_tickets_90d,
         LEAST(3650, GREATEST(0, %(as_of)s::date - COALESCE(cm.last_login_date, c.created_at))) AS last_login_days,
         last_sub.term_months AS contract_months,
         cm.usage_score,
         COALESCE(cp.churn_risk, cm.rule_churn_risk) AS churn_risk,
         CASE WHEN cp.churn_risk IS NOT NULL THEN 'model' ELSE 'rule' END AS churn_risk_source
  FROM customers c
  JOIN customer_metrics cm ON cm.customer_id = c.id AND cm.as_of_date = %(as_of)s::date
  JOIN LATERAL (SELECT s.term_months FROM subscriptions s WHERE s.customer_id = c.id
                ORDER BY s.start_date DESC, <NUM_SEQ_SUBSCRIPTION> DESC LIMIT 1) last_sub ON true
  LEFT JOIN LATERAL (SELECT s.monthly_price FROM subscriptions s
                WHERE s.customer_id = c.id AND <ACTIVE_ON_DATE_SQL>
                ORDER BY s.start_date DESC, <NUM_SEQ_SUBSCRIPTION> DESC LIMIT 1) act ON true
  LEFT JOIN churn_predictions cp ON cp.customer_id = c.id AND cp.model_version = %(model_version)s::text
)
SELECT * FROM base
WHERE (%(industry)s::text   IS NULL OR industry   = %(industry)s::text)
  AND (%(plan_tier)s::text  IS NULL OR plan_tier  = %(plan_tier)s::text)
  AND (%(region)s::text     IS NULL OR region     = %(region)s::text)
  AND (%(status)s::text     IS NULL OR status     = %(status)s::text)
  AND (%(churn_risk)s::text IS NULL OR churn_risk = %(churn_risk)s::text)
  AND (%(date_start)s::date IS NULL OR signup_date BETWEEN %(date_start)s::date AND %(date_end)s::date)
ORDER BY id_seq
LIMIT %(limit)s
```

The summary query has the same `base` CTE and the same `WHERE`, then `SELECT status, count(*) AS n, COALESCE(sum(monthly_spend), 0) AS spend, COALESCE(sum(usage_score), 0) AS usage FROM base WHERE ... GROUP BY status`. Python builds the summary from those groups with `Decimal`: `customers = sum(n)`, `total_monthly_spend = sum(spend)` (exact), `avg_monthly_spend = div_round_half_even(int(total * 100), customers)` and `avg_usage_score = div_round_half_even(int(usage * 100), customers)`, both as hundredths turned back into `Decimal` with exponent −2, or `None` when `customers == 0` (section 8.7, Req 14.12). The SQL computes only the exact `sum()` and `count()` of already two-decimal values (`sum` of `numeric(12,2)` is exact), never an average, a division or a `round()`, so PostgreSQL's half-away-from-zero rounding cannot enter. The `by_status` mapping always holds the three statuses. Its values sum to `customers` by construction (Req 14.12).

Derived fields in SQL, not Python (decision). The summary needs `monthly_spend` and the effective `churn_risk` for every matching customer before the limit, and the `churn_risk` filter applies to the effective value. Computing them in the one CTE keeps one definition for filter, page and summary, and uses the Data_Dictionary windows: `support_tickets_90d` is the materialised 90-day count, `last_login_days` uses `last_login_date` or signup, `tenure_months` uses `WHOLE_MONTHS`.

Other rules:

- `cm.as_of_date = %(as_of)s` is part of the join. A customer whose metrics were computed for another As_Of_Date, or who has no metrics row, or no subscription, is not served. The Consistency_Checker reports those cases (metrics-row check). A mismatch is visible, not silently converted into made-up values.
- `active_model_version = None` binds `NULL`, `cp.model_version = NULL` never matches, so every row is `rule` (Req 14.13). Phase 3 passes `None` only.
- The numeric id order uses the cast on the validated id, so `CUST-10000` follows `CUST-9999` (Req 14.11).
- Ranges are checked in Python when building each `CustomerRecord`: values outside the contract range raise `RepositoryError("database_error")` rather than being clamped.
- The page and the summary use `Decimal` for money and score. The service converts to `float`.

### 11.4 Activity_Repository

```python
class ActivityRepository:
    def search(self, arguments: Mapping[str, object]) -> ActivityPage: ...
```

The entry point takes one mapping so that an unknown key is detectable (Req 15.15). Allowed keys: `customer_id`, `event_types`, `timestamp_range`, `limit`, `as_of_date`. `timestamp_range` allows `start` and `end` only.

Validation (names only the field, Req 15.3 to 15.8, 15.14):

| Input | Rule |
|---|---|
| `customer_id` | `type(v) is str` and `re.fullmatch(r"[A-Za-z0-9_-]{1,64}", v)`. A string starting with `$`, a mapping or a list fails here, so no operator can reach a filter. `fullmatch` avoids the newline quirk of `$`. |
| `event_types` | absent, or a list/tuple of 1 to 9 `str`, each in `ACTIVITY_EVENT_TYPES`. Duplicates are removed, order kept. |
| `timestamp_range` | mapping with `start` and/or `end`, each `str` fullmatching the contract timestamp pattern (copied to `app/domain/constants.py`, and a test asserts it equals the contract text). A manual parser reads the groups: no offset means UTC, an offset is converted to UTC. `start > end` after conversion fails. |
| `limit` | `type(v) is int`, 1 to 50, default 50. A `bool` fails. |
| `as_of_date` | required `date`. |

BSON dates have millisecond precision. A `start` with sub-millisecond digits rounds up and an `end` rounds down, so the stored millisecond values compared are exactly those within the requested instant range.

The filter is built only from validated values and constant operator names:

```python
flt: dict[str, object] = {"customer_id": customer_id}
if event_types is not None:
    flt["event_type"] = {"$in": list(event_types)}
ts: dict[str, datetime] = {}
if start is not None: ts["$gte"] = start
if end is not None:   ts["$lte"] = end
if timestamp_range is None:                      # no range at all: implicit as-of cap (Req 15.8)
    ts["$lte"] = datetime(as_of.year, as_of.month, as_of.day, 23, 59, 59, 999000, tzinfo=utc)
if ts: flt["timestamp"] = ts
```

When a `timestamp_range` is supplied (even with only one bound), no cap is added: a range with only `start` has no upper limit (Req 15.8, 17.14).

Operations (read only, Req 15.1, 15.10, 15.11):

```python
events = coll.find(flt, {"_id": 0, "customer_id": 1, "event_type": 1, "timestamp": 1, "metadata": 1},
                   max_time_ms=query_timeout_ms).sort([("timestamp", -1), ("event_id", 1)]).limit(limit)
counts = coll.aggregate([{"$match": flt}, {"$group": {"_id": "$event_type", "n": {"$sum": 1}}}],
                        maxTimeMS=query_timeout_ms)
```

The sort's second key (`event_id`) is not in the index, so MongoDB reads the customer's matching index range and sorts it in memory with a top-N sort (the limit is at most 50). A customer has a few thousand events at most, far below the 100 MB sort limit. The collection is opened with `tz_aware=True` and returned timestamps are UTC `datetime` objects. A metadata value of BSON type decimal128 (the `purchase` `amount`) is converted to `Decimal` inside the repository, so a Raw_Record holds no `bson` type and no `float` (Req 22.10). `event_id` is not in the projection, so it never leaves the repository (D5). The counts mapping holds one entry per event type with `n >= 1` (Req 15.11). No match gives an empty tuple and an empty mapping (Req 15.12). Two operations are not one snapshot; Phase 3 data is static after loading, and the service sets `returned = len(events)` (never computed from counts).

## 12. Service layer

Services are plain classes with synchronous methods and constructor-injected repositories (protocols), so unit tests use fakes (Req 22.9, 23.10).

### 12.1 Minimisation (`minimisation.py`, Req 22.3, 22.4)

```python
MASKED_EMAIL = re.compile(r"[^\s@]\*\*\*@[^\s@]+\.[^\s@]+")

def mask_email(email: str) -> str:
    local, sep, domain = email.rpartition("@")
    if not sep or not local: raise MinimisationError("contact_email")
    masked = f"{local[0]}***@{domain}"
    if not MASKED_EMAIL.fullmatch(masked): raise MinimisationError("contact_email")
    return masked                               # "priya.sharma@example.com" -> "p***@example.com"

def shorten_contact_name(name: str) -> str:
    tokens = name.split()                       # trims and collapses any whitespace
    if not tokens: raise MinimisationError("contact_name")
    if len(tokens) == 1: return tokens[0][:200]
    given = tokens[0][:196]                     # keeps "<given> X." within the 200-character contract limit
    return f"{given} {tokens[-1][0]}."          # "Priya Sharma" -> "Priya S."; "Mary Ann Lee" -> "Mary L."
```

`MinimisationError` carries only the field name. The first token is the given name and the last token the surname (Req 4.14). Names are not case-changed. The DB `CHECK` guarantees at least one non-space character and a valid email shape, so the errors cover corrupted data only.

### 12.2 DTOs (`dto.py`)

Strict pydantic v2 models, all with `ConfigDict(extra="forbid", frozen=True, strict=True)`:

```python
class CustomerDTO(BaseModel):                    # exactly the 17 contract fields
    customer_id: str = Field(pattern=ENTITY_ID_PATTERN)
    company_name: str = Field(min_length=1, max_length=200)
    contact_name: str = Field(max_length=200)
    contact_email: str = Field(max_length=254, pattern=MASKED_EMAIL_PATTERN)
    industry: Industry; plan_tier: PlanTier; region: Region
    status: CustomerStatus; churn_risk: ChurnRisk          # Literal types from app.domain.constants
    signup_date: str = Field(pattern=DATE_PATTERN)
    seats: int = Field(ge=0)
    tenure_months: int = Field(ge=0, le=600)
    monthly_spend: float = Field(ge=0, le=1_000_000)
    support_tickets_90d: int = Field(ge=0, le=1000)
    last_login_days: int = Field(ge=0, le=3650)
    contract_months: int = Field(ge=1, le=36)
    usage_score: float = Field(ge=0, le=100)

class SummaryDTO(BaseModel): customers: int; total_monthly_spend: float; avg_monthly_spend: float | None
                             avg_usage_score: float | None; by_status: dict[CustomerStatus, int]
class DateRangeDTO(BaseModel): start: str; end: str
class CustomerMetricsOutput(BaseModel): filters: dict[str, str]; date_range: DateRangeDTO | None
                                        limit: int; summary: SummaryDTO; customers: list[CustomerDTO]

class ActivityEventDTO(BaseModel): user_id: str; event_type: ActivityEventType; timestamp: str
                                   metadata: dict[str, str | int | float | bool | None]   # amount: float, output boundary only
class ActivityLogsOutput(BaseModel): user_id: str; returned: int; event_counts: dict[ActivityEventType, int]
                                     events: list[ActivityEventDTO]
```

The DTOs have no `churn_risk_source` field. A unit test loads `docs/contracts/mcp-tool-contract.json` (read only) and asserts, for `get_customer_metrics.result` and `search_activity_logs.result` and their nested objects (`customers.items`, `summary`, `date_range` branches, `events.items`): `set(Model.model_fields) == set(schema["properties"])`, `Model.model_config["extra"] == "forbid"`, and `contract_required <= dto_required`. The only difference allowed is `metadata`, which the contract leaves optional and the DTO always returns. The test also asserts that the literal enums, patterns and numeric bounds in the DTOs equal the contract's (`CUSTOMER_FILTER_VALUES`, `ENTITY_ID_PATTERN`, `CHURN_FEATURE_RANGES`). A mismatch fails the build, which is the guard for Req 22.2 and 23.3.

### 12.3 Customer_Service (Req 22)

```python
@dataclass(frozen=True)
class CustomerMetricsResult:
    output: CustomerMetricsOutput                  # contract-shaped, no source field
    churn_risk_sources: Mapping[str, Literal["model", "rule"]]   # customer_id -> source, beside the DTO

class CustomerService:
    def __init__(self, metadata: MetadataReader, customers: CustomerReader,
                 active_model_version: str | None = None) -> None: ...
    def get_customer_metrics(self, *, filter_params: Mapping[str, object] | None = None,
                             date_range: Mapping[str, object] | None = None,
                             limit: object = None) -> CustomerMetricsResult: ...
```

Flow: `info = metadata.get_dataset_info()` (a `no_dataset` error propagates as `ServiceError`), `page = customers.list_customers(as_of_date=info.as_of_date, ..., active_model_version=self._active_model_version)`. Phase 3 constructs the service with `None`. The service converts each `CustomerRecord`: `contact_email = mask_email(...)`, `contact_name = shorten_contact_name(...)`, `signup_date = fmt_date(...)`, Decimal to float. Echoes `filters`, `date_range` (as `YYYY-MM-DD` strings or `None`), `limit` and `summary` from the page (Req 22.6). The sources dict is built from the records.

### 12.4 Activity_Service (Req 23)

```python
class ActivityService:
    def __init__(self, metadata: MetadataReader, activity: ActivityReader) -> None: ...
    def search_activity_logs(self, *, user_id: object, event_types: object = None,
                             timestamp_range: object = None, limit: object = None) -> ActivityLogsOutput: ...
```

No parameter carries a token, `sub`, role or user context, and a unit test asserts it with `inspect.signature` (Req 23.2). The service gets `as_of_date` from `metadata.get_dataset_info()`, builds the repository mapping `{"customer_id": user_id, "event_types": ..., "timestamp_range": ..., "limit": ..., "as_of_date": as_of}` (omitting `None` values, passing `timestamp_range` unchanged, Req 23.1), maps each record to `ActivityEventDTO(user_id=record.customer_id, ...)` (a `Decimal` metadata value such as `amount` becomes a `float` here and only here, from the already two-decimal value, so the contract's `number` type is met and Phase 4 emits the number as is), formats `timestamp` with `fmt_ts` (UTC, milliseconds, `Z`), sets `returned = len(events)` and `event_counts` from the page. Invariant: `returned == min(limit, sum(event_counts.values()))` (Req 23.6).

### 12.5 Service errors

```python
class ServiceError(Exception):
    category: Literal["validation", "no_dataset", "not_configured", "timeout", "unavailable", "database_error", "internal"]
    field: str | None
    def __str__(self) -> str: return self.category if not self.field else f"{self.category}: {self.field}"
```

A `RepositoryValidationError` becomes `validation` with its field. A `RepositoryError` keeps its kind. `MinimisationError` and pydantic validation errors on output become `internal` with no value (an invalid record is a data fault, not caller input). No message carries SQL, a URI, an email, a name or a filter value (Req 22.7, 23.8). Services never log or serialise a Raw_Record (Req 22.8, 23.9) and register no tool, route or RBAC check.

## 13. Import boundary

### 13.1 Mechanism (Req 24.4, 24.5)

`tests/test_import_boundary.py` parses every `*.py` file under `server/app/` and `server/scripts/` with `ast`. It collects `import x.y`, `from x.y import z` and relative imports (resolved to absolute names from the file path). For `from app.repositories import customers` it records the module `app.repositories.customers`, because the imported name can be a submodule. The test needs no database. A directory that does not exist is skipped and scanned once it exists. The failure message names the file, the line and the import.

### 13.2 Rules

| # | Importer | Forbidden import | Source |
|---|---|---|---|
| 1 | any module outside `app/services/` | `app.repositories.metadata`, `.customers`, `.activity` | Req 24.1 |
| 2 | `app/tools/`, `app/resources/`, `app/mcp/`, `app/api/` (except the health module) | any `app.repositories.*` | Req 24.3 |
| 3 | `app/main.py` and the health module | any `app.repositories.*` except `connections` | Req 24.2 |
| 4 | `app/**` | `scripts`, `scripts.*` | layering (section 2.3) |
| 5 | `scripts/**` | `app.services.*`, the three query repositories | layering |
| 6 | `app/domain/**` | anything outside the standard library and `app.domain` | layering |
| 7 | `app/repositories/{metadata,customers,activity}.py` | `app.services.*` | layering |
| 8 | all scanned files | calls to `importlib.import_module` or `__import__` | closes the dynamic-import gap |

The allowed list is a constant at the top of the test (`SERVICES_DIR`, `HEALTH_MODULES`). The existing health module name is read from the repository when the test is written. Rules 4 to 8 go beyond Req 24 and protect the same boundary from the script side. Rule 8 means dynamic imports cannot be used to bypass the scan.

Limits: the scan is static. It cannot see `exec` of a string or a path-based import. Code review and rule 8 cover those, and the repository has no such use.

## 14. Security

| Threat | Control | Req |
|---|---|---|
| SQL injection through filters, dates, limits | Fixed SQL text constants with `%(name)s` placeholders. Closed filter vocabularies checked before SQL. Test sends `' OR '1'='1` and `'; DROP TABLE customers; --`. A unit test asserts that no module under `app/repositories` or `scripts` builds SQL with an f-string, `%` formatting or `+` on a variable, except the module-level constants that join fixed fragments (the test walks the AST for f-strings and `.format` calls and allows only the whitelisted constant names). | 14.4, 14.7, 16.8 |
| SQL injection in loaders | `COPY` with fixed column lists from constants, row data streamed, never interpolated. Identifiers via `sql.Identifier` from constants. | 8.8 |
| NoSQL operator injection | Filter built only from validated scalars. `$in` and `$gte` are code constants. `customer_id` must fullmatch the id pattern, so `{"$ne": null}`, `{"$where": "1"}`, `$where` and lists fail before a query. | 15.2 to 15.5, 17.5 |
| Credential leakage in output | Reporter redacts every line with known secrets. No tracebacks. Fixed error vocabulary. Marker-string test over stdout, stderr and logs. | 18.3 to 18.5, 5.12, 9.14 |
| Credential leakage in Git | `.env.*` ignored, `server/.env.scripts` and `server/data/` explicitly ignored, only examples tracked, verify check 7 searches tracked files for secret values, final `git ls-files` check. | 18.6 to 18.8, 21.5 |
| Privilege escalation by runtime | Runtime uses only `datamind_analytics_ro` and `activity_reader`. The server never opens `.env.scripts` (test). Role settings plus table privileges. | 6.3 to 6.5, 18.2 |
| Over-privileged maintenance users | Loader has no DELETE, TRUNCATE or churn_predictions access. Owner is the only TRUNCATE path. `activity_owner` has no document access. Loader cannot change validator or indexes. | 6.9, 9.8, 9.10, 12.3 |
| Destructive operation on the wrong database | Two confirmation arguments equal to the server-reported names. Allowlist per profile. `datamind_host` and any database holding `users` or `_prisma_migrations` refused. Test harness verifies `current_database()` before any destructive step. The reset command opens no other connection (recorder test). | 5.15, 12.1, 12.2, 25.2 to 25.5 |
| Reset empties stores and then fails to generate or validate | Generate to staging and validate (hashes, manifest, counts, id formats) before the first destructive statement; guards repeated on the destructive connection; test hook proves both stores unchanged on a corrupted staged file; failure after the truncation is reported per store and recovered by an idempotent re-run. | 12.3, 12.6, 12.13 to 12.16 |
| A development credential reaches test data, or a test credential reaches development data | Separate PostgreSQL logins (`datamind_test_*`) and MongoDB users (`activity_test_*`) with disjoint `CONNECT` and roles; migration 0002 picks the role set from `current_database()` from literal maps and checks `current_user`; the test profile reads only `DATAMIND_DESTRUCTIVE_TEST_*`; verify checks 9 and 10 and refusal tests. | 6.16, 6.17, 21.11, 25.8, 25.9 |
| Two copies of the Active_Predicate drift apart | One SQL constant, Python reference, text/AST drift test and database parity test. | 4.15, 16.16 |
| Float rounding or PostgreSQL half-away rounding corrupts money | `Decimal` and `ROUND_HALF_EVEN` only; SQL never rounds; scan of SQL constants; decimal128 for `amount`. | 4.25, 7.24 |
| Destructive step by accident in ordinary loaders | Loaders refuse non-empty stores, have no override flag, and lack privileges to empty a store. | 8.6, 10.3, 12.11 |
| PII exposure | Repositories return raw records with redacted `repr`. Only services output, and only masked email and shortened name. The generator uses reserved example domains and built-in synthetic names. Metadata keys exclude personal fields. Errors never contain a name or an email. | 7.10, 14.14, 22.3, 22.4, 22.7 |
| Mapping bypass of the service layer | Import-boundary test. | 24 |
| Token subject used as data filter | Activity_Service has no token parameter (test). | 23.2 |
| Log leakage of row data | COPY errors print table, constraint and id only. Mongo `errInfo` not printed. `RedactingFilter` on logging. No logger receives a Raw_Record. | 8.5, 10.2, 22.8 |
| Supply chain | No new third-party dependency. Drivers are the P3-01/P3-08 pins (all older than 14 days when pinned). Generator uses only the standard library. | 16.2 |
| Path abuse in file arguments | `--dataset-dir` and `--output-dir` are paths given by the operator. The generator refuses an output path equal to a filesystem root or to the repository root, and the loaders read only the five fixed file names inside it. | 7.20 |
| Race: two commands at once | Migration advisory lock. Loader `LOCK TABLE` and PK constraints. Reset not concurrent-safe (documented in the runbook; run alone). | 5.19, 8.1 |
| Weak read-only default | `default_transaction_read_only` can be switched off by the session. The privilege set is the boundary. Tests assert refusals on privileges, not on the default. | 6.4 |
| Temp files containing PII | `verify_dataset` work directory holds synthetic data only and is removed in `finally`. Under `server/data/`, git-ignored. | 18.7 |

## 15. Error handling

Common rule: a message is `error: <command>: <what>` and never contains SQL text, a URL, a password, a driver message, a row value, an email or a name. Database failures use the vocabulary `connection`, `authentication`, `timeout`, `permission`, `constraint`, `other`, plus the store name (`business database` or `activity database`).

| Command | Condition | Exit | Message (fixed text) |
|---|---|---|---|
| any | missing credential | 2 | `error: <command>: missing setting <VARIABLE_NAME>` |
| any | timeout argument not an integer in 1,000 to 600,000 | 2 | `error: <command>: invalid <setting name>` |
| any | connection or authentication failure | 2 | `error: <command>: <store>: connection` or `authentication` |
| any | unexpected exception | 2 | `error: <command>: unexpected failure (<ExceptionType>)` |
| migrate | bad file name, duplicate number, lower number, checksum mismatch, missing file | 1 | `error: migrate: <rule> <file name>` |
| migrate | non-transactional statement | 1 | `error: migrate: not allowed in a transaction: <file name>` |
| migrate | wrong database or Host tables | 1 | `error: migrate: refused database <name>` |
| migrate | lock busy after 10 s | 1 | `another migration is running` |
| migrate | statement failed | 1 | `error: migrate: <file name>: sqlstate class <cc>` |
| generate | parameter invalid | 2 | `error: generator: invalid parameter <name>` |
| generate | cannot write | 2 | `error: generator: write failed: <file name>` |
| load_postgres | checksum or file problem | 1 | `error: load_postgres: <file name or checksum mismatch>` |
| load_postgres | store not empty | 1 | `error: load_postgres: <table> is not empty` |
| load_postgres | constraint violation | 1 | `error: load_postgres: table <t>, constraint <c>, row id <id>` |
| load_mongo | store not empty | 1 | `error: load_mongo: activity collection is not empty` |
| load_mongo | bad file or event | 1 | `error: load_mongo: <file name or event_id>` |
| load_mongo | event refused | 1 | `error: load_mongo: first refused event_id <id>: <validator|duplicate event_id|other>` |
| mongo_setup | step failed | 1 | `error: mongo_setup: step <connect|validator|index> failed` |
| materialize_metrics | no dataset | 1 | `error: materialize_metrics: no dataset is loaded` |
| materialize_metrics | store failure | 2 | `error: materialize_metrics: <store>: <kind>` |
| reset_dataset | confirmation or allowlist refusal | 1 | `error: reset_dataset: refused database <name>` |
| reset_dataset | parameter invalid | 2 | `error: reset_dataset: invalid parameter <name>` |
| reset_dataset | generation or validation of the staged dataset failed (steps 1 and 2) | 1 | `error: reset_dataset: step N (<name>) failed: <file name or checksum mismatch>; no store was changed` |
| reset_dataset | step 3 to 8 failed | 1 | `error: reset_dataset: step N (<name>) failed`, then `business store: <state>`, `activity store: <state>` and `re-run with the same parameters to replace everything` |
| check_consistency | mismatches | 1 | table of counts and up to 20 ids per failing check |
| check_consistency | no dataset | 2 | `error: check_consistency: no dataset is loaded` |
| check_consistency | store or query failure | 2 | `error: check_consistency: <store or check name>: <kind>` |
| verify_dataset | comparison failed | 1 | PASS/FAIL lines, no row data |
| verify_dataset | no dataset or store failure | 2 | as above |

Library-level errors:

| Layer | Error | Content |
|---|---|---|
| Repositories | `RepositoryValidationError(field)` | the field name, nothing else |
| Repositories | `RepositoryError(kind)` | one of five kinds, fixed text |
| Services | `ServiceError(category, field)` | category and optional field name |
| Domain | `ValueError` subclasses with fixed text | no value echoed |

## 16. Testing strategy

### 16.1 Unit tests (no database)

| Module | Test file | Main cases |
|---|---|---|
| `app/domain/ids.py`, `constants.py` | `test_domain_ids.py` | format and width (9,999 to 10,000), numeric sort, regex fullmatch, every id also matches the entity pattern |
| `app/domain/formats.py` | `test_domain_formats.py` | money text from `Decimal` (`12.50`, `100.00`, never `12.5`), float arguments refused, `quantize_money` half-way table under a changed global decimal context (0.125 to 0.12, 0.135 to 0.14, 2.675 to 2.68, 1.005 to 1.00 at three decimals), `div_round_half_even` table of half-way and non-half-way cases, all cents 0.00 to 20,000.00 through generate, parse with `parse_float=Decimal`, `Decimal128`, export, timestamp `.mmmZ`, CSV quoting, NULL, LF, `canonical_json` key order and float refusal |
| `app/domain/status_rules.py` | `test_status_rules.py` | predicate boundaries, windows (A−89 included, A−90 excluded), `whole_months` month-end cases, usage score range and zero, Rule_V1 thresholds, status precedence, accumulator ignores events after A |
| `app/domain/sql_fragments.py` | `test_sql_fragments.py` | drift test (a) of section 11.2: every predicate user imports `ACTIVE_ON_DATE_SQL`, no other file holds the predicate's column pattern; parity of the SQL text with `is_active_on` on an in-memory evaluator of the boundary table; no placeholder drift |
| `app/domain/dataset_files.py` | `test_dataset_files.py` | checksum recipe, manifest keys, atomic swap incl. failure injection, stale temp cleanup, tamper detection |
| `scripts/gen/rng.py` | `test_gen_rng.py` | fixed first 20 outputs per helper, `below` unbiased range, substream independence, no use of other `random` APIs (AST check) |
| `scripts/gen/*` | `test_gen_simulation.py`, `test_gen_params.py`, `test_gen_determinism.py` | parameter ranges and messages, hazard signature, invariants on a 50-customer dataset (section 17), byte equality across two processes (`subprocess`) |
| `scripts/_config.py` | `test_scripts_config.py` | precedence, missing variable naming, timeout parse, allowlist guards, test profile ignores dev variables, no destructive variable maps to a development login (Req 25.9) |
| `scripts/_report.py`, `_db.py` | `test_scripts_output.py` | marker never printed, no traceback, error vocabulary |
| `scripts/migrate.py` | `test_migrate_unit.py` | name pattern, duplicates, order rule, checksum, CR refusal, scanner cases (each forbidden statement, comments, strings, dollar quotes) |
| migration SQL | `test_migration_files.py` | static: file names, no role setting statements, every table has a PK, privilege file lists each table, `0002` holds exactly the two role maps (the eight role literals equal `provision.py`'s role lists), no `current_setting` call, `EXPECTED_BUSINESS_OBJECTS` equals the names parsed from `0001` |
| SQL constants and numeric policy | `test_numeric_policy.py` | no `round(`, `avg(`, `trunc(`, `::float` or money division in any SQL constant under `app/repositories`, `app/domain/sql_fragments.py` and `scripts`; no `float` annotation or literal in money paths (AST); `fmt_money` and `canonical_json` refuse floats |
| generator purity | `test_gen_stdlib_only.py` | `ast` walk of `scripts/generate_dataset.py`, `scripts/gen/**`, `scripts/_cli_core.py`, `app/domain/**` imports only the standard library and `app.domain`; `GENERATOR_VERSION` contains `hist24`; `HISTORY_MONTHS` is not read from `argv`, environment or a function parameter |
| cross-interpreter | `test_gen_cross_interpreter.py` | opt-in (section 16.7): same parameters on at least two installed interpreters give equal file digests and checksum; skips with a named reason when fewer than two are found |
| Mongo JSON | `test_mongo_validator_schema.py` | enum equals contract, patterns, `strict` and `error`, four index definitions, key pattern is exactly `\A[\s\S]{0,64}\z` with `additionalProperties: false`, `bsonType` list equals the seven types, `oneOf` has six branches that cover the nine event types, `purchase` amount is `decimal`, all id patterns anchored with `\z` |
| `scripts/load_*.py` | `test_loaders_unit.py` | file verification errors, id extraction from COPY context, batch cleanup logic with a fake collection, AST check that `load_mongo` has no drop calls |
| `scripts/reset_dataset.py` | `test_reset_guards.py`, `test_reset_order.py` | confirmation mismatch, allowlist, Host-table refusal with fakes, connection recorder; with fakes: no destructive call before step 2 passes (call-order log), a corrupted staged file / generator `OSError` / hook exception gives exit 1 and zero destructive calls, repeated guards before the truncation, per-step state lines for failures at steps 3b to 7, loaders accept no override parameter |
| `scripts/check_consistency.py` | `test_consistency_logic.py` | the pure comparison functions for checks 1 to 4 with small dictionaries, ordering and 20-id cap |
| `app/repositories/*` | `test_customer_repository_unit.py`, `test_activity_repository_unit.py`, `test_metadata_repository_unit.py` | validation tables, filter dict shape, as-of cap rule, SQL constants contain only placeholders, error mapping, redacted `repr` |
| `app/services/*` | `test_minimisation.py`, `test_customer_service.py`, `test_activity_service.py`, `test_contract_dto_keys.py` | masking, name rules (single word, extra spaces, three tokens, long name), key sets vs the contract file, source beside DTO, no-dataset error, signature without token |
| boundary | `test_import_boundary.py` | section 13 |
| settings | `test_settings_script_vars.py` | `Settings` ignores script variables; no `.env.scripts` mention in `app/` |
| provisioning | `test_provision_helpers.py` | loads `scripts/dev-db/provision.py` with `importlib`, tests `update_env_file` (remove, create, idempotent), URL builders, role-setting comparison on fakes |

### 16.2 Property-based tests (decision: no Hypothesis)

Decision: do not add Hypothesis. Reasons: a new dev dependency (and its transitive packages) must pass the 14-day package-age policy and add supply-chain surface; every property here is over seeds, small integers or dates, which a seeded loop covers; shrinking matters less because the generator and rules are small; and the standard-library loop keeps CI behaviour fixed. Implementation: `tests/prop.py` offers `for_seeds(n=200)` which yields `random.Random(seed)` instances (the test RNG, not the generator's) and re-raises assertion errors with the seed in the message so a failure reproduces by seed. `DATAMIND_PROP_EXAMPLES` overrides `n`. If the Project_Owner prefers Hypothesis, add `hypothesis` to `requirements-dev.txt` only after checking that the chosen release has been on PyPI for at least 14 days; no other change is needed.

### 16.3 Integration tests

Two groups, both opt-in:

(a) The existing P3-08 tests in `test_connections.py` stay as they are, with `DATAMIND_TEST_BUSINESS_DB_URL` and `DATAMIND_TEST_MONGODB_URI` (Req 25.1, 16.11). They are non-destructive.

(b) Destructive tests in `tests/integration/` use only the test profile. Marker `destructive` is registered in `pytest.ini` (`markers = destructive`, `final_gate`; this is the only change to that file).

Harness (`tests/integration/conftest.py`):

```python
@pytest.fixture(scope="session")
def targets() -> TestTargets:
    creds = load_credentials(TEST_PROFILE)                       # env -> .env.scripts -> devtools
    missing = [v for v in REQUIRED_VARIABLES if not creds.has(v)]
    if missing: pytest.skip("missing: " + ", ".join(missing))     # names only, Req 17.12, 25.4
    allow = creds.allowlist()                                     # DATAMIND_DESTRUCTIVE_TEST_TARGETS
    with owner_connection(creds) as c:
        name = c.execute("SELECT current_database()").fetchone()[0]
    if not (name.endswith("_test") and name in allow): pytest.skip(f"not a test target: {name}")
    ...same for MongoDB (client default database name)...
    return TestTargets(creds)
```

Every destructive helper (`empty_business_db`, `run_reset`, `drop_business_tables`) takes the `targets` fixture, so none can run without the guard. Skip messages and tracebacks contain only variable and database names (Req 25.7).

Session fixtures: `schema_ready` (migrate then mongo_setup on the test targets, idempotent) and `built_dataset` (the in-process Reset_Command with `--seed 20261223 --as-of 2026-12-23 --customers 200` against the test targets, run once). Tests that change data restore it in `finally` (delete inserted events as the loader, delete inserted rows as the Owner_Role) or re-run the reset when restoration is not exact.

| File | Covers |
|---|---|
| `test_it_migrations.py` | Req 16.1, 16.10, 16.12, 16.13, 16.14, 5.2 to 5.5: from-empty run, second run, failing file rollback, checksum mismatch, naming and order refusals, lock (second process within 15 s), scanner refusals |
| `test_it_constraints.py` | Req 16.2, 16.3, 5.7 to 5.13: one insert per CHECK and FK as the Owner_Role, row count unchanged |
| `test_it_privileges.py` | Req 16.4 to 16.6, 6.x, 6.16: Analytics, Scoring, Loader matrices run as the `datamind_test_*` logins on `datamind_business_test`, timeouts, read-only default, `search_path`, privilege migration run twice leaves equal ACLs, and the body of `0002` run as a login other than the matched owner (`datamind_test_loader` on the test database) fails with the owner-check error and changes no ACL |
| `test_it_loaders.py` | Req 8, 10, 11, 17.11: load, refusals on non-empty, round trips (business and activity checksum), materialiser 0 changes, second run identical, failure rollback |
| `test_it_mongo_validator.py` | Req 17.1 to 17.4, 17.15 to 17.17, 9.x. Invalid documents, one test each: 65-character key; nested object; array; 201-character string; wrong primitive types (date, ObjectId, binary, regex); missing event-type-required field for each of the six branches; wrong enum (`channel`, `priority`, `billing_action`); `purchase` without `transaction_id` or `amount`, bad `transaction_id`, non-decimal `amount`; bad `event_id`, bad `customer_id`, trailing-newline ids; non-date `timestamp` (string, number); unknown `event_type`. Accepted: 64-character key, 200-character string, keys with punctuation, spaces and non-ASCII (`a-b`, `a b`, `ключ`, `キー`, 64 non-ASCII letters, and `a.b` and `$x` as nested field names, recording the server's behaviour per Open issue 2), and one fully valid document per event type and per `billing_action` including `purchase` with decimal128 `amount`. Also indexes, duplicate, explain plan, users and roles of the test set, `collMod` rerun, decimal128 scale round trip |
| `test_it_predicate_parity.py` | Req 16.16: edge-case table through `ACTIVE_ON_DATE_SQL` and `is_active_on`; `EFF_END` overlap formula against day-by-day activity |
| `test_it_isolation.py` | Req 25.8, 6.17, 21.11: cross-set connection refusals (test logins to `datamind_business`, `datamind_host`, `postgres`; development logins to `datamind_business_test`; `activity_test_*` to `datamind_activity`; `activity_*` to `datamind_activity_test`), catalog facts, no destructive connection opened |
| `test_it_numeric.py` | Req 16.17: half-way values persisted and read back equal the Python `ROUND_HALF_EVEN` results; summary averages equal the Python computation from exact sums; a contrast test records that PostgreSQL `round(0.125, 2)` gives `0.13` while the code never uses it |
| `test_it_customer_repository.py` | Req 16.7 to 16.9, 16.15: filters, ranges, limits, ordering, summary, empty result, `repr`, injection strings, error text, invariants of Req 4.15 to 4.17, model source with a test-only prediction row |
| `test_it_activity_repository.py` | Req 17.5 to 17.7, 17.14: injection values, ordering, limits, counts, time zones, as-of cap |
| `test_it_consistency.py` | Req 17.8, 17.9, 17.13: clean run, orphan event, deleted purchase event, status flip, overlapping row, each restored |
| `test_it_reset.py` | Req 17.10, 25.10, 12.x: repeat gives same checksum, confirmation mismatch, allowlist, Host-table refusal against a read-only fixture database, and no change on validation failure (hook corrupts a staged file; both Test_Targets and the output directory compare equal before and after) |
| `test_it_final_gate.py` (`final_gate`, runs only with `DATAMIND_FINAL_GATE=1`) | Req 25.6, 26.1: the full 2,000-customer reset, `verify_dataset`, two-run checksum compare on the test targets |

Reset refusal tests (Req 17.10) in `test_it_reset.py`:

1. Confirmation mismatch: run with a wrong `--confirm-business-db`. Expect exit 1 and unchanged row counts.
2. Non-target database: the `datamind_test_*` logins cannot connect to `datamind_business` at all (separate credentials), so this case is proved two ways. (a) With fakes in `test_reset_guards.py`: a connection that reports `current_database()` = `datamind_business` under the `test` profile is refused with exit 1 before any write. (b) On the real server, the test injects the runtime Analytics login (`BUSINESS_DB_URL`, read-only, no privilege to truncate) as the owner credential through a test-only argument of `main` (never through the environment, so Req 25.9 still holds), runs the reset against `datamind_business`, and expects exit 1 from the guard before any generation. The test then reads the row counts of `datamind_business` through the same read-only login and asserts they are unchanged. No destructive connection to a non-target database is opened, and the read-only role could not have truncated anyway.
3. Cross-set refusal: a run with `--profile test` whose owner URL is rewritten to `datamind_host` or `postgres` fails at connection with exit 2 (the `datamind_test_*` logins hold no `CONNECT` there) and changes nothing.
4. Host-table refusal: as the Owner_Role the test creates `CREATE TABLE users (id int)` in `datamind_business_test`, runs the reset, expects exit 1 and unchanged counts, and drops the table in `finally`. This is a destructive step on an allowlisted target and passes the harness guard. `_prisma_migrations` is covered the same way.

### 16.4 Quality gate

All commands from `server/` with the project virtual environment: `black --check --diff .`, `flake8 .`, `mypy`, `pytest`. `mypy.ini` includes `scripts` (section 2.5). The unit tests need no database. Integration tests skip with named reasons when variables are absent, which is how CI stays green. For each task the Progress_Log records the four commands, their exit status and the printed summary lines (Req 20.5).

### 16.5 Performance expectations (design targets only, local Windows laptop)

| Operation | 200 customers | 2,000 customers |
|---|---|---|
| Generate | under 10 s | under 90 s |
| PG load | under 3 s | under 30 s |
| Mongo load (batches of 5,000) | under 15 s | under 5 min |
| Materialise | under 10 s | under 90 s |
| Consistency check | under 10 s | under 90 s |
| `verify_dataset` | under 30 s | under 5 min |
| Full reset (all eight steps, including staging validation) | under 1 min | under 12 min |
| Customer page and summary query | under 100 ms | under 300 ms |
| Activity query (50 events, counts) | under 50 ms | under 100 ms |

These are goals to size timeouts. Realised timings are copied from command output into the Progress_Log.

### 16.6 Decision to test (every register item in section 1.6)

Each decision of section 1.6 has at least one acceptance test below or a correctness property of section 17. "P" is a property of section 17. Test names are those of 16.1 and 16.3.

| # | Decision | Acceptance test or property |
|---|---|---|
| 1 | Module-form scripts, shared domain, mypy covers `scripts` | `test_import_boundary.py` (rules 4 to 7), Quality_Gate `mypy` run, P30 |
| 2 | Date and numeric column types | `test_it_migrations.py` (column definitions equal the Data_Dictionary), `test_migration_files.py` |
| 3 | No exclusion constraint; invariant by checker and tests | `test_it_consistency.py` (overlap case), `test_gen_simulation.py`, P4 |
| 4 | Role settings per database | `test_it_privileges.py`, provisioning verify checks 1 and 2, `test_provision_helpers.py` |
| 5 | Metadata key rule, no narrowing | `test_mongo_validator_schema.py`, `test_it_mongo_validator.py` (65-character refused, punctuation and unicode within 64 accepted), P34 |
| 6 | Password changed only when login fails | `test_provision_helpers.py`, idempotence digests of section 4.6 |
| 7 | Variable precedence | `test_scripts_config.py` |
| 8 | `--profile` (dev or test) | `test_scripts_config.py`, `test_reset_guards.py`, P25, P32 |
| 9 | Advisory lock key and scanner | `test_migrate_unit.py`, `test_it_migrations.py` (lock test), P26 |
| 10 | `HISTORY_MONTHS` constant bound into `generator_version` | `test_gen_stdlib_only.py`, `test_gen_params.py`, `test_dataset_files.py` (manifest `history_months`), P3 |
| 11 | RNG and substreams | `test_gen_rng.py`, `test_gen_determinism.py`, P1 |
| 12 | Post-pass ids | `test_gen_simulation.py`, `test_domain_ids.py`, P2 |
| 13 | No pre-churn decay; hazard inputs | `test_gen_simulation.py` (signature test), P11 |
| 14 | `amount` text from `Decimal`, stored as decimal128 | `test_domain_formats.py` (all cents), `test_it_mongo_validator.py` (decimal round trip), `test_it_loaders.py` (activity checksum), P14, P33 |
| 15 | `dataset_version` from checksum | `test_dataset_files.py`, `test_it_loaders.py` |
| 16 | COPY loaders and error mapping | `test_loaders_unit.py`, `test_it_loaders.py`, P13 |
| 17 | Event loader cleanup | `test_loaders_unit.py`, `test_it_loaders.py`, P14 |
| 18 | Mongo setup index repair | `test_it_mongo_validator.py` (indexes, rerun) |
| 19 | Streaming materialiser | `test_it_loaders.py`, P10, P15 |
| 20 | `--seed` and `--as-of` required for reset | `test_reset_guards.py`, P28 |
| 21 | Exit codes 0, 1, 2 | `test_scripts_output.py`, `test_consistency_logic.py`, P24 |
| 22 | `verify_dataset` | `test_it_final_gate.py`, `test_it_loaders.py`, P13, P14 |
| 23 | Page and summary in one transaction | `test_it_customer_repository.py`, P16 |
| 24 | `by_status` keys; averages rounded once, half-even | `test_customer_repository_unit.py`, `test_it_numeric.py`, P16, P33 |
| 25 | Inner joins on metrics | `test_it_consistency.py` (metrics-row), `test_it_customer_repository.py`, P16, P17 |
| 26 | Activity repository takes one mapping | `test_activity_repository_unit.py`, P18 |
| 27 | DTO key sets; source beside the DTO | `test_contract_dto_keys.py`, `test_customer_service.py`, P23 |
| 28 | Import boundary | `test_import_boundary.py`, P30 |
| 29 | Seeded standard-library property tests | `tests/prop.py` use in P1 to P12; `DATAMIND_PROP_EXAMPLES` smoke run |
| 30 | Strict allowlist verify checks (count printed, 30 on 2026-12-23) | `test_provision_helpers.py` (allowlist logic with fakes: an extra table, view, function, sequence, schema or collection fails; a subset passes), `test_migration_files.py` (`EXPECTED_BUSINESS_OBJECTS` equals the parsed names), the post-migrate catalog-equality test, and the recorded `status.ps1 -Verify` run with its check count |
| 31 | Shared SQL Active_Predicate and two drift tests | `test_sql_fragments.py`, `test_it_predicate_parity.py`, P29 |
| 32 | Separate test credentials; 0002 role-set selection | `test_it_isolation.py`, `test_it_privileges.py`, `test_scripts_config.py`, `test_migration_files.py`, provisioning verify checks 9 and 10, P27, P32 |
| 33 | Generate, validate, then destroy; recovery | `test_reset_order.py`, `test_it_reset.py` (hook corrupts a staged file, both stores unchanged), P25, P31 |
| 34 | Event-type `oneOf` branches | `test_mongo_validator_schema.py`, `test_it_mongo_validator.py` (one valid document per type, missing and wrong-enum cases), P34 |
| 35 | `Decimal`, `ROUND_HALF_EVEN`, SQL never rounds | `test_numeric_policy.py`, `test_domain_formats.py`, `test_it_numeric.py`, P33 |
| 36 | Cross-interpreter determinism; 3.11 pending unless installed | `test_gen_cross_interpreter.py`, `test_gen_stdlib_only.py`, the recorded 3.11 result or pending note (16.7), P1, P35 |
| 37 | 100,000-customer safeguard, natural id widening | `test_gen_params.py` (1, 100,000 accepted; 0 and 100,001 refused), `test_domain_ids.py` (`CUST-9999`, `CUST-10000`, `CUST-100000`), P2 |

### 16.7 Cross-interpreter determinism check (Req 7.23, 20.9, decision 36)

Python 3.11 is the CI version and is not installed on the Project Owner's machine. Installed (checked with `py -0p`): 3.12 (the server virtual environment uses it), 3.14 and 3.15. winget 1.30 is available. W-08 forbids GitHub operations and does not forbid local cross-version testing. The generator path imports only the standard library (section 7.2), so any interpreter can run it without the virtual environment.

Procedure, in order, each step recorded in the Progress_Log:

1. **Check installed interpreters first.** Run `py -0p` and record the list. Done at design time: 3.12, 3.14, 3.15 present, 3.11 absent.
2. **Two installed versions now.** `test_gen_cross_interpreter.py` takes the interpreters from `DATAMIND_CROSS_PYTHONS` (a `;`-separated list of executable paths) or, when unset, from `py -0p` output, and needs two different minor versions (3.12 and 3.14 are the gate). For each parameter set it starts `<python> -m scripts.generate_dataset --seed S --as-of D --customers N --output-dir <temp>` in a separate process from `server/` and compares the four file SHA-256 values, the manifest bytes and the Dataset_Checksum. Parameter sets: (seed 42, as-of 2026-12-31, 60 customers) for a month-end date and (seed 4294967295, as-of 2028-02-29, 60 customers) for a leap day and the seed boundary, plus (seed 0, as-of 2026-12-23, 200 customers). Python 3.15 is a pre-release and is run for information only; a mismatch there is reported but is not a gate.
3. **Python 3.11, only with the Project Owner's authorisation.** The design installs nothing by itself. With authorisation recorded in the Progress_Log: install 3.11 side by side, per user, from the official python.org installer or with `winget install --id Python.Python.3.11 --scope user`, without replacing or modifying the existing 3.12 installation or the server virtual environment. Record `py -0p` and the SHA-256 of `server\.venv\pyvenv.cfg` before and after, and confirm that the `server` venv still reports 3.12. Create a separate throwaway venv outside the repository (`py -3.11 -m venv %TEMP%\dm-py311-check`) for the check only, run the same test with `DATAMIND_CROSS_PYTHONS` including that interpreter, and delete the venv afterwards. Compare 3.11 against 3.12.
4. **If 3.11 cannot be made available safely** (no authorisation, installer failure, or any sign that the existing installation changed), record an explicit pending verification: "Python 3.11 compatibility is not verified; CI after Phase 6 is the first 3.11 evidence". Never state 3.11 compatibility without a recorded comparison. Syntax-level compatibility (no 3.12-only syntax) is checked separately by `mypy` with `python_version = 3.11`, and that evidence is described as syntax and typing only.

## 17. Correctness properties

Unless stated, "dataset" means the output of the generator for parameters in the allowed range. Properties 1 to 12 run as seeded unit tests (no database). Properties 13 onward run as unit tests with fakes or as integration tests.

1. **Determinism.** For all valid parameter triples (seed, as_of, count), two generator runs in separate processes produce byte-identical files and the same `dataset_checksum`, whatever the wall-clock time and, for the interpreters on which it has been verified (section 16.7), whatever the Python minor version. (Req 7.2, 7.5, 7.23, 20.9)
2. **Id integrity.** For all datasets, customer ids are `CUST-0001..CUST-<count>` with no gap; subscription, transaction and event ids are gap-free sequences from 1; every id matches its format and the entity pattern; every foreign key resolves. (Req 7.1, 4.19)
3. **Window bound.** For all datasets, no signup, subscription date, transaction or event is after the As_Of_Date or before 24 months earlier. (Req 7.4)
4. **At most one active subscription.** For all customers and all dates from the first `start_date` to the As_Of_Date, `count(is_active_on(sub, d)) <= 1`. (Req 4.17, 7.21)
5. **Status agreement.** For all subscriptions, `status` equals `active` iff the predicate holds at the As_Of_Date, `cancelled` iff `cancelled_at <= As_Of_Date` and not active, else `expired`. (Req 4.17, 7.21)
6. **Churn date.** For all customers, `churned_at` equals the `cancelled_at` of the last subscription (highest start date, numeric id) when that subscription is cancelled, and is NULL otherwise. (Req 4.16, 7.6)
7. **Lifecycle events.** For all subscription rows and changes, there is exactly one `billing_update` on the change date with the matching `billing_action`. (Req 4.16, 7.15)
8. **Purchase bijection.** The set of completed transactions and the set of `purchase` events are in one-to-one correspondence by `transaction_id`, with equal amount (to the cent) and timestamp; refunded and failed transactions have none. (Req 7.9, 13.2, 13.3)
9. **Support-ticket count.** For all customers, `support_requests` produced by `derive_customer` equals the count of `support_ticket` events dated in the 90-day window up to the As_Of_Date. (Req 11.3, 13.4)
10. **Status equals materialiser result.** For all customers, the status written by the generator equals `derive_customer(...)` over the same data, and equals the status an independent reference calculation in the test gives. (Req 7.17, 11.8)
11. **Latent value stays hidden.** For all runs, no file, stdout line or log line contains the latent value of any customer, and `cancel_probability` accepts exactly six parameters covering the five enumerated inputs (renewal timing is `term_months` plus `renewal_index`). (Req 4.21, 7.6, 7.7)
12. **Transaction customer agreement.** For all transactions, `transaction.customer_id == subscription.customer_id` of its `subscription_id`. (Req 7.1; supports Req 5.6)
13. **Checksum round trip (PostgreSQL).** For all loaded datasets, exporting the business tables in canonical form reproduces the business part of the checksum, immediately after loading and again after materialisation. (Req 8.7)
14. **Checksum round trip (MongoDB).** For all loaded datasets, exporting the collection reproduces the activity part, including the two-decimal `amount` text (decimal128 stored from, and read back to, the canonical text, with no float step). (Req 10.4, 10.9, section 8.3)
15. **Materialiser idempotence and zero change.** For all datasets, the first materialisation of a fresh load reports 0 status changes, and a second run leaves every `customer_metrics` value and every `customers.status` unchanged. (Req 11.7)
16. **Repository counts.** For all valid filter, range and limit combinations, `len(page.customers) == min(limit, summary.customers)` and `sum(by_status.values()) == summary.customers`. (Req 14.12, 14.15)
17. **Filter soundness.** For all valid inputs, every returned customer satisfies every filter and the date range, and the summary counts exactly the matching rows. (Req 14.6, 14.15)
18. **Filter refusal.** For all values outside the closed vocabularies, and for all non-string, mapping or `$`-prefixed `customer_id` values, the repositories raise a validation error naming the field, and no query is sent. (Req 14.7, 15.3 to 15.5, 17.5)
19. **Activity ordering and counts.** For all queries, events are ordered by timestamp descending then `event_id` ascending, and `sum(event_counts.values())` equals the number of all matching events regardless of `limit`. (Req 15.10, 15.11, 17.6)
20. **Service invariant.** For all valid activity queries, `returned == len(events) == min(limit, sum(event_counts.values()))`. (Req 23.5, 23.6)
21. **Masking pattern.** For all stored emails that satisfy the DB format check, `mask_email` returns a string that fullmatches the contract pattern and reveals only the first character of the local part. (Req 22.3)
22. **Name shortening.** For all names, the result has the form `<given> <Initial>.` for two or more tokens and `<given>` for one token, is invariant under extra whitespace, uses the last token as surname, and is at most 200 characters. (Req 22.4)
23. **DTO key sets.** For all DTO models, the field set equals the contract's property set, extra keys are forbidden, and no DTO has `churn_risk_source`. (Req 22.2, 22.5, 23.3)
24. **No secret in output.** For all commands and all failure modes, neither stdout, stderr nor log output contains a password, a full URL or the marker string. (Req 18.4, 18.5, 25.7)
25. **Reset safety.** For all (profile, database name, confirmation) combinations, no destructive statement is issued unless the name equals the confirmation, is in the profile's allowlist, and the database holds no `users` or `_prisma_migrations` table, and (checked again on the destructive connection) only after the staged dataset has been generated and validated. (Req 12.1, 12.2, 12.3, 12.16, 25.3)
26. **Migration idempotence.** For all migration sets, a second run applies nothing and leaves the schema and the history unchanged; a changed applied file or a missing file makes the runner refuse before any change. (Req 5.2, 5.5)
27. **Privilege idempotence.** For each role set on its own database, executing the privilege migration twice leaves identical ACLs on every Business_Table, the sequence and the schema, and the migration file has the same checksum on both databases. (Req 5.16, 6.11, 6.16)
28. **Reset repeatability.** For all identical (seed, as_of, count), two resets give equal `dataset_checksum`, equal row counts and equal event counts. (Req 12.5)
29. **Predicate parity and single definition.** For all combinations of `start_date`, `end_date`, `cancelled_at` and day, the SQL constant `ACTIVE_ON_DATE_SQL` and `is_active_on` agree, the overlap formula agrees with day-by-day activity, and for all source files the predicate's column pattern occurs only in `sql_fragments.py` and `status_rules.py` while every predicate user imports the shared constant. (Req 4.15, 13.7, 16.16)
30. **Boundary safety.** For all files under `app/` and `scripts/`, the import rules of section 13 hold. (Req 24)
31. **Reset leaves stores unchanged on a generation or validation failure.** For all failure injections before step 3 (generator error, corrupted or missing staged file, checksum, manifest, count or id-format mismatch, hook exception), the row count of every Business_Table, the `dataset_metadata` row, the Activity_Collection document count and the Output_Directory contents are equal before and after the run, and the exit status is non-zero. For failures from step 3 on, each store is reported in exactly one of its named states and a re-run with the same parameters yields the same Dataset_Checksum and counts. (Req 12.3, 12.6, 12.13 to 12.15, 25.10)
32. **Credential isolation.** For all (login, database) pairs, a Development_Role_Set login can reach no test database and a Test_Role_Set login can reach no development database, `datamind_host` or `postgres` (catalog and connection refusal), the MongoDB users likewise by database, and no `DATAMIND_DESTRUCTIVE_TEST_*` variable resolves to a development login. (Req 6.17, 21.2, 21.11, 25.8, 25.9)
33. **Numeric agreement.** For all money and ratio values, every stage (generator, CSV, PostgreSQL round trip, decimal128 round trip, exporter, materialiser, repository summary) produces the same two-decimal text as the `ROUND_HALF_EVEN` rule applied once in Python to the full-precision value, no float is involved in any canonical file, and no SQL statement rounds. (Req 4.20, 4.25, 7.24, 11.4, 14.12)
34. **Validator acceptance.** For all generated events and for all metadata keys of 1 to 64 code points (except any key the server itself refuses as a field name, recorded per Open issue 2), the Activity_Collection accepts the document; for each of the invalid cases of Req 17.1 and 17.16 (65-character key, nested object, array, over-long string, wrong type, missing or wrong event-type field, bad ids, non-date timestamp, unknown event type) it refuses it and the document count is unchanged. (Req 9.4, 9.15 to 9.17, 17.1, 17.2, 17.15, 17.16)
35. **Cross-interpreter determinism.** For all parameter sets of section 16.7 and every pair of locally installed interpreters of different minor versions (3.12 and 3.14 as the gate, 3.11 when installed with authorisation), the four data-file digests, the manifest bytes and the Dataset_Checksum are equal. Where 3.11 is not installed the property is stated as pending, not as verified. (Req 7.23, 20.9)

## 18. Documentation and progress-record updates

### 18.1 New and changed documents

| File | Content |
|---|---|
| `docs/data/data-dictionary.md` | Every table and column with type, nullability, range or enum, contract mapping (Req 4.1, 4.2); derived fields and windows (4.3, 4.18); `usage_score` weights and `K`, rounding, zero, clamp (4.4); status and Rule_V1 (4.5); event types with metadata keys, the event-type-required fields, the key rule (1 to 64 code points, any characters) and the decimal128 `amount` (4.6, 4.7); the numeric policy and `ROUND_HALF_EVEN` (4.25); the `user_id` mapping (4.8); masking rules (4.14); the Active_Predicate and its SQL form (4.15); lifecycle and status agreement (4.16, 4.17); canonical CSV and JSONL formats with column order (4.20); the migration lock key and constraint list including the additions of section 3.1.2. |
| `docs/data/dataset.md` | Generator parameters and ranges (4.9), the `HISTORY_MONTHS` = 24 constant bound into `generator_version`, and the 100,000-customer safeguard with natural id widening; churn label (4.10); seven leakage controls (4.11); synthetic-data statement (4.12); checksum recipe (4.13); id rules (4.19); hazard structure (4.21); RNG identifier and version; the distribution tables of section 7 labelled as design parameters; a "Realised figures" section filled only from script output with the exact command, parameters, interpreter version and date (7.12). |
| `docs/data/reset-runbook.md` | Confirmation arguments, allowlist and refusal rules, the eight steps and the generate, validate, then destroy order with the credentials of each, the per-step store states, partial-failure recovery (the stores cannot form one atomic transaction; each PostgreSQL step is transactional; re-run with the same parameters, then `verify_dataset`; Req 12.13, 12.14), the statement that no ordinary loader can empty a store, command list for `python -m scripts.*`, the advisory lock key, the profile switch. |
| `docs/data/local-setup.md` | Updated: new users and databases, the credential split, the changed meaning of the two verify checks, new commands, `server/.env.scripts`. Stale statements ("empty databases only", script URLs in `server/.env`) are corrected. |
| `server/.env.example` | Script URL comments removed and a pointer to `.env.scripts.example`. |
| `server/.env.scripts.example` | Placeholders for every variable of section 5.1 (values differ from every real value). |
| `server/README.md` | How to run the commands and the tests. |

### 18.2 P2-02 approval documentation checklist (not performed by this design)

- [ ] `CONTRACT_DECISIONS.md`: header Status approved and frozen; section 1 table entries for D1 to D10 approved on 2026-12-23; the label "Final proposed decision." becomes "Approved decision (2026-12-23)." in each of D1 to D10; each "Approval required." paragraph becomes an approved record with the date; no other word of any decision changes. (Req 1.4)
- [ ] Approval_Record: three rows with date 2026-12-23, role only, no name or signature; contract row version 1.1.0, freeze 2026-12-23, "Approved, frozen"; D3 to D9 and D10 rows "Approved" with freeze "n/a". (Req 1.1 to 1.3)
- [ ] FC-01 to FC-05 unchanged and unapproved; FC-04 recorded as not adopted; D3 records that unknown ids and already churned customers go to `not_found`; D8 supervisor confirmation "pending, required only if the academic programme requires it", with no name or date; W-08 note on the D2 text. (Req 1.5 to 1.7, 1.11)
- [ ] Any blank name, signature or date left as `__________` and reported. (Req 1.8)
- [ ] `git diff` of `docs/contracts/mcp-tool-contract.json` empty; `git diff` of `CONTRACT_DECISIONS.md` limited to the permitted line classes; both recorded. (Req 1.9, 1.10, 1.12)
- [ ] `docs/contracts/README.md` status line; `docs/DataMind_Agent_Handoff_Brief.md` section 3, line 41 and the R2 row; current-status statements in `PROGRESS_LOG.md`, `TASK_BREAKDOWN.md`, `IMPLEMENTATION_PLAN.md`, `docs/DataMind_Owner_Handoff_Brief.md`, `docs/data/local-setup.md`. Dated historical log entries untouched. (Req 2.1 to 2.4)
- [ ] Case-insensitive search for the eight terms of Req 2.5 over the nine files, with command, count and each match classified; repeat until zero stale matches; stop after three failing searches. (Req 2.5 to 2.9)
- [ ] P2-02 Completed in `TASK_BREAKDOWN.md`, progress recalculated. One local commit with only the planning and scope documents. (Req 2.7, 2.10)
- [ ] Re-status P3-02 to P3-12 by their dependencies; add P3-04 to P3-05 and P3-07 to P3-11 and nothing else in "Depends on"; update both dependency graphs; shrink P4-06 scope text; weights unchanged; "Last updated", summary rows and counts updated in the same edit. (Req 3.1 to 3.11)

### 18.3 Progress_Log evidence per task

For each task: the integration reason first (when a P3-01 or P3-08 file changes), then each command with exit status and printed summary lines copied verbatim, the commit SHA, the `py -0p` listing and the interpreter versions on which byte identity was verified (3.12 and 3.14, and 3.11 only if installed with the Project Owner's authorisation, otherwise an explicit pending verification, section 16.7), the Data_Dictionary review checklist (one entry per criterion of Req 4.1 to 4.21 and 4.25) before P3-03 starts, the provisioning idempotence digests, the `status.ps1 -Verify` and `/health/ready` results, the W-08 records (branch SHAs, `git.autofetch` value, the `origin/feat/phase3-data` fact) and, at the end, the `git ls-files` and `git status` secret checks. Realised dataset figures come from command output only.

## 19. Risks and mitigations

| # | Risk | Effect | Mitigation |
|---|---|---|---|
| R1 | Windows: renaming a directory fails while Explorer, an indexer or antivirus has a file open | generator cannot swap output | two-step swap with 5 retries, temp directory in the same parent, clear message, no partial set |
| R2 | Windows: async psycopg cannot use the Proactor loop | n/a | already handled: sync drivers and `run_blocking` |
| R3 | Windows: console encoding and CRLF | wrong line endings in files | binary writes with explicit `\n`; migrations refuse `\r`; `.gitattributes` exists; scripts print ASCII only |
| R4 | Windows: file locks on `server/data` while a verify runs | cleanup failure | cleanup retried, then reported without failing the exit code |
| R5 | Python 3.11 (CI) versus 3.12 (local) produce different bytes | determinism claim fails after Phase 6 | only `random()` and `getrandbits()`, no libm functions, `Decimal` money, no float summation order dependence, fixed-output RNG test; byte identity checked locally across 3.12 and 3.14 now, across 3.11 and 3.12 once 3.11 is installed side by side with the Project Owner's authorisation, and recorded as an explicit pending verification (never as verified) if 3.11 cannot be installed safely (section 16.7, Req 20.9) |
| R6 | Event volume: about 0.6 to 0.8 million events for 2,000 customers | disk, load time, memory | design target of about 200 MB JSONL, 250 to 400 MB in MongoDB with indexes, test database with 200 customers is about a tenth; generator keeps compact tuples (below 500 MB peak target); `verify_dataset` needs about 2 to 3 times the JSONL size in temporary disk (exports plus a regenerated copy) and removes it; if the volume proves too high, lower the daily means in `GENERATOR_VERSION` 1.0.1 before the first approved dataset |
| R7 | `$jsonSchema` lacks `propertyNames` | key-length rule must be emulated | `patternProperties` `\A[\s\S]{0,64}\z` plus `additionalProperties: false` (section 3.2.2); integration tests for 64 and 65 characters and for punctuation and non-ASCII keys; no character-set narrowing |
| R8 | PCRE `$` matches before a final newline | ids with trailing newline accepted | `\z` anchors, test with `"EVT-12345678\n"`, fallback `(?![\s\S])` |
| R9 | `TRUNCATE` needs ownership | Loader cannot reset | the reset uses the Owner_Role; documented; no TRUNCATE grant elsewhere |
| R10 | Mongo validator rejects events with a modified shape late in a bulk load | partial load | ordered batches, cleanup by `event_id` set, exit 1 with first refused id |
| R11 | Reset is not atomic across stores | half-built dataset after a crash after the truncation | generate and validate first, so a generation or validation failure never changes a store; from step 3 on the message prints each store's state; recovery is an idempotent re-run with the same parameters followed by `verify_dataset` (section 10.2, Req 12.13, 12.14) |
| R12 | Windows Mongo port or PostgreSQL service conflicts | servers do not start | unchanged P3-01 troubleshooting |
| R13 | Secrets in temp or export files | leak | exports contain only synthetic data; no credentials ever written to datasets; `server/data/` ignored |
| R14 | A missing metrics row hides a customer from the repository (inner join) | silent gap | metrics-row check; reset runs the checker; documented |
| R15 | Two `ALTER ROLE ... SET` forms (global versus per database) confuse later tooling | settings not applied where expected | one form (per database), verify check reads `pg_db_role_setting` for each database |
| R16 | A leaked test credential or development credential crosses to the other database set | test URL opens development data, or the reverse | separate logins and users with disjoint `CONNECT` and roles (section 3.1.4, 3.2.4); verify checks 9 and 10; refusal tests; name guard and allowlist remain as a second layer |
| R17 | Generator tuning changes churn rates after the first dataset | published figures stale | `GENERATOR_VERSION` changes with any parameter; figures in `dataset.md` always name the version and command |
| R18 | `statement_timeout` of 5 s hits the page query on 100,000 customers | repository timeout | design target covers 2,000 customers; the 100,000 upper bound is a generator limit, not a service-level promise; the maintenance timeout is separate |
| R19 | Reading all transactions into memory in the materialiser | memory at 100,000 customers | acceptable at 2,000 (about 45,000 rows); a streaming variant is a follow-up, not in Phase 3 |
| R20 | Cluster-wide PUBLIC `CONNECT` is not changed (Project Owner decision, 2026-12-23) | every application login, test logins included, can open a session on `template1` (it owns nothing there) | per-database `REVOKE ALL ... FROM PUBLIC`, per-role `CONNECT` grants, explicit revokes from the other role set, script allowlists and test-target guards isolate the business and test databases; verify reports the `template1` exposure as a NOTE; isolation from `template1` is not claimed |
| R21 | MongoDB 8.0.40 may refuse some field names (NUL, or `$`/`.` in some positions) that the contract allows | a contract-valid key cannot be stored | the validator does not narrow the contract; the first integration run records the server's behaviour and the Data_Dictionary states any MongoDB storage constraint as such (Open issue 2) |
| R22 | The `oneOf` branches slow every insert | load time for about 700,000 events | six small branches with enum checks; the load test measures it, and the batch size is the lever; the design target for the Mongo load is unchanged and checked on the first run |
| R23 | Migration 0002 names the roles of both sets | a database without the other set's roles fails the migration with `42704` | provisioning creates all eight PostgreSQL logins before any migration (section 4.1), and the failure is visible and rolls back |

## 20. Open issues for the Project Owner

The Project Owner's decisions of the design review resolved the former issues 1 to 8. They are recorded in the register (section 1.6) and not repeated as open:

| Former issue | Resolution | Where |
|---|---|---|
| 1 Two verify checks cannot stay true | Strict allowlists for the business and activity databases; check count as printed (30 on 2026-12-23) | decision 30, 4.5 |
| 2 SQL Active_Predicate only in the checker | One shared constant `ACTIVE_ON_DATE_SQL`, Python reference, two drift tests; Req 4.15 amended | decision 31, 11.2 |
| 3 Test databases use development logins | Separate `datamind_test_*` logins and `activity_test_*` users; no cross `CONNECT`; role set chosen in migration 0002 by `current_database()` | decision 32, 3.1.4, 3.1.5, 3.2.4, 4 |
| 4 Reset empties before it regenerates | Generate, validate, then destroy; no change on validation failure; documented partial-failure recovery | decision 33, 2.2, 10.2 |
| 5 Metadata key rule narrower than the contract | No narrowing: anchored `\A[\s\S]{0,64}\z`; event-type `oneOf` branches; decimal128 amount | decisions 5, 34, 3.2.2 |
| 6 Rounding of averages and `login_frequency` | `Decimal`, `ROUND_HALF_EVEN`, rounded once in Python, SQL never rounds | decision 35, 8.7 |
| 7 History window | Versioned constant `HISTORY_MONTHS = 24` bound into `generator_version` | decision 10, 7.1 |
| 8 Python 3.11 | Cross-interpreter check on 3.12 and 3.14; 3.11 side by side with authorisation, else recorded as pending | decision 36, 16.7 |

Customer id limit: 100,000 is the approved initial maximum (a generator safeguard, not a wire-schema change), and ids widen naturally (decision 37). No 9,999 limit exists anywhere in either document.

What remains genuinely open:

1. **Python 3.11 installation needs the Project Owner's explicit authorisation at task time (P3-05).** Until it is given and the 3.11 versus 3.12 comparison is recorded, 3.11 compatibility stays an explicit pending verification (section 16.7). Python 3.15 is a pre-release and is informational only.
2. **MongoDB 8.0.40 behaviour for unusual field names is unverified.** The validator does not narrow the contract. The first integration run records whether the server stores keys such as `a.b` and `$x` inside `metadata`, and the Data_Dictionary states any refusal as a MongoDB storage constraint. No design change is expected.
3. **PUBLIC `CONNECT` on `postgres` and `template1`.** Resolved 2026-12-23: the Project Owner did not authorise a cluster-wide change. `postgres` keeps the P3-01 revoke; `template1` keeps its default PUBLIC `CONNECT`. See risk R20.
4. **Check count in `docs/data/local-setup.md`.** Resolved 2026-12-23: the document states the count printed by `status.ps1 -Verify` and the value of the latest run (30).

## 21. Implementation amendments (Phase 3 completion, 2026-12-24)

Changes found necessary while implementing and verifying on the real servers. Each is recorded in `PROGRESS_LOG.md` with its evidence. Where this list and an earlier section differ, this list describes what was built.

| # | Section | Amendment | Reason (observed) |
|---|---|---|---|
| A1 | 3.2.4 | `activity_loader` and `activity_test_loader` hold the custom role `activityEventWriter` (`find`, `insert`, `update`, `remove` on `activity_events` only), created by `provision.py bootstrap`, instead of the built-in `readWrite`. A new verify check confirms the exact privileges; `status.ps1 -Verify` prints 31 checks. | `connectionStatus` with `showPrivileges` on MongoDB 8.0.40 showed that `readWrite` grants `createIndex`, `dropIndex`, `dropCollection`, `createCollection`, `renameCollectionSameDB` and `convertToCapped`, contrary to Req 9.10 and 10.8. |
| A2 | 3.2.2 | The metadata key pattern is `(*UTF)\A[\s\S]{0,64}\z`. | Without the `(*UTF)` verb MongoDB 8.0.40 counted key length in bytes (33 × `é` refused). With it, 64 code points of any script pass and 65 are refused. `maxLength` on values already counts code points. |
| A3 | 6.1 | The Migration_Runner validates every file (name, number, `\r`, UTF-8, empty, non-transactional statements) before connecting, checks that the login owns the database, and refuses Host tables of `relkind` `r` and `p`. | Stricter refusal before any connection (P3-03). |
| A4 | 11.3 | `tenure_months` and `last_login_days` are computed in Python with `status_rules` from raw columns; `monthly_spend` and the effective `churn_risk` stay in the SQL CTE. No `WHOLE_MONTHS` SQL fragment exists. | The data dictionary names Status_Rules as the single implementation of these rules. |
| A5 | 11.2 | `sql_fragments.eff_end_sql(alias)` returns `EFF_END_SQL` for the fixed aliases `s`, `a`, `b` (any other alias raises). | The overlap self-join needs two aliases; the fragment text stays in one place. |
| A6 | 10.2 | `reset_dataset.main` takes the test-only keyword arguments `hooks` and `credentials` (never a flag or variable); `credentials` must match `--profile`. | Task 15.5 needs a refusal test with the read-only runtime login injected without the environment. |
| A7 | 4 | `provision.py rotate-test-pg` rotates the four PostgreSQL test-login passwords (secrets file first, `ALTER ROLE`, real login proof for new and refusal for old, `write-env`). | Credential-exposure remediation at the start of the completion cycle. |
| A8 | 16 | `tests/report_redaction.py` and a `pytest_runtest_makereport` hook mask every known database URL and password in pytest failure reports and captured output; the integration `Targets` dataclass hides URLs from `repr`. | A failing report once printed a fixture holding a test URL (P3-03). |
| A9 | 10.2, task 10.7 | The development stores were not loaded. Every reset ran on the Test_Targets. | The completion instruction allows destructive operations only on `_test` targets unless the Project Owner separately authorises a development reset. |
