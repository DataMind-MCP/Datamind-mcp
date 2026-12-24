# Requirements Document

## Introduction

This spec covers Phase 4 of DataMind MCP on the local branch `feat/phase4-mcp-tools`, created from `577cc8d` (the Phase 3 head). The Python FastMCP server exposes the contract v1.1.0 tools `get_customer_metrics`, `search_activity_logs` and `retrieve_domain_context`, and the three D4 resources, on the real development data loaded in Phase 3. Then one live Host question uses two tools.

The documented task ids are P4-01 to P4-09 (`TASK_BREAKDOWN.md`). P4-08 (full `contract:verify` with all four tools) stays Blocked until P5-09 provides a trained churn model (decision OD-3). `predict_churn` is not registered, advertised or stubbed in Phase 4 (D3).

The Project Owner approved these decisions on 2026-12-24 (`docs/phase4/PHASE4_READINESS_REPORT.md` section 6.2):

- **OD-1:** branch `feat/phase4-mcp-tools` from `577cc8d`.
- **OD-2:** this spec.
- **OD-3:** P4-08 stays Blocked.
- **OD-4:** the churn topic uses Rule_V1, labelled as an operational business rule, and the model metadata resource reports `not_trained`.
- **OD-5:** the minimum `datamind_host` writes for P4-09, with safeguards.
- **OD-6:** `local-rule` LLM.
- **OD-7:** `outputSchema` from the strict contract models, verified with the Host.
- **OD-8:** every resource needs a valid token, and all three roles may read.
- **OD-9:** read-only dependency verification.
- **OD-10:** commit the readiness report.

The work reuses Phase 2 (transport, service token, RBAC gate) and Phase 3 (repositories, Customer_Service, Activity_Service, loaded development stores). Contract v1.1.0 is frozen. No wire change, no FC-01 to FC-05 item, no Phase 5 work and no GitHub operation is part of this spec.

Items marked **[Open: UI-n]** need a Project Owner decision before the task that depends on them starts. They are listed in design section 13.

## Glossary

