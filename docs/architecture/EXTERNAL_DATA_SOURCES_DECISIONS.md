# External data sources: decision record, amendments and migration plan

Status: 2026-12-27, branch `feat/phase6-ui`, local only (W-08). Records the Project Owner's approval of the specification committed at `c01d22a` (`.kiro/specs/external-data-sources/`). Nothing is implemented by this document: no migration is applied, no contract file and no text of `CONTRACT_DECISIONS.md` D1-D10 is changed yet. The amendments below are applied in task 0.2 (`tasks.md`), after the open items of section 3 are decided.

## 1. Identifier mapping

The approval uses the DS ids of `docs/architecture/EXTERNAL_CONNECTOR_DECISIONS.md`; the specification uses EDS ids. They map as follows.

| Approval id | Spec id | Topic |
|---|---|---|
| DS-1 | EDS-1 | External sources, one-time credential relay, D9 amendment |
| DS-2 | EDS-2 | Optional signed `dms` claim |
| DS-3 | EDS-6 | REST contract 1.2.0 (management, selection, status fields) |
| DS-4 | EDS-7 | Additive Host migration (registry, versions, discoveries, mappings, grants, durable audit) |
| DS-5 | EDS-8 | Python-owned AES-256-GCM sealing; Host stores ciphertext only |
| DS-6 | EDS-5 (and the activation rule of Requirement 3.4) | Mapping-validated sources; `predict_churn` off for external sources |
| DS-7 | EDS-9 (in part, see section 3.1) | Egress policy |
| DS-8 | EDS-6 (status fields) | Server-side health timestamps |
| EDS-10 | EDS-10 option (b) | `describe_data_source`, `analyze_metric`, MCP 1.3.0 |
| EDS-12 | EDS-12 | 90 points, denominator 306 → 396 |

## 2. Decision matrix (after this approval)

| Id | Decision | Status | Note |
|---|---|---|---|
| EDS-1 | External business sources; one-time relay; per-source read-only logins | **Approved** (DS-1) | D9 wording in section 4.5 |
| EDS-2 | Optional signed `dms` claim | **Approved** (DS-2) | D1 wording in section 4.1 |
| EDS-3 | External time-relative fields use the mapping's as-of policy (default: request time) | **Not yet decided** | Needed by the D7 amendment (section 4.4); the approval does not name it |
| EDS-4 | External data labelled "External source"; D8 covers the internal dataset only | **Not yet decided** | Note to D8 (section 4.7); the approval does not name it |
| EDS-5 | `predict_churn` not advertised for external sources | **Approved** (DS-6) | D3 wording in section 4.2 |
| EDS-6 | REST contract 1.2.0, incl. server-side status timestamps | **Approved** (DS-3, DS-8) | Draft: `docs/contracts/drafts/rest-api-contract-1.2.0.draft.md` |
| EDS-7 | Additive Host migration | **Approved** (DS-4), subject to the review in section 5 | Not applied |
| EDS-8 | Python-owned sealing, `DATA_SOURCE_MASTER_KEYS`, `cryptography` | **Approved** (DS-5) | |
| EDS-9 | Egress policy | **Open: conflicts with the DS-7 approval** | Section 3.1 |
| EDS-10 | Option (b): MCP 1.3.0 semantic tools | **Approved** | Draft: `docs/contracts/drafts/mcp-tool-contract-1.3.0.draft.md` |
| EDS-11 | Dashboards stay internal; external sources through the AI Workspace and the Data Sources screen | **Open: confirm** | Section 3.2; approval scope decision 5 covers most of it |
| EDS-12 | 90 additional points (396 total) | **Approved** | Recorded as Phase 9 in `TASK_BREAKDOWN.md` |

Approved scope decisions 1-9 of the approval prompt are recorded verbatim in the spec (`requirements.md`, "Approved direction") through this document; none of them conflicts with the committed design except scope decision 5 versus EDS-11 (section 3.2).

## 3. Items for review

### 3.1 EDS-9 (egress) and the DS-7 approval

**Original wording, committed at `c01d22a`, `design.md` section 2:**

> | EDS-9 | Egress: public addresses; private ranges only through an ADMIN CIDR allowlist; loopback in development only; metadata and link-local always refused; no `mongodb+srv` | Approve | New variables |

