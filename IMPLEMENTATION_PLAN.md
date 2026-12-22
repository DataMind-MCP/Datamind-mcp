# DataMind MCP: Implementation Plan

Last updated: 2026-12-22. Status: **proposed, awaiting owner approval. No implementation has started under this plan.**

Related files: `ARCHITECTURE.md` (design), `TASK_BREAKDOWN.md` (tasks and task status), `PROGRESS_LOG.md` (history), `prd.md` (requirements, primary source of truth), `design-preference/` (UI reference).

---

## 1. Project understanding

DataMind MCP lets an authenticated user ask business questions in English. A Node.js host sends the question and the available MCP tool definitions to an LLM. The LLM chooses tools. The host's MCP client calls a Python FastMCP server. That server reads PostgreSQL (customers, subscriptions, transactions, metrics) and MongoDB (activity events) and runs a churn model when needed. The host returns a summary, tables, charts and an execution trace, which the React dashboard displays.

The technical contribution, in the PRD's words, is the architecture, a working implementation, measurable tool-selection reliability, an evaluated ML pipeline and secure execution. The plan therefore treats the evaluation work (section 7, Phases 5 and 7) as a deliverable, not an afterthought.

## 2. What already exists

Evidence: the repository at commit `abfb518`, `docs/DataMind_Agent_Handoff_Brief.md`, and the file listing. Test results come from the handoff brief and were not re-run by the planner.

| Area | State | Notes |
|---|---|---|
| `host/` | Largely built | Express 4 + TypeScript. JWT access and rotating refresh tokens, Argon2id, RBAC (ADMIN, DATA_ANALYST, VIEWER), tiered rate limits, injection guard, graceful shutdown, pino logging, Prisma 7 on PostgreSQL (`users`, `refresh_tokens`, `query_sessions`, `mcp_tool_audit_logs`). 5 LLM providers through one OpenAI-compatible adapter plus an offline `local-rule` adapter. Agent loop with SSE, overall deadline, tool-data envelope, number verification. Handoff brief: 481 tests pass. |
| `POST /api/v1/analytics/query` | Demo mode only | Works with `DEMO_FALLBACK_MODE=true` (mock data, labelled). With it `false`, returns 501 because the live MCP client does not exist. |
| Auth endpoints | Built | `/auth/login`, `/auth/refresh`, `/auth/logout`, `/auth/me`. Health at `/health/live` and `/health/ready` under the API prefix. |
| Tool contract | v1.1.0, exported, not frozen | `docs/contracts/mcp-tool-contract.json`. Needs Python-side approval. |
| `server/` | 9-line skeleton | FastAPI `/health`, pytest, flake8, black, CI job. `fastmcp==2.3.4` is pinned in `requirements.txt` but no MCP code exists. |
| `client/` | Placeholder | `package.json` with echo scripts. CI therefore passes without testing anything. |
| `infra/` | Empty | No Compose file, no Dockerfiles. |
| Databases | Host's PostgreSQL schema only | No business tables, no MongoDB code, no data, no dataset decision. |
| ML | Nothing | |
| `design-preference/` | Complete export | 8 screens (HTML + PNG, Tailwind) and `DESIGN.md`. |
| CI | 3 jobs | Python, Node host, React client. No Docker, no integration job, no deploy. |

**Missing entirely:** business schema and data, MongoDB layer, FastMCP tools and resources, live MCP client, dashboard/customer/churn/history/system REST endpoints, persisted traces, ML pipeline, the real frontend, evaluation harness, Docker and AWS deployment.

## 3. Conflicts, gaps and assumptions