- **Project_Owner**: The sole developer, who approves every decision and authorises each phase.
- **Coding_Agent**: Kiro, which implements, tests and documents under the Project_Owner's direction and never approves its own work.
- **Phase4_Branch**: The local Git branch `feat/phase4-mcp-tools`.
- **Contract**: MCP tool contract v1.1.0: `docs/contracts/mcp-tool-contract.json` and `docs/contracts/README.md`, frozen on 2026-12-23.
- **Contract_Checksum**: SHA-256 `df6b40b03e8e38a5a1219d6620bf8b7ea0c310bd96fc209a77935f6c1fe4fdf0` of `docs/contracts/mcp-tool-contract.json`, recorded at the Phase 4 baseline.
- **Decisions**: D1 to D10 in `CONTRACT_DECISIONS.md`, approved on 2026-12-23, and OD-1 to OD-10, approved on 2026-12-24.
- **MCP_Server**: The FastMCP server built in `server/app/mcp/server.py` and mounted at `/mcp` behind the Service_Token_Guard.
- **Service_Token_Guard**: `server/app/security/guard.py`, which refuses an HTTP request to `/mcp` without a valid Host service token (HTTP 401) before any MCP handling.
- **Role_Gate**: `server/app/mcp/rbac_middleware.py`, the server-side RBAC check from the token role.
- **Identity**: The `ServiceIdentity` (`sub`, `role`, `jti`, `iat`, `exp`) of the current HTTP request, read with `current_identity()`.
- **Roles**: `ADMIN`, `DATA_ANALYST`, `VIEWER`.
- **Registered_Tools**: The tools the MCP_Server advertises in Phase 4: `get_customer_metrics`, `search_activity_logs`, `retrieve_domain_context`.
- **Contract_Models**: The strict Pydantic models (`extra="forbid"`, `strict=True`, frozen) that mirror every Contract argument and result schema.
- **Tool_Services**: The asynchronous facade in `server/app/services/` that the tools and resources call. It wraps the Phase 3 services and the domain-context and resource content.
- **Customer_Service**, **Activity_Service**: The Phase 3 services in `server/app/services/customers.py` and `activity.py`.
- **Service_Error**: `app.services.errors.ServiceError`, with categories `validation`, `no_dataset`, `not_configured`, `timeout`, `unavailable`, `database_error` and `internal`.
- **Contract_Error**: A tool result with `isError: true` whose first text block is the JSON object `{"code": <code>, "message": <message>}`, with `code` one of `INVALID_TOOL_ARGUMENTS`, `FORBIDDEN_ROLE`, `UNKNOWN_TOOL`, `TOOL_FAILED`, `UNAUTHORIZED`.
- **Safe_Message**: An error message that holds no stack trace, SQL, URL, credential, internal role name, raw input value or personal data.
- **Domain_Context_Files**: The versioned curated files in `server/app/domain_context/` that are the single source of `retrieve_domain_context` content (D4).
- **Rule_V1**: The interim churn-risk rule of `docs/data/data-dictionary.md` section 11.2 (D7 9.3). It is an operational business rule, never an ML prediction.
- **Resources**: `datamind://schema/postgresql` (`text/markdown`), `datamind://schema/mongodb` (`text/markdown`) and `datamind://models/churn/metadata` (`application/json`) (D4).
- **Development_Stores**: `datamind_business` and `datamind_activity`, loaded on 2026-12-24 with dataset `ds-6f4f387c9517` (2,000 customers, as-of 2026-12-23).
- **Host_Database**: PostgreSQL database `datamind_host`, owned by the Node Host.
- **Host_Fingerprint**: The read-only `datamind_host` summary (tables, columns, constraints, indexes, Prisma migrations, row counts) and its SHA-256, `7b0bf736da78c24c3658cf864cc03e49707108a45111590bb65acaf248f91441` at the Phase 4 baseline.
- **Contract_Verifier**: `npm run contract:verify -- --url http://localhost:8000/mcp`, run from `host/`.
- **Quality_Gate**: `black --check --diff .`, `flake8 .`, `mypy` and `pytest`, run in `server/` with the project virtual environment. All four must exit 0 in the same run.
- **Baseline**: The state recorded at the start of Phase 4 on the Phase4_Branch at `577cc8d`. Quality_Gate `635 passed, 283 skipped` (122 files). `status.ps1 -Verify` 31 passed, 0 failed. Host_Fingerprint as above, with 0 rows in `users`, `refresh_tokens`, `query_sessions` and `mcp_tool_audit_logs` and 2 Prisma migrations. Contract_Checksum as above. Clean working tree apart from the readiness report.
- **GitHub_Operation**: Any `git fetch`, `pull`, `push`, sync, publish, pull request, remote merge or GitHub Actions run.
- **Progress_Log**: `PROGRESS_LOG.md`, which records commands run and their real results.
- **Task_Breakdown**: `TASK_BREAKDOWN.md`, the single source of truth for task status and progress.

## Requirements

### Requirement 1: Phase 4 start, branch and baseline (OD-1, OD-10)

**User Story:** As the Project_Owner, I want Phase 4 to start from a recorded, verified baseline on its own local branch, so that any regression can be traced to Phase 4 work.

#### Acceptance Criteria

1. THE Coding_Agent SHALL create the Phase4_Branch from commit `577cc8d`, SHALL leave `feat/phase3-data` at `577cc8d` and `main` at `1922ef6`, and SHALL record the commands and SHAs in the Progress_Log.
2. THE Coding_Agent SHALL record the Baseline (Quality_Gate counts, `status.ps1 -Verify` result, Host_Fingerprint, Contract_Checksum, `git status --short`) in the Progress_Log before any Phase 4 code is written.
3. THE Coding_Agent SHALL commit `docs/phase4/PHASE4_READINESS_REPORT.md` locally on the Phase4_Branch in its own commit.
4. THE Coding_Agent SHALL commit this spec (`.kiro/specs/phase4-mcp-tools/`) in its own local commit and SHALL implement no Phase 4 task until the Project_Owner approves the spec.

### Requirement 2: Strict contract models (P4-01)

**User Story:** As the Project_Owner, I want one set of strict Pydantic models that mirror contract v1.1.0, so that arguments, results and advertised schemas all come from a single definition.

#### Acceptance Criteria

