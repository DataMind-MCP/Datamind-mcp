# DataMind MCP: Task Breakdown

Last updated: 2026-12-22. Status of this file: **proposed, awaiting approval** (see `IMPLEMENTATION_PLAN.md` section 4 for open decisions).

This file is the **single source of truth for task status**. `IMPLEMENTATION_PLAN.md` only summarizes it.

## How to read this file

- **Size and points:** S = 1, M = 3, L = 5. Points are a relative weight, used only to compute progress. They are not hours.
- **Stage:** FYP1 or FYP2 (see `IMPLEMENTATION_PLAN.md` section 8).
- **Status:** `Not Started`, `In Progress`, `Completed`, `Blocked`. A task is `Completed` only when its "Done when" check has passed and the evidence is written in `PROGRESS_LOG.md`. `In Progress` counts as 0 points.
- **Owner lane (assumption):** `H` = Node host and frontend (README "Member 1"). `P` = Python, databases, ML (README "Member 2"). `J` = joint. This follows the README team split and is not confirmed.
- Tasks marked **Completed (imported)** come from `docs/DataMind_Agent_Handoff_Brief.md` and the git history. They were not re-run while writing this plan. The first entry in `PROGRESS_LOG.md` re-verifies them.

## Status table

### Phase 1: Foundation and dev environment (26 pts, 18 done)

| ID | Task | Size | Stage | Lane | Depends on | Status |
|---|---|---|---|---|---|---|
| P1-01 | Monorepo layout and branch strategy | S | FYP1 | J | none | Completed (imported) |
| P1-02 | Host scaffold: config validation, logging, errors, health, graceful shutdown | L | FYP1 | H | P1-01 | Completed (imported) |
| P1-03 | Host security baseline: JWT, Argon2id, RBAC, rate limits, injection guard | L | FYP1 | H | P1-02 | Completed (imported) |
| P1-04 | Host agent orchestrator in demo mode (LLM adapters, SSE, audit, sessions) | L | FYP1 | H | P1-03 | Completed (imported) |
| P1-05 | Host CI (typecheck, test, build) | S | FYP1 | H | P1-02 | Completed (imported) |
| P1-06 | Python skeleton with `/health`, pytest, flake8, black, CI job | S | FYP1 | P | P1-01 | Completed (imported) |
| P1-07 | Python package layout under `server/app/` | S | FYP1 | P | P1-06 | Not Started |
| P1-08 | Dev Docker Compose: PostgreSQL, MongoDB, optional Redis | M | FYP1 | J | P1-01 | Not Started |
| P1-09 | Client scaffold: Vite, React, TypeScript, Tailwind, Router, Vitest | M | FYP1 | H | P1-01 | Not Started |
| P1-10 | Root `.env.example`, dev workflow doc, README sync | S | FYP1 | J | P1-08 | Not Started |

### Phase 2: Data layer (28 pts)

| ID | Task | Size | Stage | Lane | Depends on | Status |
|---|---|---|---|---|---|---|
| P2-01 | Dataset decision, churn-label definition, data dictionary | M | FYP1 | J | decision D-04 | Not Started |
| P2-02 | PostgreSQL business schema (SQL migrations) | M | FYP1 | P | P2-01, P1-08 | Not Started |
| P2-03 | Read-only DB role, statement timeout, least privilege | S | FYP1 | P | P2-02 | Not Started |
| P2-04 | PostgreSQL data generator and loader (deterministic seed) | L | FYP1 | P | P2-02 | Not Started |
| P2-05 | MongoDB `activity_events`: validator, indexes, generator | M | FYP1 | P | P2-01, P1-08 | Not Started |
| P2-06 | Seed/reset scripts and cross-database consistency check | S | FYP1 | P | P2-04, P2-05 | Not Started |
| P2-07 | Python connection management (pools, timeouts, health) | M | FYP1 | P | P1-07, P1-08 | Not Started |
| P2-08 | Customer repository: allowlisted filters, sort, pagination | M | FYP1 | P | P2-03, P2-07 | Not Started |
| P2-09 | Activity repository: validated filter builder, projection, limits | M | FYP1 | P | P2-05, P2-07 | Not Started |
| P2-10 | Repository integration tests against the Compose databases | M | FYP1 | P | P2-08, P2-09 | Not Started |

### Phase 3: Python MCP server (33 pts)

