# External Data Sources Extension: final Stage 0 decision record

Status: **Stage 0 final, 2026-12-27**, branch `feat/phase6-ui`, local only (W-08). Records the Project Owner's approval of the specification committed at `c01d22a` (`.kiro/specs/external-data-sources/`), the first decision record (`b534da2`) and the Stage 0 final decisions (EDS-3, EDS-4, EDS-9 with conditions, EDS-11). Section 4 lists every amendment of `CONTRACT_DECISIONS.md` with its exact old and new wording and its consequences; the amendments were applied in the same commit as this version, as dated blocks that keep the original text. Nothing is implemented by this document: no migration is created or applied, and the contracts in force are unchanged (`docs/contracts/mcp-tool-contract.json` 1.2.0, `docs/contracts/rest-api-contract.json` 1.1.0). Stage 1 waits for Project Owner approval.

Naming: the work is the **External Data Sources Extension** workstream. Its task ids stay `P9-01` to `P9-26` because the progress checker counts rows of the form `P<digit>-NN`; the ids do not mean the work comes after Phase 7 or 8. Phase 7 (integration, security and evaluation) and Phase 8 (deployment) are Not Started and are not affected by this workstream.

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
| DS-7 | EDS-9 | Egress policy (final wording in section 3.1) |
| DS-8 | EDS-6 (status fields) | Server-side health timestamps |
| EDS-10 | EDS-10 option (b) | `describe_data_source`, `analyze_metric`, MCP 1.3.0 |
| EDS-12 | EDS-12 | 90 points, denominator 306 → 396 |

## 2. Decision matrix (final)

| Id | Decision | Status | Where recorded |
|---|---|---|---|
| EDS-1 | External business sources; one-time relay; per-source read-only logins | **Approved** (DS-1) | D9 amendment, section 4.6 |
| EDS-2 | Optional signed `dms` claim | **Approved** (DS-2) | D1 amendment, section 4.1 |
| EDS-3 | External time anchor: the as-of policy of the validated mapping, default request-time snapshot; time zone, timestamp fields and history boundaries recorded; no invented history | **Approved** (Stage 0, 2026-12-27) | Section 3.3; D7 amendment, section 4.4 |
| EDS-4 | External data labelled "External source" with provenance; never called synthetic, DataMind or internal data | **Approved** (Stage 0, 2026-12-27) | Section 3.4; D8 note, section 4.7 |
| EDS-5 | `predict_churn` not advertised for external sources | **Approved** (DS-6) | D3 amendment, section 4.2 |
| EDS-6 | REST contract 1.2.0, incl. server-side status timestamps | **Approved** (DS-3, DS-8) | Section 6.2 |
| EDS-7 | Additive Host migration | **Approved** (DS-4); DDL, triggers and rollback reviewed in section 5 | Not created, not applied |
| EDS-8 | Python-owned sealing, `DATA_SOURCE_MASTER_KEYS`, `cryptography` | **Approved** (DS-5) | D9 amendment rule 1 |
| EDS-9 | Egress policy with DNS-rebinding protection | **Approved with conditions** (Stage 0, 2026-12-27) | Section 3.1; D9 rule 6 |
| EDS-10 | Option (b): MCP 1.3.0 semantic tools | **Approved** | Section 6.1 |
| EDS-11 | Dashboards stay internal; external sources managed on the ADMIN Data Sources screen and queried in the AI Workspace | **Approved** (Stage 0, 2026-12-27) | Section 3.2; D10 amendment |
| EDS-12 | 90 additional points (396 total) | **Approved** | `TASK_BREAKDOWN.md`, External Data Sources Extension |

## 3. Final decisions

### 3.1 EDS-9: egress and DNS-rebinding protection (approved with conditions)

**Original wording, committed at `c01d22a`, `design.md` section 2** (kept for history):

> | EDS-9 | Egress: public addresses; private ranges only through an ADMIN CIDR allowlist; loopback in development only; metadata and link-local always refused; no `mongodb+srv` | Approve | New variables |

**DS-7 approval text:** "Approve controlled public connections and explicitly authorized private CIDR ranges. Always refuse cloud metadata endpoints, loopback, link-local and unauthorized private addresses. Include DNS rebinding protection and validate resolved addresses at connection time."

**Final rule.** Python enforces it in `server/app/datasources/`; the Host has no network path to external sources.

1. Address classes.
   - Public unicast addresses: allowed.
   - Private addresses (RFC 1918, `100.64.0.0/10`, `fc00::/7`): allowed only inside `DATA_SOURCE_ALLOWED_CIDRS`, an operator-managed Python environment variable. No API changes it and an ADMIN cannot set it; the Data Sources screen shows the effective list read-only (`EgressPolicy`).
   - Loopback (`127.0.0.0/8`, `::1`): refused, except when `DATA_SOURCE_ALLOW_LOOPBACK_FOR_TESTS=true` **and** `APP_ENV` is `test` or `development`. Python refuses to start when the flag is set with any other `APP_ENV` (including `production`), logs the flag at start-up, and no API or ADMIN action can set it. TLS may be disabled only for loopback hosts under this flag (the REST 1.2.0 schema accepts `tlsMode: disable` and MongoDB `tls: false` only with loopback hosts).
   - Always refused, also when inside the allowlist: link-local (`169.254.0.0/16`, `fe80::/10`), cloud metadata endpoints (`169.254.169.254`, `169.254.170.2`, `fd00:ec2::254`, `100.100.100.200`), unspecified (`0.0.0.0/8`, `::`), multicast, broadcast and reserved ranges. IPv4-mapped and NAT64 IPv6 addresses are classified by their embedded IPv4 address. Python refuses to start when an allowlist entry overlaps an always-refused range.
2. DNS. Python resolves the host once per connection attempt and validates **every** returned address. One refused address fails the attempt with `egress_refused`.
3. PostgreSQL and Supabase.
   - libpq `hostaddr` is set to the validated address and `host` keeps the name, so the connection does not follow a later DNS change and TLS still checks the name.
   - After the connection opens, Python reads the connected peer address (psycopg `conn.info.hostaddr`, libpq `PQhostaddr`), compares it with the pinned address and re-checks it against the policy. A mismatch, an empty value or a refused class closes the connection and fails closed.
   - Remote hosts require `sslmode=verify-full` with the system or configured CA bundle; `require` (no certificate verification) is not accepted.
4. MongoDB. PyMongo resolves names itself, cannot be pinned to a validated address and does not expose the connected peer address in its public API, so Python cannot guarantee address validation for DNS names. It fails closed:
   - `mongodb+srv` is refused (its seed list and TXT options come from DNS, outside validation).
   - DNS host names and replica-set discovery are accepted only when the operator sets `DATA_SOURCE_MONGODB_EGRESS_ENFORCED=true`, attesting an OS-level or network egress restriction for the Python host (for example a host firewall that blocks private, loopback, link-local and metadata ranges except the allowlist). It is an environment variable, never settable through an API or by an ADMIN, and shown read-only as `EgressPolicy.mongodbHostnames`.
   - Without that attestation, a MongoDB source must give exactly one IP-literal host, which is validated against the policy and opened with `directConnection=true`, so no member is discovered from the server's replica-set configuration. The server certificate must carry that IP as a subject alternative name; certificates issued only for DNS names (for example MongoDB Atlas) therefore need the attestation.
   - In both modes, Python validates the addresses of every member reported by the server's `hello` response before the client is used, and a topology listener closes the client if a discovered member falls outside the policy.
   - TLS with certificate and hostname verification is required for remote hosts; `tlsAllowInvalidCertificates` and `tlsAllowInvalidHostnames` are never set. TLS failure is not treated as the SSRF control.
