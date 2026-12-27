# External connector decisions (DS-1 to DS-7)

Status: design for Project Owner review, 2026-12-26, branch `feat/phase6-ui` (local, W-08). Nothing in this document is implemented beyond what `docs/architecture/DATA_SOURCE_MANAGEMENT.md` section 4 lists (the read-only data-source library in `server/app/datasources/`). No decision, contract, schema or migration has been changed. Every amendment below is a proposal.

Read with: `docs/architecture/DATA_SOURCE_MANAGEMENT.md` (current state, part A), `docs/phase6/PRODUCT_REALITY_AUDIT.md`, `CONTRACT_DECISIONS.md` (D1-D10), `docs/contracts/README.md` §2 (token rules, frozen with v1.1.0), `docs/contracts/rest-api-contract.json` (1.0.0).

## 1. Recommendation in one paragraph

Python stays the only component that connects to business data. The Host is the system of record for source metadata, grants, versions and audit, and stores each source password only as ciphertext it cannot decrypt (sealed by Python with a key the Host never sees). Each Host-to-Python request carries an optional signed `dms` claim in the existing per-request service token that names the session's source; Python resolves its tool services and `/internal/v1` services per request from that claim, through the existing read-only pools of `server/app/datasources/`. The four MCP tools keep their v1.1.0 argument and result schemas. Only DataMind-compatible sources (section 3) are accepted. This needs amendments to D9 (DS-1), the token rules of D1/D2 (DS-2), a REST contract 1.1.0 (DS-3) and one additive Host migration (DS-4).

## 2. Baseline that constrains the design

| Fact | Source |
|---|---|
| The Host never receives business-database credentials; Python never receives Host database credentials; the LLM receives none | D9 rule 1 |
| The running Python server uses only `datamind_analytics_ro` and `activity_reader` | D9 rule 2 |
| Service token: HS256, `iss=datamind-host`, `aud=datamind-mcp`, required claims `sub`, `role`, `iat`, `exp`, `jti`, lifetime ≤ 60 s, one token per HTTP request | D1, `docs/contracts/README.md` §2 (frozen by D2) |
| Both verifiers ignore unknown claims today | `host/src/infrastructure/security/internal-token.service.ts`, `server/app/security/service_token.py` |
| `sub` is never a data filter | D5 |
| Host never queries business databases; dashboards read `/internal/v1/*` | D10 |
| One `DatabaseConnections` and one `ToolServices` per Python process; no per-request data context | `server/app/main.py`, `server/app/services/runtime.py` |
| REST contract 1.0.0 endpoint sets are pinned by tests | `server/tests/test_rest_contract.py` |
| `predict_churn` is advertised only when a verified model is loaded | D3 |

## 3. DataMind-compatible source versus arbitrary schema

**Supported: a DataMind-compatible source.**

- **PostgreSQL** with the six business relations of `server/migrations/postgresql/0001_business_schema.sql` in schema `public`: `customers`, `subscriptions`, `transactions`, `customer_metrics`, `churn_predictions`, `dataset_metadata`. Each relation may be a table, a view or a materialised view, but it must have every column of that migration with compatible types and the same value domains:
  - id patterns `CUST-`, `SUB-`, `TXN-`;
  - the contract enums for plan tier, industry, region, status, subscription type, transaction status and churn risk;
  - exactly one `dataset_metadata` row whose `as_of_date` anchors every time-relative field (D7) and whose `dataset_version` matches `^ds-[0-9a-f]{12}$`.