| ID | Finding | Effect | Handling |
|---|---|---|---|
| C-01 | PRD data model (`customers.segment`, `purchase_count`, `login_frequency`) differs from the host contract (`company_name`, `plan_tier`, `industry`, `region`, `seats`, `tenure_months`, `usage_score`). | Schema, seed data and ML features depend on it. | Decision D-01. |
| C-02 | PRD ML features and contract `CHURN_FEATURE_RANGES` differ. | Same as C-01. | D-01, D-04. |
| C-03 | Resource name for business rules: PRD `datamind://business/rules`, README `datamind://business-rules/analytics`. The host's `IMcpClient` lists only 3 resources. | Client and server would disagree. | D-05. |
| C-04 | No data path for dashboard, customer list and churn pages. The contract caps tool results at 50 rows and has no pagination, sorting, search or revenue-by-month. PRD FR-02, FR-06, FR-09 need these. | The frontend cannot be built from the current API. | D-03 and contract 1.2.0 (P3-01). |
| C-05 | Query history and traces are not stored. `query_sessions` keeps a masked title and status. Tool-call audit rows exist but the final trace does not. | History and Execution Trace screens have nothing to read. | D-06. |
| C-06 | The design contains items outside the PRD: "Forgot password?", Notification Preferences, a "LIVE STREAM" panel (PRD puts real-time streaming out of scope), a "SHAP Drivers" heading, a hard-coded user ("Elena Vance, VP of Data"). | Building them would add scope. | D-09. |
| C-07 | PRD has Administrator and Analyst. Code has ADMIN, DATA_ANALYST and VIEWER. PRD lists "manage users" for administrators but defines no endpoint. | Authorization rules for new endpoints are undefined for VIEWER. | D-07, D-14. |
| C-08 | PRD API list vs host: `/analytics/history`, `/analytics/overview`, `/customers*`, `/churn*`, `/system/status` do not exist. `/auth/refresh` exists but is not in the PRD list. Health is at `/health/live` and `/health/ready`, PRD says `/health`. | Frontend integration needs a written REST contract first. | P4-10 before P6 integration. |
| C-09 | PRD FR-02 and FR-09 ask for revenue overview and trends, and FR-03 asks to "compare activity between two months". The contract only has `total_monthly_spend` and event counts. | Needs aggregates in the contract. | Contract 1.2.0 (P3-01). |
| C-10 | "Inactive", "at risk" and "active" are used in PRD FR-02 but the contract status values are `active`, `at_risk`, `churned`. | Dashboard counts would be ambiguous. | Define in `datamind://business/rules` and `docs/data/data-dictionary.md` (P2-01). |
| C-11 | `predict_churn` requires a trained model, which is Phase 5, but the PRD phase order puts frontend before hardening and the model is needed by the churn screen and the multi-tool demo. | Ordering risk. | ML starts as soon as seed data exists (section 6). In live mode the server does not advertise `predict_churn` until a model exists. No fake predictions. |
| C-12 | Versions are unverified. `fastmcp==2.3.4`, `@modelcontextprotocol/sdk 1.32.1`, and the default LLM model ids in `llmProviderPresets.ts` (for example `gpt-6-luna`, `gemini-4-hydrogen`) may be wrong or outdated. | Install or runtime failures. | Verify against official docs when each task starts (P3-02, P4-04). |
| C-13 | Docker Compose is promised by the README, but `infra/` is empty and the existing local Postgres setup is undocumented. Docker Desktop on the owner's machine is unconfirmed. | Blocks P1-08. | Confirm in P1-08. |
| C-14 | The owner's risk register R1 and R11 to R19 is not in the repo (handoff brief section 4). | Cannot map those risks. | Add to `docs/` when available. |
| C-15 | Team size, deadlines and FYP1 duration are not stated. The README describes two members. | FYP1 scope and lanes are assumptions. | D-12, D-13. |
| C-16 | PRD lists multiple LLM providers as out of scope, while the host supports five. | No conflict in code, but evaluation needs one pinned provider and model. | D-11. |
| C-17 | README mentions registration and a root `.env.example`. PRD only requires login. | No registration is planned. Accounts are seeded. | Noted. |

**Assumptions (labelled, change on request):** two developers; the README lane split; Docker is available; the PRD is authoritative where it conflicts with the README; the host stays Express; synthetic data may be used (PRD 10.3 allows it); LLM calls cost money or have rate limits, so evaluation runs must be budgeted.

## 4. Decisions that need your approval

Each has a recommendation. Nothing below is applied until you approve.