5. Phase 8 adds an egress firewall for the Python host in deployment, which is also what `DATA_SOURCE_MONGODB_EGRESS_ENFORCED` attests.

**Rejected alternative:** an in-process TCP proxy that pins PyMongo connections to validated addresses. It would add a networking component with its own TLS and timeout handling; the attestation rule gives a fail-closed result without it.

**Consequences:**

- The connector library's loopback rule changes in Stage 2 (P9-04). The integration tests that register the local `_test` stores as sources run with the test-only flag in `APP_ENV=test`.
- Supabase and other cloud PostgreSQL databases are public addresses with valid certificates and are unaffected.
- MongoDB Atlas and other DNS-named or replica-set MongoDB deployments need the operator's egress attestation. Without it, only a single IP-literal MongoDB host with an IP certificate works.
- Private corporate databases need an operator change to `DATA_SOURCE_ALLOWED_CIDRS` and a restart, by design.
- Residual risk: with the attestation set, MongoDB relies on the OS-level restriction the operator attested. If the attestation is false, a rebinding name can make PyMongo open a TCP connection to an internal address before TLS fails. The decision records this as an operator responsibility and does not rely on TLS as the protection.

### 3.2 EDS-11: dashboards and the Data Sources screen (approved)

- Overview, Customer Analytics, Churn Prediction and the D10 REST endpoints keep reading the internal stores in the first release. Their contracts get no `source` parameter in REST 1.2.0.
- External sources are managed on the ADMIN Data Sources screen (register, test, discover, map, validate, activate, disable, grants, health) and queried in the AI Workspace, where users pick a source they are granted.
- The Data Sources screen may show a masked preview of at most ten records, ADMIN only, never stored or logged. It shows no complete customer email (first character plus `***@domain`), no credential and no field flagged sensitive in the mapping; sensitive fields are hidden, not masked.
- External answers in the AI Workspace, Query History and Execution Traces show the source and mapping provenance of EDS-4.
- Per-source dashboards need a later decision (capability-driven KPIs and a REST `source` parameter).

### 3.3 EDS-3: time anchor and history boundaries (approved)

- An external source uses the as-of policy of its validated mapping version:
  - `request_time` (default): the time the run starts, taken once and used for every tool call of the run (a request-time snapshot), or
  - `mapped_field`: a mapped field holding the data's as-of instant.
- The mapping records `asOf.timeZone` (IANA name or `UTC`), `asOf.policy`, `asOf.field`, `asOf.timestampFields` (the timestamp fields the anchor applies to) and `asOf.history` (`earliest`, `latest`, `maxRangeDays` ≤ 365), all required by the REST 1.2.0 `MappingDocument`.
- `describe_data_source` returns the anchor, time zone and history boundaries. `analyze_metric` refuses a `date_range` outside the boundaries with `available: false` and `unavailable_reason: outside_history`; nothing outside the boundaries is estimated, interpolated or invented.
- Derived time-relative fields (D7 section 9.1) are computed only from mapped inputs against the anchor; when an input is not mapped the field is reported missing.
- The internal stores keep `dataset_metadata.as_of_date` (D7 unchanged for them).

### 3.4 EDS-4: labels and provenance (approved)

- Every answer computed from an external source is labelled **External source** with the source display name (UI: "External source: <name>").
- Provenance kept with each answer and session: source identifier, source display name, mapping version (and connection version in the session record), and the as-of instant used.
- The source identifier is in Host-composed answer metadata (`meta.dataSource.id`) and in the query session record. It is not part of any tool result, so D9 rule 1 holds: the LLM receives no data-source identifier.
- External records are never labelled synthetic, DataMind data or internal records. The internal dataset keeps its "Synthetic dataset" label (D8).

## 4. Exact decision amendments

Old text is quoted from `CONTRACT_DECISIONS.md` at `b534da2` (line numbers of that version). In `CONTRACT_DECISIONS.md` the old text stays in place and the new text follows it in a block headed "Amendment (approved 2026-12-27, External Data Sources Extension)", with the point at which it takes effect. Until then, the old text describes the running system. No approval date or earlier decision text is removed.

### 4.1 D1, service-token row (line 54) and identity note (after line 55)

Old:

> | Service token | `Authorization: Bearer <JWT>` on every HTTP request. HS256 only. Key is `INTERNAL_SERVICE_SECRET` (at least 32 characters). Issuer `datamind-host`, audience `datamind-mcp`. Required claims `sub`, `role`, `iat`, `exp`, `jti`. `exp - iat` is at most 60 seconds. 5-second leeway. A failure returns HTTP 401 before any MCP handling. |

New:

> | Service token | `Authorization: Bearer <JWT>` on every HTTP request. HS256 only. Key is `INTERNAL_SERVICE_SECRET` (at least 32 characters). Issuer `datamind-host`, audience `datamind-mcp`. Required claims `sub`, `role`, `iat`, `exp`, `jti`. `exp - iat` is at most 60 seconds. 5-second leeway. A failure returns HTTP 401 before any MCP handling. Optional claim `dms` (contract 1.3.0): an object with exactly `id` (UUID of a Host data source), `cv` (its connection version) and `mv` (its mapping version), both positive integers. Present: the request reads that external source; absent: the internal stores. A malformed `dms` is 401. Only the Host sets it, after authorising the caller for that source; it is never derived from tool arguments, request bodies, other headers or model output. |

Identity row (line 55): unchanged. Note added: "`dms` travels per HTTP request like identity, never with the shared MCP session; connection-level requests carry no `dms`."

Takes effect: the MCP 1.3.0 contract commit (P9-14).

Security consequences: the source binding is signed with the same key and lifetime as identity, so a client, a tool argument or the LLM cannot change it. A Host compromise can still bind any source; that is the Host trust boundary D1 already assumes.

Compatibility consequences: tokens without `dms` behave exactly as today. Python 1.2.0 ignores unknown claims, so a `dms` sent to an older Python would read the internal stores. To fail closed, the Host binds a source only after `/internal/v1/sources/load` (which an older Python does not have) succeeded, and Python 1.3.0 answers an unknown `(id, cv, mv)` with `SOURCE_NOT_LOADED` (internal API 503, MCP `TOOL_FAILED`), never with internal data. Deployment order: Python first, then Host.

### 4.2 D3, last bullet (line 116)

Old:

> - The tool is **not advertised** until a trained model artifact and its metadata exist. No placeholder or fixed-formula predictions are ever served in live mode.

New (the old bullet stays; one bullet is added):

> - For a request bound to an external source (D1 `dms`), the tool is not advertised. It may be advertised for a source only when a model trained and validated on that source with the same feature schema is loaded for it and the Project Owner has approved that model. The internal model (`churn-rf-ds-6f4f387c9517-v1`) never scores external data.

Takes effect: P9-15 (per-binding services).

Security consequences: no prediction is produced from features the model was not trained on, so the LLM cannot present an out-of-distribution score as a prediction.

Compatibility consequences: none for the internal source; `predict_churn` and its schema are unchanged. `contract:verify` gains a check that the tool is absent for an external binding.

### 4.3 D5, identifier bullets (lines 167 and 168)

Old (line 167):

> - Customer id format: `CUST-` plus a zero-padded number (four digits while there are fewer than 10,000 customers), matching the Host demo fixture.

New:

> - Customer id format for the internal stores: `CUST-` plus a zero-padded number (four digits while there are fewer than 10,000 customers), matching the Host demo fixture. For an external source, `customer_id` and `user_id` carry the mapped Customer primary key, which must match the contract pattern `^[A-Za-z0-9_-]{1,64}$`; a source whose keys do not match cannot use the four existing tools.

Old (line 168):

