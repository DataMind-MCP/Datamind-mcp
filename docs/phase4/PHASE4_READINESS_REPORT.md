# Phase 4 readiness report: MCP tools, resources and live Host integration

- Date: 2026-12-24 (machine clock; matches the Phase 3 records).
- Branch read: `feat/phase3-data` at `577cc8d`, clean working tree. `main` at `1922ef6`, unchanged.
- Type: planning and readiness assessment only. No Phase 4 code was written, no application file was changed, and no fetch, pull, push, PR or merge was run. This file is the only file added.
- Status: **waiting for the Project Owner's authorisation (W-07).**

## 1. Sources read

| Source | What it gave |
|---|---|
| `TASK_BREAKDOWN.md` (Phase 4 table, acceptance checks for P4-01 to P4-09, Phase 5 and 6 dependencies) | Task IDs, points, dependencies, acceptance checks |
| `IMPLEMENTATION_PLAN.md` (Phase 4 section, 7.4 to 7.6 W-07/W-08, section 9 risks) | Steps, files, deliverable, the expected verifier failure, the working rules, risk R12 |
| `CONTRACT_DECISIONS.md` D1 to D10, FC-01 to FC-05 | Binding behaviour of the tools and resources |
| `docs/contracts/mcp-tool-contract.json` v1.1.0 and `docs/contracts/README.md` | Argument and result schemas, constants, error shape, the `contract:verify` checks |
| `ARCHITECTURE.md` sections 1, 2, 5, 6 | Trust boundaries, MCP surface, shared service layer |
| `PROGRESS_LOG.md` | Phase 2 and 3 evidence (P2-05 to P2-08, P3-08 to P3-12, the development reset) |
| `prd.md` FR-04, FR-05 (through a read-only sub-agent) | PRD wording for the tools and resources |
| `docs/api/*`, `docs/design/R9_question_privacy.md`, both handoff briefs | `demoFallbackMode`, R9 privacy, risk items R3, R4, R6 |
| Server code: `app/mcp/*`, `app/security/*`, `app/services/*`, `app/main.py`, empty `app/tools`, `app/resources`, `app/domain_context`, `app/models`; tests `test_import_boundary.py`, `test_mcp_auth.py`, `test_mcp_transport.py`, `test_contract_dto_keys.py` | What Phase 4 builds on |
| Host code: `IMcpClient.ts`, `StreamableHttpMcpClient.ts`, `AnalyticsAgentOrchestrator.ts`, `server.ts`, `verifyContract.ts`, `rbac.policy.ts`, `LocalRuleLLMAdapter.ts`, `prisma/seed.ts`, `env.schema.ts` | How the Host calls the server and how conformance is measured |

**No Phase 4 Kiro spec exists.** `.kiro/specs/` holds only `phase3-business-data` and `monorepo-scaffold-ci`. The Phase 4 requirements in this report come from the documents above only.

## 2. Phase 4 scope and task IDs

Phase 4 has 9 tasks and 35 points (`TASK_BREAKDOWN.md`).

| ID | Task | Pts | Depends on | Acceptance (from `TASK_BREAKDOWN.md`) |
|---|---|---:|---|---|
| P4-01 | Strict Pydantic models mirroring v1.1.0 | 3 | P2-02 | Models refuse extra keys and mirror every v1.1.0 name, enum, range, length and pattern; a test validates sample outputs against the contract JSON |
| P4-02 | `get_customer_metrics` | 5 | P2-06, P3-09, P4-01 | Every filter, the date window, default limit 20 and an empty result give valid output; rows in `customer_id` order; email masked; VIEWER access works |
| P4-03 | `search_activity_logs` | 5 | P2-06, P3-10, P4-01 | ADMIN and DATA_ANALYST succeed; VIEWER gets `FORBIDDEN_ROLE`; `returned == len(events)`; `event_counts` covers the full match; an unknown customer gives an empty result |
| P4-04 | `retrieve_domain_context` with curated business rules (D4) | 3 | P4-01 | At most five strict matches per topic, from the curated files only |
| P4-05 | Three MCP resources (D4) | 3 | P3-02, P4-01 | The three URIs return the D4 MIME types; model metadata reports `not_trained` truthfully until P5-07 |
| P4-06 | MCP-boundary validation, limits and safe error mapping | 3 | P4-02 | Arguments validated at the boundary, limits enforced, errors as `{code, message}` with `isError: true`, database failures give `TOOL_FAILED` with a detailed internal log only; masking is not re-implemented |
| P4-07 | Python tool, resource, schema and RBAC tests | 3 | P4-02 to P4-06 | pytest covers every tool and resource, the RBAC matrix, semantic rules and failure mapping |
| P4-08 | Full `contract:verify` pass against Python (all four tools) | 5 | P4-07, **P5-09** | `npm run contract:verify -- --url http://localhost:8000/mcp` exits 0 with all four tools advertised |
| P4-09 | Live Host multi-tool run (PostgreSQL + MongoDB) | 5 | P2-08, P4-07 | A live Host question uses `get_customer_metrics` then `search_activity_logs`; `meta.demoFallbackMode` is false; session and audit rows exist; the trace shows both tools |