1. THE Contract_Models SHALL define an argument model for each of the four Contract tools and a result model for each of the four Contract tools, including the nested objects (`filter_params`, `date_range`, `timestamp_range`, `summary`, customer, event, prediction, domain match).
2. EACH Contract_Model SHALL forbid unknown keys, SHALL refuse type coercion (strict mode), and SHALL carry every enum, `minLength`, `maxLength`, `minimum`, `maximum`, `minItems`, `maxItems` and pattern of the corresponding Contract schema.
3. WHERE the Contract marks a property as optional, THE argument model SHALL accept the property's absence and SHALL refuse an explicit JSON `null` for it. The advertised schema of an optional property SHALL contain no `null` branch.
4. WHERE the Contract marks a result property as required and nullable (`date_range`, `avg_monthly_spend`, `avg_usage_score`, domain `topic`), THE result model SHALL emit the key with `null` when no value exists. WHERE the Contract marks a result property as optional (for example the keys of `filters`), THE result model SHALL omit an absent key and SHALL NOT emit `null` for it.
5. THE argument models SHALL enforce the Contract semantic rules that can be checked without data. `date_range`: `start` ≤ `end` and at most 365 days when both bounds are present. `timestamp_range`: `start` ≤ `end` when both bounds are present, and a bound without an offset is UTC. `predict_churn.customer_ids`: 1 to 50 ids.
6. THE Contract_Models SHALL contain no field outside the Contract, in particular no `churn_risk_source`, `event_id`, `not_scorable` or `feature_payload`.
7. THE result models used by the Phase 3 services SHALL be the same classes as the Contract_Models (one definition), so that the Phase 3 service output and the advertised `outputSchema` cannot drift apart. **[Open: UI-3]**
8. WHEN the unit tests run, THEY SHALL compare each Contract_Model's JSON schema with the corresponding schema in `docs/contracts/mcp-tool-contract.json` at every nesting level: property names, `required`, `additionalProperties: false`, enums, patterns and numeric and length bounds. THEY SHALL also validate at least one valid and one invalid sample per tool.
9. THE `predict_churn` argument and result models SHALL exist for P5-09 and SHALL NOT be registered with the MCP_Server.

### Requirement 3: Service composition and asynchronous bridge

**User Story:** As the Coding_Agent, I want the tools to reach the Phase 3 services through one composition point that respects the import boundary, so that no adapter imports a repository and no database call blocks the event loop.

#### Acceptance Criteria

1. THE Tool_Services SHALL be built in `server/app/services/` from the application's single `DatabaseConnections` instance, and SHALL be the only object the tools and resources use to read data.
2. THE `app/tools`, `app/resources` and `app/mcp` packages SHALL import nothing under `app.repositories`, and `app/main.py` SHALL import only `app.repositories.connections` from that package. The existing test `tests/test_import_boundary.py` SHALL pass unchanged.
3. WHEN a tool or resource needs data, THE Tool_Services SHALL run the synchronous service call in a worker thread with a time budget derived from the database settings. WHEN the budget expires, THE Tool_Services SHALL raise `ServiceError("timeout")`.
4. THE MCP_Server builder SHALL keep a form that registers no tool or resource, so that the existing Phase 2 tests that register contract-named test tools keep working. A separate step SHALL register the Registered_Tools and Resources.
5. THE `create_app` function SHALL build the production MCP_Server with the Registered_Tools and Resources by default, and SHALL keep accepting an injected `mcp_server` for tests.
6. THE database connections SHALL still open once at start-up and close once at shutdown, and a store outage SHALL still not stop the service starting (P3-08).

### Requirement 4: `get_customer_metrics` (P4-02)

**User Story:** As a Host user with any role, I want customer metrics from the real business database through MCP, so that the analytics agent answers with real, masked data.

#### Acceptance Criteria