> - The service token's `sub` (a Host user UUID, or `datamind-host`) is **never** used as a data filter. Python uses it only for logging and correlation, and uses `role` for RBAC.

New:

> - The service token's `sub` (a Host user UUID, or `datamind-host`) is **never** used as a data filter. Python uses it only for logging and correlation, and uses `role` for RBAC. The `dms` claim (D1) selects which data source a request reads; it is not a filter on `sub`.

Takes effect: P9-14 (claim) and P9-21 (Legacy_Profile tools on external sources).

Security consequences: the existing id pattern keeps applying, so external keys cannot carry injection payloads into tool arguments or results; a non-conforming key disables the four tools instead of being rewritten.

Compatibility consequences: none for the internal stores; the wire pattern is unchanged.

### 4.4 D7, opening paragraph (line 211)

Old:

> **Approved decision (2026-12-23).** Keep the four PRD tables (section 10.1), add the columns v1.1.0 needs, and add two support tables. Every time-relative field is computed against `dataset_metadata.as_of_date`, never wall-clock time, so results are reproducible.

New:

> **Approved decision (2026-12-23).** Keep the four PRD tables (section 10.1), add the columns v1.1.0 needs, and add two support tables. For the internal stores, every time-relative field is computed against `dataset_metadata.as_of_date`, never wall-clock time, so results are reproducible. For an external source (amended 2026-12-27, EDS-3), the anchor is the as-of policy of its validated mapping version: the request time, taken once when the run starts (default), or a mapped as-of field. The mapping records the time zone, the as-of policy, the timestamp fields the anchor applies to and the supported history boundaries (earliest, latest, maximum range). Every answer states the anchor used; the derived fields of section 9.1 are computed only from mapped inputs; a request outside the history boundaries is reported as unavailable, and historical data is never estimated or invented.

Takes effect: P9-11 (mapping schema and validator).

Security consequences: none directly; it removes a way for answers to look reproducible when they are not.

Compatibility consequences: none for the internal stores. External answers with the `request_time` policy are reproducible only within one run; the as-of instant in the answer says so.

### 4.5 D4, note after the resource table (from EDS-10)

Old: no text (note added; the resource table is unchanged).

New:

> For a request bound to an external source, `datamind://schema/postgresql` and `datamind://schema/mongodb` describe the mapped concepts and capabilities of that source (never physical names or credentials), and `datamind://models/churn/metadata` returns `{"status":"not_trained"}`. URIs are unchanged.

Takes effect: P9-22. Security: physical names stay out of LLM context. Compatibility: URIs and MIME types unchanged.

### 4.6 D9: Host database row (line 317), rules 1 and 2 (lines 327-329), new rule 6 (after line 332)

Host database row, contents column. Old:

> `users`, `refresh_tokens`, `query_sessions`, `mcp_tool_audit_logs`, the planned trace table (D10), and (approved 2026-12-26) `llm_provider_configs`, `llm_provider_state`, `admin_audit_events`

New: the old text followed by "and (approved 2026-12-27) `data_sources`, `data_source_connection_versions`, `data_source_discoveries`, `data_source_mapping_versions`, `data_source_grants`; `admin_audit_events` also records data-source and user-administration events and is append-only (database triggers); `query_sessions` records the data source of each session".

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

New rule 6:

> 6. External sources (amended 2026-12-27) are reached only by Python, through `server/app/datasources/`, after schema discovery, mapping validation and capability probes have passed for the active mapping version. Egress (EDS-9): public addresses; private addresses only inside the operator-managed `DATA_SOURCE_ALLOWED_CIDRS`; loopback only under `DATA_SOURCE_ALLOW_LOOPBACK_FOR_TESTS=true` with `APP_ENV` `test` or `development` (refused at production start-up, never settable through an API or by an ADMIN); cloud metadata, link-local, unspecified, multicast and broadcast addresses always refused. Every DNS result and the connected peer address are validated, TLS certificate and hostname verification is kept for every remote host, and a connection fails closed when address validation cannot be guaranteed (MongoDB: `docs/architecture/EXTERNAL_DATA_SOURCES_DECISIONS.md` section 3.1). Queries are built by the semantic query layer from the validated mapping; no component executes SQL or MongoDB queries written by an LLM, and the LLM cannot choose a source, credential or URL.

Takes effect: rule 1 relay and the Host row at P9-03/P9-04/P9-05 (Stage 2); rule 2 at P9-15; rule 6 at P9-04 (egress) and P9-18/P9-19 (query compilers).

Security consequences:
- The Host now carries external credentials in memory for one request. Mitigations: ADMIN-only endpoint, HTTPS, no logging (Pino redaction of `password`), no persistence of plaintext, `writeOnly` in the contract, and the Host cannot decrypt what it stores.
- A Host database leak exposes only ciphertext; decryption needs `DATA_SOURCE_MASTER_KEYS` on the Python host. The AAD (`datamind-source:v1|sourceId|connectionVersion|engine`) stops a ciphertext being moved to another source or version.
- A Python host compromise exposes the master key and every loaded credential. External logins are read-only, so the blast radius is read access to the mapped relations.

Compatibility consequences: internal store rules unchanged. Rule 1's first sentence is narrowed from "business-database credentials" to the internal stores; the old sentence would forbid the relay.

### 4.7 D8, note at the start of section 10 (from EDS-4)

Old: no text (note added; D8 is unchanged).

New:

> This decision describes the internal synthetic dataset only. External sources (D9 rule 6, EDS-4) hold an organisation's own data: answers computed from them are labelled "External source" with the source display name and keep their provenance (source identifier, display name, mapping version, as-of instant) in Host-composed answer metadata and the query session record, never in a tool result sent to the LLM. External records are never called synthetic, DataMind data or internal records.

Takes effect: P9-23 (answer labels). Security: none. Compatibility: the internal "Synthetic dataset" label is unchanged.

### 4.8 D10, first list (line 352)

Old:

> - The Host never queries business databases. MCP v1.1.0 and the LLM's tool list do not change.

New:

> - The Host never queries business databases, internal or external. The MCP contract version and the LLM's tool list are those recorded in D2 (1.3.0 adds `describe_data_source` and `analyze_metric`). In the first release (EDS-11), the dashboard endpoints of section 12.2 read the internal stores only; external sources are managed on the ADMIN Data Sources screen through REST 1.2.0 `admin.dataSources.*` (served by Python `/internal/v1/sources/*`) and queried in the AI Workspace through MCP. The Data Sources screen may show a masked preview of at most ten records, never stored, with no complete customer email, credential or sensitive field.

Takes effect: REST 1.2.0 and MCP 1.3.0 contract commits.

Security consequences: no new Host database path to business data; the preview limit and masking bound what an ADMIN screen can reveal.

Compatibility consequences: the D10 dashboard endpoints and their contracts are unchanged.

### 4.9 D2 approval record

Row added now: "This document: amendments to D1, D3, D4, D5, D7, D8, D9, D10 (External Data Sources Extension) | 1.3 | 2026-12-27 | n/a | Approved; each amendment takes effect at the point it states. MCP 1.3.0 and REST 1.2.0 reviewed as drafts (`docs/contracts/drafts/`), not in force".

Rows added at the contract commits (not now): MCP 1.3.0 and REST 1.2.0, each with its approval and freeze dates; MCP 1.2.0 and REST 1.1.0 then marked superseded.

## 5. Migration review (EDS-7, DS-4; not created, not applied)