Out of scope for Phase 4:
- `predict_churn` implementation (P5-09) and any placeholder for it.
- The `/internal/v1/*` REST endpoints (P6-04, D10).
- Hosted-LLM tuning (P6-01) and CI conformance (P6-02).
- Every FC-01 to FC-05 proposal.

## 3. Readiness and dependency map

| ID | Upstream status | Ready now? |
|---|---|---|
| P4-01 | P2-02 Completed | **Ready** |
| P4-02 | P2-06, P3-09 Completed; P4-01 open | After P4-01 |
| P4-03 | P2-06, P3-10 Completed; P4-01 open | After P4-01 |
| P4-04 | P4-01 open | After P4-01; the content needs decision OD-4 |
| P4-05 | P3-02 Completed; P4-01 open | After P4-01; the access rule needs decision OD-8 |
| P4-06 | P4-02 open | After P4-02; practically completed after P4-03 to P4-05 |
| P4-07 | P4-02 to P4-06 open | After P4-02 to P4-06 |
| P4-08 | P4-07 open; **P5-09 Not Started (Phase 5)** | **Cannot complete in Phase 4** (D3: `predict_churn` is not advertised until a trained model exists) |
| P4-09 | P2-08 Completed; P4-07 open | After P4-07; needs decisions OD-5 and OD-6 |

```mermaid
flowchart LR
  P202[P2-02 done] --> P401[P4-01 models]
  P206[P2-06 done] --> P402
  P206 --> P403
  P309[P3-09 done] --> P402[P4-02 get_customer_metrics]
  P310[P3-10 done] --> P403[P4-03 search_activity_logs]
  P302[P3-02 done] --> P405
  P401 --> P402
  P401 --> P403
  P401 --> P404[P4-04 retrieve_domain_context]
  P401 --> P405[P4-05 resources]
  P402 --> P406[P4-06 boundary and errors]
  P402 --> P407[P4-07 tests]
  P403 --> P407
  P404 --> P407
  P405 --> P407
  P406 --> P407
  P407 --> P409[P4-09 live Host run]
  P208[P2-08 done] --> P409
  P407 --> P408[P4-08 full contract:verify]
  P509[P5-09 Phase 5] -.-> P408
  P409 --> P601[P6-01]
  P408 --> P602[P6-02]
  P408 --> P703[P7-03]
```

Points that can be earned in Phase 4: 30 of 35, because P4-08 (5) waits for P5-09. If all eight other tasks are completed, the project moves from 112/306 (36.6%) to 142/306 (46.4%).

## 4. How Phase 4 connects to the Phase 3 architecture

```mermaid
flowchart TB
  Host[Node Host: StreamableHttpMcpClient] -->|"Streamable HTTP /mcp, Bearer service token per request"| Guard
  subgraph Python server
    Guard[ServiceTokenGuard - P2-06] --> MCP[FastMCP build_mcp_server]
    MCP --> RBAC[RoleGateMiddleware - P2-06]
    RBAC --> Tools["app/tools/* (P4-02..P4-04) - NEW"]
    MCP --> Res["app/resources/* (P4-05) - NEW"]
    Tools --> Models["app/models/contract.py (P4-01) - NEW"]
    Tools --> Svc["app/services: CustomerService, ActivityService (P3-09, P3-10)"]
    Res --> Svc
    Tools --> Ctx["app/domain_context/* curated files (P4-04) - NEW"]
    Svc --> Repo["app/repositories: Metadata, Customer, Activity (Phase 3)"]
    Repo --> Conn["DatabaseConnections (P3-08)"]
  end
  Conn -->|datamind_analytics_ro, read-only| PG[(datamind_business)]
  Conn -->|activity_reader| MG[(datamind_activity)]
```