| ID | Task | Size | Stage | Lane | Depends on | Status |
|---|---|---|---|---|---|---|
| P3-01 | Contract 1.2.0 (additive) and PRD-to-contract mapping; sign-off | M | FYP1 | J | decisions D-01, D-05 | Not Started |
| P3-02 | FastMCP mounted in FastAPI; transport and version pinned | M | FYP1 | P | P1-07 | Not Started |
| P3-03 | Verify the host's 60-second HS256 internal token | M | FYP1 | P | P3-02 | Not Started |
| P3-04 | Tool `get_customer_metrics` | M | FYP1 | P | P3-01, P2-08, P3-03 | Not Started |
| P3-05 | Tool `search_activity_logs` | M | FYP1 | P | P3-01, P2-09, P3-03 | Not Started |
| P3-06 | Tool `predict_churn` | M | FYP2 | P | P3-01, P5-09 | Not Started |
| P3-07 | Tool `retrieve_domain_context` | S | FYP1 | P | P3-01 | Not Started |
| P3-08 | Four MCP resources | M | FYP1 | P | P3-02, P2-02, P2-05 | Not Started |
| P3-09 | PII masking, result limits, structured error mapping | M | FYP1 | P | P3-04 | Not Started |
| P3-10 | Tool tests and contract-conformance test | M | FYP1 | P | P3-04, P3-05 | Not Started |
| P3-11 | Internal REST routes for deterministic dashboard reads | L | FYP2 | P | P3-04, decision D-03 | Not Started |

### Phase 4: Host live MCP client and APIs (38 pts)

| ID | Task | Size | Stage | Lane | Depends on | Status |
|---|---|---|---|---|---|---|
| P4-01 | Live `McpClient` (MCP TypeScript SDK) | L | FYP1 | H | P3-02, P3-03 | Not Started |
| P4-02 | Wire live client; demo fallback stays labelled | M | FYP1 | H | P4-01 | Not Started |
| P4-03 | Host-to-server contract tests against a live Python server | M | FYP1 | J | P4-01, P3-10 | Not Started |
| P4-04 | Real LLM provider: prompt and tool-description tuning, smoke run | M | FYP1 | H | P4-02, P3-04, P3-05 | Not Started |
| P4-05 | Persist execution trace per query session (migration) | M | FYP2 | H | decision D-06, P4-02 | Not Started |
| P4-06 | `GET /analytics/history` and `GET /analytics/history/:id` | M | FYP2 | H | P4-05 | Not Started |
| P4-07 | Dashboard and customer endpoints | L | FYP2 | H | P3-11, P4-10 | Not Started |
| P4-08 | Churn endpoints | M | FYP2 | H | P3-06, P3-11, P5-09 | Not Started |
| P4-09 | `GET /system/status` | S | FYP2 | H | P4-02 | Not Started |
| P4-10 | REST API contract document (OpenAPI) | M | FYP2 | H | P4-06 | Not Started |
| P4-11 | Minimal admin user management (optional) | M | FYP2 | H | decision D-14 | Not Started |
| P4-12 | Multi-tool workflow verification on live data | M | FYP2 | J | P4-04, P3-06 | Not Started |

### Phase 5: Machine learning (32 pts)

| ID | Task | Size | Stage | Lane | Depends on | Status |
|---|---|---|---|---|---|---|
| P5-01 | Exploratory analysis and data-quality report | M | FYP2 | P | P2-06 | Not Started |
| P5-02 | Preprocessing and feature pipeline, leakage review | L | FYP2 | P | P5-01 | Not Started |
| P5-03 | Train and compare baseline, Logistic Regression, Random Forest, optional XGBoost | L | FYP2 | P | P5-02 | Not Started |
| P5-04 | Class imbalance handling and threshold selection | M | FYP2 | P | P5-03 | Not Started |
| P5-05 | Evaluation report: metrics, confusion matrix, curves | M | FYP2 | P | P5-04 | Not Started |
| P5-06 | Feature importance | M | FYP2 | P | P5-03 | Not Started |
| P5-07 | Model artifact and metadata JSON | S | FYP2 | P | P5-05 | Not Started |
| P5-08 | Server-side feature builder from the databases | M | FYP2 | P | P5-02, P2-08 | Not Started |
| P5-09 | Prediction service, risk thresholds, batch scoring job | M | FYP2 | P | P5-07, P5-08 | Not Started |
| P5-10 | ML tests | M | FYP2 | P | P5-09 | Not Started |