**Original wording of DS-7, `docs/architecture/EXTERNAL_CONNECTOR_DECISIONS.md` section 4:**

> | DS-7 | Network egress for source hosts | (a) public addresses only; (b) public plus an ADMIN-configured CIDR allowlist for private ranges; loopback only in development; metadata and link-local always refused; (c) anything | **(b)**, enforced in Python on the resolved addresses and pinned with libpq `hostaddr`; plus a network egress firewall in Phase 8 | New variables `DATA_SOURCE_ALLOWED_CIDRS`, `DATA_SOURCE_ALLOW_LOOPBACK` |

**Approval text (DS-7):** "Approve controlled public connections and explicitly authorized private CIDR ranges. Always refuse cloud metadata endpoints, loopback, link-local and unauthorized private addresses. Include DNS rebinding protection and validate resolved addresses at connection time."

**Differences:**

1. Loopback: the committed design allows loopback in development; the approval refuses it always. The connector library (`server/app/datasources/config.py`) currently accepts loopback hosts and lets TLS be disabled only for them.
2. DNS rebinding protection is required by the approval; the design named only "pinned with libpq `hostaddr`" and "no `mongodb+srv`".
3. Who configures the CIDR allowlist: the design says "ADMIN-configured" and names environment variables; it does not say whether an ADMIN can change it in the UI.

**Recommended decision:**

- Loopback, link-local, unspecified and cloud metadata addresses refused for every external source in every environment, as approved, with one narrow exception for automated tests: `DATA_SOURCE_ALLOW_LOOPBACK_FOR_TESTS=true`, honoured only when `APP_ENV` is `test` or `development`, refused at start-up in `production`, off by default, logged at start-up, and never settable through the API.
- Private ranges allowed only when they fall inside `DATA_SOURCE_ALLOWED_CIDRS`, an operator-managed environment variable (not editable by an ADMIN in the UI, so a compromised ADMIN account cannot open internal networks). The UI shows the effective allowlist read-only.
- DNS rebinding protection:
  - Python resolves the host once per connection attempt and validates every returned address against the policy. Any refused address fails the attempt (`egress_refused`).
  - PostgreSQL connects with `hostaddr` set to the validated address and `host` kept for TLS verification, so the connection cannot follow a later DNS change.
  - MongoDB: PyMongo resolves names itself and cannot be pinned. Mitigations:
    - validation of the resolved addresses before the client is created and at every pool creation;
    - mandatory TLS with hostname verification (a rebind to an internal service fails the certificate check);
    - no `mongodb+srv` (its seed list is outside the validation);
    - an ADMIN option to give MongoDB hosts as IP literals, for which the server certificate must contain an IP subject alternative name.
  - Remote PostgreSQL TLS mode `require` (no certificate verification) is no longer accepted. Remote sources must use `verify-full`, so that a rebind also fails the certificate check.
- Phase 8 adds a network egress firewall for the Python host.

**Consequences:**

- The library's loopback rule changes (stage 2, task P9-04) and the existing integration tests that register the local `_test` stores as sources run with the test-only flag.
- Without the test exception, the approved isolation tests (two PostgreSQL and two MongoDB sources) would need non-loopback test databases with TLS certificates on this machine; the recommendation keeps them on the local `_test` databases.
- Supabase and other cloud databases are public addresses with valid certificates and are unaffected.
- Private corporate databases need an operator change to `DATA_SOURCE_ALLOWED_CIDRS` and a restart; this is deliberate.
- MongoDB rebinding protection is weaker than PostgreSQL's (residual risk: a TCP connection attempt can reach an internal address before TLS fails; no data is exchanged).

**Decision needed:** approve the recommendation (including the test-only loopback flag), or keep the approval's absolute loopback refusal and accept TLS-enabled non-loopback test databases.

### 3.2 EDS-11 (dashboards)

**Original wording, committed at `c01d22a`, `design.md` section 2:**

> | EDS-11 | Dashboards (D10 screens) stay on the internal source in the first release; external sources are reached through the AI Workspace and the Data Sources screen | Approve | none |

**Overlap with the approval:** scope decision 5 reads "Existing internal dashboards remain based on internal DataMind data in the first release. External sources are initially selectable in the AI Workspace." This covers the dashboards and the workspace. EDS-11 adds the Data Sources screen as the place where an ADMIN manages, tests, discovers, maps and monitors external sources (no business figures there beyond counts and probe results).

