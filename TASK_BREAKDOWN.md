# DataMind MCP: Task Breakdown

Last updated: 2026-12-24
Status: single source of truth for task status and weights
Baseline: `origin/develop` at `a3121f4` (PRs #9 to #12 merged); the Phase 2 pull request #13 was merged by the Project Owner (reported as `595d642`, not fetched locally under W-08). Phase 3 works on the local branch `feat/phase3-data`, created from the Phase 2 head `d981059`.
Decisions referenced: `CONTRACT_DECISIONS.md` (D1 to D10)

## 1. Rules

- **Statuses:** `Not Started`, `In Progress`, `Completed`, `Blocked`. A `Blocked` task names its blocker.
- **Weights:** S = 1, M = 3, L = 5. Weights measure relative scope, not hours.
- **Completion:** a task is `Completed` only when its acceptance check has passed and `PROGRESS_LOG.md` records the evidence (commands and real results). Outside the integration cycle below, the work must also be merged into `develop`. Work that is in progress or failing counts as 0.
- **Phase 2 cycle (W-07, replaces W-06):** by the Project Owner's direction, each phase is its own development cycle. Phase 2 is built on `feat/python-mcp-server` with local commits per task and ends with one consolidated pull request into `develop`, which the Project Owner reviews and merges. A Phase 2 task counts as `Completed` when its acceptance checks pass locally and it is committed; GitHub Actions CI (Python 3.11) on the Phase 2 pull request re-confirms it, and any failure there reopens the affected tasks. Phase 3 starts only after the Project Owner authorizes it.
- **GitHub postponed (W-08, 2026-12-23):** by the Project Owner's direction, GitHub integration waits until Phase 6 is complete. Until then the Coding Agent runs no `git fetch`, `pull`, `push`, pull request, merge or other GitHub operation. Each phase is built on a local branch created from the previous phase's head, so completed phases stay available to later ones (`feat/python-mcp-server` at `d981059` -> `feat/phase3-data` -> later phase branches). W-07's phase gates still apply: each phase ends with a report, and the next phase starts only when the Project Owner authorizes it. A task counts as `Completed` when its acceptance checks pass locally and it is committed on the phase branch; CI on the eventual pull request re-confirms it, and any failure there reopens the affected tasks. `main` is never modified. **Ended 2026-12-29:** the Project Owner authorised publishing; phases 3 to 6 and the External Data Sources Extension were merged into `develop` through PRs #14 to #20, each with green CI, `main` unchanged.
- **One project:** all tasks belong to one continuous product roadmap that ends with the AWS deployment. No task is deferred to a later stage.
- **No double counting:** the existing Host is counted once, in Phase 1 (P1-01 to P1-11). Later tasks only add new behaviour, so they never recount Host features. Documentation counts only through P2-01, and only once it is merged.
- **Recorded evidence:** "Completed (recorded)" means the work is in `develop` with committed test evidence that was not rerun in this planning session.
- **Ownership:** one Project Owner (the sole developer) directs and approves all work. The Coding Agent (Kiro) implements, tests, debugs and documents it. The **Area** column (Host, Frontend, Python, Data, ML, Integration) says which part of the repository a task touches. It does not name a person. External supervisor approval applies only where the academic programme requires it.
- **Branches:** work is done on a feature branch created from the latest `origin/develop` and merged into `develop` through a pull request. For Phase 2 that branch is `feat/python-mcp-server` (W-07). Phase 3 uses the local branch `feat/phase3-data` (W-08). `main` is not touched until the final release task (P8-10).

## 2. Areas and files

| Area | Files |
|---|---|
| Host | `host/**`, Host Prisma migrations, `docs/api/**`, Host tests and tooling |
| Frontend | `client/**`, `docs/frontend/**` |
| Python | `server/**` (tools, transport, services, internal REST) |
| Data | `server/migrations/**`, `server/scripts/**`, `docs/data/**` |
| ML | `ml/**`, `server/app/ml/**`, `docs/ml/**` |
| Integration | `docs/contracts/**`, root Compose, `infra/**`, root `.env.example`, `README.md`, `.github/workflows/**`, the five planning documents |

The Host is reused as is. A Host change needs a specific integration reason and is explained before it is made.
## 3. Status tables

### Phase 1: Existing Host baseline (11 tasks, 43 points, 43 complete)

| ID | Task | Pts | Area | Evidence | Status |
|---|---|---:|---|---|---|
| P1-01 | Monorepo structure, branch flow and CI foundation | 1 | Integration | `docs/foundation.md` | Completed (recorded) |
| P1-02 | Host config, errors, health, logging and lifecycle | 5 | Host | `host/src/**`, Host tests | Completed (recorded) |
| P1-03 | Login, JWT, refresh rotation, logout, `/auth/me`, RBAC | 5 | Host | auth source and tests | Completed (recorded) |
| P1-04 | Rate limits, injection protection, timeouts, graceful shutdown | 5 | Host | hardening tests | Completed (recorded) |
| P1-05 | LLM adapters, agent loop, SSE/JSON, deterministic response composition | 5 | Host | orchestrator and stream tests | Completed (recorded) |
| P1-06 | Masked query sessions, audit statuses, privacy, strict audit | 5 | Host | Prisma migrations, tests | Completed (recorded) |
| P1-07 | `StreamableHttpMcpClient` and live-mode wiring | 5 | Host | `mcp.live.client.test.ts`, `analytics.live.test.ts` | Completed (recorded) |
| P1-08 | Fake MCP server, contract verifier, live integration tests | 5 | Host | `host/tools/**`, 26/26 checks against the fake server | Completed (recorded) |
| P1-09 | `/analytics/capabilities`, own-session `/analytics/sessions`, API docs | 3 | Host | `frontend.api.test.ts`, `docs/api/**` | Completed (recorded) |
| P1-10 | Host CI and PostgreSQL repository CI job | 3 | Host | `.github/workflows/ci.yml` | Completed (recorded) |
| P1-11 | Python FastAPI health stub and Python CI baseline | 1 | Python | `server/main.py`, `server/tests/test_health.py` | Completed (recorded) |

### Phase 2: Contract agreement, branch setup, Python transport and service auth (9 tasks, 27 points)

| ID | Task | Pts | Area | Branch | Depends on | Status |
|---|---|---:|---|---|---|---|
| P2-01 | Reconciled planning documents and `CONTRACT_DECISIONS.md` merged into `develop` | 3 | Integration | PR #9 (`docs/contract-decisions-and-roadmap`) | P1-* | Completed (PR #9 merged, `develop` at `f911736`) |
| P2-02 | Project Owner approval of v1.1.0 and D3 to D10; freeze date recorded; contract README and Host brief wording updated for one approver | 3 | Integration | `feat/python-mcp-server` (or a short docs branch) | P2-01 | Completed (local, W-08: Project Owner approval of contract v1.1.0 and D1 to D10 recorded on 2026-12-23, freeze date 2026-12-23; contract JSON byte-identical (`git diff --exit-code` exit 0); stale-approval search over 8 documents: 0 stale matches; FC-01 to FC-05 not approved) |
| P2-03 | Create `feat/python-mcp-server` from the updated `develop` | 1 | Python | `feat/python-mcp-server` | P2-01 merged | Completed (created at `f911736`, pushed, upstream tracking verified) |
| P2-04 | Python package layout and validated settings | 3 | Python | `feat/python-mcp-server` | P2-03 | Completed (PR #12 merged as `a3121f4`; GitHub Actions run 51152618321 on `85351cf`: Python Server CI on Python 3.11 passed Flake8, Black, Mypy and Pytest) |
| P2-05 | FastAPI + FastMCP Streamable HTTP at `/mcp` | 5 | Python | `feat/python-mcp-server` | P2-04, D1 | Completed (local, W-07: 87 pytest incl. 8 live-uvicorn transport tests; Host `contract:verify` PASS `connect`; fastmcp 4.2.7 / mcp 2.3.0 pinned) |
| P2-06 | Per-request service-token verification and Python RBAC gate | 5 | Python | `feat/python-mcp-server` | P2-05 | Completed (local, W-07: verifier mirrors the Host; 401 guard on /mcp; RBAC gate; Host `contract:verify` PASS auth.no_token, auth.wrong_secret, auth.expired, connect) |
| P2-07 | Transport, authentication and shared-session identity tests | 3 | Python | `feat/python-mcp-server` | P2-05, P2-06 | Completed (local, W-07: 153 pytest; live tests for bad tokens, replay, shared-session identity, roles, cancellation, shutdown) |
| P2-08 | Live Host initialize, ping and readiness smoke check | 3 | Integration | `feat/python-mcp-server` | P2-07 | Completed (local, W-08: with PostgreSQL from P3-01, live readiness 200, then 503 after stopping Python (mcp_server down), then 200 after restart; no Host change) |
| P2-09 | Copy `design-preference/` unchanged from `origin/main` into `develop` through a PR (`main` stays untouched) | 1 | Integration | `docs/design-reference` | P2-03 | Completed (local, W-07: 26 files copied from `origin/main` with identical blobs; main unchanged) |

### Phase 3: Business data and repositories (12 tasks, 42 points)

| ID | Task | Pts | Area | Depends on | Status |
|---|---|---:|---|---|---|
| P3-01 | Local PostgreSQL 16 and MongoDB development environment (Compose dev file or documented native setup) | 3 | Integration | P2-03 | Completed (local, W-08: native PostgreSQL 16.16 and MongoDB 8.0.40 via scripts/dev-db; start, connect, verify 15/15 and clean shutdown shown; no committed secrets) |
| P3-02 | Data dictionary and generator specification (D5 to D8) | 3 | Data | P2-02 | Completed (local, W-08: docs/data/data-dictionary.md and docs/data/dataset.md; review checklist 4.1 to 4.21 and 4.25 all PASS after two fixes; consistency script OVERALL PASS; no approved D5 to D8 value changed) |
| P3-03 | PostgreSQL business migrations and constraints (D7) | 5 | Data | P3-01, P3-02 | Completed (local, W-08: Migration_Runner and 0001_business_schema.sql; applied to datamind_business and datamind_business_test, second run up to date; 98 destructive integration tests and 377 unit tests pass; verify 30/30; Host fingerprint unchanged; Req 5.16 completes with 0002 in P3-04) |
| P3-04 | PostgreSQL roles: owner, loader, scoring, analytics read-only (D9) | 1 | Data | P3-03 | Completed (local, W-08: 0002_table_privileges.sql applied to datamind_business and datamind_business_test, second run up to date; privilege matrix 56/56 on dev by catalog and in real sessions on test; 128 destructive tests pass; verify 30/30; /health/ready 200) |
| P3-05 | Deterministic synthetic generator and PostgreSQL loader (D8) | 5 | Data | P3-02, P3-03, P3-04 | Completed (local, W-08: seeded stdlib-only generator, canonical files and checksum, PG_Loader; byte-identical on Python 3.12.10 and 3.14.10, 3.11 not verified; 2,000-customer run ds-6f4f387c9517; 133 destructive and 515 unit tests pass) |
| P3-06 | MongoDB validator, indexes, users and event loader (D6, D9) | 5 | Data | P3-01, P3-05 | Completed (local, W-08: validator with (*UTF) key rule, four indexes, mongo_setup as dbAdmin, Event_Loader as the custom activityEventWriter role; applied to datamind_activity and datamind_activity_test; 210 destructive tests pass; verify 31/31) |
| P3-07 | Materialised `customer_metrics`, reset command and cross-database consistency check | 3 | Data | P3-05, P3-06 | Completed (local, W-08: materialiser, Reset_Command, seven-check Consistency_Checker and verify_dataset; reset on both test targets exit 0, all checks 0, verify PASS; 216 destructive tests pass; development stores loaded 2026-12-24 by one authorised reset: ds-6f4f387c9517, 2,000 customers, 395,311 events, all checks 0, verify PASS) |
| P3-08 | Connection lifecycle, timeouts and dependency health | 3 | Data | P2-04, P3-01 | Completed (local, W-08: pool and client open once and close on shutdown; timeouts from settings; /health/ready 503 on outage without URL leaks and 200 on recovery; 170 pytest + 2 opt-in DB tests) |
| P3-09 | Parameterised customer and metrics repository | 5 | Data | P3-03, P3-04, P3-08 | Completed (local, W-08: allowlisted parameterised Customer_Repository and Metadata_Repository, Customer_Service with masking and contract DTOs; churn_risk_source beside the DTO; import boundary and SQL-construction tests; integration in P3-11; development smoke test 4/4 on the loaded development stores, 2026-12-24) |
| P3-10 | Validated MongoDB activity repository | 3 | Data | P3-06, P3-08 | Completed (local, W-08: validated read-only Activity_Repository with full-match event_counts and as-of cap, Activity_Service owning the user_id mapping; no token or sub parameter; integration in P3-12) |
| P3-11 | PostgreSQL migration and repository integration tests | 3 | Data | P3-07, P3-09 | Completed (local, W-08: Requirement 16 matrix 16.1 to 16.17 mapped to named tests; 278 destructive tests pass on the test targets, 267 skip with named variables when unset) |
| P3-12 | MongoDB and cross-database integration tests | 3 | Data | P3-07, P3-10 | Completed (local, W-08: Requirement 17 matrix 17.1 to 17.18 mapped to named tests; validator, privileges, activity repository, checker, reset refusals and role-set isolation on the test targets; 278 destructive tests pass) |

### Phase 4: MCP tools, resources and live Host integration (9 tasks, 35 points)

| ID | Task | Pts | Area | Depends on | Status |
|---|---|---:|---|---|---|
| P4-01 | Strict Pydantic models mirroring v1.1.0 | 3 | Python | P2-02 | Completed (local, W-08: strict contract models for all four tools in app/models/contract.py, re-exported by services/dto.py; UI-1 open-ended date_range and UI-2 empty timestamp_range in the repositories; 38 model tests vs the contract JSON) |
| P4-02 | `get_customer_metrics` | 5 | Python | P2-06, P3-09, P4-01 | Completed (local, W-08: Tool_Services composition with worker-thread bridge and 21 s budget; ContractMiddleware error shaping; get_customer_metrics with contract input and output schemas; 43 live tool tests, UI-1 open-ended ranges, dev-store MCP smoke) |
| P4-03 | `search_activity_logs` | 5 | Python | P2-06, P3-10, P4-01 | Completed (local, W-08: search_activity_logs with contract input and output schemas; VIEWER FORBIDDEN_ROLE before any read; UI-2 empty range; 44 live tool tests and dev-store MCP smoke) |
| P4-04 | `retrieve_domain_context` with curated business rules (D4) | 3 | Python | P4-01 | Completed (local, W-08: four versioned curated topic files with cited sources; Rule_V1 as an operational business rule and no trained churn model statement; deterministic matcher, at most 5 matches; 34 tests) |
| P4-05 | Three MCP resources (D4) | 3 | Python | P3-02, P4-01 | Completed (local, W-08: exactly three D4 resources with D4 MIME types; schema texts drift-tested against the migration and validator; not_trained metadata; token required, all three roles may read; 19 tests and dev-store smoke) |
| P4-06 | MCP-boundary validation, limits and safe error mapping (masking delivered by the P3-09 service layer) | 3 | Python | P4-02 | Completed (local, W-08: contract middleware maps validation, unknown and unregistered tools (UI-7), plain-text and masked FastMCP errors and every ServiceError to {code, message}; limits at the boundary; correlation-id logs without arguments; outage test leaks no URL; 31 tests) |
| P4-07 | Python tool, resource, schema and RBAC tests | 3 | Python | P4-02 to P4-06 | Completed (local, W-08: advertised schema tests vs the contract, full role matrix on one shared session, 180 seeded boundary property cases, layering tests; destructive suite 279 passed; unit gate 900 passed) |
| P4-08 | Full `contract:verify` pass against Python (all four tools) | 5 | Integration | P4-07, P5-09 | Completed (local, W-08, in the Phase 5 cycle (OD-P5-12): unchanged verifier against Python with churn-rf-ds-6f4f387c9517-v1 active: 26 passed, 0 failed, exit 0, CONFORMS; all four tools advertised) |
| P4-09 | Live Host multi-tool run (PostgreSQL + MongoDB) | 5 | Integration | P2-08, P4-07 | Completed (local, W-08: live Host question as DATA_ANALYST used get_customer_metrics then search_activity_logs on the development stores; demoFallbackMode false, local-rule; sessions and audit rows persisted; seed via protected credentials; Host structure unchanged) |

### Phase 5: Churn ML pipeline and prediction integration (10 tasks, 36 points)

| ID | Task | Pts | Area | Depends on | Status |
|---|---|---:|---|---|---|
| P5-01 | Snapshot, label, EDA and leakage report (D8) | 3 | ML | P3-07 | Completed (local, W-08: Facts_Reader filters every source at the cut-off; snapshot/eligibility/label code; EDA and leakage report from the dev stores: 1,198 eligible, 94 positive; candidate allowlist docs/ml/features.md) |
| P5-02 | Shared preprocessing and feature builder (training and serving) | 5 | ML | P5-01 | Completed (local, W-08: Feature_Schema fs-1, 22 features, one build_row for training at T and serving at A; preprocessing inside the sklearn Pipeline; docs/ml/features.md equals the code; runtime works with pandas/matplotlib blocked) |
| P5-03 | Baseline, Logistic Regression, Random Forest, optional XGBoost | 5 | ML | P5-02 | Completed (local, W-08: prior, Rule_V1 at T, LR and RF with and without class weights; stratified 5-fold CV on the training split; selection by mean CV PR-AUC: rf 0.415; XGBoost deferred, OD-P5-4) |
| P5-04 | Class-imbalance experiments and threshold selection | 3 | ML | P5-03 | Completed (local, W-08: class weighting compared per family; threshold maximises out-of-fold F1 with serving rounding: t 0.1808; bands low < t/2 <= medium < t <= high, stored in metadata; shared scoring rules) |
| P5-05 | Evaluation report: metrics, confusion matrix, ROC and PR curves | 3 | ML | P5-04 | Completed (local, W-08: docs/ml/evaluation.md from the script: CV table, holdout once with bootstrap 95% CIs, confusion matrix, Brier, baselines; ROC, PR and reliability SVGs; holdout PR-AUC 0.379, ROC-AUC 0.906, F1 0.500 on synthetic data) |
| P5-06 | Feature importance analysis | 3 | ML | P5-03 | Completed (local, W-08: permutation importance on the 5 CV validation folds, docs/ml/feature_importance.md; days_to_renewal dominates because the generator cancels only at renewal points) |
| P5-07 | Versioned model artifact and metadata JSON | 3 | ML | P5-05, P5-06 | Completed (local, W-08: churn-rf-ds-6f4f387c9517-v1; full Pipeline artifact in server/.artifacts (ignored), SHA-256 5321837c...5b783a; committed metadata JSON; verified loader with no fallback; reruns byte-identical) |
| P5-08 | Serving feature extraction at the as-of date from approved data | 3 | ML | P3-09, P3-10, P5-02 | Completed (local, W-08: runtime FeatureFactsRepository uses the training reader and builder at A; destructive tests: serving equals training rows at T and A, rows at A equal customer_metrics, post-T changes and deletions leave rows at T unchanged) |
| P5-09 | Prediction service, `predict_churn` (ids only) and batch scoring into `churn_predictions` | 5 | ML | P4-01, P5-07, P5-08 | Completed (local, W-08: predict_churn registered only with a verified model; ids only; unknown and churned ids in not_found; bands from metadata; metadata, schema and churn domain context describe the model; batch scorer via the scoring role: test 165 rows, dev smoke 50 rows, reruns unchanged) |
| P5-10 | ML and prediction tests | 3 | ML | P5-09 | Completed (local, W-08: model-mode MCP tests (advertising, contract schemas, RBAC, ids-only boundary, resources, domain context, real-app gating), prediction service tests, destructive batch-scorer tests; no-model Phase 4 tests kept; dev smoke passes in both modes) |

### Phase 6: Remaining Host APIs and all eight Stitch screens (18 tasks, 68 points)

| ID | Task | Pts | Area | Depends on | Status |
|---|---|---:|---|---|---|
| P6-01 | Hosted LLM smoke run and prompt/tool-description tuning with the real Python server | 3 | Integration | P4-09 | Completed (local, W-08, 2026-12-29: admin-managed providers configured by the Project Owner, Groq openai/gpt-oss-120b and Anthropic claude-sonnet-5-5 through the FableAI gateway; bounded live runs of LLM_PROVIDER_DESIGN section 5 through the real browser, Host and Python server: model lists and tool-probe inference tests ok on both, "Hi" and "What can you do?" without tools on both, a get_customer_metrics question on both with verified figures, multi-tool comparison (13 tool calls) and get_customer_metrics then predict_churn on FableAI, timeout 504 LLM_UPSTREAM_TIMEOUT, cancel recorded as aborted; on Groq the multi-step runs reach the account limit of 8,000 tokens per minute (429, shown as the rate-limit message); tuning: the inference test offers a tool, provider-rejected tool arguments (Groq tool_use_failed) are retried once with a fixed note, Unicode-hyphen identifiers no longer flagged; gateway SSRF policy) |
| P6-02 | Real-Python and resource conformance in CI | 3 | Integration | P4-08 | Completed (2026-12-29, GitHub Actions: job python-conformance-ci passed on CPython 3.11.18 with postgres:16 and mongo:8.0 service containers; first pass on PR #17 at 44338dc, https://github.com/DataMind-MCP/Datamind-mcp/actions/runs/52483768283: provisioning, test dataset reset, verify_dataset and check_consistency, ml.train on 3.11 with ci_compare_model 10 fields 0 failures (holdout PR-AUC 0.379, ROC-AUC 0.906, F1 0.500 reproduced; only the artifact SHA-256 and Python version differ, informational), contract:verify 26 passed, destructive integration 297 passed and 1 skipped; two CI-only defects fixed in that PR: a checksum pinned from a stale CRLF working copy and a missing empty development schema in the throwaway database; re-confirmed on PRs #18 to #20 and on every develop push, latest https://github.com/DataMind-MCP/Datamind-mcp/actions/runs/52493620575 at be9a41c: contract:verify 40 passed against MCP 1.3.0, integration 319 passed and 37 skipped (external-store tests need live external test databases, not available in CI)) |
| P6-03 | Finalise the deterministic REST contract from D10 in `docs/api/` and `docs/contracts/` | 3 | Integration | P2-02 | Completed (local, W-08: REST contract 1.0.0 approved by the Project Owner in the Stage 2 prompt; OD-P6-11 adopted per customer; 14 contract tests pass) |
| P6-04 | Python internal read-only REST endpoints (`/internal/v1/*`, D10) | 5 | Python | P6-03, P3-09, P3-10 (churn routes also P5-09) | Completed (local, W-08: 8 /internal/v1 endpoints with service-token auth, role and VIEWER field rules, strict parsing and fixed errors; 134 unit and 8 destructive tests pass; live check on the development stores) |
| P6-05 | Host overview, customer, churn and system-status APIs | 5 | Host | P6-03, P6-04 | Completed (local, W-08: 8 Host data and status routes over the Python internal REST client or deterministic labelled demo fixtures, never mixed; role and VIEWER rules in three layers; 672 Host tests; live and demo checks) |
| P6-06 | Session detail and persisted observable trace (Host migration) | 3 | Host | P6-03 | Completed (local, W-08: additive query_session_events migration applied with migrate deploy, Host rows preserved; trace recorder; owner-only session detail and trace routes; 23 unit and 7 DB tests pass) |
| P6-07 | Admin user management (API and Settings section) | 3 | Host | P6-03 | Completed (local, W-08: ADMIN-only user administration API with self and last-admin protections, refresh revocation, audit events; separate refresh rate-limit bucket; 602 Host tests and 9 DB tests pass; Settings UI section in Stage 4) |
| P6-08 | Selectively reuse the existing frontend foundation (`origin/feat/fe-foundation`) on a new branch from `develop`; re-verify before adopting | 3 | Frontend | P2-09, IMPLEMENTATION_PLAN section 1.5 | Completed (local, W-08: fe-foundation re-verified and 45 files copied byte-identical from the local ref; dark-only Stitch tokens, same-origin only, responsive shell, primitives, state views, toasts; CI job reconciled; 108 client tests, build, Playwright 3 passed) |
| P6-09 | Align tokens with the Stitch `DESIGN.md`; app shell and routes for the eight screens | 3 | Frontend | P6-08, `design-preference/` in `develop` | Completed (local, W-08: self-hosted Inter and JetBrains Mono, seven sidebar entries and eight routes as labelled placeholders, formatters, metric card, badges, tool-call pill, chart foundation; 153 client tests, build, Playwright 4 passed) |
| P6-10 | API client, single-flight refresh, protected routes, Login screen | 5 | Frontend | P6-08, P1-03 | Completed (local, W-08: same-origin API client with strict Zod envelopes, in-memory session with single-flight refresh and one retry, guards, Login per Stitch against the real Host, SSE fetch reader; MSW 3 tests only; 315 client tests, Playwright 9 passed, real-Host e2e 3 passed) |
| P6-11 | Reusable UI and chart components | 5 | Frontend | P6-09 | Completed (local, W-08: DataTable with aria-sort, server or client sort and pages, skeleton, empty and safe error states; Recharts wrappers with summary, legend and data table fed by validated API data; 341 client tests, chart harness under the production CSP 6 passed) |
| P6-12 | Fetch-based POST SSE client and AI Analytics Workspace screen | 5 | Frontend | P6-10, P1-05 | Completed (local, W-08: workspace on the real Host stream with live tool trace, cancel, retry, copy, answer chart and table, session link; 359 client tests; real-Host e2e for three roles at 375/768/1280 px) |
| P6-13 | Query History and Execution Traces screens | 5 | Frontend | P6-06, P6-11 | Completed (local, W-08: Query History with cursor pages and labelled loaded-page filters; Execution Traces from the stored P6-06 trace and session detail, 404 as not found; real-Host e2e for three roles incl. cross-user 404) |
| P6-14 | Overview Dashboard screen | 3 | Frontend | P6-05, P6-11 | Completed (local, W-08: KPIs, revenue, segmentation, activity and churn-risk charts from validated overview data, model card, recent questions, ADMIN-only system status; real-Host e2e values equal the API response) |
| P6-15 | Customer Analytics screen | 3 | Frontend | P6-05, P6-11 | Completed (local, W-08: server-side search, filters, sort and pages; per-customer model or Rule_V1 source; detail with subscription, churn and analyst-only activity; masked CSV export; real-Host e2e for three roles) |
| P6-16 | Churn Prediction screen | 3 | Frontend | P5-09, P6-05, P6-11 | Completed (local, W-08: risk bands, stored-prediction histogram, real model metrics labelled synthetic and uncalibrated, candidates, ranked features without values, analyst-only ranked list and on-demand scoring; real-Host e2e for three roles, 50 stored predictions unchanged) |
| P6-17 | Settings screen | 3 | Frontend | P6-05, P6-07, P6-11 | Completed (local, W-08: account, capabilities, ADMIN connectivity and user administration with confirmations and issue-code messages, no deletion, audit limitation stated; real-Host e2e incl. reversible admin changes) |
| P6-18 | Responsive and accessibility pass; frontend tests | 5 | Frontend | P6-10 to P6-17 | Completed (local, W-08: visible keyboard focus on inputs, 375/768/1024/1280 px, axe WCAG 2.2 AA 0 on every screen and role live and demo, keyboard and focus traps, three-role live acceptance with stored traces and CSV, outage and timeout fault runs, demo run; vitest 437 passed) |

### Phase 7: Full-system integration, security and evaluation (9 tasks, 29 points)

| ID | Task | Pts | Area | Depends on | Status |
|---|---|---:|---|---|---|
| P7-01 | Full local stack (databases, Python, Host, client) and smoke run | 3 | Integration | P4-09, P6-12 | Completed (2026-12-29: `scripts/smoke/full-stack.ps1` against the stack started from the `develop` checkout with no tracked changes (native PostgreSQL 16 and MongoDB 8.0, Python MCP server, Node Host, Vite client): 18 of 18 steps passed — database ports, Python /health, /health/ready (PostgreSQL and MongoDB up) and contract:verify 40 passed, Host liveness and readiness, smoke:dev login, auth/me, capabilities, one streamed question with get_customer_metrics and predict_churn through the active hosted provider, session history, client page and same-origin /api proxy; saved output `docs/evaluation/p7-01-full-stack-smoke-2026-12-29.md`; reuses the provisioned local databases and installed dependencies, not a fresh machine) |
| P7-02 | Cross-system authentication and RBAC matrix | 3 | Integration | P5-09, P6-05 | Completed (2026-12-29: `host/tools/evaluation/rbacMatrix.ts`; 229 of 229 live role x operation checks as expected across Host REST, Python internal REST and FastMCP, including forged tokens, refresh rotation and reuse, role elevation and owner-only sessions; frontend route spec `client/e2e/rbac.spec.ts` 3 of 3; `docs/evaluation/p7-02-auth-rbac-matrix.md`) |
| P7-03 | SQL/NoSQL injection, prompt injection through data, privacy tests | 3 | Integration | P4-08 | Completed (2026-12-29: live probe 104 of 104 checks over 322 payloads, row counts unchanged, masking, SSE and stored-history privacy and log scan; 104-case jest matrix; prompt-injection evidence with an always-obedient model double; the live run in which a hosted model reads planted database text was not executed and is disclosed; `docs/evaluation/p7-03-injection-privacy.md`, `p7-03-prompt-injection.md`) |
| P7-04 | LLM, MCP, database and model timeout and failure tests | 3 | Integration | P5-09, P6-01 | Completed (2026-12-29: `host/tests/faults.matrix.test.ts` 25 of 25 deterministic cases for tool failure, timeout, contract violation, MCP outage, LLM timeout, 5xx, 429, invalid JSON, empty completion, missing provider, step limit, audit outage, invalid parameters, empty results and recovery; Python model, database and timeout suites 267 passed; no databases stopped; `docs/evaluation/p7-04-timeout-failure.md`) |
| P7-05 | Tool-selection evaluation set, baseline router comparison and harness | 5 | Integration | P6-01 | Completed (2026-12-29: versioned ground truth, 56 questions in 14 categories; `host/tools/evaluation/toolSelection.ts` with offline and live runners and a pure scoring module, 17 tests; local-rule baseline 55.4 percent selection accuracy; provider and infrastructure failures kept out of the denominators) |
| P7-06 | Run the tool-selection and ML evaluations; report measured results | 3 | Integration | P5-05, P7-05 | Completed (2026-12-29: hosted Anthropic claude-sonnet-5-5 via FableAI, 3 runs x 56 questions = 168 executions, 88.7 percent selection accuracy, 4.5 percent invalid-call rate, 98.2 percent completion, versus baseline 55.4 percent; dataset v1.0 to v1.1 and harness fixes disclosed; Groq not evaluated; churn artifact checksum and Phase 5 metrics verified, no retraining; `docs/evaluation/p7-06-ai-ml-evaluation.md`) |
| P7-07 | End-to-end browser tests | 5 | Integration | P6-18, P7-01 | Completed (2026-12-29: `client/e2e/scenarios.spec.ts`, 10 of 10 live scenarios for greeting, customer, MongoDB activity, multi-tool, churn, metric, external source with provenance, unsupported operation, prompt injection and a restricted role; console and failed requests recorded and clean; `docs/evaluation/p7-07-browser-e2e.md`) |
| P7-08 | Performance and index sanity check | 1 | Integration | P7-01 | Completed (2026-12-29: read-only plans and latency for the real tool workload; one finding, a full scan of 395,311 events in the dashboard daily activity aggregation, index trial 26.5 to 11.7 ms on the test database, recommended and not applied; `docs/evaluation/p7-08-performance-index-review.md`) |
| P7-09 | Final technical, user and evaluation documentation | 3 | Integration | P7-06 | Completed (2026-12-29: `docs/phase7/PHASE7_FINAL_REPORT.md`, `docs/evaluation/p7-prd-acceptance-matrix.md` (PRD section 15 criteria 1 to 14), `docs/guides/user-guide.md`; README, plan and log updated) |

### Phase 8: Containers, AWS deployment and production operation (10 tasks, 26 points)

| ID | Task | Pts | Area | Depends on | Status |
|---|---|---:|---|---|---|
| P8-01 | Production Dockerfiles (client, Host, Python) | 3 | Integration | P7-01 | Not Started |
| P8-02 | Production Compose and Nginx (SSE without buffering) | 3 | Integration | P8-01 | Not Started |
| P8-03 | CI: Docker build, dependency audit, integration job | 3 | Integration | P8-01 | Not Started |
| P8-04 | AWS EC2 provisioning and networking | 3 | Integration | P8-02 | Not Started |
| P8-05 | Production database hosting, migrations and backups | 3 | Integration | P8-04 | Not Started |
| P8-06 | Secrets management (GitHub and AWS) | 1 | Integration | P8-04 | Not Started |
| P8-07 | Continuous deployment with smoke test and rollback | 5 | Integration | P8-03, P8-05, P8-06 | Not Started |
| P8-08 | Logging and monitoring | 3 | Integration | P8-04 | Not Started |
| P8-09 | Production URL and TLS termination | 1 | Integration | P8-04 | Not Started |
| P8-10 | Final production release: review all `main`-only commits, then one PR from `develop` into `main` | 1 | Integration | P8-07, P7-09 | Not Started |

### External Data Sources Extension (workstream; task ids P9-01 to P9-26; 26 tasks, 90 points)

Approved by the Project Owner on 2026-12-27 (EDS-12); Stage 0 decisions final on 2026-12-27. Spec: `.kiro/specs/external-data-sources/`; decisions, amendments, migration review and stage plan: `docs/architecture/EXTERNAL_DATA_SOURCES_DECISIONS.md`. This is a separate workstream, not a project phase: the `P9` prefix is only an identifier the progress records count. Phase 7 (integration and evaluation) was completed separately on 2026-12-29 (P7-01 to P7-09); Phase 8 (deployment and release) is Not Started. This workstream did not complete or replace either of them. Stage 1 (P9-01, P9-02) starts only after the Project Owner approves the Stage 0 package.

| ID | Task | Pts | Area | Depends on | Status |
|---|---|---:|---|---|---|
| P9-01 | Server-side health timestamps and `not_configured` (REST 1.2.0 `system.status`) | 3 | Integration | P6-05 | Completed (local, W-08: 1ac3afd; server-side health timestamps and not_configured in system.status, REST 1.2.0) |
| P9-02 | ADMIN internal dataset metadata | 1 | Integration | P9-01 | Completed (local, W-08: 1ac3afd; ADMIN internal dataset metadata) |
| P9-03 | Host migration: source registry, versions, discoveries, mappings, grants, audit triggers | 3 | Host | P9-01 | Completed (local, W-08: 98b23b5; migration 20261228100000_eds_external_data_sources applied to datamind_host_test and datamind_host with migrate deploy after a pg_dump backup, row counts unchanged; 11 guard triggers enabled; reviewed rollback script) |
| P9-04 | Python credential sealing, egress resolver (DNS rebinding protection), CA bundles | 3 | Python | P9-03 | Completed (local, W-08: 670fc15, 66550ac; AES-256-GCM sealing with AAD over source id, connection version and engine, fail closed without keys, egress policy with DNS and peer checks, verify-full, CA bundles) |
| P9-05 | Host source registry API, lifecycle and durable audit | 5 | Host | P9-03, P9-04 | Completed (local, W-08: 98b23b5; admin.dataSources API, one-time relay, rotation purge, lifecycle, grants, AI-processing permission, durable audit) |
| P9-06 | Data Sources UI: external list, add, rotate, lifecycle | 3 | Frontend | P9-05 | Completed (local, W-08: e05c0a6; Data Sources external list, add, detail, rotate, lifecycle UI) |
| P9-07 | PostgreSQL and Supabase schema discovery | 3 | Python | P9-05 | Completed (local, W-08: 7d0eeb6; PostgreSQL and Supabase catalogue discovery, metadata only) |
| P9-08 | MongoDB schema discovery | 3 | Python | P9-05 | Completed (local, W-08: 7d0eeb6; MongoDB bounded field inference) |
| P9-09 | Masked schema preview | 1 | Python | P9-07, P9-08 | Completed (local, W-08: 7d0eeb6; masked preview, at most 10 rows, never stored) |
| P9-10 | Discovery browser UI | 3 | Frontend | P9-07, P9-08 | Completed (local, W-08: e05c0a6, 7d0eeb6; discovery browser UI) |
| P9-11 | Mapping schema and validator | 5 | Integration | P9-10 | Completed (local, W-08: 6dcf409; mapping model and validator, verified on three physical schemas) |
| P9-12 | Bounded data checks and capability probes | 3 | Python | P9-11 | Completed (local, W-08: 6dcf409; bounded data checks and capability probes) |
| P9-13 | Mapping wizard UI | 5 | Frontend | P9-11, P9-12 | Completed (local, W-08: e05c0a6, 6dcf409; mapping wizard UI, validate, test, activate) |
| P9-14 | Signed `dms` claim (MCP 1.3.0 token rules) | 3 | Integration | P9-13 | Completed (local, W-08: 424dff6; strict signed dms {id, cv, mv}, malformed 401 on /mcp and /internal, contract:verify 40/40 against the live server) |
| P9-15 | Python per-binding services and source loading | 5 | Python | P9-14 | Completed (local, W-08: 424dff6; /internal/v1/sources/load, loaded-source registry per (id, cv, mv), per-request binding, SOURCE_NOT_LOADED) |
| P9-16 | Host grants, session binding and source errors | 3 | Host | P9-14 | Completed (local, W-08: 424dff6; grant and status checks, load before the run, immutable session provenance, re-push and one retry) |
| P9-17 | Workspace source selector and answer source label | 3 | Frontend | P9-16 | Completed (local, W-08: 51251cf; workspace source selector and the answer label External source: name) |
| P9-18 | PostgreSQL semantic query compiler | 5 | Python | P9-15 | Completed (local, W-08: 6dcf409, 424dff6; fixed-template parameterized PostgreSQL compiler, live external PostgreSQL test store) |
| P9-19 | MongoDB semantic query compiler | 5 | Python | P9-15 | Completed (local, W-08: 6dcf409, 072ee95; allowlisted MongoDB pipelines, live external MongoDB test store) |
| P9-20 | Supabase presets and transaction-pooler mode | 3 | Python | P9-18 | Completed (local, W-08: 09db040; Supabase direct, session, transaction and dedicated pooler presets; unit-verified only, no Supabase project supplied) |
| P9-21 | Legacy_Profile backends for the existing tools; per-source tool advertising | 5 | Python | P9-18, P9-19 | Completed (local, W-08: 424dff6, 54ce28f; Legacy_Profile backends for get_customer_metrics and search_activity_logs with unchanged 1.2.0 schemas, mapping and data checked at validation and every load, never internal fallback; per-source tool advertising; predict_churn never external) |
| P9-22 | MCP 1.3.0 `describe_data_source` and `analyze_metric` | 5 | Integration | P9-21 | Completed (local, W-08: 424dff6, 5b5bfaa; MCP 1.3.0 describe_data_source and analyze_metric, four 1.2.0 tools byte-identical) |
| P9-23 | Capability-aware prompt, data-quality notes, answer source metadata | 3 | Host | P9-22 | Completed (local, W-08: 51251cf; capability-aware prompt, unavailable reasons, meta.dataSource, local-rule semantic answers) |
| P9-24 | Multi-source isolation and lifecycle suite | 5 | Integration | P9-23 | Completed (local, W-08: 424dff6, 072ee95; isolation on one shared MCP session across a separate PostgreSQL and MongoDB test source and internal) |
| P9-25 | Threat-model tests and secret scans | 3 | Integration | P9-24 | Completed (local, W-08: 072ee95; threat-model tests, secret scans on every commit) |
| P9-26 | External Data Sources Extension records and report | 1 | Integration | P9-25 | Completed (local, W-08: records, guides and final report of the External Data Sources Extension) |

## 4. Progress summary

| Phase | Tasks | Points | Completed points | Progress |
|---|---:|---:|---:|---:|
| 1 Existing Host baseline | 11 | 43 | 43 | 100.0% |
| 2 Contract, branch, transport and auth | 9 | 27 | 27 | 100.0% |
| 3 Business data | 12 | 42 | 42 | 100.0% |
| 4 MCP tools and integration | 9 | 35 | 35 | 100.0% |
| 5 Churn ML | 10 | 36 | 36 | 100.0% |
| 6 Host APIs and eight screens | 18 | 68 | 68 | 100.0% |
| 7 Integration and evaluation | 9 | 29 | 29 | 100.0% |
| 8 Deployment and release | 10 | 26 | 0 | 0.0% |
| External Data Sources Extension (task ids P9) | 26 | 90 | 90 | 100.0% |
| **Complete project** | **114** | **396** | **370** | **93.4%** |

Status counts: 104 Completed, 0 In Progress, 0 Blocked, 10 Not Started.

---
## 5. Acceptance checks

### Phase 2

**P2-01 Planning documents merged.** The five planning documents are in `develop` through PR #9 (merge commit `f911736`). The PR changed only those five files, and no application file.

**P2-02 Contract approval.** The Project Owner approves v1.1.0 and D3 to D10 (or records amendments) by filling the approval record in `CONTRACT_DECISIONS.md` D2. No name or signature is invented. The approval date is then recorded in `docs/DataMind_Agent_Handoff_Brief.md` section 3 and in the status line of `docs/contracts/README.md`, in a normal PR into `develop`. Their wording already names a single Project Owner. Under W-08 the record was made locally on `feat/phase3-data` on 2026-12-23; the pull request is deferred until after Phase 6.

**P2-03 Branch.** `feat/python-mcp-server` starts at `f9117363113962157d24f304da2f9e5b9593a617` (the `develop` commit that contains P2-01). The working tree was clean before the switch. The upstream is `origin/feat/python-mcp-server`. Nothing was committed to `main` or `develop`. Verified with `git ls-remote` and `git rev-parse --abbrev-ref @{upstream}`.

**P2-04 Package and settings.** The package has `server/app/{config,mcp,security,tools,resources,repositories,services,models,domain_context,api}/`, with `server/main.py` kept as a thin entry point. Settings fail fast on a missing or short `INTERNAL_SERVICE_SECRET` and on malformed database URLs (once P3-08 adds them). `GET /health` still returns 200 without a token. The Python version matches CI (3.11). **Verified:** on PR #12, the GitHub Actions job "Python Server CI" (run 51152618321, head `85351cf`) succeeded in Set up Python 3.11, Install dependencies, Flake8, Black check, Mypy and Pytest; the PR merged into `develop` as `a3121f4`.

**P2-05 Streamable HTTP.** FastMCP is mounted at exactly `/mcp`, with no `/sse`. Initialize, session-bearing POST, GET stream, DELETE termination and `ping` all work. The FastMCP and MCP SDK versions are checked against official documentation, pinned, and recorded in `PROGRESS_LOG.md`.

**P2-06 Service token and Python RBAC.** Each HTTP request is verified before MCP handling: HS256 only, signature, `iss`, `aud`, `sub`, role enum, integer `iat` and `exp`, `exp - iat` ≤ 60 seconds, 5-second leeway, string `jti`. A rejected token gets 401. `tools/call` enforces the role table in D1. Tokens and the secret are never logged.

**P2-07 Tests.** Tests cover every rejection case, the `datamind-host` connection identity, all three roles, two users on one session without identity leakage, cancellation and shutdown. pytest, flake8 and `black --check` pass.

**P2-08 Host smoke.** With `DEMO_FALLBACK_MODE=false`, the unmodified Host initializes and pings Python, and `/api/v1/health/ready` reports `mcp_server` up. Stopping Python turns readiness to 503. `contract:verify` passes the `auth.*` and `connect` checks; failures for tools that do not exist yet are expected and are recorded.

### Phase 3

**P3-01 Local environment.** One documented command set starts PostgreSQL 16 and MongoDB locally, without committed secrets. Either a `docker-compose.dev.yml` (joint review) or native installs are documented, depending on what is available (Docker is not installed on the owner's laptop, R18).

**P3-02 Data dictionary.** `docs/data/data-dictionary.md` and `docs/data/dataset.md` cover every D7 mapping, the status and `rule-v1` thresholds, the `usage_score` formula, D6 metadata keys, the generator parameters and the D8 label and leakage rules. The Project Owner has reviewed the field meanings.

**P3-03 Migrations.** The migrations apply from an empty database and are repeatable, with primary keys, foreign keys, `CHECK` constraints and indexes. A row with an invalid enum value is refused.

**P3-04 Roles.** `datamind_analytics_ro` can `SELECT` but not `INSERT`, `UPDATE`, `DELETE`, `CREATE` or `DROP`. Its statement timeout cancels a long query. `datamind_scoring` can write only `churn_predictions`.

**P3-05 Generator.** The same seed and as-of date give byte-identical output and checksum. The realised row counts and churn rate are printed by the script and copied into `docs/data/dataset.md` from that output.

**P3-06 MongoDB.** The validator refuses unknown event types, nested metadata and over-long values. The D9 indexes exist. Explain plans show index use for the customer-and-time query.

**P3-07 Metrics and consistency.** `customer_metrics` is materialised at the as-of date. The check reports zero orphan customer ids, transaction/`billing_update` pairs that agree, and `support_requests` equal to the MongoDB count. The reset command rebuilds both stores.

**P3-08 Connections.** Pools and clients open once and close on shutdown. Connection, query and server-selection timeouts come from settings. A database outage gives a controlled unhealthy state, without leaking the URL.

**P3-09 Customer repository.** All SQL is parameterised. Filters and sort keys come from allowlists. Limits and date windows follow v1.1.0. Summary aggregates cover the full match. Unknown filters and invalid enums are refused before SQL runs.

**P3-10 Activity repository.** Filters are built from validated fields only; operator payloads such as `{"$ne": null}` or `{"$where": ...}` are refused. The projection is fixed. `event_counts` comes from an aggregation over the full match.

**P3-11 and P3-12 Integration tests.** The tests run against the P3-01 databases and skip with a clear message when the databases are unavailable.

### Phase 4

**P4-01 Contract models.** The Pydantic models refuse extra keys and mirror every v1.1.0 name, enum, range, length and pattern. A test validates sample outputs against `docs/contracts/mcp-tool-contract.json`.

**P4-02 `get_customer_metrics`.** Every filter, the date window, the default limit of 20 and an empty result produce valid output. Rows follow `customer_id` order. The email is masked. VIEWER access works.

**P4-03 `search_activity_logs`.** ADMIN and DATA_ANALYST succeed. VIEWER gets `FORBIDDEN_ROLE`. `returned == len(events)`, `event_counts` covers the full match, and an unknown customer gives an empty result.

**P4-04 `retrieve_domain_context`.** It returns at most five strict matches per topic, from the curated files only.

**P4-05 Resources.** The three URIs return the D4 MIME types. Model metadata reports `not_trained` truthfully until P5-07.

**P4-06 Boundary validation, limits and errors.** Arguments are validated at the MCP boundary and limits are enforced. Errors use `{code, message}` with `isError: true`. Database failures produce `TOOL_FAILED` and a detailed internal log only. Email masking and contact-name shortening are not re-implemented here: the tools call the Phase 3 Customer_Service (P3-09), which already returns minimised DTOs. Weight unchanged (3).

**P4-07 Tests.** pytest covers every tool and resource, the RBAC matrix, semantic rules and failure mapping.

**P4-08 Full conformance.** `npm run contract:verify -- --url http://localhost:8000/mcp` exits 0, with all four tools advertised.

**P4-09 Live multi-tool run.** A live Host question uses `get_customer_metrics` and then `search_activity_logs`. `meta.demoFallbackMode` is false, session and audit rows exist, and the trace shows both tools.

### Phase 5

**P5-01 to P5-07.** Snapshot, label and leakage rules follow D8. The split is reproducible. Every metric, threshold and feature-importance value is produced by a script. The metadata JSON holds version, training date, library versions, dataset version and checksum, feature list, thresholds and metrics. The report says the data is synthetic.

**P5-08.** Serving features for a sample of customers equal the training-pipeline features at the same as-of date. A test changes post-T rows and confirms the features do not move.

**P5-09.** `predict_churn` accepts ids only. Unknown and already-churned ids go to `not_found`. Bands and threshold come from metadata. Batch scoring fills `churn_predictions` with the artifact's version. The tool is advertised only when the artifact loads.

**P5-10.** Tests cover artifact loading, the output schema, probability range, determinism and unknown ids.

### Phase 6

**P6-03.** The REST contract matches D10, and the Project Owner has reviewed it before implementation starts.

**P6-04.** Each `/internal/v1/*` endpoint requires a valid service token, applies the D10 field rules for the token role, reuses the MCP service layer (no duplicated SQL) and returns strict camelCase `data`.

**P6-05 to P6-07.** The Host endpoints match D10. They have authentication, RBAC, validation and the standard envelope. The trace migration stores only observable events. Users can read only their own sessions.

**P6-08.** `origin/feat/fe-foundation` is not merged and not edited. On a new branch from `develop`, the reusable files listed in `IMPLEMENTATION_PLAN.md` section 1.5 are copied; `npm ci`, format check, lint, typecheck, tests and build pass on that branch; CI job names are reconciled with the existing `react-client-ci` job.

**P6-09 to P6-17.** Each of the eight screens (Login, Overview Dashboard, AI Analytics Workspace, Customer Analytics, Churn Prediction, Execution Traces, Query History, Settings) follows its `design-preference/<screen>/screen.png` layout and the `DESIGN.md` tokens. Each shows only API data and has loading, empty, error, forbidden and demo states. No illustrative Stitch value (fixed tool counts, server names, full emails, provider names) is shown as real.

**P6-18.** Keyboard use, contrast and responsive layouts pass. Component and route tests pass.

### Phases 7 and 8

**P7-01 to P7-09.** PRD section 15 criteria 1 to 14 each have a test or a recorded run. Evaluation numbers come from saved harness output, with set size, LLM model, number of runs and the baseline comparison stated.

**P8-01 to P8-09.** An approved `main` release deploys. Migrations succeed. Health, login and query smoke tests pass. A failed deployment rolls back. One backup restore is demonstrated. No secret appears in images, logs or the repository.

### Added by the single-developer workflow

**P2-09 Design reference in `develop`.** `design-preference/` (26 files) is added to `develop` by a PR from a branch created from `origin/develop`, using `git checkout origin/main -- design-preference`. The content is byte-identical to `origin/main`, which stays untouched. A tree comparison (`git diff --stat origin/main:design-preference <branch>:design-preference`) shows no difference.

**P8-10 Final production release.** Done only after P8-07 and P7-09. All commits on `origin/main` that are not on `origin/develop` are listed and reviewed. A single pull request from `develop` into `main` is opened, its conflicts (the old planning documents) are resolved in favour of `develop`, the full test suite and the deployment smoke test pass, and the Project Owner approves the merge. No commit is made on `main` before this task.