### Phase 6: Frontend (52 pts)

| ID | Task | Size | Stage | Lane | Depends on | Status |
|---|---|---|---|---|---|---|
| P6-01 | Design tokens to Tailwind theme; app shell (sidebar, top bar) | M | FYP1 | H | P1-09 | Not Started |
| P6-02 | Reusable component library | L | FYP2 | H | P6-01 | Not Started |
| P6-03 | API client, auth state, token refresh, protected routes, role gating | L | FYP1 | H | P1-09 | Not Started |
| P6-04 | Login screen | S | FYP1 | H | P6-01, P6-03 | Not Started |
| P6-05 | SSE client over `fetch` | M | FYP2 | H | P6-03 | Not Started |
| P6-06 | AI Analytics workspace | L | FYP2 | H | P6-02, P6-05, P4-02 | Not Started |
| P6-07 | Execution Traces screen | M | FYP2 | H | P6-06, P4-05 | Not Started |
| P6-08 | Query History screen | M | FYP2 | H | P6-02, P4-06 | Not Started |
| P6-09 | Overview dashboard | L | FYP2 | H | P6-02, P4-07 | Not Started |
| P6-10 | Customer Analytics screen | L | FYP2 | H | P6-02, P4-07 | Not Started |
| P6-11 | Churn Prediction screen | L | FYP2 | H | P6-02, P4-08 | Not Started |
| P6-12 | Settings screen | M | FYP2 | H | P6-02, P4-09 | Not Started |
| P6-13 | Responsive and accessibility pass; empty, loading, error states | M | FYP2 | H | P6-06 to P6-12 | Not Started |
| P6-14 | Frontend tests | M | FYP2 | H | P6-04 onward | Not Started |

### Phase 7: Integration, hardening, evaluation (29 pts)

| ID | Task | Size | Stage | Lane | Depends on | Status |
|---|---|---|---|---|---|---|
| P7-01 | Full-stack local run and smoke script | M | FYP2 | J | P6-06, P4-12 | Not Started |
| P7-02 | Authentication and authorization test matrix | M | FYP2 | H | P4-08 | Not Started |
| P7-03 | Security tests (injection, JWT tampering, prompt injection via data) | M | FYP2 | J | P4-08 | Not Started |
| P7-04 | Failure and edge-case tests | M | FYP2 | J | P4-12 | Not Started |
| P7-05 | Tool-selection evaluation set and harness | L | FYP2 | J | P4-12 | Not Started |
| P7-06 | Run evaluation and write the report | M | FYP2 | J | P7-05, P5-05 | Not Started |
| P7-07 | End-to-end browser tests | L | FYP2 | H | P6-13, P7-01 | Not Started |
| P7-08 | Performance sanity check | S | FYP2 | J | P7-01 | Not Started |
| P7-09 | Final documentation | M | FYP2 | J | P7-06 | Not Started |

### Phase 8: Deployment (25 pts)

| ID | Task | Size | Stage | Lane | Depends on | Status |
|---|---|---|---|---|---|---|
| P8-01 | Production Dockerfiles | M | FYP2 | J | P7-01 | Not Started |
| P8-02 | Production Compose and Nginx | M | FYP2 | J | P8-01 | Not Started |
| P8-03 | CI extension: Docker build, dependency audit, integration job | M | FYP2 | J | P8-01 | Not Started |
| P8-04 | AWS EC2 provisioning | M | FYP2 | J | P8-02 | Not Started |
| P8-05 | Database hosting, migrations on deploy, backups | M | FYP2 | J | P8-04 | Not Started |
| P8-06 | Secrets management | S | FYP2 | J | P8-04 | Not Started |
| P8-07 | CD workflow with smoke test and rollback | L | FYP2 | J | P8-03, P8-05, P8-06 | Not Started |
| P8-08 | Logging and monitoring | M | FYP2 | J | P8-04 | Not Started |
| P8-09 | Domain and TLS (optional) | S | FYP2 | J | P8-04 | Not Started |

---

## Task details

Paths are relative to the repository root. "Done when" is the acceptance check.

### Phase 1

**P1-01 to P1-06 (imported).** See `docs/foundation.md` and `docs/DataMind_Agent_Handoff_Brief.md`. Re-verify with `npm ci && npm run typecheck && npm test && npm run build` in `host/` and `pytest` in `server/`.