What Phase 3 already provides:
- **Services.**
  - `CustomerService.get_customer_metrics(filter_params, date_range, limit)` returns `CustomerMetricsResult(output, churn_risk_sources)`. The output is the strict `CustomerMetricsOutput` DTO, already masked (`mask_email`, `shorten_contact_name`) and already shaped to the v1.1.0 result.
  - `ActivityService.search_activity_logs(user_id, event_types, timestamp_range, limit)` returns `ActivityLogsOutput`. It owns the `user_id` to `customer_id` mapping (D5), emits no `event_id`, and uses UTC `Z` timestamps.
  - Neither service takes a token, `sub` or role.
- **Errors.** `ServiceError(category, field)` with categories `validation`, `no_dataset`, `not_configured`, `timeout`, `unavailable`, `database_error` and `internal`. Its messages contain no SQL, values or secrets.
- **DTO conformance.** `tests/test_contract_dto_keys.py` checks the result DTOs of the two data tools against the contract JSON.
- **Stores.**
  - The development stores are loaded: `ds-6f4f387c9517`, 2,000 customers, 395,311 events, as-of 2026-12-23.
  - A read-only smoke test (`tests/test_dev_smoke.py`) passes against them.
  - The Test_Targets and the 279 destructive tests remain available.
- **Phase 2 transport and auth.**
  - Streamable HTTP at `/mcp`.
  - Per-request service-token verification with replay protection.
  - `RoleGateMiddleware`, which raises `UNKNOWN_TOOL` and `FORBIDDEN_ROLE` before any tool code runs.
  - `mask_error_details=True` and `strict_input_validation=True`.
  - `tool_error(code, message)` for `{code, message}` errors.

What Phase 4 must add, from the gaps found in the code:
1. **Wiring (no task owns it explicitly).**
   - `main.py` creates only `DatabaseConnections`. No code builds repositories or services, and `build_mcp_server()` takes no arguments.
   - Import rule 3 forbids `main.py` from importing the query repositories.
   - Rule 1 lets only `app/services/` import them.
   - Rule 2 forbids `app/tools`, `app/resources` and `app/mcp` from importing anything under `app.repositories`, including `records` and `errors`.
   - A composition function inside `app/services/` is therefore needed, plus a way to pass the services into the MCP server. This is a design choice for the Phase 4 spec.
2. **Sync-to-async bridge.** The services are synchronous (psycopg pool, PyMongo). The tools run in FastMCP's event loop and need `run_blocking(func, timeout_s)` from `app/repositories/connections.py`, or an equivalent re-exported through `app/services` because of rule 2.
3. **Error mapping.**
   - Nothing yet maps `ServiceError` to the contract codes.
   - `INVALID_TOOL_ARGUMENTS` and `TOOL_FAILED` are defined in `app/mcp/errors.py` but never raised.
   - How FastMCP 4.2.7 reports a `strict_input_validation` failure (JSON-RPC `-32602`, or a non-JSON `isError` text) is unverified. The verifier scores the first as pass and the second as warn.
4. **Input models.** No argument models exist for any tool. There are no result models for `retrieve_domain_context` or `predict_churn`. P4-01 needs the `predict_churn` models too, because P5-09 depends on P4-01. The tool itself must stay unregistered.
5. **Domain-context content and matcher** (P4-04). The `app/domain_context/` package is empty.
6. **Resources** (P4-05). There are none yet, and resources have no role gate (`RoleGateMiddleware` handles `tools/call` only).

## 5. Required components, files, APIs, data access and external services

### 5.1 Python files (planned in `IMPLEMENTATION_PLAN.md` Phase 4 and `CONTRACT_DECISIONS.md`)