| ID | Decision | Recommendation | Why | Alternative |
|---|---|---|---|---|
| D-01 | Data model vs contract (C-01, C-02) | Keep the PRD tables and **add the contract's columns** (company name, industry, region, plan tier as `segment`, seats, usage score). Evolve the contract additively to 1.2.0. | The host's 481 tests, mock data and prompts use contract names. Additive change is cheap. PRD says "initial tables", so extra columns are allowed. | Rename the contract to PRD names (breaking 2.0.0, large host test churn). |
| D-02 | Where business data lives | Separate database `datamind_business` on the same PostgreSQL server as the host's `datamind` database. | Prisma owns the host schema. A separate database keeps migrations independent and makes the read-only role simple. | Same database, separate schema. |
| D-03 | Dashboard and customer-list data path | Python exposes **internal REST routes** (same service layer as the MCP tools, same internal token). The host proxies them for the dashboard. The LLM never sees these routes. | Dashboard reads are deterministic and need pagination and sorting. Routing them through the LLM would be slow and unreliable. Using the same service layer keeps one copy of the SQL. | (a) Host calls MCP tools directly, which forces pagination and aggregates into the tool contract. (b) Host reads PostgreSQL directly, which breaks the "host never touches business data" boundary. |
| D-04 | Dataset | **Synthetic, generated by a documented, seeded generator** that includes a noisy hidden-risk mechanism, plus an optional external check on a public churn dataset. Report plainly that metrics on synthetic data do not predict real-world performance. | PRD needs customer-level data in two databases with shared IDs and activity events. No public dataset provides that. | Use a public dataset (for example the IBM Telco churn data) for the model and generate the rest around it. |
| D-05 | Resource names | Use the PRD names. Fourth resource: `datamind://business/rules`. Update the host client constants and README. | PRD is the primary source. | README naming. |
| D-06 | Trace persistence | Add a `trace` JSON column (masked, observable events only) to `query_sessions`. Do not store full answers. | Trace and History screens need it. Storing answers adds PII and size risk. | Also store the final response, or reconstruct from audit rows only. |
| D-07 | Roles | Keep three roles. VIEWER: aggregate dashboard data and domain context only, no per-customer activity, no churn predictions (matches the existing RBAC policy). | Least privilege already in code. | Drop VIEWER. |
| D-08 | `churn_predictions` table | Add it. A batch job writes scores with a separate write credential. Analytics tools remain read-only. | The customer table must sort and paginate by churn probability, which on-demand scoring cannot do across all rows. | Score only the visible page on demand. |
| D-09 | Design extras (C-06) | Omit "Forgot password?" and Notification Preferences; replace "LIVE STREAM" with "Recent activity" from real events; label the chart "Feature importance" unless SHAP is actually used; show the logged-in user's real name or email. | Keeps to the PRD. | Build them as static, non-functional UI. |
| D-10 | Python data libraries | `psycopg` 3 with a connection pool and PyMongo's async client, plain SQL migrations. Verify current versions first. | Small, explicit, parameterized queries. Motor is deprecated, so avoid it. | SQLAlchemy and Alembic (heavier). |
| D-11 | LLM for development and evaluation | You choose one provider and pin its model id. Suggest a hosted free-tier or low-cost provider for the evaluation, and the `local-rule` adapter for offline tests. | Reproducible evaluation needs one pinned model. | Several providers (more cost, weaker comparison). |
| D-12 | Team and timeline | Tell me the number of people, who owns which lane, and the FYP1 and FYP2 dates. | Lanes and the FYP1 line depend on it. | Plan stays at 2 people. |
| D-13 | FYP1 scope | Option A in section 8 (38.8% of points: foundation, data, Python MCP tools, live client, login UI). | Realistic and demonstrable. | Option B (adds the AI workspace UI, about 42%). |
| D-14 | Admin user management | Defer to FYP2 and keep optional (P4-11). Seed accounts exist already. | PRD lists the capability but gives no endpoint or screen. | Do it in FYP1. |

## 5. Technical decisions already in the code (kept)