**P1-07 Python package layout** (S)
- Do: create `server/app/{tools,resources,services,repositories,security,models,config}/` with `__init__.py`; move the FastAPI app to `server/app/main.py`; keep `server/main.py` as a thin import so `uvicorn main:app` still works; add typed settings (`pydantic-settings` or `python-dotenv` plus Pydantic).
- Files: `server/app/**`, `server/main.py`, `server/.env.example`.
- Done when: `pytest`, `flake8`, `black --check` pass; `GET /health` still returns `{"status":"ok"}`.

**P1-08 Dev Docker Compose** (M)
- Do: root `docker-compose.yml` with `postgres` (one server, two databases: `datamind` for the host and `datamind_business` for analytics, created by an init script), `mongo`, and `redis` behind a profile. Add health checks, named volumes and pinned image tags. Bind ports to `127.0.0.1`.
- Files: `docker-compose.yml`, `infra/postgres/init/01-databases.sql`, `infra/mongo/`.
- Done when: `docker compose up -d` brings all services to `healthy`; `psql` and `mongosh` connect; `docker compose down -v` removes everything. Prerequisite to confirm: Docker Desktop is installed and WSL2 works.

**P1-09 Client scaffold** (M)
- Do: create the Vite React TypeScript app in `client/`, add Tailwind, React Router, ESLint, Vitest and Testing Library. Replace the placeholder `build` and `test` scripts so CI runs real commands. Keep dependencies to this list (the PRD stack plus the test runner).
- Files: `client/package.json`, `client/vite.config.ts`, `client/tailwind.config.*`, `client/src/main.tsx`, `client/src/app/`, `client/index.html`.
- Done when: `npm ci`, `npm test` and `npm run build` pass in `client/`; the CI job `react-client-ci` runs them for real.

**P1-10 Root env and dev docs** (S)
- Do: root `.env.example` that lists which variable belongs to which service and points to each service's own `.env.example`; "run everything locally" section in `docs/foundation.md`; fix README details that no longer match (env var names, resource URIs).
- Done when: a person who has never seen the repo starts the databases, host and server from the written steps alone.

### Phase 2

**P2-01 Dataset, churn label and data dictionary** (M)
- Do: apply decision D-04. Write `docs/data/dataset.md` covering the source or generation method, the snapshot date T, the prediction horizon, the exact churn-label rule, the features and the leakage rules (features use only data before T; the label uses data after T). Write `docs/data/data-dictionary.md` mapping every PRD table and column to the contract field.
- Done when: both documents exist and the supervisor-facing wording states plainly whether data is synthetic.

**P2-02 PostgreSQL business schema** (M)
- Do: SQL migration files in `db/postgres/migrations/` for `customers`, `subscriptions`, `transactions`, `customer_metrics` (PRD section 10.1), extended with the contract fields (decision D-01) and `churn_predictions` (decision D-08). Use primary keys matching `^[A-Za-z0-9_-]{1,64}$`, foreign keys, `CHECK` constraints for enumerations and indexes for the filter and sort columns. Add a small migration runner script.
- Done when: the migrations apply to an empty database and are repeatable; `\d` shows the constraints; an insert with a bad enum value fails.

**P2-03 Read-only role** (S)
- Do: role `datamind_ro` with `CONNECT`, `USAGE`, `SELECT` only; `default_transaction_read_only = on`; `statement_timeout`; separate writer role for loaders and batch scoring.
- Done when: `INSERT`, `UPDATE`, `DROP` and `CREATE` fail under `datamind_ro`; a long query is cancelled by the timeout.

**P2-04 PostgreSQL generator** (L)
- Do: Python script with a fixed random seed that creates customers, subscriptions, transactions and `customer_metrics` per D-04. Churn behaviour must come from a documented mechanism with noise, not a rule the model can read back exactly.
- Files: `server/scripts/generate_data.py`, `data/` (gitignored for large outputs; commit only the generator and a small fixture).
- Done when: the same seed produces identical data; row counts and churn rate are printed and recorded in `docs/data/dataset.md`.