1. THE MCP_Server SHALL advertise `get_customer_metrics` with the Contract description, `annotations.readOnlyHint: true`, an input schema matching the Contract arguments and an `outputSchema` derived from its result Contract_Model.
2. WHEN `get_customer_metrics` is called with valid arguments, THE tool SHALL return the Customer_Service output as `structuredContent` (and the same JSON as text content). The output SHALL validate against the Contract result schema.
3. THE tool SHALL return `CustomerMetricsResult.output` only and SHALL NOT place `churn_risk_sources` or any other key outside the Contract in the result (FC-01 not approved).
4. WHEN no `limit` is given, THE tool SHALL return at most 20 customers and SHALL echo `limit: 20`. WHEN `limit` is 1 to 50, THE tool SHALL apply it.
5. THE tool SHALL return customers ordered by `customer_id` by numeric Id_Sequence, with every `contact_email` masked and every `contact_name` shortened by the Customer_Service.
6. WHEN the filters match no customer, THE tool SHALL return a valid result with `customers: []`, `summary.customers: 0`, `total_monthly_spend: 0`, both averages `null` and `by_status` as computed by the Customer_Service.
7. WHEN each of the five filters, every allowed value of each filter, a `date_range` and their combinations are supplied, THE tool SHALL return only matching customers, with `summary` covering every match before `limit` (D1).
8. WHEN a `date_range` with only `start`, only `end`, or no bound is supplied (all valid under the Contract), THE tool SHALL handle it as decided under **[Open: UI-1]** and SHALL NOT refuse a Contract-valid argument without a recorded Project_Owner decision.
9. THE roles `ADMIN`, `DATA_ANALYST` and `VIEWER` SHALL each be able to call the tool (D1 RBAC).

### Requirement 5: `search_activity_logs` (P4-03)

**User Story:** As an analyst, I want the activity history of one customer account from MongoDB through MCP, so that the agent can combine account metrics with behaviour.

#### Acceptance Criteria

1. THE MCP_Server SHALL advertise `search_activity_logs` with the Contract description, `annotations.readOnlyHint: true`, an input schema matching the Contract arguments and an `outputSchema` derived from its result Contract_Model.
2. WHEN `search_activity_logs` is called by `ADMIN` or `DATA_ANALYST` with valid arguments, THE tool SHALL return the Activity_Service output, which SHALL validate against the Contract result schema.
3. WHEN `search_activity_logs` is called by `VIEWER`, THE Role_Gate SHALL refuse it with a Contract_Error of code `FORBIDDEN_ROLE` before any data is read.
4. THE result SHALL satisfy `returned == len(events)`, SHALL hold `event_counts` over the full match (not the returned page), SHALL order events newest first, SHALL format each `timestamp` as UTC ending in `Z`, and SHALL contain no `event_id` (D5, D6).
5. WHEN `user_id` names no existing customer, THE tool SHALL return a valid result with `returned: 0`, `events: []` and the `event_counts` the Activity_Service produces for an empty match. The test SHALL record the actual `event_counts` value.
6. WHEN no `timestamp_range` is given, THE match SHALL be the customer's full history up to the As_Of_Date (D6). WHEN `timestamp_range` is the empty object `{}`, THE tool SHALL behave as decided under **[Open: UI-2]**.
7. THE token `sub` SHALL NOT be used as a data filter. The data filter SHALL be the `user_id` argument only (D5).

### Requirement 6: `retrieve_domain_context` with curated business rules (P4-04, OD-4)

**User Story:** As a Host user with any role, I want approved business definitions on demand, so that the agent explains metrics, schema, churn risk and guardrails without inventing them.

#### Acceptance Criteria

1. THE MCP_Server SHALL advertise `retrieve_domain_context` with the Contract description, `annotations.readOnlyHint: true`, an input schema matching the Contract arguments and an `outputSchema` derived from its result Contract_Model.
2. THE content SHALL come only from the Domain_Context_Files, loaded from a fixed set of package files at start-up and validated against a strict model. THE tool SHALL never read a file named or derived from caller input, and SHALL never evaluate caller input.
3. EACH entry SHALL have an id of the form `CTX-<TOPIC>-NN` (for example `CTX-CHURN-01`), a topic from the four Contract topics, a title of 1 to 200 characters and content of 1 to 2,000 characters. Ids SHALL be unique.
4. THE `churn` topic SHALL describe the Rule_V1 thresholds exactly as in `docs/data/data-dictionary.md` section 11.2. It SHALL label Rule_V1 as an operational business rule, not a trained ML prediction, and SHALL state that no trained churn model is available in this version **[Open: UI-5]**. It SHALL also describe the churn label (D8) and the meaning of `not_found` (D3). It SHALL contain no probability, model-derived risk band, model threshold or metric.
5. THE `metrics`, `schema` and `guardrails` topics SHALL carry the D4 content, copied or paraphrased only from `docs/data/data-dictionary.md`, `CONTRACT_DECISIONS.md` and the Contract. Each entry SHALL record its source document and section in the file (not in the tool output).
6. THE matching SHALL be deterministic keyword scoring, filtered by `topic` when given, returning at most 5 matches ordered by descending score and then ascending id. Entries with score 0 SHALL be excluded. A query with no match SHALL return `matches: []`.
7. THE result SHALL echo `query` and `topic` (`null` when no topic was given) as the Contract requires.
8. THE roles `ADMIN`, `DATA_ANALYST` and `VIEWER` SHALL each be able to call the tool.
9. IF a Domain_Context_File is missing or invalid, THEN THE MCP_Server SHALL refuse to start with a configuration error that names the file and the field, and that holds no file content.