- **MongoDB** with collection `activity_events` holding the validator's required fields (`event_id`, `customer_id`, `event_type` in the nine v1.1.0 values, `timestamp` as BSON date, primitive `metadata`).
- A company with its own schema can become compatible by publishing these relations as views over its tables (a mapping owned and reviewed by the company's DBA). DataMind reads only those views.

**Not supported (documented limits):**

| Case | Why |
|---|---|
| Arbitrary table or collection names, other column names or types | The tools run fixed, reviewed SQL and aggregation pipelines; the LLM never writes SQL or queries |
| Free-form schema discovery and "ask anything about my database" | Needs a semantic layer and query generation; out of scope and against the read-only, fixed-query design |
| Sources without `dataset_metadata` or `customer_metrics` | Time-relative fields and churn bands cannot be computed |
| Other engines (MySQL, SQL Server, Snowflake, BigQuery) | No adapter |
| MongoDB `mongodb+srv` and DNS seed lists | Host names cannot be checked against the egress policy before connecting (DS-7) |
| Write access of any kind | Refused at inspection; sessions are read-only |

Inspection (`inspect_postgres`, `inspect_mongo`) already reports missing tables, columns and fields. The proposal adds value-domain checks (enum and id pattern samples, the single metadata row) before activation.

## 4. Decision matrix

| Id | Question | Options | Recommendation | Amends |
|---|---|---|---|---|
| DS-1 | May external business sources exist, and who may handle their credentials? | (a) keep D9 as is: no external sources; (b) Python connects to external sources; the Host transits the password once in memory; (c) as (b), but the browser encrypts the password to Python's public key so the Host only relays ciphertext | **(b)** with the controls in section 5.2. (c) protects only against a compromised Host, which can already mint service tokens and read every business record through Python, so it adds browser crypto for little gain | D9 (section 6.1) |
| DS-2 | How does Python know which source a request uses? | (a) optional signed claim `dms` in the service token; (b) unsigned header `X-DataMind-Source`; (c) a tool argument; (d) Python maps `sub` to a source | **(a)**. It is covered by the HMAC, expires in 60 s and is replay-protected; (b) is not signed; (c) changes tool schemas and lets the LLM choose; (d) violates D5 | D1/D2 token rules (section 6.2); MCP JSON unchanged |
| DS-3 | API surface for management and selection | (a) REST contract 1.1.0 with the section 7 endpoints; (b) no API, configuration files only | **(a)** | D10 / REST contract 1.1.0 |
| DS-4 | Where do source metadata, versions, grants and audit live? | (a) new tables in `datamind_host` (Host-owned, Prisma); (b) a new Python-owned database; (c) files | **(a)** one additive migration (section 5.1); also resolves the open admin-audit question with one generic `admin_audit_events` table | D9 table (Host contents); new migration |
| DS-5 | Where are secrets stored and how are they encrypted? | (a) ciphertext in `datamind_host`, key only in Python; (b) ciphertext in a Python-owned database; (c) an encrypted file on the Python host; (d) an external secret manager | **(a)** for this project (separation of duties: the Host database holds ciphertext, Python holds the key); **(d)** in Phase 8 (KMS) | New dependency `cryptography`; new variable `DATA_SOURCE_MASTER_KEYS` |
| DS-6 | Which sources may be activated, and what happens to `predict_churn`? | (a) DataMind-compatible only, `predict_churn` hidden for external sources; (b) as (a), with a per-source model trained on that source (Phase 5 pipeline) | **(a)** now; (b) later. Stored `churn_predictions` rows of the source are read only if their `model_version` equals a model loaded for that source, so external sources show Rule_V1 bands | D3 note (tool advertised per source) |
| DS-7 | Network egress for source hosts | (a) public addresses only; (b) public plus an ADMIN-configured CIDR allowlist for private ranges; loopback only in development; metadata and link-local always refused; (c) anything | **(b)**, enforced in Python on the resolved addresses and pinned with libpq `hostaddr`; plus a network egress firewall in Phase 8 | New variables `DATA_SOURCE_ALLOWED_CIDRS`, `DATA_SOURCE_ALLOW_LOOPBACK` |
| DS-8 | Server-side health timestamps | (a) add `checkedAt`, `lastUpAt` and `not_configured` to `/system/status`; (b) keep per-browser memory | **(a)**, in the same REST 1.1.0 | REST contract 1.1.0 |

## 5. Architecture

### 5.1 Source registry and ownership (Host, DS-4)

Proposed additive Prisma migration (documented here, **not created**):

| Table | Columns (main) | Rules |
|---|---|---|
| `data_sources` | `id` uuid PK, `name` (unique, 1-80), `engine` (`postgresql`/`mongodb`), `status` (`draft`, `active`, `disabled`, `deleted`), `current_version` int, `created_by` FK users, `created_at`, `updated_at`, `disabled_at`, `deleted_at` | No host, URL or secret columns. Soft delete only |
| `data_source_versions` | (`source_id`, `version`) PK, `config` jsonb (the structured, non-secret fields of `PostgresSourceConfig`/`MongoSourceConfig`), `sealed_secret` bytea, `key_id` text, `inspection` jsonb (reachable, read_only, conformant, violation codes, counts, dataset version, as-of date), `inspected_at`, `created_by`, `created_at` | Append-only: every edit or rotation is a new row. `sealed_secret` is ciphertext the Host cannot decrypt |
| `data_source_grants` | `source_id`, `role` (nullable), `user_id` (nullable), `created_by`, `created_at`; check: exactly one of role or user | Who may select a source. ADMIN always may |
| `admin_audit_events` | `id`, `actor_id`, `action`, `target_type` (`user`, `data_source`), `target_id`, `outcome` (`success`, `refused`, `failed`), `code`, `trace_id`, `created_at` | No config values, no secrets, no emails. Also records the existing P6-07 user-admin events |
| `query_sessions` | + `data_source_id` uuid nullable, + `data_source_version` int nullable | Null means the internal stores; records which source answered |

Ownership: a source belongs to the deployment, not to the ADMIN who created it; any ADMIN may manage it; every action is audited with its actor.

### 5.2 Secure credential transport (DS-1)

1. The browser sends the password once, in the JSON body of `POST /admin/data-sources` or `POST /admin/data-sources/:id/versions`, over the same-origin HTTPS connection. The form field lives only in component state for the submission and is cleared on success, error or unmount. Never in localStorage, sessionStorage, the query cache, the URL or a log.
2. The Host validates the request with a strict Zod schema whose password field is excluded from every log serializer (pino redaction path), from error details and from the audit event. The Host keeps it in memory only for the one internal call.
3. The Host calls `POST /internal/v1/sources/seal` with the structured config and the password (service token, ADMIN role). Python validates the config, runs the egress check, runs `inspect_*`, and returns the inspection plus the **sealed** secret (section 5.3). Python does not keep the password unless the version is activated.
4. The Host stores the sealed secret and the inspection in a new `data_source_versions` row and drops the password reference.
5. Response bodies never contain the password, the sealed secret, a host-plus-credential URL or a driver message.

### 5.3 Encrypted secret storage (DS-5)

- AES-256-GCM, a random 96-bit nonce per seal, additional authenticated data `"datamind-source:v1|" + source_id + "|" + version + "|" + engine`, so a ciphertext cannot be moved to another source or version.
- Keys: `DATA_SOURCE_MASTER_KEYS` in the git-ignored `server/.env` (format `key_id:base64key,...`, 32 random bytes each, newest first). The newest key seals; any listed key unseals. Key rotation: add a new key, re-seal through `POST /internal/v1/sources/reseal` (Host sends old ciphertexts, receives new ones), then remove the old key.
- Python uses the `cryptography` package (new pinned dependency) and never logs ciphertext, keys or plaintext. `SecretStr` wraps plaintext in memory; `SourcePools.remove` drops references.
- The Host database alone yields ciphertext only; the Python key alone yields nothing.

### 5.4 Source-specific connection pools and read-only permissions

- `SourcePools` (built) keys handles by `(source_id, version)`: PostgreSQL `ConnectionPool` (min 0, max 1-5) with `default_transaction_read_only=on` and a statement timeout; `MongoClient` with `maxPoolSize` 1-5, `minPoolSize` 0, socket and selection timeouts. At most 8 sources per process; idle handles close after 300 s.
- Activation requires an inspection of that version with `reachable`, `read_only` (no role attributes, no write, DDL, sequence or CREATE privileges, including inherited roles and PUBLIC; MongoDB actions only from the read allowlist) and `conformant`.
- Python re-runs the privilege check when it opens a pool for a version (cheap catalog queries), so a later GRANT on the server is caught at the next pool creation.

### 5.5 Source health and metadata inspection

- `POST /admin/data-sources/:id/test` re-runs inspection of the current version and stores the result.
- `GET /admin/data-sources` returns status, version, last inspection summary and a health state from a periodic Python check of active sources (every 60 s, one `SELECT 1` or `ping` per active pool, never more than one in flight per source), with server-side `checkedAt` and `lastUpAt`.
- `GET /admin/data-sources/:id/inspection` returns the permitted schemas and tables or collections (capped at 200), conformance gaps and the dataset version and as-of date. Never row data.

### 5.6 Per-session source selection and signed source context (DS-2)

1. `GET /api/v1/analytics/data-sources` lists the sources the caller may select (the internal stores plus active, granted sources).
2. The caller picks one for the workspace. `POST /analytics/query` gains an optional `dataSourceId`; dashboard calls gain an optional `source` query parameter. Absent means the internal stores, so every existing call keeps working.
3. Before every Host-to-Python request the Host:
   - checks the source is `active`;
   - checks the caller's grant (role or user) or ADMIN;
   - reads the current version;
   - records the source on the query session;
   - mints the usual service token plus the claim `dms: {"id": "<uuid>", "v": <version>}`.
   A refused check returns 403 `FORBIDDEN_SOURCE` (or 404 for an unknown or deleted source) before any tool runs.
4. Python verifies the token as today; if `dms` is present it must be an object with a UUID `id` and a positive integer `v`, otherwise 401. The guard sets the `ContextVar` binding (`server/app/datasources/binding.py`) for that request only.
5. Tool services and `/internal/v1` services are resolved per request: `ServicesFor(binding)` returns the internal `ToolServices` for no binding, or a cached per-`(source_id, version)` set of repositories bound to the source's pools. The tool functions and their schemas do not change.
6. Python must know the version: if it has no secret for `(id, v)` (for example after a restart) it answers 503 `SOURCE_NOT_LOADED`; the Host then pushes the sealed secret through `POST /internal/v1/sources/load` and retries once.
7. The LLM never sees source ids, names, hosts or credentials. A tool argument cannot change the source.

Connection-level MCP requests (initialize, ping, tools/list without a session) carry no `dms` claim. `tools/list` for a bound request advertises `predict_churn` only when a model is loaded for that source (DS-6); the Host already discovers tools per run.

### 5.7 Cross-session isolation

- No process-global "active source": the binding lives in a `ContextVar`, set per HTTP request from the verified token and reset when the request ends.
- Pools are keyed by source and version; a lease names its source; repositories receive the lease, never a global pool.
- Caches keyed by source: per-source `ToolServices`, `dataset_metadata` reads and domain-context as-of dates. No cross-source result cache.
- The shared MCP session carries no source: identity and source travel per HTTP request, which is how identity already works (D1).

### 5.8 Disable and remove lifecycle

| Action | Host | Python |
|---|---|---|
| Disable | `status=disabled`; new selections and requests refused at once (403); audit | `SourcePools.disable`: new leases refused, idle handles closed, in-use handles closed when their lease ends |
| Re-enable | Allowed only after a fresh passing inspection | `register` of the current version |
| Remove | `status=deleted`, `deleted_at`; sealed secrets overwritten with nulls; grants deleted; sessions and audit kept | `SourcePools.remove`: secrets dropped, handles closed after drain |
| Session using a disabled source | The next question fails with 403 `SOURCE_DISABLED` and a clear message; running queries finish or time out | Lease refused for new calls |

### 5.9 Credential rotation

1. The ADMIN submits a new password (and optionally changed settings) as a new version.
2. Python seals it and inspects with the new credentials; activation of the new version requires a passing inspection.
3. The Host sets `current_version`; new requests carry `v=new`; Python registers the new version, and the old handle closes after its last lease (built and tested).
4. The ADMIN then revokes the old login on the database server. The UI says this step is theirs.

### 5.10 Audit events

`admin_audit_events` rows for: `data_source.create`, `test`, `activate`, `edit`, `rotate`, `disable`, `enable`, `delete`, `grant`, `revoke`, and `data_source.refused` (an unauthorised selection). Query sessions record the source used. No values beyond ids, action, outcome and fixed codes.

### 5.11 Failure handling

| Failure | Code to the Host (fixed) | User-facing message |
|---|---|---|
| Unreachable or connect timeout | `unreachable` | "The data source could not be reached." |
| Query timeout | `timeout` | "The data source did not answer in time." |
| Wrong password | `auth_failed` | "The data source refused the saved credentials. An administrator must update them." |
| TLS required or failed | `tls_required`, `tls_failed` | "A secure connection to the data source could not be established." |
| Write privileges detected | `not_read_only` | "The login can change data; DataMind accepts read-only logins only." |
| Schema mismatch | `not_conformant` | "The source does not provide the DataMind tables." plus the missing names (ADMIN only) |
| Disabled or unknown | `disabled`, `unknown_source` | "This data source is not available." |
| Capacity | `capacity` | "Too many data sources are open; try again shortly." |

The library already maps driver exceptions to these codes without driver text. MCP tool failures stay `TOOL_FAILED` (v1.1.0 codes) with the fixed message; the Host's error frame carries the code in `details.reason` (the frame's `details` is already `unknown`, no contract change).