Express and Zod for validation. Prisma 7 with the pg adapter. Argon2id hashing. Access tokens 15 minutes, refresh tokens rotate through an httpOnly cookie scoped to the auth path. Deny-by-default RBAC checked at the route, in the service, and on every model tool call. Per-request random tag around tool data against prompt injection. Masked question stored, never the raw one. One overall agent deadline. SSE when `Accept: text/event-stream`, JSON otherwise. Demo mode is explicit and labelled.

## 6. Implementation order and parallel work

```mermaid
flowchart TD
    P1[P1 Foundation<br/>dev environment] --> P2[P2 Data layer]
    P1 --> P6a[P6 UI shell, auth, login<br/>FYP1]
    P2 --> P3[P3 Python MCP server]
    P3 --> P4a[P4 Live MCP client<br/>and live LLM run]
    P2 --> P5[P5 ML pipeline]
    P5 --> P3b[P3 predict_churn tool]
    P3 --> P3c[P3 internal REST routes]
    P3c --> P4b[P4 REST endpoints<br/>history, customers, churn]
    P4a --> P4b
    P3b --> P4b
    P4b --> P6b[P6 remaining screens]
    P6a --> P6b
    P4b --> P7[P7 Integration, security,<br/>evaluation]
    P6b --> P7
    P7 --> P8[P8 Deployment]
```

**Hard order:**
1. Dataset decision (D-04) and schema (P2-01, P2-02) before any database-dependent tool.
2. Contract 1.2.0 sign-off (P3-01) before the Python tools and the live client.
3. Tools (P3-04, P3-05) before the live client run and LLM tuning.
4. Seeded data (P2-06) before ML work.
5. Trained model and metadata (P5-07) before `predict_churn` and the churn endpoints.
6. REST API contract (P4-10) before the dashboard screens.

**Parallel lanes** (no shared files, so no merge conflicts):

| Lane | Works on | Starts when |
|---|---|---|
| H: host and frontend | P1-09, P6-01, P6-03, P6-04 now, using the host's demo mode and existing auth. Then P4-01 (against a fake MCP server) and later screens. | Immediately. |
| P: Python, data, ML | P1-07, P2-*, P3-*, then P5-* | After D-01 and D-04. |
| J: joint | P3-01 contract sign-off, P4-03 contract tests, integration | At the sync points below. |

**Sync points:** (1) contract 1.2.0 signed; (2) dev Compose agreed (P1-08); (3) first live tool call from the host (P4-03); (4) REST contract reviewed (P4-10); (5) model metadata format agreed (before P5-07).

Branch rule: one branch per task or small group (`feat/<task-id>-<name>`), pull request into `develop` (as in `docs/foundation.md`), CI green before merge. A change to `analytics.schemas.ts` or the exported contract needs a reviewer from the other lane.

## 7. Phase details

Sizes are relative. "Complexity" is the planner's judgement of technical risk, not volume.

### Phase 1: Foundation and dev environment

- **Objective:** one reproducible local setup for all services.
- **Why:** nothing else can be verified without running databases and a real client scaffold. CI currently passes the client job without testing anything.
- **Steps:** (1) re-verify the imported host and server state; (2) Python package layout (P1-07); (3) Compose with PostgreSQL, MongoDB, Redis profile (P1-08); (4) real Vite app and CI scripts (P1-09); (5) root env file and docs (P1-10).
- **Files:** `docker-compose.yml`, `infra/postgres/init/`, `server/app/**`, `client/**`, `.env.example`, `docs/foundation.md`.
- **Technologies:** Docker Compose, Vite, React, TypeScript, Tailwind, React Router, Vitest.
- **Depends on:** none.
- **Deliverable:** `docker compose up` gives healthy databases; host, server and client each start and pass CI.
- **Acceptance:** all three CI jobs run real checks and pass; a new machine can follow the written steps.
- **Verify:** `docker compose ps` shows `healthy`; `npm test` in `host/` and `client/`; `pytest` in `server/`.
- **Risks:** Docker Desktop or WSL2 problems on Windows; port clashes with a local PostgreSQL.
- **Complexity:** Low. 18 of 26 points are already done.

### Phase 2: Data layer

