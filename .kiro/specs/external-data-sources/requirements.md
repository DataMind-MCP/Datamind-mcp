# Requirements: External data sources with schema discovery and mapping

## Introduction

DataMind answers business questions from its internal stores (`datamind_business` on PostgreSQL, `datamind_activity` on MongoDB; synthetic dataset, D8). The Project Owner approved the product direction on 2026-12-27: an ADMIN connects external PostgreSQL (including Supabase) and MongoDB databases, discovers their schema, maps their tables or collections to DataMind business concepts, and users then ask questions against an explicitly selected source and get answers computed from fresh, read-only queries.

This spec covers requirements, design and an implementation plan only. Implementation waits for Project Owner review of this package and of the decisions in `design.md` section 2. Approval of schema mapping as a product requirement does not by itself amend D1-D10, the service-token claims or any contract schema; every such change is listed with its old and new wording and needs its own approval.

Sources: `CONTRACT_DECISIONS.md` (D1-D10), `docs/contracts/mcp-tool-contract.json` (1.2.0), `docs/contracts/README.md` (token rules), `docs/contracts/rest-api-contract.json` (1.1.0), `docs/architecture/DATA_SOURCE_MANAGEMENT.md`, `docs/architecture/EXTERNAL_CONNECTOR_DECISIONS.md`, `docs/architecture/LLM_PROVIDER_DESIGN.md`, `docs/architecture/AI_PROVIDER_MANAGEMENT.md`, `server/app/datasources/` (built library), `docs/phase6/PRODUCT_REALITY_AUDIT.md`.

## Glossary

- **Internal source**: the internal stores `datamind_business` and `datamind_activity` with the synthetic dataset (D8). Always available; the default.
- **External source**: an ADMIN-registered PostgreSQL, Supabase PostgreSQL or MongoDB database, reached by Python only, with a read-only login.
- **Source_Id**: the UUID of an external source. **Connection_Version**: an append-only version of a source's connection settings and sealed credential. **Mapping_Version**: an append-only version of a source's mapping.
- **Concept**: a DataMind business concept: Customer, Subscription, Transaction, Payment, Activity Event.
- **Mapping**: for each concept, the source relation (table, view or collection), primary key, fields, types, value maps, timestamps and relationships (`design.md` section 6).
- **Capability**: an analysis DataMind can offer for a source, available only when the mapping provides its required fields (`design.md` section 8).
- **Legacy_Profile**: a mapping complete enough to produce every field of the v1.2.0 tool results, so the four existing MCP tools work unchanged.
- **Semantic_Query_Layer**: the Python component that turns a supported operation and a mapping into a parameterised SQL query or a safe MongoDB pipeline.
- **Source_Claim**: the proposed optional signed `dms` claim in the per-request service token (`design.md` section 11).
- **Discovery_Snapshot**: the schema metadata read from a source (names, types, keys, indexes, counts estimates); never row values.

## Approved direction (Project Owner, 2026-12-27)

Monitoring of the internal databases stays; external PostgreSQL, Supabase PostgreSQL (reusing the PostgreSQL connector) and MongoDB connectors; automatic schema discovery; an ADMIN mapping wizard; explicit source selection in the AI Workspace; per-session routing through a trusted signed internal mechanism; no process-global active database URL; a semantic layer over mapped concepts instead of LLM-generated SQL; capabilities only when the mapping supports them; external churn prediction disabled unless the model's exact feature requirements are met; credentials never returned to the browser and encrypted at rest; extensible connectors; staged implementation after review.

## Requirement 1: Governance, scope and preservation

1. No connector, registry, mapping or routing code, migration, contract change, decision change, credential rotation or external connection SHALL be made before the Project Owner approves this package and the decisions it lists.
2. Every amendment to D1-D10, the service-token rules, the MCP contract or the REST contract SHALL be recorded with its old and new wording, a version bump where change-control rule 2 or 5 requires one, and the approval date.
3. The internal source SHALL keep working exactly as today when no external source is selected: tools, dashboards, answers, model, stored predictions, labels and tests.
4. Development business records, the trained model and its metadata SHALL NOT change. Tests SHALL use separate `_test` databases only.
5. All work SHALL stay on local branches with no GitHub operation until the Project Owner authorises one. No Phase 7 task SHALL be started.