**Recommended decision:** approve EDS-11 as worded.

**Consequences:**

- Overview, Customer Analytics, Churn Prediction and the D10 REST endpoints keep reading the internal stores; their contracts get no `source` parameter in REST 1.2.0.
- External business figures appear only in AI Workspace answers, which are labelled with the source, mapping version and as-of instant. Query History and Execution Traces show the source of each session.
- The Data Sources screen shows connection health, inspection, discovery metadata, mapping validation and probe counts, never customer rows (except the explicit masked preview of at most 10 rows, ADMIN only, not stored).
- Users who want dashboards on an external source must wait for a later decision (per-source dashboards would need capability-driven KPIs and a REST `source` parameter).

**Decision needed:** confirm EDS-11 as worded, or limit external sources to the AI Workspace only (then discovery and mapping would need another ADMIN screen).

### 3.3 EDS-3 and EDS-4

Not named in the approval, but required by the D7 and D8 texts below. **Recommended:** approve both as worded in `design.md` section 2. Without EDS-3, external answers have no defined time anchor; without EDS-4, external data would carry the internal "Synthetic dataset" label.

## 4. Exact decision amendments

Old text is quoted from `CONTRACT_DECISIONS.md` as of `c01d22a` (line numbers of that version). The new text replaces it in task 0.2.

### 4.1 D1, service-token row (line 54) — approved (DS-2)

Old:

> | Service token | `Authorization: Bearer <JWT>` on every HTTP request. HS256 only. Key is `INTERNAL_SERVICE_SECRET` (at least 32 characters). Issuer `datamind-host`, audience `datamind-mcp`. Required claims `sub`, `role`, `iat`, `exp`, `jti`. `exp - iat` is at most 60 seconds. 5-second leeway. A failure returns HTTP 401 before any MCP handling. |

New:

> | Service token | `Authorization: Bearer <JWT>` on every HTTP request. HS256 only. Key is `INTERNAL_SERVICE_SECRET` (at least 32 characters). Issuer `datamind-host`, audience `datamind-mcp`. Required claims `sub`, `role`, `iat`, `exp`, `jti`. `exp - iat` is at most 60 seconds. 5-second leeway. A failure returns HTTP 401 before any MCP handling. Optional claim `dms` (contract 1.3.0): an object with exactly `id` (UUID of a Host data source), `cv` (its connection version) and `mv` (its mapping version), both positive integers. Present: the request reads that external source; absent: the internal stores. A malformed `dms` is 401. Only the Host sets it, after authorising the caller for that source; it is never derived from tool arguments, request bodies, other headers or model output. |

Identity row (line 55): unchanged. Note added after it: "`dms` travels per HTTP request like identity, never with the shared MCP session; connection-level requests carry no `dms`."

### 4.2 D3, last bullet (line 116) — approved (DS-6)

Old:

> - The tool is **not advertised** until a trained model artifact and its metadata exist. No placeholder or fixed-formula predictions are ever served in live mode.

New:

> - The tool is **not advertised** until a trained model artifact and its metadata exist. No placeholder or fixed-formula predictions are ever served in live mode.
> - For a request bound to an external source (D1 `dms`), the tool is not advertised. It may be advertised for a source only when a model trained and validated on that source with the same feature schema is loaded for it and the Project Owner has approved that model. The internal model (`churn-rf-ds-6f4f387c9517-v1`) never scores external data.

### 4.3 D5, identifier bullets (lines 167 and 168) — follows from DS-1 and DS-2

Old (line 167):

> - Customer id format: `CUST-` plus a zero-padded number (four digits while there are fewer than 10,000 customers), matching the Host demo fixture.

New:

> - Customer id format for the internal stores: `CUST-` plus a zero-padded number (four digits while there are fewer than 10,000 customers), matching the Host demo fixture. For an external source, `customer_id` and `user_id` carry the mapped Customer primary key, which must match the contract pattern `^[A-Za-z0-9_-]{1,64}$`; a source whose keys do not match cannot use the four existing tools.

Old (line 168):

> - The service token's `sub` (a Host user UUID, or `datamind-host`) is **never** used as a data filter. Python uses it only for logging and correlation, and uses `role` for RBAC.

New:

> - The service token's `sub` (a Host user UUID, or `datamind-host`) is **never** used as a data filter. Python uses it only for logging and correlation, and uses `role` for RBAC. The `dms` claim (D1) selects which data source a request reads; it is not a filter on `sub`.

### 4.4 D7, opening paragraph (line 211) — needs EDS-3 (section 3.3)

Old:

> **Approved decision (2026-12-23).** Keep the four PRD tables (section 10.1), add the columns v1.1.0 needs, and add two support tables. Every time-relative field is computed against `dataset_metadata.as_of_date`, never wall-clock time, so results are reproducible.

New:

> **Approved decision (2026-12-23).** Keep the four PRD tables (section 10.1), add the columns v1.1.0 needs, and add two support tables. For the internal stores, every time-relative field is computed against `dataset_metadata.as_of_date`, never wall-clock time, so results are reproducible. For an external source (amended 2026-12-27), the anchor is the as-of policy of its mapping version: the request time (default) or a mapped as-of field; every answer states the anchor used, and the derived fields of section 9.1 are computed only from mapped inputs.

### 4.5 D9, rules 1 and 2 (lines 327-329), new rule 6, Host database row (line 317) — approved (DS-1, DS-4, DS-5)

Old rule 1 (lines 327-328):

> 1. The Host never receives business-database credentials. Python never receives the Host database credentials. The LLM receives none.
>    LLM provider keys (approved 2026-12-26) are Host secrets: an ADMIN enters them, and the Host stores them in `llm_provider_configs` encrypted with AES-256-GCM under a Host-only key (`LLM_CREDENTIALS_KEYS`, never sent to Python). Rule 1 is unchanged. Design and migration review: `docs/architecture/AI_PROVIDER_MANAGEMENT.md` sections 4 and 5.

New rule 1:

> 1. The Host never receives the credentials of the internal business stores (`datamind_business`, `datamind_activity`). Python never receives the Host database credentials. The LLM receives no credential, connection setting or data-source identifier.
>    LLM provider keys (approved 2026-12-26) are Host secrets: an ADMIN enters them, and the Host stores them in `llm_provider_configs` encrypted with AES-256-GCM under a Host-only key (`LLM_CREDENTIALS_KEYS`, never sent to Python). Design and migration review: `docs/architecture/AI_PROVIDER_MANAGEMENT.md` sections 4 and 5.
>    External-source credentials (approved 2026-12-27) follow a restricted one-time relay:
>    a. An ADMIN submits the credential to the Host in the body of one authenticated ADMIN request, over HTTPS (plain HTTP only on localhost in development).
>    b. The Host holds it in memory for that request only and relays it once to Python through the protected internal channel (`/internal/v1/sources/seal`, authenticated with the per-request service token, role ADMIN).
>    c. Python validates the connection settings and the credential (egress policy, TLS, read-only inspection) and encrypts the credential with AES-256-GCM under `DATA_SOURCE_MASTER_KEYS`, a key held only by Python (never sent to the Host, never stored in a database or the repository).
>    d. The Host persists only the ciphertext, nonce, authentication tag and key version, which it cannot decrypt.
>    e. Only Python decrypts a credential, in memory, to open connections for database operations.
>    f. Credentials, ciphertext and key material are never logged, returned to a client, placed in audit records or sent to the LLM.

Old rule 2 (line 329):

> 2. The running Python server uses only `datamind_analytics_ro` and `activity_reader`. Loader and scoring credentials are used by command-line scripts only.

New rule 2:

> 2. For the internal stores, the running Python server uses only `datamind_analytics_ro` and `activity_reader`; loader and scoring credentials are used by command-line scripts only. For each active external source, it uses only the login whose read-only inspection passed for the current connection version; every runtime session is read-only with a statement timeout, a row limit and a separate connection pool.

New rule 6 (after rule 5, line 332):

> 6. External sources (amended 2026-12-27) are reached only by Python, through `server/app/datasources/`, under the egress policy of EDS-9, with TLS for every remote host, after schema discovery, mapping validation and capability probes have passed for the active mapping version. Queries are built by the semantic query layer from the validated mapping; no component executes SQL or MongoDB queries written by an LLM, and the LLM cannot choose a source, credential or URL.

Host database row (line 317), contents column: append "and (approved 2026-12-27) `data_sources`, `data_source_connection_versions`, `data_source_discoveries`, `data_source_mapping_versions`, `data_source_grants`; `admin_audit_events` also records data-source and user-administration events; `query_sessions` records the data source of each session".