**P2-05 MongoDB activity events** (M)
- Do: collection `activity_events` (`event_id`, `customer_id`, `event_type`, `timestamp`, `metadata`) with a JSON Schema validator, an index on `(customer_id, timestamp)` and one on `event_type`, plus a generator whose events agree with `customer_metrics` (same customer IDs and consistent login counts).
- Done when: invalid documents are rejected by the validator; explain plans for the main query use the index.

**P2-06 Seed, reset, consistency check** (S)
- Do: `server/scripts/seed_all.py` and `reset_all.py`; consistency script that checks every Mongo `customer_id` exists in PostgreSQL and aggregate counts agree.
- Done when: one command rebuilds both databases; the check reports zero orphans.

**P2-07 Python connection management** (M)
- Do: PostgreSQL pool and MongoDB client created at startup and closed at shutdown; connect, query and server-selection timeouts from settings; `ping` helpers used by `/health`. Library choice per D-10.
- Done when: `/health` reports each dependency separately; stopping a database turns its entry to `down` without crashing the service.

**P2-08 Customer repository** (M)
- Do: parameterized queries only; filter keys and sort columns come from allowlists; `limit` maximum from the contract; offset or keyset pagination; aggregates for `summary`.
- Done when: unit tests show that an unknown filter, an unknown sort column and an oversized limit are rejected; no string-built SQL exists (code search).

**P2-09 Activity repository** (M)
- Do: build MongoDB filters from validated fields only (no raw operators from callers); fixed projection; maximum time range and limit; `event_counts` through an aggregation over the full match.
- Done when: payloads such as `{"$ne": null}` and `{"$where": "..."}` in any field are rejected.

**P2-10 Repository integration tests** (M)
- Do: pytest suite using the Compose databases (skipped with a clear message when they are down); one CI job with service containers is added in P8-03.
- Done when: tests pass locally against freshly seeded data.

### Phase 3

**P3-01 Contract 1.2.0 and mapping** (M, joint)
- Do: extend `host/src/domain/analytics/analytics.schemas.ts` additively: pagination (`offset`), `sort`, `search` for customers; monthly revenue and activity-trend aggregates; `customer_id` alias decision for `search_activity_logs`; the fourth resource URI. Run `npm run contract:export`. Create matching Pydantic models in `server/app/models/contract.py`. The Python owner approves in writing in `PROGRESS_LOG.md` (name, date).
- Done when: the host test that detects a stale export passes; the contract file is marked frozen at 1.2.0; every later change is a version bump agreed by both sides.

**P3-02 FastMCP in FastAPI** (M)
- Do: verify the current stable `fastmcp` and the transport the host SDK supports (Streamable HTTP at `/mcp` is the working assumption). Pin versions. Mount the MCP app in the FastAPI app so `/health` and `/mcp` share a process.
- Done when: an MCP client lists the tools; the pinned versions are written to `PROGRESS_LOG.md`.

**P3-03 Internal token verification** (M)
- Do: FastAPI/MCP middleware verifies the HS256 token (60-second lifetime, issuer and audience agreed with `internal-token.service.ts`), rejects missing, expired, wrong-secret and wrong-audience tokens, and logs only a request id.
- Done when: tests cover all four rejection cases; `/health` stays open for probes.

**P3-04 `get_customer_metrics`** (M)
- Done when: results validate against the contract; each filter works; an invalid filter value returns a structured error; `contact_email` is masked.

**P3-05 `search_activity_logs`** (M)
- Done when: `returned == events.length`; `event_counts` covers all matching events; time range and limit caps hold; unknown customers return an empty result, not an error.

**P3-06 `predict_churn`** (M, FYP2)
- Do: accepts `customer_ids` only; loads features through P5-08; returns `model_version`, `predictions`, `not_found`. Until P5-09 is done, the server does not advertise this tool (no fake predictions).
- Done when: ids that do not exist appear in `not_found`; more than 50 ids are rejected.

**P3-07 `retrieve_domain_context`** (S)
- Do: curated Markdown or JSON snippets for the topics `churn`, `schema`, `metrics`, `guardrails`; keyword match; at most 5 matches.
- Done when: "what does high churn risk mean" returns the documented band definition.

**P3-08 MCP resources** (M)
- Do: `datamind://schema/postgresql`, `datamind://schema/mongodb`, `datamind://models/churn/metadata`, `datamind://business/rules`. Schema resources are generated from the live schema or from the migration files, not typed by hand. Until the model exists, the churn metadata resource returns `{"status":"not_trained"}`.
- Done when: each URI is readable through an MCP client and returns the documented MIME type.