One additive Prisma migration, `<timestamp>_eds_external_data_sources`, created in task P9-03. Prisma generates the tables, keys and indexes it can model (`prisma migrate diff` from the previous schema, no database); the CHECKs, partial unique indexes, deferrable foreign keys, triggers and functions are hand-written in the same `migration.sql`, as in `20261227100000_p6_llm_provider_configs`. Applied with `prisma migrate deploy` (never `migrate dev` or reset) to `datamind_host_test` first, then to `datamind_host` after a `pg_dump` backup outside the repository, with row counts and a schema fingerprint before and after.

### 5.1 Tables

```sql
CREATE TABLE "data_sources" (
  "id"                         UUID PRIMARY KEY,
  "name"                       VARCHAR(80)  NOT NULL,
  "engine"                     VARCHAR(16)  NOT NULL,
  "status"                     VARCHAR(16)  NOT NULL DEFAULT 'draft',
  "current_connection_version" INTEGER,
  "current_mapping_version"    INTEGER,
  "created_by"                 UUID,
  "created_at"                 TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at"                 TIMESTAMPTZ(6) NOT NULL,
  "disabled_at"                TIMESTAMPTZ(6),
  "deleted_at"                 TIMESTAMPTZ(6)
);
CREATE UNIQUE INDEX "data_sources_name_key" ON "data_sources" ("name");

CREATE TABLE "data_source_connection_versions" (
  "source_id"     UUID    NOT NULL,
  "version"       INTEGER NOT NULL,
  "settings"      JSONB   NOT NULL,   -- structured non-secret fields only; no URL
  "sealed_secret" BYTEA,              -- NULL after purge
  "secret_nonce"  BYTEA,
  "secret_tag"    BYTEA,
  "key_version"   VARCHAR(32),
  "inspection"    JSONB,
  "inspected_at"  TIMESTAMPTZ(6),
  "created_by"    UUID,
  "created_at"    TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "data_source_connection_versions_pkey" PRIMARY KEY ("source_id", "version")
);

CREATE TABLE "data_source_discoveries" (
  "id"                 UUID PRIMARY KEY,
  "source_id"          UUID    NOT NULL,
  "connection_version" INTEGER NOT NULL,
  "snapshot"           JSONB   NOT NULL,   -- metadata only, capped; never row values
  "partial"            BOOLEAN NOT NULL DEFAULT false,
  "created_by"         UUID,
  "created_at"         TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "data_source_discoveries_source" ON "data_source_discoveries" ("source_id", "created_at" DESC);

CREATE TABLE "data_source_mapping_versions" (
  "source_id"          UUID    NOT NULL,
  "version"            INTEGER NOT NULL,
  "connection_version" INTEGER NOT NULL,
  "discovery_id"       UUID    NOT NULL,
  "mapping"            JSONB   NOT NULL,
  "validation"         JSONB,
  "capabilities"       VARCHAR(48)[] NOT NULL DEFAULT '{}',
  "legacy_profile"     BOOLEAN NOT NULL DEFAULT false,
  "validated_at"       TIMESTAMPTZ(6),
  "tested_at"          TIMESTAMPTZ(6),
  "created_by"         UUID,
  "created_at"         TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "data_source_mapping_versions_pkey" PRIMARY KEY ("source_id", "version")
);

CREATE TABLE "data_source_grants" (
  "id"         UUID PRIMARY KEY,
  "source_id"  UUID NOT NULL,
  "role"       VARCHAR(16),
  "user_id"    UUID,
  "created_by" UUID,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

ALTER TABLE "query_sessions"
  ADD COLUMN "data_source_id"     UUID,
  ADD COLUMN "connection_version" INTEGER,
  ADD COLUMN "mapping_version"    INTEGER;
CREATE INDEX "query_sessions_data_source" ON "query_sessions" ("data_source_id", "created_at" DESC) WHERE "data_source_id" IS NOT NULL;

-- Foreign keys
ALTER TABLE "data_sources" ADD CONSTRAINT "data_sources_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL;
ALTER TABLE "data_source_connection_versions"
  ADD CONSTRAINT "dscv_source_fkey"     FOREIGN KEY ("source_id")  REFERENCES "data_sources"("id") ON DELETE RESTRICT,
  ADD CONSTRAINT "dscv_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL;
ALTER TABLE "data_source_discoveries"
  ADD CONSTRAINT "dsd_connection_fkey" FOREIGN KEY ("source_id", "connection_version") REFERENCES "data_source_connection_versions"("source_id", "version") ON DELETE RESTRICT,
  ADD CONSTRAINT "dsd_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL;
ALTER TABLE "data_source_mapping_versions"
  ADD CONSTRAINT "dsmv_source_fkey"     FOREIGN KEY ("source_id") REFERENCES "data_sources"("id") ON DELETE RESTRICT,
  ADD CONSTRAINT "dsmv_connection_fkey" FOREIGN KEY ("source_id", "connection_version") REFERENCES "data_source_connection_versions"("source_id", "version") ON DELETE RESTRICT,
  ADD CONSTRAINT "dsmv_discovery_fkey"  FOREIGN KEY ("discovery_id") REFERENCES "data_source_discoveries"("id") ON DELETE RESTRICT,
  ADD CONSTRAINT "dsmv_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL;
ALTER TABLE "data_sources"
  ADD CONSTRAINT "data_sources_current_connection_fkey" FOREIGN KEY ("id", "current_connection_version")
      REFERENCES "data_source_connection_versions"("source_id", "version") DEFERRABLE INITIALLY DEFERRED,
  ADD CONSTRAINT "data_sources_current_mapping_fkey" FOREIGN KEY ("id", "current_mapping_version")
      REFERENCES "data_source_mapping_versions"("source_id", "version") DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE "data_source_grants"
  ADD CONSTRAINT "dsg_source_fkey"     FOREIGN KEY ("source_id")  REFERENCES "data_sources"("id") ON DELETE CASCADE,
  ADD CONSTRAINT "dsg_user_fkey"       FOREIGN KEY ("user_id")    REFERENCES "users"("id") ON DELETE CASCADE,
  ADD CONSTRAINT "dsg_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL;
ALTER TABLE "query_sessions"
  ADD CONSTRAINT "query_sessions_connection_fkey" FOREIGN KEY ("data_source_id", "connection_version")
      REFERENCES "data_source_connection_versions"("source_id", "version") ON DELETE RESTRICT,
  ADD CONSTRAINT "query_sessions_mapping_fkey" FOREIGN KEY ("data_source_id", "mapping_version")
      REFERENCES "data_source_mapping_versions"("source_id", "version") ON DELETE RESTRICT;

-- Checks (hand-written)
ALTER TABLE "data_sources"
  ADD CONSTRAINT "data_sources_engine_ck" CHECK ("engine" IN ('postgresql', 'supabase', 'mongodb')),
  ADD CONSTRAINT "data_sources_status_ck" CHECK ("status" IN ('draft', 'active', 'disabled', 'deleted')),
  ADD CONSTRAINT "data_sources_name_ck"   CHECK (char_length("name") BETWEEN 1 AND 80),
  ADD CONSTRAINT "data_sources_active_ck" CHECK ("status" <> 'active' OR ("current_connection_version" IS NOT NULL AND "current_mapping_version" IS NOT NULL)),
  ADD CONSTRAINT "data_sources_deleted_ck" CHECK (("status" = 'deleted') = ("deleted_at" IS NOT NULL));
ALTER TABLE "data_source_connection_versions"
  ADD CONSTRAINT "dscv_version_ck" CHECK ("version" >= 1),
  -- All four secret parts present (with exact nonce and tag sizes) or all four purged.
  -- IS NOT NULL is tested explicitly: octet_length(NULL) = 12 is NULL, which a CHECK accepts.
  ADD CONSTRAINT "dscv_secret_parts_ck" CHECK (
        ("sealed_secret" IS NULL AND "secret_nonce" IS NULL AND "secret_tag" IS NULL AND "key_version" IS NULL)
     OR ("sealed_secret" IS NOT NULL AND "secret_nonce" IS NOT NULL AND "secret_tag" IS NOT NULL AND "key_version" IS NOT NULL
         AND octet_length("secret_nonce") = 12 AND octet_length("secret_tag") = 16 AND octet_length("sealed_secret") BETWEEN 1 AND 2048));
ALTER TABLE "data_source_mapping_versions"
  ADD CONSTRAINT "dsmv_version_ck" CHECK ("version" >= 1);
ALTER TABLE "data_source_grants"
  ADD CONSTRAINT "dsg_role_ck"   CHECK ("role" IS NULL OR "role" IN ('ADMIN', 'DATA_ANALYST', 'VIEWER')),
  ADD CONSTRAINT "dsg_target_ck" CHECK (("role" IS NULL) <> ("user_id" IS NULL));
CREATE UNIQUE INDEX "data_source_grants_role" ON "data_source_grants" ("source_id", "role")    WHERE "role" IS NOT NULL;
CREATE UNIQUE INDEX "data_source_grants_user" ON "data_source_grants" ("source_id", "user_id") WHERE "user_id" IS NOT NULL;
ALTER TABLE "query_sessions"
  ADD CONSTRAINT "query_sessions_source_ck" CHECK (
        ("data_source_id" IS NULL) = ("connection_version" IS NULL)
    AND ("data_source_id" IS NULL) = ("mapping_version" IS NULL));
ALTER TABLE "admin_audit_events"
  ADD CONSTRAINT "admin_audit_events_target_type_ck" CHECK ("target_type" IN ('llm_provider', 'data_source', 'user'));
```