| File or package | Task | Notes |
|---|---|---|
| `server/app/models/contract.py` | P4-01 | Argument models for the four tools; result models for `retrieve_domain_context` and `predict_churn`. The existing result DTOs live in `app/services/dto.py`, so the spec must choose to reuse or re-export them and not duplicate them |
| `server/app/tools/get_customer_metrics.py` | P4-02 | Calls `CustomerService`; returns only `result.output` (never `churn_risk_sources`, FC-01) |
| `server/app/tools/search_activity_logs.py` | P4-03 | Calls `ActivityService` |
| `server/app/tools/retrieve_domain_context.py` | P4-04 | Deterministic keyword scoring filtered by topic, at most 5 matches, content at most 2,000 characters, ids `CTX-<TOPIC>-NN`; never reads arbitrary files or runs caller input (D4) |
| `server/app/domain_context/**` | P4-04 | Versioned curated entries for `churn`, `metrics`, `schema` and `guardrails` (D4) |
| `server/app/resources/**` | P4-05 | Three resources. `datamind://schema/postgresql` (`text/markdown`): migration metadata plus `dataset_metadata`, the as-of date and the active `churn_risk` source (`rule` in Phase 4). `datamind://schema/mongodb` (`text/markdown`): the collection validator and the D6 table. `datamind://models/churn/metadata` (`application/json`): `{"status":"not_trained"}` |
| `server/app/services/**` | P4-02 to P4-05 | Composition of repositories and services, and any domain-context or schema service the resources need (rules 1 to 3) |
| `server/app/mcp/server.py`, `server/app/mcp/errors.py` | P4-02 to P4-06 | Registration with `annotations.readOnlyHint: true`, `structuredContent`, optional `outputSchema`, and the error mapping |
| `server/app/main.py` | P4-02 | Passing services into the MCP server, keeping lifecycle ownership in the existing lifespan |
| `server/tests/**` | P4-07 | New tests. Existing tests must change where they assert an empty `tools/list` and `resources/list` (`tests/test_mcp_transport.py` lines 107 and 114) |

### 5.2 Protocol and APIs

- **MCP methods served:**
  - `initialize`, `ping`, GET stream and DELETE, which already exist.
  - `tools/list`: three tools in Phase 4, not role-filtered on the server. The Host filters the list itself.
  - `tools/call`.
  - `resources/list` and `resources/read`.
- **Contract version:** v1.1.0, frozen. No wire change is allowed.
- **Host consumers:**
  - `StreamableHttpMcpClient`, which prefers `structuredContent`, validates every result with strict zod, and refuses unknown keys or unmasked emails with `INVALID_TOOL_RESULT`.
  - `verifyContract.ts`.
  - No Host code calls `readResource` today. Resources are verified only by Python tests unless a Host-side check is added later, and P6-02 already mentions resource conformance.

### 5.3 Database interactions

| Store | Login | Phase 4 use |
|---|---|---|
| `datamind_business` (PostgreSQL) | `datamind_analytics_ro`, session read-only, statement timeout | Read only, through the Phase 3 repositories; `dataset_metadata` and migration metadata for the schema resource |
| `datamind_activity` (MongoDB) | `activity_reader` | Read only, through `ActivityRepository`; the validator for the MongoDB schema resource (whether `activity_reader` may read collection options is to be confirmed) |
| `datamind_host` (PostgreSQL, Host) | Host's own `DATABASE_URL` | **Written by the Host in P4-09:** `users` (seed, see OD-5), `query_sessions`, `mcp_tool_audit_logs`. Python never touches it |

There is no new migration, role or privilege for the business stores in Phase 4.

### 5.4 External services and runtime

- **Python server:** `server\.venv`, Python 3.12.10. Pins: `fastmcp 4.2.7`, `mcp 2.3.0`, `pydantic 2.14.4`. Risk R12 asks for a pin re-review at the start of Phase 4.
- **Host:**
  - Node, with dependencies installed (`@modelcontextprotocol/sdk` is present).
  - `host/.env` holds `FAST_MCP_SERVER_URL`, `DEMO_FALLBACK_MODE=false`, `LLM_PROVIDER=local-rule`, `DATABASE_URL`, `REDIS_URL` and `INTERNAL_SERVICE_SECRET`.
  - The Host secret equals the server's (checked by comparison, not printed).
- **Redis:** not installed (not on PATH and not in `.devtools`). The Host treats Redis down as degraded, not unready (`server.ts`). P2-08 passed in the same state.
- **LLM:** none is needed if `local-rule` is accepted for P4-09 (OD-6). A hosted LLM belongs to P6-01.

## 6. Risks, missing decisions and unresolved requirements

### 6.1 Technical risks

