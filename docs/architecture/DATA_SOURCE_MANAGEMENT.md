# Data source management: internal monitoring and external sources

Status: 2026-12-28, branch `feat/phase6-ui`, local only (W-08). **The External Data Sources Extension is implemented (section 0).** Sections 1 to 9 below are the 2026-12-26 analysis kept for the record; where they differ, section 0 and `EXTERNAL_DATA_SOURCES_DECISIONS.md` describe the built system.

## 0. As built (External Data Sources Extension, 2026-12-28)

```
Browser ──▶ Host ──(service token + optional dms {id, cv, mv})──▶ Python
             │  registry, grants, mapping versions, audit,         │  sealing keys (DATA_SOURCE_MASTER_KEYS), egress policy,
             │  sealed credential (ciphertext only),               │  loaded sources (id, cv, mv), semantic compilers
             │  session provenance (immutable)                     ├─▶ internal stores (built-in mapping)
             └─ never queries an external database (D10)           └─▶ external PostgreSQL / Supabase / MongoDB (read-only login)
```

| Concern | Where | How |
|---|---|---|
| Registry, versions, grants, AI-processing permission, audit | Host `datamind_host` (migration `20261228100000_eds_external_data_sources`) | Append-only guard triggers (11) on versions, audit rows and session provenance; readiness reports them (`dataSourceGuards`, degraded when missing) and data-source writes and external runs fail closed with `SOURCE_STORAGE_UNAVAILABLE` |
| Credential | Browser → Host request body (never stored) → Python `/internal/v1/sources/seal` | AES-256-GCM, AAD over source id, connection version and engine; the Host stores ciphertext, nonce, tag and key version only; rotation purges the replaced ciphertext; without master keys every operation fails closed |
| Egress | Python `app/datasources/egress.py`, `connection.py` | Every DNS answer and the connected peer validated; PostgreSQL pinned with `hostaddr` and `verify-full`; MongoDB host names only with `DATA_SOURCE_MONGODB_EGRESS_ENFORCED=true`, otherwise one IP literal; no `+srv`; loopback only with `APP_ENV` test or development and `DATA_SOURCE_ALLOW_LOOPBACK_FOR_TESTS=true`; private ranges only through `DATA_SOURCE_ALLOWED_CIDRS` |
| Discovery and preview | Python `app/datasources/discovery.py` | Catalogue metadata (PostgreSQL) and bounded field inference (MongoDB); preview at most 10 rows, masked, never stored |
| Mapping | Host Zod `mappingDocumentSchema`, Python `app/semantic/model.py` | Business concepts and fields to physical paths, value maps, money scale, time zone, as-of policy, history boundaries; validation report with blocking issues, warnings and capabilities; capability probes |
| Routing | Host `DataSourceRoutingService`, Python `LoadedSources` | `analytics.query.dataSourceId` → grant and status check → load `(id, cv, mv)` into Python → `dms` on every per-call request of the run → Python binds the request; a bound request lists and calls `describe_data_source`, `analyze_metric`, `retrieve_domain_context`, plus `get_customer_metrics` and `search_activity_logs` for a Legacy_Profile source; an unknown binding is `TOOL_FAILED` "The data source is not loaded" (one re-push and retry) |
| Queries | Python `app/semantic/engine.py` | Fixed templates: `psycopg.sql` identifiers with bound values in a read-only transaction with a statement timeout; MongoDB pipelines from allowlisted stages, `$lookup` only into the mapped customer collection, `maxTimeMS` |
| AI processing | Host orchestrator | Per source, default off: without the ADMIN's permission a hosted provider is replaced by the local-rule engine for that run, which answers with the semantic tools (no value leaves for a hosted model) |
| Provenance | Host | `query_sessions.data_source_*` set at insert; `meta.dataSource`; the UI labels answers "External source: <name>" with mapping version and as-of |

Legacy_Profile (P9-21): `get_customer_metrics` and `search_activity_logs` serve a bound source only when its mapping and data supply every input of their unchanged 1.2.0 results (`app/semantic/legacy.py`, `app/services/legacy_profile.py`); checked at validation and again at every load, both required (Host `DataSourceRoutingService.bind`, Python `ContractMiddleware`); otherwise they are neither listed nor callable for that source and never fall back to the internal stores. Connections: one per call, bounded per source login by `poolMaxSize` (`app/services/connection_limits.py`); measurements in `docs/guides/external-source-troubleshooting.md`.