- **Objective:** documented, consistent data in both databases, and safe read access.
- **Why:** every tool, the ML model and the dashboards read this data.
- **Steps:** (1) decide dataset, churn label, snapshot date and horizon (P2-01); (2) SQL schema (P2-02); (3) read-only role (P2-03); (4) generate and load PostgreSQL data (P2-04); (5) MongoDB validator, indexes and events (P2-05); (6) seed, reset and consistency check (P2-06); (7) Python connections (P2-07); (8) repositories with allowlists (P2-08, P2-09); (9) integration tests (P2-10).
- **Files:** `db/postgres/migrations/*.sql`, `server/scripts/*.py`, `server/app/repositories/*.py`, `docs/data/dataset.md`, `docs/data/data-dictionary.md`.
- **Technologies:** PostgreSQL, MongoDB, psycopg 3, PyMongo, pytest. Faker or NumPy for generation.
- **Depends on:** Phase 1 (Compose), D-01, D-04.
- **Deliverable:** reproducible seed, repositories, tests.
- **Acceptance:** the same seed gives identical data; the read-only role cannot write; orphan check is zero; injection payloads are rejected.
- **Verify:** `python scripts/seed_all.py` then `pytest -m integration`.
- **Risks:** label leakage; synthetic data too easy, giving unrealistic model scores; inconsistent IDs across databases.
- **Complexity:** Medium.

### Phase 3: Python MCP server

- **Objective:** a FastMCP server that exposes the four tools and four resources behind internal authentication.
- **Why:** the host's live client and the LLM's tool choices need real tools.
- **Steps:** (1) sign the contract (P3-01); (2) mount FastMCP in FastAPI and pin versions (P3-02); (3) internal token check (P3-03); (4) `get_customer_metrics` (P3-04); (5) `search_activity_logs` (P3-05); (6) `retrieve_domain_context` (P3-07); (7) resources (P3-08); (8) masking and errors (P3-09); (9) tests (P3-10); (10) later: `predict_churn` (P3-06) and internal REST routes (P3-11).
- **Files:** `server/app/tools/`, `server/app/resources/`, `server/app/security/`, `server/app/services/`, `server/tests/`.
- **Technologies:** FastAPI, FastMCP, Pydantic, PyJWT or equivalent for HS256.
- **Depends on:** Phase 2 repositories; contract sign-off.
- **Deliverable:** an MCP client can list tools and call them with valid tokens.
- **Acceptance:** results validate against the contract; bad tokens, bad arguments and bad filters are rejected; no raw error text leaks.
- **Verify:** `pytest`; list tools with the MCP Inspector or a short client script.
- **Risks:** FastMCP or transport API changes between versions; token mismatch with the host; tool descriptions too vague for the LLM.
- **Complexity:** Medium to high.

### Phase 4: Host live MCP client and APIs

- **Objective:** the host calls the real server, persists traces, and serves every PRD endpoint.
- **Why:** this replaces demo data with live data and gives the frontend something to call.
- **Steps:** (1) live client (P4-01); (2) wire and keep the demo label (P4-02); (3) contract tests (P4-03); (4) real LLM run (P4-04); then in FYP2: (5) trace column and history endpoints (P4-05, P4-06); (6) REST contract (P4-10); (7) dashboard, customer, churn and system endpoints (P4-07 to P4-09); (8) optional admin endpoints (P4-11); (9) multi-tool verification (P4-12).
- **Files:** `host/src/infrastructure/mcp/FastMcpClient.ts`, `host/src/server.ts`, `host/prisma/migrations/*`, new controllers, routes and schemas, `docs/contracts/rest-api.md`.
- **Technologies:** MCP TypeScript SDK, Express, Zod, Prisma.
- **Depends on:** Phase 3 tools, internal token, contract.
- **Deliverable:** a real question answered from real data, with the trace shown.
- **Acceptance:** `meta.demoFallbackMode` is `false` on live runs; if the server is down the answer is an error, never mock data; every endpoint in PRD section 9 exists with validation, authentication and role checks.
- **Verify:** `npm test`; manual SSE run with `curl -N -H "Accept: text/event-stream"`; contract test against a running server.
- **Risks:** LLM picks wrong tools; timeouts across three services; SSE through proxies; data exposed to VIEWER by mistake.
- **Complexity:** High.