### 4.6 D10, first list (line 352) — approved (DS-3); dashboard clause depends on EDS-11

Old:

> - The Host never queries business databases. MCP v1.1.0 and the LLM's tool list do not change.

New:

> - The Host never queries business databases, internal or external. The MCP contract version and the LLM's tool list are those recorded in D2 (1.3.0 adds `describe_data_source` and `analyze_metric`). The dashboard endpoints of section 12.2 read the internal stores; external sources are reached by the AI Workspace through MCP and by the ADMIN data-source endpoints of REST 1.2.0 through `/internal/v1/sources/*`.

### 4.7 D8 note and D4 note — need EDS-4; D4 follows from EDS-10

D8, note added at the start of section 10: "This decision describes the internal dataset. External sources (D9 rule 6) hold an organisation's own data; they are labelled 'External source' with their name and are never called synthetic."

D4, note added after the resource table: "For a request bound to an external source, `datamind://schema/postgresql` and `datamind://schema/mongodb` describe the mapped concepts and capabilities of that source (never physical names or credentials), and `datamind://models/churn/metadata` returns `{\"status\":\"not_trained\"}`. URIs are unchanged."

### 4.8 D2 approval record

Add rows when the contract commits happen: "`mcp-tool-contract.json` + `contracts/README.md` | 1.3.0 | <date> | <date> | Approved: optional `dms` claim, `describe_data_source`, `analyze_metric`, optional `meta.dataSource`; four tools unchanged" and "REST contract | 1.2.0 | <date> | n/a | Approved: data-source management and selection, status timestamps". Mark 1.2.0 (MCP) and 1.1.0 (REST) superseded then.

## 5. Migration plan (DS-4, not applied)

One additive Prisma migration, `<timestamp>_p9_external_data_sources`, reviewed before it is created (task P9-03), applied to `datamind_host_test` first and to `datamind_host` after a `pg_dump` backup with row counts before and after.

### 5.1 Tables