`ADD CONSTRAINT ... CHECK` on `admin_audit_events` validates the existing rows; the Host writes only `llm_provider` today (`ADMIN_AUDIT_TARGET_TYPES`), so it is expected to pass, and the migration fails without changing anything if it does not.

### 5.2 Append-only protection (database level)

The Host's single role `datamind_host` owns every table and runs both the runtime and the migrations, so GRANT and REVOKE cannot restrict it: an owner always has full privileges on its tables. Protection against updates and deletes is therefore enforced with triggers, which fire for the owner too. The role has no superuser attribute, so it cannot use `session_replication_role = replica` to skip them.

```sql
-- TRUNCATE skips row triggers, so each protected table also gets a statement trigger.
-- Allowed only in databases whose name ends in _test (the Host DB tests TRUNCATE between cases).
CREATE FUNCTION "datamind_refuse_truncate"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF right(current_database(), 5) = '_test' THEN
    RETURN NULL;
  END IF;
  RAISE EXCEPTION 'TRUNCATE of % is not allowed', TG_TABLE_NAME USING ERRCODE = 'restrict_violation';
END $$;

-- admin_audit_events: no UPDATE or DELETE, except the actor foreign key's ON DELETE SET NULL
-- (an UPDATE that only changes actor_id from a value to NULL).
CREATE FUNCTION "admin_audit_events_append_only"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE'
     AND OLD."actor_id" IS NOT NULL AND NEW."actor_id" IS NULL
     AND (to_jsonb(NEW) - 'actor_id') = (to_jsonb(OLD) - 'actor_id') THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'admin_audit_events is append-only (%)', TG_OP USING ERRCODE = 'restrict_violation';
END $$;

-- Connection versions: immutable except
--   inspection, inspected_at (re-test);
--   the four secret columns: purge (all four to NULL) or reseal (all four replaced, key rotation),
--     never restored after a purge (the CHECK keeps the four columns consistent);
--   created_by to NULL (ON DELETE SET NULL).
CREATE FUNCTION "data_source_connection_versions_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  free text[] := ARRAY['inspection', 'inspected_at', 'sealed_secret', 'secret_nonce', 'secret_tag', 'key_version', 'created_by'];
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'connection versions cannot be deleted' USING ERRCODE = 'restrict_violation';
  END IF;
  IF (to_jsonb(NEW) - free) <> (to_jsonb(OLD) - free)
     OR (NEW."created_by" IS DISTINCT FROM OLD."created_by" AND NEW."created_by" IS NOT NULL) THEN
    RAISE EXCEPTION 'connection version columns are immutable' USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD."sealed_secret" IS NULL AND NEW."sealed_secret" IS NOT NULL THEN
    RAISE EXCEPTION 'a purged secret cannot be restored' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END $$;

-- Mapping versions: immutable except the validation results, and those only while the version
-- is not the source's current mapping version; created_by to NULL.
CREATE FUNCTION "data_source_mapping_versions_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  results text[] := ARRAY['validation', 'capabilities', 'legacy_profile', 'validated_at', 'tested_at'];
  current_version integer;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'mapping versions cannot be deleted' USING ERRCODE = 'restrict_violation';
  END IF;
  IF (to_jsonb(NEW) - results - 'created_by') <> (to_jsonb(OLD) - results - 'created_by')
     OR (NEW."created_by" IS DISTINCT FROM OLD."created_by" AND NEW."created_by" IS NOT NULL) THEN
    RAISE EXCEPTION 'mapping version columns are immutable' USING ERRCODE = 'restrict_violation';
  END IF;
  IF (to_jsonb(NEW) - 'created_by') <> (to_jsonb(OLD) - 'created_by') THEN
    -- FOR SHARE waits for a concurrent activation of this source to commit.
    SELECT "current_mapping_version" INTO current_version FROM "data_sources" WHERE "id" = OLD."source_id" FOR SHARE;
    IF current_version IS NOT DISTINCT FROM OLD."version" THEN
      RAISE EXCEPTION 'the current mapping version cannot change' USING ERRCODE = 'restrict_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;

-- Discoveries: immutable except created_by to NULL.
CREATE FUNCTION "data_source_discoveries_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE'
     AND (to_jsonb(NEW) - 'created_by') = (to_jsonb(OLD) - 'created_by')
     AND NEW."created_by" IS NULL THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'discoveries are append-only (%)', TG_OP USING ERRCODE = 'restrict_violation';
END $$;

-- Sources: soft delete only; id, engine and created_at fixed; a deleted source is final.
CREATE FUNCTION "data_sources_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'data sources are soft-deleted only' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW."id" <> OLD."id" OR NEW."engine" <> OLD."engine" OR NEW."created_at" <> OLD."created_at"
     OR (NEW."created_by" IS DISTINCT FROM OLD."created_by" AND NEW."created_by" IS NOT NULL) THEN
    RAISE EXCEPTION 'data source identity columns are immutable' USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD."status" = 'deleted'
     AND (to_jsonb(NEW) - 'created_by') <> (to_jsonb(OLD) - 'created_by') THEN
    RAISE EXCEPTION 'a deleted data source cannot change' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END $$;

-- Session provenance: set at insert, never changed.
CREATE FUNCTION "query_sessions_source_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW."data_source_id", NEW."connection_version", NEW."mapping_version")
     IS DISTINCT FROM (OLD."data_source_id", OLD."connection_version", OLD."mapping_version") THEN
    RAISE EXCEPTION 'session data source is immutable' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "admin_audit_events_append_only" BEFORE UPDATE OR DELETE ON "admin_audit_events"
  FOR EACH ROW EXECUTE FUNCTION "admin_audit_events_append_only"();
CREATE TRIGGER "data_source_connection_versions_guard" BEFORE UPDATE OR DELETE ON "data_source_connection_versions"
  FOR EACH ROW EXECUTE FUNCTION "data_source_connection_versions_guard"();
CREATE TRIGGER "data_source_mapping_versions_guard" BEFORE UPDATE OR DELETE ON "data_source_mapping_versions"
  FOR EACH ROW EXECUTE FUNCTION "data_source_mapping_versions_guard"();
CREATE TRIGGER "data_source_discoveries_guard" BEFORE UPDATE OR DELETE ON "data_source_discoveries"
  FOR EACH ROW EXECUTE FUNCTION "data_source_discoveries_guard"();
CREATE TRIGGER "data_sources_guard" BEFORE UPDATE OR DELETE ON "data_sources"
  FOR EACH ROW EXECUTE FUNCTION "data_sources_guard"();
CREATE TRIGGER "query_sessions_source_guard" BEFORE UPDATE OF "data_source_id", "connection_version", "mapping_version" ON "query_sessions"
  FOR EACH ROW EXECUTE FUNCTION "query_sessions_source_guard"();

CREATE TRIGGER "admin_audit_events_no_truncate" BEFORE TRUNCATE ON "admin_audit_events"
  FOR EACH STATEMENT EXECUTE FUNCTION "datamind_refuse_truncate"();
CREATE TRIGGER "data_sources_no_truncate" BEFORE TRUNCATE ON "data_sources"
  FOR EACH STATEMENT EXECUTE FUNCTION "datamind_refuse_truncate"();
CREATE TRIGGER "data_source_connection_versions_no_truncate" BEFORE TRUNCATE ON "data_source_connection_versions"
  FOR EACH STATEMENT EXECUTE FUNCTION "datamind_refuse_truncate"();
CREATE TRIGGER "data_source_discoveries_no_truncate" BEFORE TRUNCATE ON "data_source_discoveries"
  FOR EACH STATEMENT EXECUTE FUNCTION "datamind_refuse_truncate"();
CREATE TRIGGER "data_source_mapping_versions_no_truncate" BEFORE TRUNCATE ON "data_source_mapping_versions"
  FOR EACH STATEMENT EXECUTE FUNCTION "datamind_refuse_truncate"();
```