### Requirement 7: Three MCP resources (P4-05, OD-4, OD-8)

**User Story:** As a Host user, I want read-only schema and model-status resources, so that the agent can learn the data shape without any data rows or credentials.

#### Acceptance Criteria

1. THE `resources/list` response SHALL list exactly the three Resources with their D4 MIME types, and SHALL NOT list `datamind://business/rules` (FC-02 not approved).
2. WHEN `datamind://schema/postgresql` is read, THE MCP_Server SHALL return Markdown with the business fields the tools expose, the allowed filter values, the derived-field definitions (D7), the As_Of_Date and Dataset_Version read from `dataset_metadata`, and the active `churn_risk` source (`rule`, Rule_V1, while no model is active). It SHALL contain no credential, row data or internal role name.
3. WHEN `datamind://schema/mongodb` is read, THE MCP_Server SHALL return Markdown with the `activity_events` fields the tool exposes, the nine event types, the metadata keys per event type, the timestamp rules and the `user_id` to `customer_id` mapping (D5, D6). It SHALL contain no credential, row data or internal role name.
4. WHEN `datamind://models/churn/metadata` is read, THE MCP_Server SHALL return exactly the JSON `{"status":"not_trained"}` with MIME type `application/json`, and no invented value.
5. THE schema Resources SHALL be generated from the same constants and metadata the server uses. A unit test SHALL fail when a column or field named in a Resource is absent from `server/migrations/postgresql/0001_business_schema.sql` or `server/migrations/mongodb/activity_events.validator.json`.
6. WHEN a Resource read is made with a valid service token for any of the Roles, THE MCP_Server SHALL return the Resource. WHEN the request has no valid token, THE Service_Token_Guard SHALL refuse it with HTTP 401 before MCP handling. WHEN no verified Identity or a role outside the Roles reaches the resource handler, THE MCP_Server SHALL refuse the read without content (OD-8).
7. IF the data a Resource needs is unavailable (for example `dataset_metadata` cannot be read), THEN THE MCP_Server SHALL return a protocol error with a Safe_Message and SHALL NOT return partial or invented content.

### Requirement 8: MCP-boundary validation, limits and safe error mapping (P4-06)

**User Story:** As the Project_Owner, I want every refusal and failure to reach the Host as a Contract_Error with a Safe_Message, so that the Host handles errors uniformly and nothing internal leaks.

#### Acceptance Criteria

1. WHEN arguments fail Contract_Model validation (unknown key, wrong type, explicit `null`, out-of-range value, enum or pattern mismatch, semantic rule), THE MCP_Server SHALL return a Contract_Error with code `INVALID_TOOL_ARGUMENTS`. The message SHALL name the offending field path and rule and SHALL NOT repeat the input value.
2. WHEN a field path in a validation message is derived from a caller-supplied key, THE MCP_Server SHALL include it only if it matches `^[A-Za-z0-9_.-]{1,64}$`, and SHALL otherwise replace it with a fixed placeholder.
3. WHEN a tool body raises `ServiceError("validation")`, THE MCP_Server SHALL return `INVALID_TOOL_ARGUMENTS` with the field name only. WHEN it raises any other Service_Error category or any other exception, THE MCP_Server SHALL return `TOOL_FAILED` with a fixed Safe_Message per category.
4. WHEN a tool fails, THE MCP_Server SHALL log the tool name, the error category or exception type, the role and the `X-Correlation-ID`, and SHALL NOT log the arguments, the token, SQL, URLs or result data.
5. THE MCP_Server SHALL turn any plain-text error result produced by FastMCP itself (masked exception, unknown tool) into a Contract_Error, so that no tool error reaches the Host as non-JSON text.
6. WHEN a tool name is not a Contract tool, THE MCP_Server SHALL return `UNKNOWN_TOOL` (unchanged Phase 2 behaviour). WHEN `predict_churn` is called by `ADMIN` or `DATA_ANALYST`, THE MCP_Server SHALL return `UNKNOWN_TOOL`, because the tool is not registered (D3). WHEN it is called by `VIEWER`, THE Role_Gate SHALL return `FORBIDDEN_ROLE`.
7. THE limits SHALL be enforced at the boundary and again in the repositories: `limit` 1 to 50, at most 50 customers or events per result, at most 50 ids, at most 5 domain matches, `query` 1 to 500 characters, date window at most 365 days.
8. THE email masking and contact-name shortening SHALL NOT be re-implemented in the MCP layer. The tools SHALL return the Customer_Service DTOs, which are already minimised (P3-09).