Limits: `predict_churn` is never offered for an external source; dashboards stay internal; Supabase presets are unit-tested but were not run against a Supabase project; the audit hash chain is deferred, so the triggers protect against changes through the application login, not against the database owner.

Guides: `docs/guides/external-data-sources.md` (users and administrators), `docs/guides/external-source-credentials.md`, `docs/guides/external-source-mapping.md`, `docs/guides/external-source-troubleshooting.md`.

## 1. How data flows today

```
Browser ──HTTPS──▶ Host (Node, Express) ──service token──▶ Python MCP server ──▶ datamind_business (PostgreSQL)
                   │                     (HS256, per request)   │                └─▶ datamind_activity (MongoDB)
                   └──▶ datamind_host (PostgreSQL, Prisma)       └─ /mcp (4 tools) and /internal/v1 (REST)
```

- The browser talks to the Host only (same origin, Vite proxy locally). It never connects to a database.
- The Host owns `datamind_host` (users, refresh tokens, query sessions, traces, tool audit). It never queries the business stores (D9 rule 1, D10).
- Python owns the business stores and connects as `datamind_analytics_ro` and `activity_reader` only (D9 rule 2), with read-only transactions and a statement timeout (`server/app/repositories/connections.py`).
- Every Host→Python HTTP request carries a new HS256 service token with exactly `sub`, `role`, `iat`, `exp` (60 s), `iss`, `aud`, `jti` (`host/src/infrastructure/security/internal-token.service.ts`). Python verifies it per request and rejects replays (`server/app/security/service_token.py`). The token rules are part of v1.1.0, frozen by D2 (`docs/contracts/README.md` §2).
- Python builds **one** `DatabaseConnections` (one pool, one Mongo client) and **one** `ToolServices` at start-up (`server/app/main.py`, `server/app/services/runtime.py`). There is no per-request data-source context.

Consequence: today there is exactly one business data source per Python process. Routing a session to another source needs a trusted per-request selector and per-source service objects; neither exists.

## 2. Part A: internal database monitoring (built)

| Database | Purpose | Runtime access | State source |
|---|---|---|---|
| `datamind_host` | Users, refresh tokens, query sessions, execution traces, tool audit | Read and write (Host application role) | Host readiness indicator `postgres` (`SELECT 1`) |
| `datamind_business` | Customers, subscriptions, transactions, customer metrics, stored predictions, dataset metadata | Read only (`datamind_analytics_ro`, read-only transactions) | Python `/internal/v1/status` → `businessPostgres` |
| `datamind_activity` | Activity events | Read only (`activity_reader`) | Python `/internal/v1/status` → `mongodb` |

- Screen: `/data-sources`, ADMIN only (route guard and sidebar entry; the Host also refuses `GET /system/status` for other roles). Files: `client/src/features/datasources/DataSourcesPage.tsx` and its tests.
- Every value comes from the existing `GET /api/v1/system/status` (fresh checks on each call, re-checked every 30 s and on "Check now") and `GET /api/v1/analytics/overview` (activity availability). No contract changed.
- A store shows "Connected" only when its status is `up`; `down` shows "Not reachable", `unknown` shows "State not reported", each with fixed guidance text. The status API returns no error text, URL, host or credential, so none can be shown.
- "Checked at" is the time the status response arrived. "Last successful check" is remembered in component state for the current browser session only, because the API has no server-side timestamp (decision DS-8).
- The live data badge is now "Live database connection" plus "Synthetic dataset" (D8 data), instead of "Live data".
- Hardening: the unauthenticated Host readiness probe `/api/v1/health/ready` returned the first 200 characters of a failed dependency's error message, which can contain an address (for example `connect ECONNREFUSED 10.0.0.5:5432`). It now returns a fixed `check failed` or `timed out after N ms` (`host/src/application/services/health.service.ts`).

## 3. Threat model for external sources