## 6. Proposed amendments (exact text, for approval)

### 6.1 D9 (database separation), new version 1.2 of the decisions document

Replace rule 1 and rule 2 with:

> 1. The Host never receives the credentials of the internal business databases (`datamind_business`, `datamind_activity`). For an ADMIN-registered external source, the Host may receive the source password once, in memory, in the registration or rotation request, and must forward it to Python without logging or storing it. The Host stores only Python-sealed ciphertext it cannot decrypt. Python never receives the Host database credentials. The LLM receives no credential, source id or source address.
> 2. The running Python server uses only `datamind_analytics_ro` and `activity_reader` for the internal stores, and for each active external source only a login that passed the read-only inspection. Every runtime session is read-only with a statement timeout.

Add rule 6:

> 6. External sources must be DataMind-compatible (`docs/architecture/EXTERNAL_CONNECTOR_DECISIONS.md` section 3). Python connects to them only through `server/app/datasources/`, with TLS for non-loopback hosts and the egress policy of DS-7.

Add to the Host database row: `data_sources`, `data_source_versions`, `data_source_grants`, `admin_audit_events`.

### 6.2 D1 and `docs/contracts/README.md` §2 (token rules)

Add to the service-token row (token rules 1.1.1; tool, argument and result schemas unchanged):