```sql
CREATE TABLE data_sources (
  id                          uuid PRIMARY KEY,
  name                        varchar(80)  NOT NULL UNIQUE,
  engine                      varchar(16)  NOT NULL CHECK (engine IN ('postgresql', 'supabase', 'mongodb')),
  status                      varchar(16)  NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'disabled', 'deleted')),
  current_connection_version  integer,
  current_mapping_version     integer,
  created_by                  uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at                  timestamptz(6) NOT NULL DEFAULT now(),
  updated_at                  timestamptz(6) NOT NULL,
  disabled_at                 timestamptz(6),
  deleted_at                  timestamptz(6),
  CHECK (status <> 'active' OR (current_connection_version IS NOT NULL AND current_mapping_version IS NOT NULL)),
  CHECK ((status = 'deleted') = (deleted_at IS NOT NULL))
);

CREATE TABLE data_source_connection_versions (
  source_id      uuid NOT NULL REFERENCES data_sources(id) ON DELETE RESTRICT,
  version        integer NOT NULL CHECK (version >= 1),
  settings       jsonb NOT NULL,          -- structured, non-secret fields only (no host+credential URL)
  sealed_secret  bytea,                   -- NULL after removal (purged)
  secret_nonce   bytea,
  secret_tag     bytea,
  key_version    varchar(32),
  inspection     jsonb,                   -- reachable, read_only, violation codes, TLS mode, latency
  inspected_at   timestamptz(6),
  created_by     uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at     timestamptz(6) NOT NULL DEFAULT now(),
  PRIMARY KEY (source_id, version),
  CHECK ((sealed_secret IS NULL AND secret_nonce IS NULL AND secret_tag IS NULL AND key_version IS NULL)
      OR (sealed_secret IS NOT NULL AND secret_nonce IS NOT NULL AND secret_tag IS NOT NULL AND key_version IS NOT NULL
          AND octet_length(secret_nonce) = 12 AND octet_length(secret_tag) = 16))
);

CREATE TABLE data_source_discoveries (
  id                  uuid PRIMARY KEY,
  source_id           uuid NOT NULL,
  connection_version  integer NOT NULL,
  snapshot            jsonb NOT NULL,     -- metadata only, capped; never row values
  partial             boolean NOT NULL DEFAULT false,
  created_by          uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at          timestamptz(6) NOT NULL DEFAULT now(),
  FOREIGN KEY (source_id, connection_version) REFERENCES data_source_connection_versions (source_id, version) ON DELETE RESTRICT
);

CREATE TABLE data_source_mapping_versions (
  source_id           uuid NOT NULL REFERENCES data_sources(id) ON DELETE RESTRICT,
  version             integer NOT NULL CHECK (version >= 1),
  connection_version  integer NOT NULL,
  discovery_id        uuid NOT NULL REFERENCES data_source_discoveries(id) ON DELETE RESTRICT,
  mapping             jsonb NOT NULL,
  validation          jsonb,              -- report: blocking errors, warnings, unverified checks
  capabilities        varchar(48)[] NOT NULL DEFAULT '{}',
  legacy_profile      boolean NOT NULL DEFAULT false,
  validated_at        timestamptz(6),
  tested_at           timestamptz(6),
  created_by          uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at          timestamptz(6) NOT NULL DEFAULT now(),
  PRIMARY KEY (source_id, version),
  FOREIGN KEY (source_id, connection_version) REFERENCES data_source_connection_versions (source_id, version) ON DELETE RESTRICT
);

ALTER TABLE data_sources
  ADD FOREIGN KEY (id, current_connection_version) REFERENCES data_source_connection_versions (source_id, version) DEFERRABLE INITIALLY DEFERRED,
  ADD FOREIGN KEY (id, current_mapping_version)    REFERENCES data_source_mapping_versions (source_id, version)    DEFERRABLE INITIALLY DEFERRED;

CREATE TABLE data_source_grants (
  id          uuid PRIMARY KEY,
  source_id   uuid NOT NULL REFERENCES data_sources(id) ON DELETE CASCADE,
  role        varchar(16) CHECK (role IN ('ADMIN', 'DATA_ANALYST', 'VIEWER')),
  user_id     uuid REFERENCES users(id) ON DELETE CASCADE,
  created_by  uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at  timestamptz(6) NOT NULL DEFAULT now(),
  CHECK ((role IS NULL) <> (user_id IS NULL))
);
CREATE UNIQUE INDEX data_source_grants_role ON data_source_grants (source_id, role) WHERE role IS NOT NULL;
CREATE UNIQUE INDEX data_source_grants_user ON data_source_grants (source_id, user_id) WHERE user_id IS NOT NULL;

ALTER TABLE query_sessions
  ADD COLUMN data_source_id      uuid REFERENCES data_sources(id) ON DELETE RESTRICT,
  ADD COLUMN connection_version  integer,
  ADD COLUMN mapping_version     integer,
  ADD CHECK ((data_source_id IS NULL) = (connection_version IS NULL) AND (data_source_id IS NULL) = (mapping_version IS NULL));
CREATE INDEX query_sessions_data_source ON query_sessions (data_source_id, created_at DESC) WHERE data_source_id IS NOT NULL;
```

### 5.2 Durable audit (`admin_audit_events`, created by `20261227100000_p6_llm_provider_configs`)

- No new table. The repository's fixed action sets gain `data_source.created`, `connection_version_created`, `tested`, `discovered`, `previewed`, `mapping_version_created`, `mapping_validated`, `mapping_tested`, `activated`, `disabled`, `enabled`, `removed`, `grants_changed`, `selection_refused`; target type `data_source`. P9 also moves the user-administration events (P6-07, logs only today) to this table (`user.created`, `user.role_changed`, `user.deactivated`, `user.reactivated`).
- Added CHECK: `target_type IN ('llm_provider', 'data_source', 'user')`.
- Append-only trigger: `BEFORE UPDATE OR DELETE ON admin_audit_events` raises an exception, except an UPDATE that only sets `actor_id` from a value to NULL (needed by `ON DELETE SET NULL` of the actor foreign key). The same trigger protects `data_source_connection_versions` (except purging the four secret columns to NULL on removal) and `data_source_mapping_versions` (except setting `validation`, `capabilities`, `legacy_profile`, `validated_at`, `tested_at` while the version is not current).
- Rows hold ids, the action, the target, the outcome, a fixed code and the trace id. Never a credential, ciphertext, connection setting, mapping content, request body or row value.

### 5.3 Role permissions