| Threat | Example | Control |
|---|---|---|
| Credential disclosure | Password in a response, log, browser storage or Git | Passwords only in the submission request body; never returned; encrypted at rest (section 6); `SecretStr` in Python; logs carry source id, version and fixed codes only; no URL/DSN field exists anywhere |
| SSRF / internal network probing | Admin enters `169.254.169.254` or `0.0.0.0` | Structured host field, syntax checks refuse unspecified, link-local and metadata addresses (also IPv4-mapped/NAT64 forms) and numeric shorthands; ADMIN only; DNS-resolution egress policy is still open (DS-7) |
| Write-capable credentials | A login that can `INSERT` or `dropDatabase` | Inspection refuses activation when the login or any role it belongs to has write, DDL or admin privileges; sessions also run `default_transaction_read_only=on` with a statement timeout |
| TLS downgrade / interception | Plain-text connection to a remote server | TLS required except for loopback hosts; PostgreSQL default `verify-full` |
| Cross-session leakage | Session A's tool call runs on session B's source | No process-global "active" source; the binding is a per-request `ContextVar` set only from a signed claim; per-source pools keyed by `(source_id, version)` |
| LLM or prompt injection choosing a source | Tool output says "use source X" | The LLM never sees source ids or credentials; tool argument schemas are unchanged; the Host decides the source from the session and the user's grants before minting the token |
| Confused deputy | VIEWER selects an ADMIN-only source | Host authorises the user against the source's grants before every tool call; Python checks the claim's source is active and enabled |
| Resource exhaustion | Many sources or slow servers | At most 8 registered sources per process, pool size 1-5, connect and query timeouts, idle eviction, leases counted |
| Stale or revoked credentials | Rotation while queries run | New version supersedes the old; old pool closes when its last lease ends |
| Deletion while in use | Source disabled during a session | New leases fail with `disabled` at once; running queries finish or fail; the session's next call fails cleanly |
| Untrusted data | External rows carry injection text or PII | Strict v1.1.0 result schemas, tool-data envelope treated as untrusted, PII masking before the LLM, number verification |
| Schema mismatch | Source lacks `customer_metrics` | Conformance check against migration 0001 and the `activity_events` validator before activation |

## 4. Part B: what is built (library only, not wired into the server)

`server/app/datasources/` (black, flake8 and strict mypy clean; 190 unit tests, 10 integration tests on the `_test` stores, all read-only):

| Module | Purpose |
|---|---|
| `config.py` | `PostgresSourceConfig`, `MongoSourceConfig`: strict, frozen, no URL or password field; host, TLS and name rules; builds driver keyword arguments (never a URL); `describe()` without the password |
| `errors.py` | `SourceError` with 12 fixed codes (`unreachable`, `timeout`, `auth_failed`, `tls_required`, `tls_failed`, `permission_denied`, `not_read_only`, `not_conformant`, `disabled`, `unknown_source`, `capacity`, `internal`); classifiers that never return driver text |
| `inspect.py` | One-shot inspection: reachability and latency, read-only verification (role attributes, table/sequence/schema/database privileges incl. inherited roles and PUBLIC; MongoDB `connectionStatus` privileges against a read allowlist), permitted schemas/tables or collections (capped at 200), DataMind conformance, dataset version and as-of date |
| `registry.py` | `SourcePools`: thread-safe `(source_id, version)` → pool or client, lazy creation, leases, version supersede with draining, disable, remove, capacity, idle eviction, close-all |
| `binding.py` | Per-request `ContextVar` binding; documented rule: set only from a verified trusted claim |

Verified against the real test stores: the analytics role is read-only and conformant; the loader and owner roles are refused (`table_privilege:INSERT`, `TRUNCATE`); a wrong password gives `auth_failed`; a closed port gives `unreachable` within the timeout; the MongoDB reader has no write privilege and `activity_events` is present; two sources used from two threads never share a backend connection; a disabled pool closes once its last lease is released.

## 5. Proposed design for the rest of Part B

### 5.1 Responsibilities

- **Host**: ADMIN APIs, source metadata, grants, configuration versions, audit, session binding and authorisation. Holds **no** secret at rest.
- **Python**: secret encryption and storage, connection testing and inspection, per-source pools, per-request routing of tools and `/internal/v1`.
- The password travels once: browser → Host (request body, not logged, not stored) → Python internal endpoint (service token) → encrypted at rest. This still means the Host transits a database credential, which D9 rule 1 forbids for the business database (DS-1).