## Requirement 2: Internal source status and metadata

1. The ADMIN Data Sources screen SHALL keep showing `datamind_host`, `datamind_business` and `datamind_activity` with purpose, state, latency and access classification (built in `56a7a14`).
2. The status API SHALL report, per component, a server-side `checkedAt`, a `lastUpAt` and a distinct `not_configured` state (DS-8), so "last successful check" no longer depends on the browser session.
3. ADMIN-only metadata SHALL include the dataset version, generator version, seed, as-of date, customer count and generation time of the internal dataset; non-ADMIN roles SHALL see version and as-of date only.
4. No status or metadata response SHALL contain an error text, URL, host name, user name or credential.

## Requirement 3: Source registry and lifecycle

1. An ADMIN SHALL be able to add, edit, test, discover, map, activate, disable, enable, rotate credentials of, inspect the health of and remove an external source.
2. Each source SHALL have a unique Source_Id, a unique display name, an engine (`postgresql`, `supabase`, `mongodb`) and a status (`draft`, `active`, `disabled`, `deleted`).
3. Every change of connection settings or credentials SHALL create a new Connection_Version; every mapping change SHALL create a new Mapping_Version. Versions SHALL be append-only.
4. Activation SHALL require a Connection_Version whose inspection passed (reachable, read-only, TLS rules met) and a Mapping_Version whose validation and test queries passed, both recorded.
5. Disabling SHALL refuse new questions against the source at once; questions already running SHALL finish or fail cleanly and SHALL NOT switch to another source.
6. Removal SHALL be a soft delete: the sealed credential SHALL be destroyed, grants removed, pools closed after drain, and sessions and audit rows kept.
7. Multiple sources MAY be saved and active at the same time. Each SHALL have its own connection pool (built: `SourcePools`).
8. The number of active sources per Python process SHALL be bounded (default 8, built) and refusal SHALL be reported with a fixed code.

## Requirement 4: Credentials and encryption

1. A password or secret SHALL travel only from the browser to the Host in the body of one ADMIN request over HTTPS (localhost development excepted), and from the Host to Python over the service-token-authenticated internal API.
2. The browser SHALL hold it only in form state for that submission and SHALL clear it after success, failure or close. It SHALL NOT appear in localStorage, sessionStorage, the URL, the query cache, logs or analytics.
3. Credentials SHALL be encrypted at rest with authenticated encryption (AES-256-GCM) under a protected master key that lives outside the database and the repository, distinct from `LLM_CREDENTIALS_KEYS`, the JWT secrets and the internal service secret.
4. The additional authenticated data SHALL bind each ciphertext to its Source_Id, Connection_Version and engine.
5. No GET response, error, audit row or log line SHALL contain a password, a connection string, ciphertext, nonce, tag or key version.
6. Connection strings SHALL NOT be accepted or stored; connection settings SHALL be structured fields (built: `PostgresSourceConfig`, `MongoSourceConfig`).
7. Master-key rotation SHALL re-encrypt every stored credential without losing a source; credential rotation SHALL drain the old pool (built).

## Requirement 5: Connection security

1. TLS SHALL be required for every non-loopback host; PostgreSQL SHALL default to `verify-full` with a configurable CA bundle (built rule; CA setting to add).
2. Unspecified, link-local and cloud metadata addresses SHALL always be refused, including IPv4-mapped and NAT64 forms (built).
3. Private address ranges SHALL be refused unless the operator-managed allowlist `DATA_SOURCE_ALLOWED_CIDRS` permits them; no API and no ADMIN action SHALL change it. Loopback SHALL be refused unless `DATA_SOURCE_ALLOW_LOOPBACK_FOR_TESTS=true` and `APP_ENV` is `test` or `development`; Python SHALL refuse to start with the flag in any other environment. The check SHALL apply to every resolved address at connection time, PostgreSQL connections SHALL be pinned to the checked address with `hostaddr`, and the connected peer address SHALL be checked again after connecting. (Amended by EDS-9, 2026-12-27; previously "an ADMIN-configured allowlist" and "loopback in development only".)
4. The login SHALL be verified read-only before activation and again whenever a pool is created: no superuser, role-creation, database-creation, replication or RLS-bypass attribute, and no write, DDL, sequence or CREATE privilege, including inherited roles and PUBLIC (built for PostgreSQL); MongoDB actions only from the read allowlist (built).
5. Every runtime session SHALL be read-only with a statement timeout; every query SHALL have a row limit; connect, pool-wait and socket timeouts SHALL apply (built).
6. Idle pools SHALL close after a configurable idle time; disabled or removed sources SHALL close their pools when the last lease ends (built).
7. Remote PostgreSQL SHALL use `verify-full` (`require` SHALL NOT be accepted). When address validation cannot be guaranteed, the connection SHALL fail closed: MongoDB DNS host names and replica-set discovery SHALL be accepted only when the operator sets `DATA_SOURCE_MONGODB_EGRESS_ENFORCED=true` (OS-level egress restriction); otherwise a MongoDB source SHALL be one IP-literal host opened with `directConnection=true`. `mongodb+srv` SHALL be refused. TLS failure SHALL NOT be the only SSRF protection (EDS-9).