| ID | Risk | Effect | Proposed handling |
|---|---|---|---|
| T1 | FastMCP-generated input schema differs from the contract (property names, `required`, `additionalProperties`) | `<tool>.input_schema` FAIL | Strict models with `extra="forbid"`; a pytest that compares each advertised schema with the contract the same way `compareInputSchema` does |
| T2 | Advertising `outputSchema` makes the Host SDK validate `structuredContent` against the server's own schema; a nullable or number/integer mismatch turns into `INVALID_TOOL_RESULT` (`server_output_schema`) | Live calls fail | Decide in the spec whether to advertise it (the contract says "recommended"); if advertised, test it through `contract:verify` `host_client` |
| T3 | FastMCP's own validation error for bad arguments may not be `{code, message}` JSON | `reject.*` WARN instead of PASS; Host gets an unhelpful message | Verify FastMCP 4.2.7 behaviour first in P4-06; map to `INVALID_TOOL_ARGUMENTS` if it can be done without disabling strict validation |
| T4 | Sync database calls on the event loop | Stalls every MCP session | `run_blocking` with a timeout bounded by the settings; a test with a slow fake |
| T5 | Timeouts: the Host `MCP_TIMEOUT_MS` default is 5,000 ms, and the verifier default is 10,000 ms | `McpTimeoutError` on the Host | Measure call latency on the development stores (2,000 customers); the Phase 3 smoke calls took 0.09 to 0.11 s |
| T6 | Import-boundary rules block a naive wiring | `test_import_boundary` fails | Composition in `app/services/` (section 4, point 1) |
| T7 | Existing tests assert empty tool and resource lists | Gate fails once tools are registered | Update `tests/test_mcp_transport.py` in the same commit that registers the first tool, with a stated reason |
| T8 | A `ServiceError` message or a log line exposes data | Privacy breach | Map categories to fixed messages; log the category and correlation id only; reuse the report-redaction hook |
| T9 | Result drift: a `churn_risk_sources` value, an `event_id` or any extra key reaching the wire | Host discards the result; contract breach | Tools return only the DTO; tests assert exact key sets against the contract |
| T10 | Python 3.11 is not verified locally (3.12 is used; CI is 3.11 and runs only after Phase 6) | Late CI failure reopens tasks (W-08) | Keep to 3.11-compatible syntax; Python 3.11 is installed only if authorised |
| T11 | IDE `git.autofetch` is `true` | Remote refs move without an agent command (W-08) | Unchanged; the agent never bases work on refreshed remote refs |
| T12 | `local-rule` routing may not select both tools for a given question | P4-09 cannot show both tools | Pick a question that `BaselineKeywordRouter` routes to `get_customer_metrics` and then `search_activity_logs` (step 2 uses the first customer id); confirm in a dry run |

### 6.2 Missing decisions (Project Owner)

| ID | Decision needed | Why | Recommendation (not adopted until approved) |
|---|---|---|---|
| OD-1 | Authorise Phase 4 and name its local branch, created from `feat/phase3-data` at `577cc8d` | W-07 and W-08 require a new local branch per phase | `feat/phase4-mcp-tools` |
| OD-2 | Whether Phase 4 uses a Kiro spec (`.kiro/specs/phase4-mcp-tools`: requirements, design, tasks) like Phase 3 | Several design choices below are not decided anywhere | Yes, reviewed before any code |
| OD-3 | How Phase 4 closes with P4-08 open: the expected verifier result and the recorded status of P4-08 | The plan says `predict_churn.advertised` is the only expected failure; P4-08 cannot pass before P5-09 | Phase 4 ends when the other eight tasks pass; P4-08 is recorded as Blocked by P5-09 with the verifier output attached |
| OD-4 | Content of the `churn` topic before a model exists | D4 says the bands and threshold come "from model metadata", which does not exist until P5-07 | Document Rule_V1 (`docs/data/data-dictionary.md` 11.2) as the current source, label it as a rule and not a prediction, and say model thresholds are not available yet. No invented values |
| OD-5 | Permission for the Host to write to `datamind_host` in P4-09: run `npm run db:seed` (three accounts; passwords from `SEED_*_PASSWORD` or generated) and let the Host write `query_sessions` and `mcp_tool_audit_logs` | `datamind_host` has 0 users, and P4-09's acceptance requires session and audit rows. Earlier instructions excluded `datamind_host` | Authorise seed and Host writes for P4-09 only, with passwords never printed; record the fingerprint before and after |
| OD-6 | LLM provider for P4-09 | `host/.env` has `local-rule`; a hosted provider needs a key, and hosted tuning is P6-01 | `local-rule` for P4-09 (`meta.llmProvider` will say `local-rule`) |
| OD-7 | Whether to advertise `outputSchema` (T2) | The contract recommends it but does not require it | Decide in the spec after a test against the Host client |
| OD-8 | Access rule for resources | The contract and D4 define no role rule for `resources/read`; the RBAC middleware does not cover resources | Needs an explicit decision; the content holds no rows or credentials. Not invented here |
| OD-9 | Dependency re-review (R12) of `fastmcp` and `mcp` at the start of Phase 4, which needs a PyPI and changelog lookup (web, not git) | Risk R12 says "Re-review at the start of Phase 4" | Allow a read-only web lookup; change no pin without approval |
| OD-10 | Whether the report and planning commits under W-08 may include this file | This file is currently uncommitted | Commit it locally with the Phase 4 kickoff, or on request |