### Requirement 9: Access control for tools and resources (D1, D3, OD-8)

**User Story:** As the Project_Owner, I want the server to enforce the role matrix itself, so that a compromised or buggy client cannot widen access.

#### Acceptance Criteria

1. THE Role_Gate SHALL keep re-checking every `tools/call` from the Identity of the current HTTP request, never from the MCP session (D1).
2. THE effective tool matrix SHALL be: `ADMIN` and `DATA_ANALYST` may call every Registered_Tool. `VIEWER` may call `get_customer_metrics` and `retrieve_domain_context` only.
3. THE Resources SHALL be readable by `ADMIN`, `DATA_ANALYST` and `VIEWER`, including the Host's connection-level identity (`sub=datamind-host`, `role=VIEWER`).
4. THE `tools/list` response SHALL advertise exactly the Registered_Tools, each with `annotations.readOnlyHint: true`, and SHALL NOT advertise `predict_churn` or any non-Contract tool.
5. THE Service_Token_Guard, token verification, replay protection and shared-session identity behaviour of Phase 2 SHALL stay unchanged, and their existing tests SHALL keep passing.

### Requirement 10: Advertised schemas and Host compatibility (OD-7)

**User Story:** As the Project_Owner, I want the advertised input and output schemas to match the contract and to be accepted by the Host's MCP SDK, so that live calls never fail on schema mismatches.

#### Acceptance Criteria

1. THE advertised `inputSchema` of each Registered_Tool SHALL have the Contract's property names and `required` list and `additionalProperties: false` at the top level and at every nested object level. It SHALL contain no `$ref` that the Host cannot resolve.
2. THE advertised `outputSchema` of each Registered_Tool SHALL be derived from its result Contract_Model, and every result the tool returns SHALL validate against both its advertised `outputSchema` and the Contract result schema.
3. THE advertised `outputSchema` SHALL use only JSON Schema keywords that the Host's MCP SDK validator accepts. The Coding_Agent SHALL verify this before relying on it, by calling every Registered_Tool through the Host SDK `Client.callTool` (which validates `structuredContent` against the advertised `outputSchema`) against the running server.
4. IF the Host SDK refuses an advertised `outputSchema`, THEN THE Coding_Agent SHALL stop, report the keyword and the tool to the Project_Owner, and SHALL NOT silently drop `outputSchema`.

### Requirement 11: Python tests (P4-07)

**User Story:** As the Project_Owner, I want automated tests for every tool, resource, schema, role and failure path, so that Phase 4 behaviour is proven and stays proven.

#### Acceptance Criteria

1. THE tests SHALL cover each Registered_Tool and each Resource over real Streamable HTTP with service tokens (live uvicorn, as in Phase 2), using test doubles of the Tool_Services so that no database is needed.
2. THE tests SHALL cover the full role matrix: 3 Roles × 4 Contract tools plus non-Contract names, and 3 Roles × 3 Resources plus a request without a token.
3. THE tests SHALL cover the semantic rules (Requirement 2.5), the limits (Requirement 8.7), the empty results (Requirements 4.6, 5.5), every Service_Error category mapping and the FastMCP plain-text normalisation (Requirement 8).
4. THE tests SHALL assert that no error message or log record from a tool failure contains the input value, an email address, SQL text, a URL or a token. They SHALL use marker values and the existing report-redaction hook.
5. THE opt-in development smoke test (`DATAMIND_DEV_SMOKE=1`) SHALL be extended to call each Registered_Tool and read each Resource over `/mcp` against the Development_Stores, using only the runtime read-only logins.
6. THE existing assertions that `tools/list` and `resources/list` are empty (`tests/test_mcp_transport.py`) SHALL be replaced by assertions of the exact Phase 4 lists in the same commit that registers the first tool. The reason SHALL be recorded in the Progress_Log. No other existing test SHALL be deleted or weakened.
7. THE destructive integration suite SHALL still pass on the Test_Targets, and the Quality_Gate SHALL pass with no new skip marker, `noqa`, `type: ignore` or configuration exclusion unless its reason is recorded in the Progress_Log.