## Requirement 6: Supabase PostgreSQL

1. Supabase SHALL use the PostgreSQL connector with a Supabase preset for direct connections and for the Supavisor session and transaction poolers.
2. For transaction-pooler connections, the connector SHALL NOT rely on server-side prepared statements or session-level settings; read-only mode and the statement timeout SHALL be set per transaction.
3. The wizard SHALL warn when the login is a Supabase default role, and SHALL require a dedicated read-only role.
4. The wizard SHALL state that row-level security policies apply to the login and that results reflect what the policies allow.

## Requirement 7: Schema discovery

1. Discovery SHALL list schemas and tables or views (PostgreSQL) or collections (MongoDB) the login may read, their columns or field paths, data types, nullability, primary keys, foreign keys and indexes where the engine and privileges allow it.
2. MongoDB field paths and types SHALL come from the collection validator when present, otherwise from a bounded sample (at most 200 documents per collection), reporting the share of sampled documents that contain each path.
3. Row-count figures SHALL be catalog estimates (no full-table count).
4. A Discovery_Snapshot SHALL store metadata only, never row values, and SHALL be capped (at most 200 relations, 200 fields each).
5. An optional preview SHALL show at most 10 rows per relation with PII-flagged fields masked, SHALL be ADMIN-only and explicitly requested, and SHALL NOT be stored. It SHALL show no complete customer email, no credential and no field flagged sensitive (EDS-11).
6. Discovery SHALL run under the same timeouts and read-only rules as queries; a timeout SHALL produce a partial snapshot marked as such.

## Requirement 8: Mapping

1. An ADMIN SHALL map discovered relations to the five concepts. For each concept the mapping SHALL define the source relation, the primary key, the mapped fields with their semantic types, timestamps with time zone handling, relationships to other concepts, optional fields and PII flags.
2. Different physical names SHALL be supported for every field; nested MongoDB paths SHALL be supported.
3. Enumerated business fields (plan tier, industry, region, status, subscription type, transaction status, event type, churn risk) SHALL be mapped through explicit value maps. Unmapped source values SHALL be reported, never guessed.
4. Each Mapping_Version SHALL record its as-of policy (`request_time`, the default request-time snapshot, or a mapped as-of field), currency (one per mapping), time zone, the timestamp fields the policy applies to, and the supported history boundaries (earliest, latest, maximum range). A request outside the boundaries SHALL be reported as unavailable (`outside_history`); historical data SHALL NOT be invented (EDS-3).
5. The mapping SHALL NOT invent data: an unmapped field SHALL stay unavailable, and capabilities that need it SHALL be reported as unavailable with the missing fields named.

## Requirement 9: Mapping validation and test queries

1. Validation SHALL check required fields per concept, type compatibility, primary-key presence, relationship targets, value-map coverage of the observed values, timestamp parseability and PII flags, and SHALL produce a report with blocking errors and warnings.
2. Bounded data checks (distinct values, null rates, key uniqueness, orphan rates) SHALL run with limits and timeouts and SHALL report `unverified` when a check times out.
3. Test queries SHALL run every available capability's probe against the source in read-only mode and SHALL show counts and timings, not row values.
4. A mapping SHALL be activatable only when validation has no blocking error and every probe of the capabilities it advertises passed.

## Requirement 10: Capabilities