**P3-09 Masking, limits, errors** (M)
- Do: central masking helper; one error type that maps to structured MCP errors without stack traces or connection strings.
- Done when: a forced database failure produces a safe message and a log line with the details.

**P3-10 Tool tests and conformance** (M)
- Do: tests using the in-process FastMCP client; a test that validates every tool result against `docs/contracts/mcp-tool-contract.json`.
- Done when: `pytest` is green in CI; changing a result field without a contract change fails the test.

**P3-11 Internal REST routes** (L, FYP2)
- Do: if D-03 is approved, `/internal/customers`, `/internal/customers/{id}`, `/internal/overview`, `/internal/churn/*` that reuse the same service layer as the tools and require the same internal token.
- Done when: both the tools and the routes call the same service functions (no duplicated SQL); routes are not reachable without the token.

### Phase 4

**P4-01 Live `McpClient`** (L)
- Do: implement `IMcpClient` with the MCP TypeScript SDK (already in `host/package.json`): connect, `discoverTools` (filtered to the whitelist), `executeTool` (sign the internal token per call, apply timeout, validate the result against the Zod result schema), `readResource`, `isHealthy`, reconnect with bounded retries.
- Files: `host/src/infrastructure/mcp/FastMcpClient.ts`, tests with a fake MCP server.
- Done when: unit tests cover timeout, malformed result (rejected), server down, and abort signal.

**P4-02 Wire live client** (M)
- Do: in `host/src/server.ts` choose the live client when `DEMO_FALLBACK_MODE=false`; intersect `allowedToolsFor(role)` with the tools the server actually advertises; keep demo mode unchanged and labelled.
- Done when: with the server up, `POST /analytics/query` answers from live data and `meta.demoFallbackMode` is `false`; with the server down it returns a structured error, never mock data.

**P4-03 Contract tests against live server** (M)
- Done when: a script starts the Python server and the host test suite's contract check passes against it; mismatches name the tool and field.

**P4-04 Real LLM run** (M)
- Do: choose provider and model (D-11); verify the model id against the provider's current list; tune `systemPrompt.ts` and tool descriptions on the 10 example questions from PRD FR-03; log tool choices.
- Done when: at least the PostgreSQL-only and MongoDB-only example questions select the expected tool in a recorded run (results recorded, not asserted as accuracy).

**P4-05 Persist execution trace** (M, FYP2)
- Do: Prisma migration adding a `trace` JSON column (and `tools_used`, `duration_ms`) to `query_sessions`, written when the session ends. Store only observable events, already masked.
- Done when: a completed session has a readable trace; no secret or raw prompt appears in it (test).

**P4-06 History endpoints** (M, FYP2)
- Do: `GET /analytics/history` (own sessions, paginated; admin sees all) and `GET /analytics/history/:id` (trace).
- Done when: user A cannot read user B's session (403/404 test).

**P4-07 Dashboard and customer endpoints** (L, FYP2)
- Do: `GET /analytics/overview`, `GET /customers` (search, filter, sort, pagination), `GET /customers/:id`, `GET /customers/:id/activity`. Data comes from the path chosen in D-03. RBAC per D-07.
- Done when: responses follow `docs/contracts/rest-api.md`; VIEWER receives no per-customer behavioural events.

**P4-08 Churn endpoints** (M, FYP2)
- Do: `POST /churn/predict`, `GET /churn/overview`, `GET /churn/model-metrics`.
- Done when: `model-metrics` returns exactly what is in the model metadata file; with no model it returns a clear "not available" state.

**P4-09 System status** (S, FYP2)
- Done when: `GET /system/status` reports PostgreSQL, MongoDB, MCP server, LLM configuration (configured or not, never the key) and model status, each with its own state.

**P4-10 REST API contract** (M, FYP2)
- Do: `docs/contracts/rest-api.md` or OpenAPI YAML with request, response and error shapes for every endpoint in PRD section 9. Written before P4-07 and P6 integration start.
- Done when: the Python-side and frontend-side owners have both reviewed it.

**P4-11 Admin user management** (M, FYP2, optional)
- Do: `GET /users`, `PATCH /users/:id` (role, active). Only if D-14 says yes.
- Done when: ADMIN-only; the last active admin cannot be deactivated.