### Requirement 12: Contract verification and the status of P4-08 (OD-3)

**User Story:** As the Project_Owner, I want measured evidence of conformance with the Host's own verifier, so that Phase 4 is accepted on facts and P4-08 stays honestly blocked.

#### Acceptance Criteria

1. WHEN `get_customer_metrics` and `search_activity_logs` are registered (Checkpoint B), THE Coding_Agent SHALL run the Contract_Verifier against the Development_Stores and record every PASS, WARN and FAIL line.
2. WHEN every Registered_Tool and Resource is complete (Checkpoint C), THE Contract_Verifier run SHALL show `predict_churn.advertised` as the only FAIL. Every check of the three Registered_Tools, the three `auth.*` checks, `connect` and `host_client` SHALL PASS. Any WARN SHALL be recorded with its reason.
3. THE Coding_Agent SHALL keep P4-08 out of the Completed state in the Task_Breakdown, SHALL record it as Blocked by P5-09 with the Checkpoint C verifier output, and SHALL NOT register, advertise or stub `predict_churn`.

### Requirement 13: Live Host multi-tool run (P4-09, OD-5, OD-6)

**User Story:** As the Project_Owner, I want one real question answered end to end by the Host over the Python server, so that the integration is proven with live data and full audit.

#### Acceptance Criteria

1. BEFORE any write to the Host_Database, THE Coding_Agent SHALL inspect the seed implementation (`host/prisma/seed.ts`) and the Host_Database state (read-only), and SHALL record the Host_Fingerprint, the table row counts and the applied Prisma migrations.
2. THE Coding_Agent SHALL write to the Host_Database only through the Host's own code paths. These are `npm run db:seed` (which only creates the three default accounts if absent and never changes an existing account) and the Host's login and analytics endpoints. THE Coding_Agent SHALL NOT run `prisma migrate dev`, `migrate reset`, `db push` or any SQL that changes, deletes or truncates Host data.
3. THE seed passwords SHALL be supplied through `SEED_ADMIN_PASSWORD`, `SEED_ANALYST_PASSWORD` and `SEED_VIEWER_PASSWORD` from a git-ignored secrets file that only the current Windows user can access, so that the seed never prints a generated password. Seed output SHALL be captured to a file and scanned before it is shown. No password SHALL appear in any output, log, document or commit.
4. THE Host SHALL run with its existing `host/.env` (`DEMO_FALLBACK_MODE=false`, `LLM_PROVIDER=local-rule`) and no paid API key, and SHALL NOT have its code or configuration changed for this run.
5. WHEN a `DATA_ANALYST` asks one question through `POST /analytics/query`, THE answer SHALL use `get_customer_metrics` and then `search_activity_logs` on the live Python server, SHALL report `meta.demoFallbackMode: false` and `meta.llmProvider: "local-rule"`, and SHALL show both tools in the execution trace with status `success`.
6. AFTER the run, THE Coding_Agent SHALL confirm with read-only queries that one `query_sessions` row with status `COMPLETED` and two `mcp_tool_audit_logs` rows for the two tools, linked by session and trace id, exist. It SHALL record tool names, statuses and counts only, not parameters.
7. AFTER the run, THE Host_Database structure (tables, columns, constraints, indexes, Prisma migrations) SHALL be unchanged from the Baseline. The only row changes SHALL be the seeded `users`, the `refresh_tokens` of the logins, and the run's `query_sessions` and `mcp_tool_audit_logs` rows, each recorded as a before and after count.
8. THE Development_Stores SHALL be unchanged by the run (read-only logins only). `check_consistency --profile dev` SHALL still report 0 for all seven checks.

### Requirement 14: Preservation of the frozen contract and Phases 1 to 3