| Role | Database | Permissions | Change |
|---|---|---|---|
| `datamind_host` (Host runtime and Prisma migrations today; owner of every table) | `datamind_host` | Owner. As owner it is not limited by GRANTs, so append-only rules are enforced with the triggers of section 5.2 | None in P9 |
| Proposed for Phase 8: split into `datamind_host_owner` (migrations, DDL) and `datamind_host_app` (runtime) | `datamind_host` | `datamind_host_app`: SELECT, INSERT, UPDATE on `data_sources`, `data_source_grants` (and DELETE on grants); SELECT, INSERT on the version tables, `data_source_discoveries` and `admin_audit_events`; UPDATE only on the columns the triggers allow | Phase 8 task, not P9 |
| Python runtime (`datamind_analytics_ro`, `activity_reader`) | internal stores | Unchanged; Python has no access to `datamind_host` | None |
| External PostgreSQL / Supabase login (created by the source owner) | source | `LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS`; `CONNECT` on the database; `USAGE` on the mapped schemas; `SELECT` on the mapped relations only; `ALTER ROLE ... SET default_transaction_read_only = on`; no membership in roles with write privileges. Supabase: a dedicated role, never `postgres`, `service_role` or `authenticated` | Verified by inspection (built) |
| External MongoDB login | source | The built-in `read` role on the source database, or a custom role with `find`, `listCollections`, `listIndexes`, `collStats`, `dbStats` only | Verified by inspection (built) |

Rollback: drop the five new tables, the three `query_sessions` columns, the added CHECK and the triggers. No existing row changes; `admin_audit_events` keeps its rows.

## 6. Architecture changes since `c01d22a`

1. Egress: section 3.1 (pending EDS-9): IP validation at connection time, `hostaddr` pinning, `verify-full` for remote PostgreSQL, MongoDB TLS hostname verification, no `+srv`, operator-managed CIDR allowlist, test-only loopback flag.
2. MCP 1.3.0 combines the `dms` token rule, the two semantic tools and the optional `meta.dataSource` in one version (draft: `docs/contracts/drafts/mcp-tool-contract-1.3.0.draft.md`).
3. The semantic tools also serve the internal source through a built-in internal mapping, so revenue by period, activity trends and segment comparisons become available for the internal dataset too.
4. User-administration audit events move to `admin_audit_events` (closes the open admin-audit decision).

## 7. Final staged implementation sequence

Recorded as Phase 9 (26 tasks, P9-01 to P9-26, 90 points) in `TASK_BREAKDOWN.md`. Stage boundaries end with a report and a stop.

| Stage | Tasks | Points | Needs |
|---|---|---|---|
| 0 Apply decisions | Decide EDS-3, EDS-4, EDS-9, EDS-11; apply section 4 to `CONTRACT_DECISIONS.md` (no points) | 0 | Owner |
| 1 Internal status and metadata | P9-01 (3), P9-02 metadata (1) | 4 | REST 1.2.0 commit |
| 2 Registry and credentials | P9-03 migration (3), P9-04 sealing and egress (3), P9-05 registry API and audit (5), P9-06 UI (3) | 14 | EDS-9 |
| 3 Discovery | P9-07 PostgreSQL and Supabase (3), P9-08 MongoDB (3), P9-09 preview (1), P9-10 UI (3) | 10 | |
| 4 Mapping and validation | P9-11 schema and validator (5), P9-12 checks and probes (3), P9-13 wizard (5) | 13 | EDS-3 |
| 5 Session routing | P9-14 `dms` (3), P9-15 Python per-binding services (5), P9-16 Host grants and binding (3), P9-17 selector (3) | 14 | MCP 1.3.0 commit |
| 6 Adapters | P9-18 PostgreSQL compiler (5), P9-19 MongoDB compiler (5), P9-20 Supabase presets (3) | 13 | |
| 7 Semantic analysis and AI | P9-21 Legacy_Profile backends (5), P9-22 semantic tools (5), P9-23 prompt and answer labels (3) | 13 | EDS-4 |
| 8 Security and integration | P9-24 isolation suite (5), P9-25 threat-model tests (3), P9-26 records (1) | 9 | |

Phase number: "Phase 9" is an identifier for the progress records (the checker counts `P<digit>-NN` rows). The phase runs before Phase 7, which still needs separate authorisation.