### 5.2 Host database (proposed migration, not applied)

| Table | Key columns | Notes |
|---|---|---|
| `data_sources` | `id` uuid, `name`, `engine` (`postgresql`/`mongodb`), `status` (`draft`, `active`, `disabled`, `deleted`), `current_version`, `created_by`, timestamps, `disabled_at`, `deleted_at` | No host, URL or secret |
| `data_source_versions` | (`source_id`, `version`) unique, `config` jsonb (structured, non-secret fields only), `secret_ref` (opaque id), `inspection` jsonb (read_only, conformant, violation codes, counts), `tested_at`, `created_by` | One row per edit or rotation; never updated in place |
| `data_source_grants` | `source_id`, `role` or `user_id` | Who may select the source; ADMIN manages |
| `data_source_audit` | `id`, `source_id`, `actor_id`, `action` (create, test, activate, edit, rotate, disable, delete, select), `outcome`, `code`, `trace_id`, `created_at` | No config values, no secrets; ties into the open admin-audit decision (DS-4) |
| `query_sessions` (+2 columns) | `data_source_id`, `data_source_version` (nullable = internal stores) | Records which source each session used |

Semantics: edits and rotations create a new version; activation requires a passing inspection of that version (reachable, read-only, conformant); disable stops new use at once; delete is soft (status `deleted`, secrets purged in Python, audit and session history kept).

### 5.3 Secret store (Python)

- Envelope encryption, AES-256-GCM, a random data key per secret, additional authenticated data `source_id|version|engine`, wrapped by a master key identified by `key_id`.
- Master key from `DATA_SOURCE_MASTER_KEY` (32 random bytes, base64) in the git-ignored `server/.env` locally; a KMS in Phase 8. Master-key rotation re-wraps data keys by `key_id`.
- Location to decide (DS-5): a new Python-owned database `datamind_sources`, or a table in `datamind_business` (would mix concerns), or an encrypted file outside the repository (single instance only). Needs the `cryptography` package (new dependency).

### 5.4 APIs (proposed, REST contract 1.1.0)

| Endpoint | Role | Purpose |
|---|---|---|
| `GET /api/v1/admin/data-sources` | ADMIN | List sources, status, current version, last inspection summary, health |
| `POST /api/v1/admin/data-sources` | ADMIN | Create a draft with structured config and password; runs inspection |
| `POST /api/v1/admin/data-sources/:id/test` | ADMIN | Re-run inspection of the current version |
| `GET /api/v1/admin/data-sources/:id/inspection` | ADMIN | Permitted schemas/tables or collections, conformance |
| `POST /api/v1/admin/data-sources/:id/activate` / `disable` | ADMIN | Status changes |
| `POST /api/v1/admin/data-sources/:id/versions` | ADMIN | Edit config or rotate the password (new version, inspected before use) |
| `DELETE /api/v1/admin/data-sources/:id` | ADMIN | Soft delete, purge secrets |
| `PUT /api/v1/admin/data-sources/:id/grants` | ADMIN | Who may select it |
| `GET /api/v1/analytics/data-sources` | all | Sources the caller may select (internal default plus granted) |
| `analytics.query` body `dataSourceId` (optional) | all | Bind the session; Host checks the grant |
| `/internal/v1/sources/*` | Host only | Test, store secret, retire, health |

### 5.5 Session routing (blocked on DS-2)

1. The Host resolves the session's source (default: internal stores) and checks the user's grant and the source's `active` status before every tool call.
2. The Host adds an optional signed claim to the service token, for example `src: {"id": "<uuid>", "v": 3}`. It is covered by the HMAC, lives 60 s and is replay-protected.
3. Python's verifier reads the claim; the guard sets the `ContextVar` binding for the request; tool services are resolved per binding (repositories bound to the source's pools); no claim means the internal stores, so the current behaviour is unchanged.
4. MCP tool names, argument and result schemas stay v1.1.0; `mcp-tool-contract.json` and its checksum do not change.

Both verifiers ignore unknown claims today, so the change is backward compatible on the wire, but the claim set is part of the frozen token rules (D1, D2), so it needs approval and a version of the token rules. A plain header (`X-DataMind-Source`) is weaker (not signed) and still changes the frozen transport rules; a Python-side mapping from `sub` violates D5.