> Optional claim `dms` (object): `id` is a UUID of an active Host data source, `v` a positive integer version. When present, the request reads that source; when absent, the internal stores. The server rejects a token whose `dms` is malformed (401) and answers 503 `SOURCE_NOT_LOADED` when it holds no secret for that version. `dms` is never derived from tool arguments.

Note for D5: `dms` is a routing claim, not a data filter on `sub`; D5 stays as written.

Version handling: the token rules are part of the frozen v1.1.0 artefact. Change-control rule 2 requires a version bump. If the Project Owner also approves the xAI provider label (`docs/architecture/LLM_PROVIDER_DESIGN.md`, LLM-1), both changes fit one contract version **1.2.0**: `mcp-tool-contract.json` changes only in `meta.llmProvider` (and the optional `meta.llmModel`), the README gains `dms`, the four tool schemas are byte-for-byte unchanged, and the frozen checksum in `server/tests/test_rest_contract.py` is updated in the same approved commit.

### 6.3 D3 note

> When a request is bound to an external source, `predict_churn` is advertised only if a verified model trained for that source is loaded; otherwise it is not advertised (as before training, D3).

### 6.4 D10 / REST contract 1.1.0

Additive endpoints and fields (section 7). `test_rest_contract.py` endpoint sets updated with the approved contract.