### 6.3 Unresolved requirements and document conflicts

1. **PRD FR-05 vs D4.** The PRD lists `datamind://business/rules` as a resource. D4 and ARCHITECTURE section 6 defer it to FC-02, which is not approved. D4 governs, so only three resources are exposed.
2. **PRD tool 3 vs D3.** The PRD mentions "prepared feature data" as input. D3 and the contract allow ids only. This does not affect Phase 4 because `predict_churn` is not built here.
3. **PRD vs contract on `retrieve_domain_context`.** The PRD calls it "optional for the first MVP". The contract, D4 and the verifier treat it as required, and it is in scope (P4-04).
4. **Unknown customer in `search_activity_logs`.** The P4-03 acceptance check needs an empty result. No existing test asserts this at the repository or service level, so P4-03 must test it. Whether `event_counts` is `{}` in that case has not been verified.
5. **Error codes.** The contract README lists `INVALID_TOOL_ARGUMENTS`, `FORBIDDEN_ROLE`, `UNKNOWN_TOOL`, `TOOL_FAILED` followed by "...". The server enum adds `UNAUTHORIZED`. No other code should be introduced without approval. The proposed mapping is `validation` to `INVALID_TOOL_ARGUMENTS`, and every other category to `TOOL_FAILED`. P4-06 says "Database failures produce `TOOL_FAILED`".
6. **Calling the unregistered `predict_churn`.** No document defines the response. `RoleGateMiddleware` does not refuse it, because `is_contract_tool("predict_churn")` is true. An ADMIN or DATA_ANALYST call therefore reaches FastMCP, which has no such tool, and FastMCP's own "unknown tool" error is not necessarily `{code, message}` JSON. A VIEWER call is refused with `FORBIDDEN_ROLE`. This behaviour is inferred from the code and has not been run. P4-06 and P4-07 must test it and agree the response (for example `UNKNOWN_TOOL`) without advertising the tool.
7. **Stale texts (record only, outside Phase 4 scope unless approved):**
   - The docstring of `server/app/mcp/__init__.py` still says "Nothing is registered here yet".
   - `host/.env.example` lines 74-75 say live mode answers 501.
8. **Development tooling advisories (risk register):** `black 25.1.0` and `pytest 8.3.5`. Upgrading them is a Project Owner decision and is not part of Phase 4.

## 7. Recommended implementation sequence

Each task ends with its own local commit (W-08), the Quality_Gate (`black --check`, `flake8`, `mypy`, `pytest`), a secret scan of the staged diff, and a `PROGRESS_LOG.md` entry with real results.