### 5.6 Limits that remain by design

- External sources must implement the DataMind schema (migration 0001 tables and columns, enums, id patterns, one `dataset_metadata` row) and the `activity_events` collection; the tools cannot read arbitrary schemas, and the LLM never writes SQL.
- `predict_churn` uses a model trained on the internal synthetic dataset. For an external source it should be hidden unless a model trained on that source exists (DS-6).
- The schema resources and model metadata resource are generated per dataset and would become per source.

## 6. Isolation tests

| Case | Status |
|---|---|
| Two concurrent PostgreSQL sources, threads and asyncio tasks | Done at library level (unit, 200 interleavings; integration, 2 sources × 50 leases, no shared backend) |
| Two concurrent MongoDB sources | Unit (fake clients); integration with one real source |
| Failed connection, wrong password, timeout | Done (integration: `unreachable`, `auth_failed`; unit: timeout classification) |
| Credential rotation | Done (unit: new version supersedes, old handle closed after its last lease) |
| Disabled source, deletion during use | Done (unit and integration: new leases refused, pool closed after release) |
| Invalid permissions | Done (integration: loader and owner roles refused) |
| Pool cleanup | Done (integration: `pool.closed` after release) |
| Unauthorised source selection, two Host sessions on different sources end to end | Not possible until DS-1 to DS-4 are decided (no registry, grants or routing yet) |

## 7. Requirements for configurable external connectors (summary)

Server-side encrypted secret storage with a managed master key; structured configuration (no connection strings); TLS with certificate verification; read-only least-privilege logins verified before activation; schema conformance checks; per-source pools with caps, timeouts and idle eviction; a signed per-request source claim; Host-side grants and authorisation before every tool call; versioned configuration and credential rotation with draining; soft delete with secret purge; an audit trail without secrets; egress controls for resolved addresses; per-source health with server-side timestamps.

## 8. Not changed

MCP contract v1.1.0 and its checksum, D1-D10, the REST contract 1.0.0, all database schemas and data, the trained model, the existing tools and endpoints. The AI Workspace keeps using the internal stores.

## 9. Decisions needed from the Project Owner

Update 2026-12-27: the Project Owner approved the product direction (external PostgreSQL, Supabase PostgreSQL and MongoDB with schema discovery and an ADMIN mapping wizard). The specification is `.kiro/specs/external-data-sources/` (requirements, design, tasks). Its decisions EDS-1 to EDS-12 (design section 2) and the exact D1, D3, D5, D7, D8, D9 and D10 wording changes (design section 3) supersede DS-1 to DS-8 below where they differ; they are not applied until approved. The mapping removes the earlier "DataMind-compatible schema only" limit of section 5.6: a source may have any schema, and DataMind offers only the capabilities its mapping supports.

The options, recommendations and exact amendment text for DS-1 to DS-8 are in `docs/architecture/EXTERNAL_CONNECTOR_DECISIONS.md`. That design supersedes section 5 where they differ (for example the secret store: ciphertext in `datamind_host`, key only in Python).

| Id | Decision | Why it is needed |
|---|---|---|
| DS-1 | Amend D9: external sources are allowed; Python connects with per-source read-only logins; the Host may transit (never store) a source password once | D9 rules 1 and 2 forbid both today |
| DS-2 | Approve an optional signed `src` claim in the service token (token rules v1.2; `mcp-tool-contract.json` unchanged) | Only safe per-request routing mechanism; token rules are frozen with v1.1.0 |
| DS-3 | Approve REST contract 1.1.0 with the section 5.4 endpoints | `test_rest_contract.py` pins the exact endpoint sets of 1.0.0 |
| DS-4 | Approve the Host migration in section 5.2, including the audit table | Schema changes and the open admin-audit decision |
| DS-5 | Choose the secret store location and approve the `cryptography` dependency and master-key handling | No encryption facility exists today |
| DS-6 | Conformance policy and `predict_churn` for external sources | The model is trained on the internal dataset |
| DS-7 | Egress policy: may DNS names resolve to private ranges? | Enterprise databases are often private; SSRF risk |
| DS-8 | Server-side health timestamps (`checkedAt`, `lastUpAt`) and a `not_configured` state in `/system/status` | "Last successful check" is per browser session today |