**P4-12 Multi-tool workflows** (M, FYP2)
- Done when: three recorded runs: PostgreSQL only, PostgreSQL plus MongoDB, PostgreSQL plus MongoDB plus churn prediction. Each trace shows the expected tools and the answer's numbers match tool output.

### Phase 5

**P5-01 EDA and data quality** (M)
- Done when: `ml/notebooks/01_eda.ipynb` or `docs/ml/eda.md` states class balance, missing values, ranges and anything unusual.

**P5-02 Preprocessing and features** (L)
- Do: scikit-learn `Pipeline` and `ColumnTransformer` (imputation, scaling, encoding). Leakage review checklist against P2-01 rules. Train/test split stratified, with a fixed seed.
- Done when: the pipeline fits on train only; a test shows no test data statistics enter the fitted transformers.

**P5-03 Train and compare** (L)
- Do: a trivial baseline (majority class), Logistic Regression, Random Forest, XGBoost if it installs cleanly. Cross-validation on train; one final evaluation on the held-out test set.
- Done when: a results table is produced by a script, not typed by hand.

**P5-04 Imbalance and threshold** (M)
- Do: compare class weights and train-only SMOTE if the churn rate warrants it; choose thresholds on validation data; document the rule for `low`, `medium`, `high`.
- Done when: thresholds live in configuration and the metadata file, with the reason recorded.

**P5-05 Evaluation report** (M)
- Done when: accuracy, precision, recall, F1, ROC-AUC, confusion matrix and the PR/ROC curves are generated for every candidate and saved as JSON and images. The report states the data is synthetic if it is.

**P5-06 Feature importance** (M)
- Do: coefficients (LR), impurity and permutation importance (RF). SHAP only if it installs and runs in reasonable time; otherwise the UI label says "Feature importance", not "SHAP".
- Done when: top features and their values are in the metadata file.

**P5-07 Artifact and metadata** (S)
- Do: `server/app/models/churn_pipeline.joblib` and `churn_metadata.json` (version, trained_at, library versions, data hash, feature list, thresholds, metrics). Large binaries stay out of git if over a few MB (decide: Git LFS or build step).
- Done when: loading the artifact in a clean environment reproduces the saved metrics on the saved test split.

**P5-08 Feature builder** (M)
- Do: builds the model's feature row from the databases for given IDs, with the same code path used in training.
- Done when: for a sample of customers, features built at serving time equal the training features.

**P5-09 Prediction service and batch scoring** (M)
- Do: `predict(customer_ids)` returns probability, risk band, model version; a batch job writes `churn_predictions` using the writer role.
- Done when: `churn_predictions` is filled for all customers; the table's `model_version` matches the artifact.

**P5-10 ML tests** (M)
- Done when: tests cover artifact load, schema of output, probability range 0 to 1, deterministic output for a fixed input, and unknown IDs.

### Phase 6

Follow `design-preference/` for layout and `design-preference/datamind_mcp/DESIGN.md` for tokens. Do not redesign.

**P6-01 Tokens and shell** (M)
- Do: map DESIGN.md colors, Inter and JetBrains Mono (self-hosted or from a font package, not a runtime CDN), radii and spacing to the Tailwind theme; build the sidebar, top bar and layout route.
- Done when: the shell matches `overview_dashboard/screen.png` side by side at 1440 px and 390 px widths.

**P6-02 Component library** (L)
- Do: Button, Card, Badge, Input, Select, Table, Pagination, MetricCard, ToolCallPill, StatusDot, chart wrappers (Recharts), Skeleton, EmptyState, ErrorState, DemoModeBanner.
- Done when: each component has the states shown in the design; a simple in-repo preview page lists them.

**P6-03 API client and auth** (L)
- Do: `fetch` wrapper that parses the host's error envelope and exposes the correlation id; access token in memory; refresh through the httpOnly cookie; one retry after a 401; `ProtectedRoute` and `RequireRole`. Check CORS and cookie settings with the host (`CORS_ORIGIN`, `cookiePath`).
- Done when: login, reload (silent refresh), logout and expired-token handling all work against the real host.

**P6-04 Login** (S)
- Done when: valid login reaches the dashboard route; wrong password shows the host's message; the "Forgot password?" link follows D-09.