## 7. Required contract changes

| Contract | Change | Breaking? |
|---|---|---|
| MCP `mcp-tool-contract.json` | None for connectors. (LLM-1 may add `xai` to `meta.llmProvider` and an optional `meta.llmModel`) | No for tools; strict `meta` consumers must accept the new values |
| MCP `README.md` §2 token rules | Optional `dms` claim | No (both verifiers ignore unknown claims today) |
| REST 1.1.0, new Host endpoints | `GET/POST /admin/data-sources`, `GET /admin/data-sources/:id`, `POST /admin/data-sources/:id/versions`, `POST /admin/data-sources/:id/test`, `GET /admin/data-sources/:id/inspection`, `POST /admin/data-sources/:id/activate`, `POST /admin/data-sources/:id/disable`, `DELETE /admin/data-sources/:id`, `PUT /admin/data-sources/:id/grants`, `GET /admin/audit-events`, `GET /analytics/data-sources` | No (additive) |
| REST 1.1.0, new fields | `analytics.query` body `dataSourceId?`; dashboard query `source?`; `/system/status` `checkedAt`, `lastUpAt`, status `not_configured` (DS-8); session detail `dataSource` | No (optional) |
| REST 1.1.0, new error codes | `FORBIDDEN_SOURCE` 403, `SOURCE_DISABLED` 403, `SOURCE_UNAVAILABLE` 503 | Additive |
| Internal REST | `POST /internal/v1/sources/seal`, `/load`, `/retire`, `/reseal`, `GET /internal/v1/sources/health` (ADMIN service role) | Additive |

## 8. Threat model (STRIDE)