| Step | Work | Checkpoint and tests |
|---|---|---|
| 0 | Pre-flight after authorisation: create the branch (OD-1); baseline gate (expect 635 passed, 283 skipped); `status.ps1 -Verify` 31/31; Host fingerprint; contract diff; optional R12 review (OD-9) | Baseline recorded |
| 1 | Phase 4 spec (OD-2): requirements from section 2, design for wiring, async bridge, error mapping, `outputSchema`, domain-context format and resource generation | **Checkpoint A:** Project Owner reviews the spec |
| 2 | **P4-01** contract models | Unit tests: every argument and result model against `mcp-tool-contract.json` (properties, `required`, `additionalProperties:false`, enums, patterns, bounds); the `predict_churn` models exist but nothing registers them |
| 3 | Wiring (inside P4-02): composition in `app/services`, services passed to the MCP server, `run_blocking` bridge | Import-boundary test stays green; lifespan test (open and close once) |
| 4 | **P4-02** `get_customer_metrics`, with the first part of the P4-06 error mapper | Live-uvicorn tests with fake services (every filter, the date window, default 20, empty result, VIEWER allowed); opt-in development smoke through `/mcp`; update the transport test |
| 5 | **P4-03** `search_activity_logs` | RBAC (VIEWER refused), `returned == len(events)`, full-match `event_counts`, unknown customer empty, no `event_id` |
| 6 | **Checkpoint B:** `contract:verify` against the local server on the development stores | Expected: auth and connect PASS; both data tools PASS on schema, valid call, reject and RBAC; `retrieve_domain_context.advertised` and `predict_churn.advertised` FAIL (not built yet) |
| 7 | **P4-04** `retrieve_domain_context` and the curated files (OD-4) | Determinism, topic filter, at most 5 matches, length limits, ids `CTX-<TOPIC>-NN`, no file access from input, `reject.empty_query` and `reject.unknown_topic` |
| 8 | **P4-05** three resources (OD-8) | `resources/list` returns exactly 3; MIME types; `not_trained` JSON; no credential, role name or row in the content; as-of date from `dataset_metadata` |
| 9 | **P4-06** boundary validation, limits, error mapping and logging | Every `ServiceError` category mapped; database outage gives `TOOL_FAILED` with no SQL, URL or value in the message; a log line with the category and correlation id only; FastMCP validation errors shaped as agreed (T3) |
| 10 | **P4-07** test completion | RBAC matrix for 3 roles × 4 tools (including the unregistered `predict_churn`); semantic rules; failure mapping; every resource; full gate |
| 11 | **Checkpoint C:** full gate plus `contract:verify` | Expected only FAIL: `predict_churn.advertised` (its other checks are skipped by the verifier); `host_client` PASS; the destructive integration suite still passes on the Test_Targets; contract JSON byte-identical |
| 12 | **P4-09** live Host run (OD-5, OD-6): seed users, start Python and the Host in live mode, ask a question as DATA_ANALYST that uses both tools | `meta.demoFallbackMode=false`; the trace shows `get_customer_metrics` then `search_activity_logs`; read-only inspection of the `query_sessions` and `mcp_tool_audit_logs` rows; the VIEWER path refuses the activity tool |
| 13 | **Final checkpoint:** report, P4-08 recorded per OD-3, progress recomputed | Stop; Phase 5 not started |

Order rationale: P4-01 unblocks four tasks. P4-02 and P4-03 reuse finished Phase 3 services and give an early verifier signal at Checkpoint B. P4-06 grows with each tool and closes once all tools exist. P4-09 comes last, because it is the only task that writes to `datamind_host`.

## 8. Definition of done for Phase 4

Phase 4 is complete when all of these hold, each with recorded evidence:

1. P4-01 to P4-07 and P4-09 meet their acceptance checks (section 2), each with its own local commit on the Phase 4 branch.
2. `tools/list` advertises exactly `get_customer_metrics`, `search_activity_logs` and `retrieve_domain_context`, each with `readOnlyHint: true`. `predict_churn` is not advertised, and no placeholder exists (D3).
3. `resources/list` returns exactly the three D4 URIs with the D4 MIME types. The model metadata resource returns `{"status":"not_trained"}`.
4. `npm run contract:verify -- --url http://localhost:8000/mcp` against the development stores shows `predict_churn.advertised` as the only FAIL.
5. The live Host question (P4-09) shows `meta.demoFallbackMode=false`, both tools in the trace, and the matching session and audit rows.
6. The Quality_Gate is clean, the destructive integration suite still passes on the Test_Targets, the development smoke test still passes, and `status.ps1 -Verify` reports 31 passed.
7. Contract JSON byte-identical to `d981059`; no FC-01 to FC-05 field or resource; no `churn_risk_source` in any output.
8. No business-store write, credential, role, migration or privilege change. `datamind_host` changed only as authorised under OD-5.
9. P4-08 is recorded as waiting for P5-09 (OD-3). `PROGRESS_LOG.md`, `TASK_BREAKDOWN.md` and `IMPLEMENTATION_PLAN.md` carry the real results and progress (expected 142/306, 46.4%).