### Phase 5: Machine learning

- **Objective:** an evaluated churn model served through `predict_churn`.
- **Why:** it is a required PRD feature and an evaluated contribution.
- **Steps:** (1) EDA; (2) preprocessing and features with a leakage review; (3) train baseline, Logistic Regression, Random Forest, XGBoost if practical; (4) imbalance and thresholds; (5) evaluation report; (6) feature importance; (7) save the pipeline and metadata; (8) serving-time feature builder; (9) prediction service and batch scoring; (10) tests.
- **Files:** `ml/` (scripts, notebooks), `server/app/models/churn_pipeline.joblib`, `server/app/models/churn_metadata.json`, `server/app/services/prediction.py`, `docs/ml/`.
- **Technologies:** pandas, NumPy, scikit-learn, joblib, optional XGBoost, optional imbalanced-learn, optional SHAP.
- **Depends on:** seeded data (P2-06); feature builder needs repositories (P2-08).
- **Deliverable:** model, metrics, thresholds and importance, generated by scripts.
- **Acceptance:** all metrics in the report come from the script output; the held-out test set was used once for final reporting; training and serving features match.
- **Verify:** re-run `python ml/train.py --seed N` and obtain the same metrics; load the artifact in a fresh environment.
- **Risks:** leakage; synthetic data making the task trivial or impossible; XGBoost install problems on Windows; artifact size in git.
- **Complexity:** Medium to high.

### Phase 6: Frontend

- **Objective:** the 7 PRD screens (plus Query History) built from the Stitch design.
- **Why:** it is the user-facing product.
- **Steps:** (1) tokens and shell; (2) auth and API client; (3) login; (4) component library; (5) SSE client; (6) AI workspace; (7) traces and history; (8) dashboard, customers, churn; (9) settings; (10) responsive and accessibility pass; (11) tests.
- **Files:** `client/src/{app,components,features,lib,styles}/**`.
- **Technologies:** React, TypeScript, Vite, Tailwind, React Router, Recharts, `fetch`. No state-management or data-fetching library is added unless a need appears; ask first.
- **Depends on:** P1-09; host endpoints for each screen.
- **Deliverable:** screens that show only data returned by APIs.
- **Acceptance:** layouts match the design PNGs; loading, empty and error states exist; role gating works; demo mode is visibly labelled.
- **Verify:** `npm test`, `npm run build`, manual comparison with `design-preference/*/screen.png`.
- **Risks:** large volume; Stitch HTML uses inline Tailwind and CDN assets that must be replaced by local assets; SSE with auth; chart data shape mismatch.
- **Complexity:** Medium technically, High in volume.

### Phase 7: Integration, hardening and evaluation

- **Objective:** prove it works, is secure, and measure the AI and ML behaviour.
- **Why:** the PRD acceptance criteria and evaluation sections (13.1 to 13.3) require measured results.
- **Steps:** (1) full local run; (2) authorization matrix; (3) security tests; (4) failure tests; (5) evaluation set and harness; (6) runs and report; (7) browser end-to-end tests; (8) performance check; (9) documentation.
- **Files:** `tests/`, `evaluation/`, `docs/evaluation/`.
- **Technologies:** Jest, pytest, Playwright, a small TypeScript or Python harness.
- **Depends on:** Phases 4 to 6.
- **Deliverable:** test suites, an evaluation report with real numbers, and updated docs.
- **Acceptance:** PRD section 15 items 1 to 14 and 16 each have a test or recorded run; evaluation numbers are reproducible from the harness output.
- **Verify:** the harness writes its CSV and JSON; end-to-end suite passes on a clean checkout.
- **Risks:** LLM nondeterminism (use repeated runs and report spread); evaluation cost; small question sets giving weak conclusions.
- **Complexity:** Medium to high.

### Phase 8: Deployment (after the local app works)