Review notes:

- Row triggers fire for foreign-key referential actions, so the `ON DELETE SET NULL` exceptions are needed; the existing DB test that deletes a user and expects `actor_id: null` (`tests-db/llmProviders.db.test.ts`) keeps passing.
- `TRUNCATE ... CASCADE` fires the TRUNCATE triggers of every cascaded table. The DB tests run `TRUNCATE ... users CASCADE` and `TRUNCATE admin_audit_events, ...` on `datamind_host_test` (CI uses the same name), which the `_test` rule allows. On `datamind_host`, a `TRUNCATE users CASCADE` would now be refused, which is intended.
- Activation must update the mapping version's validation results before it sets `current_mapping_version` in the same transaction; after activation, re-probing a current version writes a new health record instead (Stage 4 design).
- Audit rows hold ids, the action, the target type and id, the outcome, a fixed code and the trace id. Never a credential, ciphertext, connection setting, mapping content, request body or row value. New actions: `data_source.created`, `.connection_version_created`, `.tested`, `.discovered`, `.previewed`, `.mapping_version_created`, `.mapping_validated`, `.mapping_tested`, `.activated`, `.disabled`, `.enabled`, `.removed`, `.grants_changed`, `.selection_refused`; and the user-administration events moved from logs (`user.created`, `.role_changed`, `.deactivated`, `.reactivated`).
- Residual risk: the owner role can run `ALTER TABLE ... DISABLE TRIGGER` or `DROP TRIGGER`. Mitigations:
  - Detection (P9-03): the Host readiness check reads `pg_trigger` for the protected tables and requires every guard trigger to exist with `tgenabled = 'O'`. Otherwise `system.status` reports the Host database as degraded and the data-source mutation endpoints fail closed with `SOURCE_STORAGE_UNAVAILABLE`.
  - Prevention (Phase 8): the role split of section 5.3, after which the runtime role cannot alter tables.
  - Optional, not approved: a hash chain over audit rows (each row stores the SHA-256 of the previous row and its own fields) to make silent edits by an owner detectable. Open for the Project Owner.

### 5.3 Role permissions

| Role | Database | Permissions | Change |
|---|---|---|---|
| `datamind_host` (Host runtime and Prisma migrations today; owner of every table; no superuser, createrole or createdb) | `datamind_host` | Owner. GRANTs do not limit it, so the triggers of section 5.2 provide the append-only rules; trigger presence is checked at readiness | None in this workstream |
| Proposed for Phase 8: `datamind_host_owner` (owns tables, runs migrations) and `datamind_host_app` (runtime, not owner) | `datamind_host` | `datamind_host_app`: SELECT, INSERT, UPDATE on `data_sources`; SELECT, INSERT, DELETE on `data_source_grants`; SELECT, INSERT on `data_source_discoveries` and `admin_audit_events`; SELECT, INSERT and column UPDATE (`inspection`, `inspected_at`, the four secret columns) on `data_source_connection_versions`; SELECT, INSERT and column UPDATE (validation columns) on `data_source_mapping_versions`; no TRUNCATE, no DDL. Referential actions run as the table owner, so `ON DELETE SET NULL` needs no UPDATE grant on the audit table | Phase 8 task, not in this workstream |
| Python runtime (`datamind_analytics_ro`, `activity_reader`) | internal stores | Unchanged; Python has no access to `datamind_host` and holds `DATA_SOURCE_MASTER_KEYS` | None |
| External PostgreSQL / Supabase login (created by the source owner) | source | `LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS`; `CONNECT` on the database; `USAGE` on the mapped schemas; `SELECT` on the mapped relations only; `ALTER ROLE ... SET default_transaction_read_only = on`; no membership in roles with write privileges. Supabase: a dedicated role, never `postgres`, `service_role` or `authenticated` | Verified by inspection (built in `236ad96`) |
| External MongoDB login | source | The built-in `read` role on the source database, or a custom role with `find`, `listCollections`, `listIndexes`, `collStats`, `dbStats` only | Verified by inspection (built) |

Key custody: the Host stores only ciphertext, nonce, tag and key version. `DATA_SOURCE_MASTER_KEYS` (`v<n>:<base64 32 bytes>` list, newest first) exists only in Python's environment; it is never sent to the Host, written to a database, logged or committed.

### 5.4 Prisma modelling and verification

- Modelled in `schema.prisma`: the five tables, composite primary keys, plain indexes, the unique name, the non-deferrable foreign keys, and the three `query_sessions` columns with their relations.
- Not modelled by Prisma, hand-written in `migration.sql`: every CHECK, the two partial unique grant indexes, the partial `query_sessions` index, the two `DEFERRABLE INITIALLY DEFERRED` foreign keys, the seven functions and the eleven triggers.
- Verification in P9-03: `prisma migrate diff --from-migrations prisma/migrations --to-schema-datamodel prisma/schema.prisma --shadow-database-url <test shadow>` must show no difference for the modelled parts. The hand-written objects are checked by DB tests on `datamind_host_test`: each refused UPDATE, DELETE and TRUNCATE outside `_test` (run in a separately named scratch database), each allowed exception, the purge and reseal paths, the current-mapping rule under concurrent activation, and the readiness check of trigger state.

### 5.5 Rollback

Preferred: run the reviewed down script below with `prisma db execute` on the target database, after stopping any Host build that writes the new tables (Host code is rolled back first). Fallback: restore the `pg_dump` taken just before `migrate deploy`, which also discards every Host row written since (users, sessions, tokens, audit).