| Category | Threat | Control |
|---|---|---|
| Spoofing | A caller forges a source selection | `dms` is inside the HMAC-signed token; the Host authorises the grant before minting it |
| Spoofing | A stolen service token reused | 60 s lifetime, `jti` replay guard (existing) |
| Tampering | Ciphertext moved between sources or versions | AES-GCM with AAD binding source, version and engine |
| Tampering | Source config edited to point at another server | Every edit is a new version requiring inspection and activation; audited |
| Repudiation | An ADMIN denies a change | `admin_audit_events` with actor, action, outcome, trace id |
| Information disclosure | Password in logs, responses, browser storage, Git | Section 5.2 rules; pino redaction; sealed storage; no URL fields; tests assert absence |
| Information disclosure | Cross-session leakage | Per-request `ContextVar`, per-source pools and caches, no global active source (tested at library level) |
| Information disclosure | SSRF into internal networks or cloud metadata | DS-7 policy on resolved addresses, `hostaddr` pinning, metadata and link-local always refused, no SRV |
| Information disclosure | External data reaches the LLM provider | Same PII masking and tool-data envelope as today; the ADMIN UI states that source data is sent to the configured LLM provider |
| Denial of service | Slow or many sources exhaust the Python process | 8 sources, pools ≤ 5, statement and socket timeouts, idle eviction, existing per-user query concurrency |
| Elevation of privilege | A writable login | Read-only inspection at activation and at pool creation; `default_transaction_read_only=on` |
| Elevation of privilege | Prompt injection in external data asks to switch source or run SQL | The LLM cannot select sources or write queries; tool outputs are untrusted data (existing envelope) |

Residual risks: DNS rebinding between the check and the MongoDB connection (libpq pins with `hostaddr`; PyMongo cannot), a compromised Host process (can relay passwords and mint tokens), an external DBA granting write privileges between pool creations.

## 9. Implementation sequence (after approval)

1. Record the approved D9, D1 token-rule, D3 and D10 amendments; contract 1.2.0 if LLM-1 is approved; REST 1.1.0 document and tests.
2. Python: `cryptography` dependency, sealing module and tests; egress resolver with CIDR policy and `hostaddr`; value-domain conformance checks.
3. Python: token verifier reads optional `dms`; guard sets the binding; `ServicesFor(binding)`; `/internal/v1/sources/*`; `predict_churn` advertisement per source.
4. Host: Prisma migration (section 5.1) with backup and `migrate deploy`; repositories; audit service (also used by user administration).
5. Host: admin source APIs, grant checks, session binding, `dms` minting, `SOURCE_NOT_LOADED` re-push and retry.
6. Client: Data Sources screen gains the external section (list, add, test, inspection view, activate, edit, rotate, disable, remove, grants); workspace and dashboard source selector; source shown on every answer.
7. Isolation and security tests (section 10), live run with two local test sources, documentation and records.

## 10. Test matrix

| Area | Test | Level |
|---|---|---|
| Config | URL fields refused; TLS rule; metadata, link-local and unspecified addresses refused | Built (unit) |
| Egress | Private range refused without allowlist; allowed with CIDR; DNS name resolving to metadata refused; `hostaddr` pinned | Unit + integration |
| Sealing | Round trip; wrong AAD fails; wrong key fails; key rotation re-seal; no plaintext in logs | Unit |
| Inspection | Read-only role passes; loader and owner refused; wrong password; unreachable; Mongo reader; missing tables or fields | Built (integration) + value-domain checks |
| Registry | Lazy pools, rotation drain, disable, remove, capacity, idle eviction | Built (unit + integration) |
| Token | `dms` absent → internal stores; malformed → 401; unknown version → 503 then re-push and retry; replay refused | Unit (Host and Python) |
| Authorisation | VIEWER without grant → 403 before any tool call; grant by role and by user; ADMIN always; deleted source → 404 | Host unit + DB tests |
| Isolation | Two concurrent workspace sessions on two PostgreSQL sources; two on two MongoDB sources; each answer contains only its own source's customers | Live integration (two `_test`-style databases with different data) |
| Lifecycle | Disable during an active session: next question 403, running query completes; rotation during a session: next request uses the new version | Live integration |
| Failure | Timeout, auth failure, TLS failure each give the fixed message and no driver text | Integration |
| Secrets | Password never in Host logs, Python logs, responses, browser storage, query cache or Git (scans) | e2e + log scan |
| Regression | No source selected: every existing suite unchanged (client 447, Host 686, Python 1375, live screens 3 roles) | All |
| Contract | `contract:verify` 26 passed; MCP tool schemas byte-identical | Contract |

## 11. Decisions requested from the Project Owner

1. DS-1 option (b) and the D9 text in section 6.1.
2. DS-2 option (a) and the token-rule text in section 6.2, as contract 1.2.0 together with LLM-1, or separately.
3. DS-3 REST contract 1.1.0 endpoints and fields (section 7).
4. DS-4 the Host migration (section 5.1), including the generic `admin_audit_events` table.
5. DS-5 option (a), the `cryptography` dependency and `DATA_SOURCE_MASTER_KEYS`.
6. DS-6 option (a): DataMind-compatible only, `predict_churn` hidden for external sources.
7. DS-7 option (b) and its variables.
8. DS-8 server-side health timestamps.