- **Objective:** a deployed, monitored, automatically updated system on AWS.
- **Why:** PRD acceptance items 15 and 16.
- **Steps:** (1) production Dockerfiles; (2) production Compose and Nginx; (3) CI extension; (4) EC2; (5) databases and backups; (6) secrets; (7) CD with smoke test and rollback; (8) logging and monitoring; (9) optional domain and TLS.
- **Files:** `host/Dockerfile`, `server/Dockerfile`, `client/Dockerfile`, `infra/docker-compose.prod.yml`, `infra/nginx/`, `.github/workflows/{ci,deploy}.yml`.
- **Technologies:** Docker, Nginx, AWS EC2, GitHub Actions, MongoDB Atlas, CloudWatch or equivalent.
- **Depends on:** a working local stack (P7-01).
- **Deliverable:** a public or supervisor-accessible URL and a documented release process.
- **Acceptance:** a push to `main` deploys; health and login smoke checks pass; a failed smoke test restores the previous version.
- **Verify:** run the deploy workflow; kill a container and see it restart; restore a backup once.
- **Risks:** AWS cost and free-tier limits; SSE buffering in Nginx; secrets leaking into images or logs; instance memory too small for the ML model plus two databases.
- **Complexity:** Medium.

## 8. FYP1 and FYP2

Assumption: FYP1 is about 30 to 40% of the complete work (your brief). Share is measured in task points (section 9), not in time.

### FYP1: option A (recommended), 102 of 263 points = 38.8%

**Goal of the FYP1 demo:** log in through the real login screen, ask a question through the API, and watch a live LLM pick MCP tools that read real PostgreSQL and MongoDB data, with the tool trace visible in the SSE stream and in the audit tables. Predictions and most screens are not part of FYP1.

| Included | Points |
|---|---|
| Phase 1, all (18 already done) | 26 |
| Phase 2, all | 28 |
| Phase 3 without `predict_churn` and internal REST routes | 25 |
| Phase 4: live client, wiring, contract tests, real LLM run (P4-01 to P4-04) | 14 |
| Phase 6: tokens and shell, API client and auth, login (P6-01, P6-03, P6-04) | 9 |

Stretch, not counted: the SSE client and a minimal workspace (P6-05, a reduced P6-06) and an early baseline model. If done, record them separately and do not count them as FYP1 progress.

**Why this is not a throwaway prototype:** it ships the final schemas, the frozen contract, the real MCP server and the real client. FYP2 adds on top of them.

**What FYP1 must not claim:** no churn predictions, no model metrics, no tool-selection accuracy figures, and no finished dashboard. In live mode the churn tool is simply not advertised.

### FYP2: remaining 161 points = 61.2%

`predict_churn` and internal routes (8), trace persistence and all REST endpoints (24), full ML pipeline (32), the other 43 frontend points, integration and evaluation (29), deployment (25).

### Dependencies between the stages

FYP2 depends on these FYP1 outputs: the frozen contract, the seeded databases and data dictionary, working MCP tools, the live client, the auth and API client in the frontend, and the dev Compose file. If any of these slips, the matching FYP2 work moves with it. The ML pipeline is the largest FYP2 risk, because it also needs the seeded data and a stable feature builder. Starting EDA in the last weeks of FYP1 is advisable but is not counted.

### Option B

Option A plus the SSE client and a working AI Analytics workspace (P6-05, P6-06, and P6-02 parts). It reaches about 42% to 45% of points, above your 30 to 40% target. Choose it only if the FYP1 supervisor expects a UI-based demo.

## 9. Progress tracking system

**Files and roles**

| File | Purpose | Updated |
|---|---|---|
| `TASK_BREAKDOWN.md` | Task list, points, status, dependencies, acceptance | When a task changes status |
| `IMPLEMENTATION_PLAN.md` | Roadmap, decisions, risks, phase summary (section 10) | When a decision, scope or phase total changes |
| `PROGRESS_LOG.md` | Dated entries: what was done, files, decisions, issues, next steps | At the end of every work session |
| `ARCHITECTURE.md` | Design reference | When the design changes |

**Rules**