```sql
BEGIN;
DROP TRIGGER "query_sessions_source_guard" ON "query_sessions";
ALTER TABLE "query_sessions"
  DROP CONSTRAINT "query_sessions_connection_fkey",
  DROP CONSTRAINT "query_sessions_mapping_fkey",
  DROP CONSTRAINT "query_sessions_source_ck";
DROP INDEX "query_sessions_data_source";
ALTER TABLE "query_sessions" DROP COLUMN "data_source_id", DROP COLUMN "connection_version", DROP COLUMN "mapping_version";

DROP TRIGGER "admin_audit_events_append_only" ON "admin_audit_events";
DROP TRIGGER "admin_audit_events_no_truncate" ON "admin_audit_events";
ALTER TABLE "admin_audit_events" DROP CONSTRAINT "admin_audit_events_target_type_ck";

-- One statement resolves the foreign keys among the five tables; their triggers go with them.
DROP TABLE "data_source_grants", "data_source_mapping_versions", "data_source_discoveries",
           "data_source_connection_versions", "data_sources";

DROP FUNCTION "admin_audit_events_append_only"(), "data_source_connection_versions_guard"(),
              "data_source_mapping_versions_guard"(), "data_source_discoveries_guard"(),
              "data_sources_guard"(), "query_sessions_source_guard"(), "datamind_refuse_truncate"();

DELETE FROM "_prisma_migrations" WHERE "migration_name" = '<timestamp>_eds_external_data_sources';
COMMIT;
```

Then the migration directory is removed from the branch (revert commit), so `migrate deploy` does not re-apply it.

Rollback implications:

- Every sealed credential is destroyed. Sources must be re-registered and their credentials re-entered after a re-apply; `DATA_SOURCE_MASTER_KEYS` is unaffected.
- Discoveries, mapping versions and grants are lost; mappings must be rebuilt.
- Session provenance columns are dropped. Sessions answered from an external source would then look like internal sessions, which EDS-4 forbids. Before the down script runs, the owner decides between exporting those rows (`query_sessions` with `data_source_id` set, plus their trace events) outside the repository and deleting them, or keeping the extension in place. The down script is not run until that decision is recorded.
- `admin_audit_events` keeps all rows, including `data_source` and `user` events; the pre-extension Host only writes `llm_provider` rows and never reads target types, so the old code accepts them. The table loses its append-only triggers and returns to its current, unprotected state.
- The `DELETE FROM "_prisma_migrations"` statement is a manual history edit; it needs the Project Owner's approval at rollback time.

## 6. Contract freeze review (drafts; not in force)

Previous versions archived byte-for-byte in `docs/contracts/archive/`:

| File | Source | SHA-256 |
|---|---|---|
| `mcp-tool-contract-1.1.0.json` | git `6c62f95` | `fc83ba8ea2a807ea0fe93a1e25435330bbe536ff61904377530f811d169a9a0f` |
| `mcp-tool-contract-1.2.0.json` | working tree (in force) | `bd5881b590aab2f1252e4e6c9f5ae84303e13e74a0ebcfaa1a381eb78e7f88d7` |
| `rest-api-contract-1.0.0.json` | git history | `2cba4d051d9bd435132773dd836bc3ce213f5737efa5a0c0a3d26cf4e6a68bab` |
| `rest-api-contract-1.1.0.json` | working tree (in force) | `ff38ac3be4f835ad23d447c90e318c552b68d01f2e4b205d0492f61fea15770a` |
| `contracts-README-1.1.0.md` | git history | `a74d75a0fbd051c8465d1ccbeefc64f13890a6dfa662ccaf6bffc43a88f12b17` |
| `contracts-README-1.2.0.md` | working tree (in force) | `1412055fe91b13c7ed51d7ac868fa5be6fa91a076a8edb46c10f56434c139d18` |

Draft deltas: `mcp-tool-contract-1.3.0.delta.schema.json` `4c409a6c99b18856b7f10b3667282d408a225b3a1e2305e68af68b1b8c0ef666`, `rest-api-contract-1.2.0.delta.schema.json` `cdf8bc003be356db4ac3864f4ba9c56026a6cfe94d9d926d61884d3149803f04`.

### 6.1 MCP 1.3.0 (`docs/contracts/drafts/mcp-tool-contract-1.3.0.delta.schema.json`, summary `.draft.md`)

- `dms` claim: strict `{id, cv, mv}`; malformed is 401; per HTTP request only; never on connection-level requests or the shared session.
- New tools `describe_data_source` (arguments `{}`) and `analyze_metric` (`metric`, `group_by`, `period`, `date_range`, `filters`, `limit`), strict JSON Schemas, read-only, aggregates only, descriptions as sent to the LLM in the draft. No argument can carry a source, credential, URL, SQL or query (checked by the generator).
- `available: false` with `unavailable_reason` (`capability_unavailable`, `unsupported_grouping`, `unsupported_filter`, `outside_history`) is a result, not an error. MCP error codes unchanged (`INVALID_TOOL_ARGUMENTS`, `FORBIDDEN_ROLE`, `UNKNOWN_TOOL`, `TOOL_FAILED`); `SOURCE_NOT_LOADED` appears as a `TOOL_FAILED` message.
- Optional `meta.dataSource` (EDS-4), composed by the Host after the run.
- The four existing tools are unchanged: their schemas are copied from 1.2.0 and the implementation commit adds a byte-comparison test.
- Generator checks: 9 valid and 10 invalid examples, strictness of every object, forbidden argument and result field names. All passed.

### 6.2 REST 1.2.0 (`docs/contracts/drafts/rest-api-contract-1.2.0.delta.schema.json`, summary `.draft.md`)

- 17 new Host endpoints (16 `admin.dataSources.*`, `analytics.dataSources`), 6 internal Python endpoints, 30 new `$defs`, 4 replaced (`ComponentState`, `DatasetState`, `SessionDetailData`, `SessionSummary`), 9 inherited verbatim, 7 new error codes (`FORBIDDEN_SOURCE`, `SOURCE_DISABLED`, `SOURCE_ACTIVE`, `SOURCE_UNAVAILABLE`, `SOURCE_CHECK_FAILED`, `MAPPING_INVALID`, `SOURCE_STORAGE_UNAVAILABLE`).
- `analytics.query` gains optional `dataSourceId`; `analytics.capabilities` is unchanged; D10 dashboards unchanged.
- Stage 0 changes to the delta (EDS-9): `tlsMode: disable` and MongoDB `tls: false` validate only with loopback hosts; `require` is refused; `EgressPolicy` gains `mongodbHostnames`; Python's `internal.sources.health` returns the effective `EgressPolicy`.
- Generator checks: 31 examples and 14 negative cases (URL or password in settings, `+srv`, TLS off on a remote host, `require`, mixed loopback and remote seeds without TLS, incomplete `EgressPolicy`, missing time zone, mapped-field policy without a field, unknown concept field, 11 preview rows, password in a response), strictness, and no `password`, `secret`, `url`, `uri`, `dsn`, `connectionString` or `apiKey` in any response. All passed.

### 6.3 Per-session routing (both contracts)

1. The selection travels only as `analytics.query.dataSourceId`; absent means internal.
2. Before any LLM or tool call, the Host checks the source is active, the caller is granted (or ADMIN) and the current versions are loaded in Python; otherwise a fixed error.
3. The Host snapshots `(id, cv, mv)` at run start, records it on the query session (immutable, section 5.2) and sends it as `dms` on every Host-to-Python request of the run. A later activation affects only new runs.
4. Python binds the source per HTTP request (`ContextVar`) and resolves services per `(id, cv, mv)`; no process-global source, shared lease or cross-source cache.
5. The LLM never sees source ids, credentials, hosts or physical names, and no tool argument or request field it controls carries routing data.

## 7. Architecture changes since `c01d22a`