**User Story:** As the Project_Owner, I want Phase 4 to add behaviour without changing anything already approved or completed, so that earlier evidence stays valid.

#### Acceptance Criteria

1. THE file `docs/contracts/mcp-tool-contract.json` SHALL keep the Contract_Checksum at every checkpoint, and `docs/contracts/README.md` and `CONTRACT_DECISIONS.md` SHALL be unchanged.
2. THE business migrations, MongoDB validator and index files, database roles, privileges and credentials SHALL be unchanged, and `status.ps1 -Verify` SHALL report 31 passed, 0 failed at each checkpoint.
3. THE Host code, Host configuration and Host tests SHALL be unchanged.
4. WHERE a Phase 3 module must change to meet the Contract (Requirement 2.7, Requirement 4.8), THE change SHALL be limited to what the recorded decision requires, SHALL keep every existing Phase 3 test passing, and SHALL be listed in the Progress_Log with its reason.
5. THE FC-01 to FC-05 proposals SHALL stay unimplemented. No output SHALL contain `churn_risk_source`.

### Requirement 15: Security and privacy

**User Story:** As the Project_Owner, I want Phase 4 to keep every secret and personal value out of outputs, logs and commits, so that the system stays safe to demonstrate.

#### Acceptance Criteria

1. THE runtime SHALL use only `datamind_analytics_ro` and `activity_reader` for the business stores (D9).
2. No command output, log, test report, document or commit SHALL contain a password, a database URL with credentials, the service secret, a bearer token or an unmasked email. Each commit SHALL pass the staged-diff secret scan with 0 hits.
3. THE Tool_Services and tools SHALL NOT log arguments, results or Raw_Records.
4. THE MCP_Server SHALL keep `mask_error_details=True` and `strict_input_validation=True`.
5. THE Domain_Context_Files and Resources SHALL contain no personal data, credential, internal role name or connection detail.

### Requirement 16: Dependencies (OD-9)

**User Story:** As the Project_Owner, I want dependency changes only with my separate approval, so that the pinned, reviewed stack stays stable.

#### Acceptance Criteria

1. THE Coding_Agent SHALL record the installed versions (`fastmcp 4.2.7`, `mcp 2.3.0`, `pydantic 2.14.4`), the newest releases found and the advisory status, and SHALL change no pin, add no package and remove no package without a separate Project_Owner approval.
2. WHERE a Phase 4 test needs a package that is installed only as a transitive dependency (for example `jsonschema`), THE Coding_Agent SHALL either avoid it or declare it only after Project_Owner approval. **[Open: UI-4]**
3. THE code SHALL use no FastMCP or MCP API that the installed version reports as deprecated.

### Requirement 17: Local Git workflow and evidence (W-08)

**User Story:** As the Project_Owner, I want every step committed locally with real evidence, so that the history is reviewable when GitHub integration resumes after Phase 6.

#### Acceptance Criteria

1. THE Coding_Agent SHALL perform no GitHub_Operation and SHALL NOT modify `main`, `develop` or `feat/phase3-data`.
2. EACH task SHALL end with a local commit on the Phase4_Branch whose message names the task id. Files SHALL be staged by name and checked with `git diff --cached --stat` before the commit. A follow-up commit SHALL record the SHA in the Progress_Log.
3. THE Progress_Log SHALL record, for every task and checkpoint, the commands run and their real results. A result that was not obtained SHALL NOT be written as obtained.
4. A task SHALL be marked Completed in the Task_Breakdown only after its acceptance checks passed and it is committed. A task that cannot proceed SHALL be marked Blocked with the blocker named, and the Project_Owner SHALL be told.

### Requirement 18: Phase 4 completion report and stop

**User Story:** As the Project_Owner, I want a final report and a hard stop at the end of Phase 4, so that I decide when Phase 5 starts.

#### Acceptance Criteria

1. WHEN P4-01 to P4-07 and P4-09 are Completed, THE Coding_Agent SHALL deliver a report with the final Quality_Gate, the Checkpoint C verifier output, the P4-09 evidence, the Host_Database before and after counts, the Contract_Checksum, the commits and the recomputed progress.
2. THE report SHALL list P4-08 as Blocked by P5-09.
3. AFTER the report, THE Coding_Agent SHALL stop and SHALL NOT start Phase 5.