1. A task is `Completed` only if its "Done when" check passed and the log entry names the command or evidence. Partly done work stays `In Progress` and adds 0 points.
2. Points: S = 1, M = 3, L = 5. Task points are never changed after approval of this plan except by a logged decision.
3. `Blocked` needs a reason and the blocking task or decision ID.
4. **Progress % = completed points ÷ total points × 100.** Phase % and FYP stage % use the same formula over their own tasks. Report to one decimal place.
5. Tasks added later get their own points and the total changes. The log records the change, so percentages stay explainable.
6. Imported tasks marked "Completed (imported)" are re-verified in the first log entry. If a check fails, the status goes back to `In Progress`.
7. Never mark a task `Completed` using demo or mock data when the task says live data.

**Baseline on 2026-12-22:** 18 of 263 points = **6.8%** (imported, not re-verified). FYP1 stage: 18 of 102 = 17.6%.

## 10. Phase status summary

Update together with `TASK_BREAKDOWN.md`. Task-level status lives only there.

| Phase | Points | Done | % | FYP1 pts | FYP2 pts | Complexity |
|---|---|---|---|---|---|---|
| P1 Foundation | 26 | 18 | 69.2 | 26 | 0 | Low |
| P2 Data layer | 28 | 0 | 0.0 | 28 | 0 | Medium |
| P3 Python MCP server | 33 | 0 | 0.0 | 25 | 8 | Medium to high |
| P4 Host live MCP and APIs | 38 | 0 | 0.0 | 14 | 24 | High |
| P5 Machine learning | 32 | 0 | 0.0 | 0 | 32 | Medium to high |
| P6 Frontend | 52 | 0 | 0.0 | 9 | 43 | Medium (volume High) |
| P7 Integration and evaluation | 29 | 0 | 0.0 | 0 | 29 | Medium to high |
| P8 Deployment | 25 | 0 | 0.0 | 0 | 25 | Medium |
| **Total** | **263** | **18** | **6.8** | **102** | **161** | |

Effort (planning assumption only): about 0.5 working day per point for one developer who knows the stack. Remaining 245 points is about 120 developer-days, or about 60 to 70 calendar days for two people working in parallel once integration overhead is added. Replace this with your real calendar once D-12 is answered.

## 11. Risks and open questions

| ID | Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|---|
| K-01 | Contract changes after sign-off break one side | Medium | High | Additive-only changes, version bump, stale-export test already in the host. |
| K-02 | LLM tool-selection accuracy is poor | Medium | High (it is the research result) | Clear tool descriptions, schema validation, bounded retries, baseline router for comparison. Report the real result either way. |
| K-03 | Synthetic data makes ML results meaningless | Medium | High | Noisy generator, leakage review, label the data as synthetic, optional external-dataset check. |
| K-04 | FYP2 is too large | High | High | Frontend volume is the biggest block. Keep the design's extras out (D-09). Reduce optional work first (P3-07 stays small; P4-11, P8-09, XGBoost, SHAP are optional). |
| K-05 | LLM provider cost, rate limits or model deprecation | Medium | Medium | Pin one model (D-11), cache nothing that hides failures, keep `local-rule` for tests. |
| K-06 | SSE and auth in browser and Nginx | Medium | Medium | `fetch` stream reader (P6-05); proxy buffering off (P8-02). |
| K-07 | Secrets committed or logged | Low | High | `.env` gitignored, masking in logs, secret scanning in CI (P8-03). |
| K-08 | Windows-specific tooling issues (Docker, Python wheels) | Medium | Medium | Confirm Docker early (P1-08); pin Python 3.11 as CI does. |
| K-09 | Two developers touching shared files | Medium | Medium | Lane ownership (section 6), contract reviews. |

**Open questions:** D-01 to D-14 above; where the owner's risk register is stored (C-14); which supervisor rules apply to the FYP1 demo (live demo or recorded); whether a minimum evaluation-set size is required by the department.

## 12. Next step

Wait for your answers to section 4 (at minimum D-01, D-03, D-04, D-12, D-13). After approval the first work is the re-verification entry in `PROGRESS_LOG.md`, then P1-07 to P1-10 in parallel with P2-01.