Deliverable (plan): a live answer from PostgreSQL and MongoDB with `meta.demoFallbackMode=false`.

## 9. Preservation check

| Item to preserve | How the proposed plan keeps it |
|---|---|
| Contract v1.1.0 (frozen, D2) | No wire change; tests compare against the committed JSON; `git diff --exit-code d981059 -- docs/contracts/mcp-tool-contract.json` at every checkpoint |
| D3 (`predict_churn` not advertised) | Not registered in Phase 4; a test asserts it is absent from `tools/list` |
| D4 (three resources, rules via the tool) | Exactly three URIs; no `datamind://business/rules` |
| D5 to D7 (wire field names, events, derivations) | Tools return the Phase 3 DTOs unchanged |
| FC-01 to FC-05 unapproved | `churn_risk_sources` stays beside the DTO and never reaches the wire |
| Service-token auth and identity per request (D1, P2-06) | No change to `ServiceTokenGuard` or `ServiceTokenVerifier`; existing auth tests stay |
| Python RBAC | `RoleGateMiddleware` unchanged; the matrix is tested for every registered tool |
| Read-only runtime (D9) | Only `datamind_analytics_ro` and `activity_reader`; the session read-only flag and statement timeout stay |
| Import boundary (P3-09 to P3-12) | Wiring inside `app/services`; `test_import_boundary.py` stays unchanged and green |
| Phase 3 behaviour | Repositories, services, scripts, migrations and validators are not edited; the destructive suite and the development smoke test are re-run |
| Secrets | No password or URL printed or committed; staged-diff scan before each commit; report-redaction hook kept |
| Git rules (W-08) | Local commits only; no fetch, pull, push, PR or merge; `main` untouched |

## 10. Recommended first implementation task

**P4-01: strict Pydantic models mirroring v1.1.0**, after Step 0 and the Checkpoint A spec review.

- Its only dependency (P2-02) is complete.
- It unblocks P4-02, P4-03, P4-04 and P4-05.
- It touches no database, the Host or the wire.
- It is fully testable against the committed contract JSON.
- P5-09 later depends on its `predict_churn` models.

## 11. Stop

No Phase 4 work has started. The next step needs the Project Owner's authorisation of Phase 4 and answers to OD-1 to OD-10 (at least OD-1, OD-2 and OD-3 before Step 1; OD-5 and OD-6 before P4-09).

## 12. Final outcome (added 2026-12-24 after the Phase 4 cycle)

The Project Owner approved OD-1 to OD-10 and UI-1 to UI-8. Phase 4 then ran as one continuous cycle on `feat/phase4-mcp-tools`, with local commits only.

| Task | Status | Commit |
|---|---|---|
| P4-01 Strict contract models | Completed | `af69e37` |
| P4-02 `get_customer_metrics` (and service wiring) | Completed | `3232dbd` |
| P4-03 `search_activity_logs` | Completed | `3207ede` |
| P4-04 `retrieve_domain_context` | Completed | `b77f291` |
| P4-05 Three MCP resources | Completed | `5dc0e35` |
| P4-06 Boundary validation and safe errors | Completed | `f81c714` |
| P4-07 Tool, resource, schema and RBAC tests | Completed | `e1e6aec` |
| P4-08 Full `contract:verify` | **Blocked by P5-09** | Checkpoint C `86f2918` |
| P4-09 Live Host multi-tool run | Completed | `31c1eea` |

Points: 30 of 35 for Phase 4. The project stands at 142/306 (46.4%).

Results:
- **Checkpoint C `contract:verify`:** 19 passed, 1 failed. The only failure is `predict_churn.advertised`.
- **Host SDK output-schema check:** all three tools accepted.
- **Live Host question:** `get_customer_metrics` then `search_activity_logs` on the development stores, with `demoFallbackMode: false`, `llmProvider: local-rule`, and session and audit rows stored.
- **Final gates:** unit 900 passed, 287 skipped; destructive 280 passed with the final-gate test; development smoke 7 passed; `verify_dataset` 5 PASS; consistency all 0; provisioning 31/31.
- **Contract:** SHA-256 unchanged.

Known limitations are listed in `PROGRESS_LOG.md` (final Phase 4 entry) and in `.kiro/specs/phase4-mcp-tools/tasks.md` (implementation notes).