1. Each capability SHALL declare its required concept fields. A source SHALL expose only capabilities whose required fields are mapped and validated.
2. The capability set SHALL be computed per Mapping_Version and returned to the Host, the workspace and the LLM context.
3. For an unavailable capability, answers SHALL name the missing data (for example "payments have no timestamp, so revenue per month is not available").
4. Data-quality notes (null rates, unmapped values, excluded rows) SHALL accompany results that are affected by them.

## Requirement 11: Per-session source routing and authorisation

1. A user SHALL select a source explicitly in the AI Workspace; without a selection the internal source SHALL be used.
2. The Host SHALL check, before every Host-to-Python request, that the source is active, that the caller holds a grant (role or user) or is ADMIN, and SHALL record the Source_Id, Connection_Version and Mapping_Version on the query session.
3. The source SHALL be propagated to Python only through a signed, short-lived, replay-protected claim inside the existing per-request service token, never through tool arguments, request bodies, unsigned headers or LLM output.
4. Python SHALL bind the source per request (context variable, built), resolve services per (Source_Id, version) and SHALL hold no process-global active source.
5. A missing, disabled, deleted or unauthorised source SHALL produce a fixed error before any tool runs; an unknown version on Python SHALL trigger one reload from the Host and one retry.
6. Concurrent sessions on different sources SHALL never share a lease, a cached result or a binding.

## Requirement 12: Semantic query layer

1. The LLM SHALL request only supported operations through approved tools; it SHALL NOT write SQL, MongoDB queries, field names outside the advertised capability vocabulary, or connection details.
2. Python SHALL build every query from the mapping with identifier quoting and bound parameters (PostgreSQL) or validated field paths and an operator allowlist (MongoDB), inside a read-only transaction with a statement timeout and a row limit.
3. Results SHALL be normalised to DataMind shapes and SHALL carry the source, mapping version and as-of instant used.
4. No query text, physical table name, credential or driver message SHALL reach the LLM or the browser.

## Requirement 13: MCP tool compatibility

1. For a source with a Legacy_Profile mapping, the four v1.2.0 tools SHALL work with unchanged argument and result schemas.
2. For any other mapping, the existing tools SHALL be advertised only where their result schemas can be filled from mapped data; otherwise they SHALL NOT be advertised for that source.
3. New semantic tools (for example source description and metric aggregation) SHALL be a separate contract proposal (MCP 1.3.0) and SHALL NOT be added without approval.

## Requirement 14: Churn prediction on external sources

1. `predict_churn` SHALL NOT be advertised for an external source in the first release.
2. It MAY be enabled later only when a model is trained and validated on that source with the existing feature schema and pipeline, and the Project Owner approves it. The internal Random Forest model SHALL never score external data.
3. Rule-based churn bands MAY be shown for an external source only when the fields Rule_V1 needs are mapped, and SHALL be labelled as a rule, not a prediction.

## Requirement 15: Audit

1. Every ADMIN source operation (create, edit, rotate, test, discover, preview, mapping create, validate, test, activate, disable, enable, remove, grant change) and every refused source selection SHALL write an `admin_audit_events` row with actor, action, target, outcome, fixed code and trace id only.
2. Query sessions SHALL record the source and versions used.

## Requirement 16: User interface

1. The ADMIN Data Sources screen SHALL list internal and external sources with state, health timestamps, versions and capabilities, and SHALL provide the add, discovery, mapping wizard, validation, test, activation and lifecycle flows.
2. The workspace SHALL show a source selector with only the sources the user may use, and every answer SHALL show the source name, mapping version and as-of instant.
3. External data SHALL be labelled "External source" with the source name, never "Synthetic dataset", DataMind data or internal records, and SHALL keep its provenance (source identifier, display name, mapping version, as-of instant) outside any tool result sent to the LLM (EDS-4).
4. The interface SHALL show no credential, connection string, host name of a removed source, or raw error text.

## Requirement 17: Testing and isolation

1. The test matrix of `design.md` section 18 SHALL pass on separate test databases, including two concurrent PostgreSQL sources, two concurrent MongoDB sources, different schema, column and collection structures, invalid mappings, read-only enforcement, invalid credentials, rotation, disabling and removal during running queries, timeouts, pool cleanup and unauthorised selection.
2. A Supabase test SHALL run only against a Supabase project and credentials the Project Owner provides and authorises.
3. Existing suites SHALL keep passing unchanged when no external source is selected.