**P6-05 SSE client** (M)
- Do: `EventSource` cannot send an `Authorization` header or a POST body, so use `fetch` with a stream reader and a small SSE parser; support abort; handle `progress`, `tool`, `result`, `error`.
- Done when: unit tests for the parser (split chunks, multiple events per chunk, error frame) pass.

**P6-06 AI Analytics workspace** (L)
- Done when: a question streams stage and tool events, then renders summary, table and chart from `result`; the demo banner shows when `meta.demoFallbackMode` is true; errors show the host's message.

**P6-07 Execution Traces** (M) · **P6-08 Query History** (M) · **P6-09 Overview** (L) · **P6-10 Customer Analytics** (L) · **P6-11 Churn Prediction** (L) · **P6-12 Settings** (M)
- Done when (each): the screen renders only data returned by the API, shows loading, empty and error states, and matches its `design-preference/<screen>/screen.png` layout. No hard-coded business numbers remain.

**P6-13 Responsive and accessibility** (M)
- Done when: no horizontal page scroll at 390 px except inside tables; keyboard-only use of login, workspace and tables works; contrast checked on text and chart colors.

**P6-14 Frontend tests** (M)
- Done when: tests cover auth flow, protected routes, SSE parser and each screen's loading and error state.

### Phase 7

**P7-01 Full-stack run and smoke script** (M): one documented command sequence starts databases, server, host and client; a script checks `/health`, login, one question and one customer list.

**P7-02 Auth and authorization matrix** (M): table of roles by endpoints by tools, each cell tested (including expired, tampered and missing tokens).

**P7-03 Security tests** (M): SQL and NoSQL payload suites against tools and endpoints; prompt-injection text stored in the data stays inert; rate limit triggers; no secrets or stack traces in responses and logs.

**P7-04 Failure and edge cases** (M): LLM timeout, MCP down, PostgreSQL down, MongoDB down, invalid parameters, empty results, maximum agent steps, request timeout. Each yields a structured error and a visible UI state; demo fallback is labelled.

**P7-05 Tool-selection evaluation set** (L)
- Do: at least 8 categories from PRD 13.1, with a number of questions per category agreed with the supervisor (assumption: 10 or more per category, 80 or more total). Each question has the expected tool or sequence. A harness replays them against the live host and records the chosen tools, validity, latency, completion and fallback. The `BaselineKeywordRouter` is run on the same set as a comparison.
- Done when: the harness runs unattended and writes a CSV and a JSON summary.

**P7-06 Run and report** (M): run the harness at least 3 times per provider setting (LLM output varies); report mean and spread, not a single run; manually audit a sample of answers for unsupported claims. Include ML results from P5-05. All numbers come from these runs.

**P7-07 End-to-end tests** (L): Playwright (or equivalent) for login, ask a question, view the trace, view history, and logout, against the local stack.

**P7-08 Performance sanity** (S): record the time for the dashboard endpoints and one agent run; check index use on the main queries.

**P7-09 Documentation** (M): setup guide, API reference, user guide, architecture, evaluation, limitations.

### Phase 8

**P8-01 Production Dockerfiles** (M): multi-stage builds, non-root user, `HEALTHCHECK`, no secrets in images, pinned base images.

**P8-02 Production Compose and Nginx** (M): `infra/docker-compose.prod.yml`; Nginx serves the built client and proxies `/api`; SSE needs proxy buffering off and a long read timeout on the agent route.

**P8-03 CI extension** (M): Docker build job, `npm audit` and `pip-audit` (report, fail on high severity), integration job with PostgreSQL and MongoDB service containers.

**P8-04 EC2** (M): instance size, security groups (only 80/443 public), Docker install, Elastic IP, documented steps.

**P8-05 Databases and backups** (M): MongoDB Atlas free tier and PostgreSQL choice (container with volume or managed), `prisma migrate deploy` and the SQL migrations on deploy, one tested restore.

**P8-06 Secrets** (S): GitHub Actions secrets and AWS SSM Parameter Store; rotation notes; nothing in the repository.

**P8-07 CD workflow** (L): build and tag images, push to a registry, deploy over SSH or SSM, run migrations, smoke test `/health` and a login, automatic rollback to the previous tag on failure.

**P8-08 Logging and monitoring** (M): container logs to CloudWatch (or file rotation if cost matters), health alarm, log fields reviewed for secrets.

**P8-09 Domain and TLS** (S, optional): Let's Encrypt or ACM behind a load balancer; skipped if no domain.