1. Egress (section 3.1): validation of every DNS result and the connected peer address, `hostaddr` pinning, `verify-full` for remote PostgreSQL, MongoDB fail-closed rule with operator egress attestation or a single IP-literal host, no `+srv`, operator-managed CIDR allowlist, test-only loopback flag.
2. MCP 1.3.0 combines the `dms` rule, the two semantic tools and the optional `meta.dataSource` in one version.
3. The semantic tools also serve the internal source through a built-in internal mapping, so revenue by period, activity trends and segment comparisons become available for the internal dataset too.
4. User-administration audit events move to `admin_audit_events` (closes the open admin-audit decision).
5. Database-level append-only protection for audit and version tables, and immutable session provenance (section 5.2).

## 8. Staged implementation sequence (External Data Sources Extension)

Task ids `P9-01` to `P9-26` in `TASK_BREAKDOWN.md` (26 tasks, 90 points). Every stage ends with a report and a stop for Project Owner approval. Phases 7 and 8 stay Not Started; nothing here completes or replaces them.

| Stage | Tasks | Points | Needs |
|---|---|---|---|
| 0 Decisions and contract review | EDS-3, EDS-4, EDS-9, EDS-11 decided; amendments applied to `CONTRACT_DECISIONS.md`; contract drafts and migration reviewed (this document) | 0 | Done; awaiting approval to start Stage 1 |
| 1 Internal status and metadata | P9-01 (3), P9-02 metadata (1) | 4 | REST 1.2.0 status-field commit |
| 2 Registry and credentials | P9-03 migration (3), P9-04 sealing and egress (3), P9-05 registry API and audit (5), P9-06 UI (3) | 14 | Section 5 approved for creation |
| 3 Discovery | P9-07 PostgreSQL and Supabase (3), P9-08 MongoDB (3), P9-09 preview (1), P9-10 UI (3) | 10 | |
| 4 Mapping and validation | P9-11 schema and validator (5), P9-12 checks and probes (3), P9-13 wizard (5) | 13 | |
| 5 Session routing | P9-14 `dms` (3), P9-15 Python per-binding services (5), P9-16 Host grants and binding (3), P9-17 selector (3) | 14 | MCP 1.3.0 commit |
| 6 Adapters | P9-18 PostgreSQL compiler (5), P9-19 MongoDB compiler (5), P9-20 Supabase presets (3) | 13 | |
| 7 Semantic analysis and AI | P9-21 Legacy_Profile backends (5), P9-22 semantic tools (5), P9-23 prompt and answer labels (3) | 13 | |
| 8 Security and integration | P9-24 isolation suite (5), P9-25 threat-model tests (3), P9-26 records (1) | 9 | |

## 9. Implementation record (2026-12-28, local, W-08)

Stages 1 to 8 are implemented on `feat/phase6-ui` (commits listed in `.kiro/specs/external-data-sources/tasks.md`). Contracts in force: MCP 1.3.0 (`mcp-tool-contract.json`, SHA-256 `cd9e0fcc7ff4f90dd20868aaf9599f954f58410253c3a1e567371dab8e74df91`; the four 1.2.0 tools byte-identical, tested) and REST 1.2.0 (`rest-api-contract.json`).

Differences from the reviewed design, all recorded here rather than silently changed:

1. **Connections per call, not pools.** Python keeps the unsealed credential and the mapping per `(id, cv, mv)` in memory (`app/services/loaded_sources.py`, idle eviction, at most `DATA_SOURCE_MAX_LOADED`) and opens one egress-checked connection per tool call. Every read is fresh and re-runs the DNS and peer checks; nothing is shared between sessions. Cost: one connection set-up per tool call. Retained after the reliability gate (2026-12-28, `48f15dd`): open connections per source login are bounded by `poolMaxSize` (`capacity` after the connect plus query timeout); concurrency, timeouts, cleanup, exhaustion, recovery, rotation and disable during queries are tested on the external test stores; measured latencies are in `docs/guides/external-source-troubleshooting.md`. No long-lived pool was added.
2. **Legacy_Profile backends (P9-21, built 2026-12-28, `54ce28f`).** `get_customer_metrics` and `search_activity_logs` serve a bound source only when its mapping names every input of their unchanged 1.2.0 results and a bounded sample of its data converts without a single error (`app/semantic/legacy.py`). The check runs at validation (`legacyProfile` and one warning per reason) and again on every load; the Host offers the tools only when the stored flag and the load result are both true, and Python lists and accepts them only for a loaded binding whose fresh check passed. Business rules come from the internal code (`status_rules`, minimisation, the repositories' validators and `summarise`); the reference day is the earlier of today and `history.latest`; `churn_risk` is a mapped band or Rule_V1, never a model score; event `metadata` is `{}`. A row that fails at query time fails the call; nothing falls back to the internal stores. `predict_churn` is never offered for an external source. External results equal the internal services on the same data (integration test on both external stores).
3. **The semantic tools also serve the internal dataset** through a built-in mapping (PostgreSQL customers, subscriptions and transactions; MongoDB activity events), as of the dataset date, history starting 24 months before the as-of month. Joins across the two internal stores are refused (`capability_unavailable`), never approximated.
4. **REST `$defs.McpTool`** lists the two 1.3.0 tools, because `analytics.capabilities.allowedTools` and `analytics.query.tools` carry them.
5. **AI-processing permission (section 6 of the master prompt):** per source, default off. Without it a hosted provider is replaced by the local-rule engine for that run (`AnalyticsAgentOrchestrator`), which answers with `analyze_metric`/`describe_data_source`; `meta.llmProvider` reports `local-rule`.
6. **Readiness** reports the 11 guard triggers as `dataSourceGuards` (non-critical, degraded); data-source writes and external runs fail closed with `SOURCE_STORAGE_UNAVAILABLE` while one is missing.
7. **Supabase** presets follow the Supabase connection guide (direct, shared pooler session and transaction mode, dedicated pooler) and are enforced in Python and the Host; they are unit-tested only because no Supabase project was supplied.
8. **Audit hash chain: deferred.** The append-only triggers stop changes through the application's database login; they are not a tamper-proof record against the database owner.

Verification evidence (local): Python unit 1518 passed, 18 skipped; Python integration 332 passed, 1 skipped (final-gate opt-in), on the internal `_test` stores and two separate external test databases (`datamind_ext_crm_test` PostgreSQL, `datamind_ext_shop_test` MongoDB) with dedicated owner/writer and read-only logins; Host 1207 tests (1204 passed, 1 skipped, 2 wall-clock timing tests that pass when run serially); Host DB tests 32 passed; client 518 tests, build, Playwright 17 passed (11 opt-in live suites skipped); `contract:verify` against the live Python server 40 passed, 0 failed.

Final completion evidence (2026-12-28, local; commits `54ce28f` P9-21, `672e628` timing tests, `48f15dd` connection bound and lifecycle tests, `2740f37` browser acceptance): Python unit 1566 passed, 18 skipped; Python integration 355 passed, 1 skipped (the Phase 3 final-gate opt-in); Host 1211 passed, 1 skipped (POSIX-signal test on Windows) in five consecutive parallel full runs with 0 failures; Host DB tests 32 passed; client 519 tests, lint, typecheck, build; Playwright offline 17 passed; live browser (real Host, Python and external `_test` databases) 11 passed in the normal run plus the outage fault test, with the tool-timeout fault test not executable (see `PROGRESS_LOG.md`); `contract:verify` 40 passed, 0 failed; MCP contract SHA-256 unchanged. Security gate: 11 of 11 guard triggers enabled; 14 of 14 stored connection versions sealed; no clear-text test password in any Host data-source, audit or session row or in the checked logs; the master key only in Python's environment. Supabase remains not live-verified; the audit hash chain remains deferred.
