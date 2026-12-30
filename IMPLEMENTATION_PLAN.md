# DataMind MCP: Implementation Plan

Last updated: 2026-12-23
Status: **planning complete; documentation PR #9 is merged; Phase 2 implementation is next, on `feat/python-mcp-server`**
Verified baseline: `origin/develop` `a3121f4` (PRs #9 to #12 merged), `origin/main` `1922ef6` (not touched during development), `origin/feat/backend-completion` `6af8194`, `origin/feat/fe-foundation` `ef879e7`

Related documents: `CONTRACT_DECISIONS.md` (D1 to D10), `TASK_BREAKDOWN.md` (tasks, weights, status), `ARCHITECTURE.md`, `PROGRESS_LOG.md`, `prd.md` (requirements, primary source), `design-preference/` (UI reference, read only).

---

## 1. Verified repository state

### 1.1 Branches

| Ref | Commit | State |
|---|---|---|
| `origin/develop` | `a3121f4` | **Primary development and integration branch.** Contains all backend-completion work, `prd.md`, the five planning documents (PR #9), the single-developer workflow update (PR #10), the wording cleanup (PR #11) and the Python package layout with validated settings (PR #12, P2-04). Does **not** yet contain `design-preference/` (task P2-09). |
| `origin/main` | `1922ef6` | **Production branch; frozen until the project is complete.** Older Host state plus two commits that are not in `develop`: `abfb518` (design-preference) and `1922ef6` (first planning documents). Behind `develop`. Reviewed only in the final release task (P8-10). |
| `origin/feat/backend-completion` | `6af8194` | Ancestor of `develop`. Nothing left to merge. |
| `origin/feat/fe-foundation` | `ef879e7` | **13 commits not in `develop`**: Vite + React 19 scaffold, tokens, app shell, ESLint, Playwright skeleton, `client-ci` job, `docs/frontend/*`. Written by the former Host/frontend developer, who no longer contributes; base `8aa3c8e`. Assessment in section 1.5. |
| Other remote branches | n/a | `chore/infra-ci-and-env-hardening`, `database-and-auth`, `feat/core-config-and-error-engine`, `feat/database-and-auth`, `feat/mcp-agent-orchestrator`, `feat/node-core-architecture`, `feature/project-foundation`, `project-setup`: no commits beyond `develop`. They are kept; none is deleted or merged. Owner-brief risk R17: never push the stale local `feature/project-foundation`. |

### 1.2 Already implemented (counted once, Phase 1)

The Node.js Host on `develop`:
- Express API with validated configuration, the standard envelope and health probes.
- Argon2id login, JWT access tokens, refresh-token rotation with reuse detection, logout and `/auth/me`.
- Three-role RBAC with two gates plus a per-call check.
- Rate limits, injection guard and PII masking.
- LLM adapters (five providers plus `local-rule`) and the agent loop with deadline, tool-data envelope and number verification.
- POST SSE and JSON responses.
- Masked query sessions and an audit log with statuses.
- The real `StreamableHttpMcpClient` with a per-request service token.
- The fake MCP server and the contract verifier.
- `/analytics/capabilities` and own-session `/analytics/sessions`.
- Host and database CI jobs.

The completion brief records 28 suites with 554 passed, 1 skipped, and 4 database tests. These were not rerun for this plan. The Python side has its package layout, validated settings and a public `/health` route (P2-04, verified by CI on Python 3.11); it has no MCP transport, tool, resource or database access yet.

### 1.3 Not implemented

The Python MCP server, business databases, data, the ML pipeline, Python internal REST endpoints, the deterministic Host data APIs, trace persistence, the frontend screens (the foundation branch is unmerged), evaluation, the full local stack and the AWS deployment.

### 1.4 Complete product scope

This is one continuous project. The roadmap ends only when DataMind MCP has all of the following:
- All eight Stitch screens.
- The preserved Node Host.
- A real FastAPI + FastMCP server with the four tools and three resources (D1, D4).
- PostgreSQL and MongoDB business stores (D9).
- Hosted-LLM dynamic tool selection.
- Customer and churn analytics.
- A measured ML pipeline (D8).
- Traces and history (D10).
- Security and complete testing.
- Docker-based local and production builds.
- AWS production deployment.

Phase numbers express dependency order, not deferred scope.

### 1.5 Assessment of `origin/feat/fe-foundation` (not merged, not edited)

Checked with read-only Git commands. The branch has 13 commits, is 5 commits behind `develop`, and a trial merge (`git merge-tree --write-tree`) against `origin/develop` reports no conflicts. Its tests, lint and build were **not run** here; the results in its own documents are the author's claims.

| Part | Reusable? | Notes |
|---|---|---|
| Vite + React 19 + strict TypeScript scaffold, `tsconfig*`, `vite.config.ts`, `vitest.config.ts` | Yes, after re-verification | Exact-pinned dependencies (14-day rule) |
| Zod-validated public env config, error boundaries, route shell, lazy routes | Yes | Matches the planned `fetch`-based client |
| `client/config/security-headers.ts` and tests (strict CSP, Trusted Types) | Yes | Production proxy must send the same headers (P8-02). The Stitch HTML loads Google Fonts and the Tailwind CDN, which this CSP forbids, so fonts must be self-hosted and Tailwind built locally |
| ESLint (strict, jsx-a11y, security rules), Prettier | Yes | Review rule set before adopting |
| Playwright + axe-core skeleton | Yes | Re-run before relying on it |
| `docs/frontend/DECISIONS.md` (same-origin `/api` proxy, token in memory, refresh cookie, Zod on every response, SSE over `fetch`) | Yes | Consistent with `docs/api/` |
| `client-ci` workflow job | Partly | It replaces `react-client-ci`; reconcile with the current `develop` CI file |
| Design tokens (`tokens.css`) | **No** | Light and dark slate palette with system fonts. Stitch `DESIGN.md` is dark-first (charcoal `#0B0D12`, navy `#111520`, card `#161B26`, blue/violet accents) with Inter and JetBrains Mono |
| Screens | **No** | Only Ask and History placeholders exist. Six of the eight Stitch screens have no code |
| TanStack Query | Optional | Not in the PRD stack list; keep only if the Project Owner approves |

**Decision (proposed, Project Owner to confirm):** do not merge the branch and never edit it. In task P6-08, create a new feature branch from the latest `develop`, copy the reusable files from `origin/feat/fe-foundation`, re-run `npm ci`, format check, lint, typecheck, tests and build, and then replace the tokens and fonts with the Stitch design in P6-09. The original branch stays untouched on the remote.

## 2. Ownership and roles

The project has one developer. Roles are not tied to personal names, and no names or signatures are recorded.

| Role | Holder | Responsibility |
|---|---|---|
| Project Owner | The sole developer | Directs the work, makes and approves all technical decisions, reviews and merges every pull request |
| Coding Agent | Kiro | Implements, tests, debugs, documents and integrates under the Project Owner's direction; proposes decisions and never self-approves |
| Supervisor | External | Approves only where the academic programme requires it (for example synthetic data, D8) |

The Host is an established component and is reused as is. A change to it needs a specific integration reason, is explained first, and goes through a normal feature branch. These are not rewritten: authentication, JWT and refresh rotation, RBAC, rate limits, injection protection, LLM adapters, agent orchestration, SSE, the MCP client, sessions, audit and the existing tests.

Work is organised by area, not by person. The areas keep the earlier file boundaries so changes stay reviewable:

| Area | Files |
|---|---|
| Host | `host/**`, Host Prisma migrations, `docs/api/**` |
| Frontend | `client/**`, `docs/frontend/**` |
| Python, Data, ML | `server/**`, `ml/**`, `docs/data/**`, `docs/ml/**` |
| Integration and Infrastructure | `docs/contracts/**`, root Compose, `infra/**`, root `.env.example`, `README.md`, `.github/workflows/**`, the five planning documents |
## 3. Contract decisions (summary)

The full decisions are in `CONTRACT_DECISIONS.md`. In short:

| ID | Decision |
|---|---|
| D1 | Implement contract v1.1.0 exactly: Streamable HTTP `/mcp`, per-request HS256 token, strict schemas, safe errors, Python RBAC |
| D2 | Single Project Owner; the freeze is dated when the Project Owner records approval; no names or signatures are invented |
| D3 | `predict_churn` takes ids only; unknown and already-churned ids go to `not_found`; not advertised before a trained model |
| D4 | Three resources; business rules through `retrieve_domain_context` |
| D5 | `user_id` on the wire = business customer id = `customer_id` in MongoDB |
| D6 | Store the nine contract event types; PRD names map to them with `metadata` |
| D7 | PRD tables plus the columns the contract needs; derived fields computed at a fixed as-of date; labelled `rule-v1` risk until a model is promoted |
| D8 | Deterministic synthetic data; 90-day label at T = as-of − 90 days; leakage controls |
| D9 | Separate Host database, business PostgreSQL (`datamind_business`) and MongoDB (`datamind_activity`), each with its own credentials |
| D10 | Deterministic Host REST endpoints backed by Python `/internal/v1/*`; session-detail and persisted-trace contracts |

Future wire changes FC-01 to FC-05 are proposals only.

## 4. MCP integration baseline (from the existing Host)

| Item | Requirement |
|---|---|
| Endpoint | `FAST_MCP_SERVER_URL`, default `http://localhost:8000/mcp`, Streamable HTTP |
| Token header | `Authorization: Bearer <JWT>`, minted fresh for every HTTP request |
| Claims | `sub`, `role` (`ADMIN`, `DATA_ANALYST`, `VIEWER`), `iat`, `exp = iat + 60`, `iss = datamind-host`, `aud = datamind-mcp`, `jti` |
| Connection identity | `sub = datamind-host`, `role = VIEWER` for initialize, ping, GET stream, DELETE |
| Correlation | `X-Correlation-ID` on request-scoped calls |
| Readiness | MCP `ping` within about 2 s; Python `GET /health` is separate |
| Timeout and retry | `MCP_TIMEOUT_MS` 5 s, capped by the agent deadline; one retry for network errors, 404 (lost session), 408/425/429/5xx; never for 401/403 or tool errors |
| Errors | `isError: true` with `{code, message}`; malformed output gives `INVALID_TOOL_RESULT` and is discarded |

## 5. Roadmap: eight sequential phases

A dependent phase starts only after its prerequisites pass their acceptance checks. Independent tasks may run in parallel (section 6). Task-level checks are in `TASK_BREAKDOWN.md` section 5.

### Phase 1: Existing Host baseline (P1-01 to P1-11)

- **Objective:** keep the integrated Host as the stable integration boundary.
- **Prerequisites:** none.
- **Steps:** reuse the Host as is; refer to `docs/api/` and `docs/contracts/`; rerun Host typecheck, tests, build and `test:db` before each integration release.
- **Files:** existing `host/**`, `docs/api/**`, `docs/contracts/**`, `.github/workflows/ci.yml`.
- **Deliverable:** a protected baseline.
- **Acceptance:** backend-completion is in `develop` (verified); no later task rebuilds Host features.
- **Verification:** `npm ci`, `npm run typecheck`, `npm test`, `npm run build`, `npm run test:db` in `host/` (recorded; rerun at integration).
- **Dependencies:** all later Host-facing work.

### Phase 2: Contract agreement, branch setup, Python transport and service auth (P2-01 to P2-09)

- **Objective:** a secure Python MCP peer that the unmodified Host can initialize and ping.
- **Prerequisites:** the documentation PR is merged into `develop` (P2-01, done), the working tree is clean, and the Project Owner has approved D1 (P2-02, approved and frozen on 2026-12-23) before conformance is claimed.
- **Steps:**
  1. Documentation PR #9 is merged (done).
  2. The Project Owner records approval and the freeze date.
  3. Create `feat/python-mcp-server` from the updated `origin/develop` (done, at `f911736`).
  4. Create `server/app/` and validated settings.
  5. Mount FastMCP at `/mcp`.
  6. Verify the token on every request and re-check RBAC.
  7. Test shared-session identity.
  8. Run the Host readiness smoke check.
- **Files:** `server/app/main.py`, `server/app/config/**`, `server/app/mcp/**`, `server/app/security/service_token.py`, `server/main.py`, `server/.env.example`, `server/requirements*.txt`, `server/tests/**`.
- **Deliverable:** authenticated Streamable HTTP transport, with no business tools yet.
- **Acceptance:** P2-04 to P2-08 checks pass. The Host reports `mcp_server` up in live mode with no Host change.
- **Verification:** pytest, flake8, `black --check`; the token rejection matrix; Host `/health/ready` with Python running and stopped; `contract:verify` `auth.*` and `connect` checks.
- **Dependencies:** Phases 3 to 6 rely on this transport.
- **Prerequisite risk:** local Python is 3.15, 3.14 and 3.12, while CI uses 3.11. Install 3.11, or record and test a deliberate version change.

### Phase 3: Business data and repositories (P3-01 to P3-12)

- **Objective:** reproducible, consistent business data with least-privilege read access.
- **Prerequisites:** Phase 2 settings; D5 to D9 approved (2026-12-23); a local PostgreSQL 16 and MongoDB (P3-01, native set-up in `docs/data/local-setup.md`; no Docker or WSL).
- **Steps:**
  1. Set up the local databases.
  2. Write the data dictionary and generator specification.
  3. Write PostgreSQL migrations, constraints and indexes.
  4. Create the four PostgreSQL roles.
  5. Write the seeded generator and loaders for both stores.
  6. Add the MongoDB validator, indexes and users.
  7. Materialise `customer_metrics`.
  8. Add the reset command and consistency check.
  9. Add connection lifecycle and health.
  10. Write the customer and activity repositories.
  11. Write the integration tests.
- **Files:** `docker-compose.dev.yml` or `docs/data/local-setup.md`, `server/migrations/postgresql/**`, `server/migrations/mongodb/**`, `server/scripts/**`, `server/app/repositories/**`, `docs/data/**`.
- **Deliverable:** seeded `datamind_business` and `datamind_activity` with shared customer ids.
- **Acceptance:** reproducible checksum; read-only role cannot write; zero orphans; validators and allowlists refuse bad input.
- **Verification:** migration tests, role-denial tests, checksum comparison, explain plans, integration tests.
- **Dependencies:** Phases 4 and 5.

### Phase 4: MCP tools, resources and live Host integration (P4-01 to P4-09)

- **Objective:** the v1.1.0 tools and resources on real data; a live multi-tool Host run.
- **Prerequisites:** Phases 2 and 3; D1, D4, D5 and D6 approved (2026-12-23).
- **Steps:**
  1. Write the strict Pydantic models.
  2. Implement `get_customer_metrics`.
  3. Implement `search_activity_logs`.
  4. Implement `retrieve_domain_context` with the curated rules.
  5. Implement the three resources.
  6. Add MCP-boundary validation, limits and safe error mapping (P4-06). Masking and contact-name shortening come from the Phase 3 service layer (P3-09), so P4-06 does not re-implement them.
  7. Write the tests.
  8. Run the live Host multi-tool question.
  9. After Phase 5, run the full `contract:verify`.
- **Files:** `server/app/models/contract.py`, `server/app/tools/**`, `server/app/resources/**`, `server/app/domain_context/**`, `server/app/services/**`, `server/tests/**`.
- **Deliverable:** a live answer from PostgreSQL and MongoDB with `meta.demoFallbackMode=false`.
- **Acceptance:** P4-01 to P4-09 checks pass. Before Phase 5, `predict_churn.advertised` is the only expected verifier failure.
- **Verification:** pytest; Host `contract:verify`; live SSE run; inspection of the session and audit rows.
- **Dependencies:** P4-08 also waits for P5-09.
- **Status (2026-12-24, local, W-08):** P4-01 to P4-07 and P4-09 are Completed on `feat/phase4-mcp-tools`. P4-08 was Blocked by P5-09. `contract:verify` gave 19 passed and 1 failed; the only failure was `predict_churn.advertised`. The live Host run used `get_customer_metrics` then `search_activity_logs` with `demoFallbackMode=false`. Evidence is in `PROGRESS_LOG.md`.
- **Status update (2026-12-25, local, W-08):** P4-08 Completed in the Phase 5 cycle on `feat/phase5-ml` (OD-P5-12): the unchanged verifier gives 26 passed, 0 failed, exit 0, with the model active. Phase 4: 35/35.

### Phase 5: Churn ML pipeline and prediction integration (P5-01 to P5-10)

- **Objective:** a trained, evaluated, versioned model served through `predict_churn` and batch scoring.
- **Prerequisites:** P3-07 materialised data; D3 and D8 approved (2026-12-23).
- **Steps:**
  1. Snapshot, label, EDA and leakage report.
  2. Shared feature builder.
  3. Baseline, Logistic Regression, Random Forest (XGBoost deferred by OD-P5-4).
  4. Imbalance handling and threshold choice on validation data.
  5. Single test evaluation.
  6. Feature importance.
  7. Artifact and metadata JSON.
  8. Serving features.
  9. `predict_churn` and batch scoring into `churn_predictions`.
  10. Tests.
- **Files:** `ml/**`, `server/app/ml/**`, `server/app/services/prediction.py`, `server/app/tools/predict_churn.py`, `docs/ml/**`.
- **Deliverable:** model metadata and evaluation report produced by scripts; a contract-valid prediction tool.
- **Acceptance:** no hand-written metric; the leakage test passes; full `contract:verify` exits 0 (P4-08).
- **Verification:** rerunnable training command with fixed seed and as-of date; artifact-load test; Host verifier.
- **Dependencies:** churn screen, churn APIs and evaluation.
- **Status (2026-12-25, local, W-08):** P5-01 to P5-10 Completed on `feat/phase5-ml` (36/36), under OD-P5-1 to OD-P5-16. As built: training entry points in `server/ml/` (the OD-P5-2 location of `ml/`), runtime code in `server/app/ml/`; XGBoost deferred (OD-P5-4). Model `churn-rf-ds-6f4f387c9517-v1` (Random Forest, selected by mean CV PR-AUC 0.415); holdout PR-AUC 0.379 (95% interval 0.227 to 0.577), ROC-AUC 0.906, on synthetic data. Batch scoring: test store 165 rows, development smoke batch 50 rows. Runbook: `docs/ml/README.md`. Evidence is in `PROGRESS_LOG.md`.

### Phase 6: Remaining Host APIs and all eight Stitch screens (P6-01 to P6-18)

- **Objective:** a complete UI on real data, without changing the established Host internals.
- **Prerequisites:** D10 approved (2026-12-23); Phase 4 live run; Phase 5 for churn views; `feat/fe-foundation` assessed and selectively reused (section 1.5); `design-preference/` copied unchanged into `develop` (P2-09).
- **Steps:**
  1. Hosted-LLM tuning with the real Python server.
  2. Conformance in CI.
  3. REST contract documents.
  4. Python `/internal/v1/*` endpoints.
  5. Host data, session-detail, trace, status and admin endpoints.
  6. Reuse the reviewable parts of the frontend foundation through a new feature branch (section 1.5).
  7. Align its tokens with the Stitch `DESIGN.md` (dark-first, Inter and JetBrains Mono). The Project Owner decides; the existing branch has light and dark themes with system fonts, and the Stitch screens need self-hosted fonts.
  8. Auth and API client, SSE client and components.
  9. The eight screens.
  10. Responsive and accessibility pass, then tests.
- **Files:** `server/app/api/internal/**`; agreed additions under `host/src/**`, `host/prisma/migrations/**`, Host tests, `docs/api/**`; `client/**`. Never `design-preference/**`.
- **Deliverable:** Login, Overview Dashboard, AI Analytics Workspace, Customer Analytics, Churn Prediction, Execution Traces, Query History and Settings, all backed by authenticated APIs.
- **Acceptance:** P6-03 to P6-18 checks; no hard-coded analytics; demo data labelled.
- **Verification:** Host and client CI, component tests, visual comparison with the Stitch PNGs, role-based manual walkthroughs.
- **Dependencies:** Phase 7.
- **Status (2026-12-29):** 18 of 18 tasks Completed (68/68 points, 100%). Merged into `develop` through PRs #17 (stages 1 to 5 and the conformance job), #18 (product audit, data-source part A, BYOK providers) and #20 (closeout). P6-01 Completed: bounded live runs on the admin-managed providers the Project Owner configured (Groq `openai/gpt-oss-120b`; Anthropic `claude-sonnet-5-5` through the FableAI gateway), with the gateway SSRF policy and provider-side tool-argument repair (`docs/architecture/AI_PROVIDER_MANAGEMENT.md` sections 10 to 12). P6-02 Completed: the `python-conformance-ci` job passed on GitHub Actions with Python 3.11.18, PostgreSQL 16 and MongoDB 8.0 (first pass on PR #17, re-confirmed on every later PR and `develop` push). All eight screens run on the real Host for ADMIN, DATA_ANALYST and VIEWER and in labelled demo mode; axe WCAG 2.2 AA 0 violations at 375, 768, 1024 and 1280 px. Final record: `docs/phase6/PHASE6_FINAL_REPORT.md` (addenda, sections 10 and 11).

### Phase 7: Full-system integration, security and evaluation (P7-01 to P7-09)

- **Objective:** prove the complete local product works, fails safely and yields measured results.
- **Prerequisites:** Phases 4 to 6.
- **Steps:**
  1. Full local stack.
  2. Authorization matrix.
  3. Injection and privacy tests.
  4. Outage and timeout tests.
  5. Tool-selection evaluation with the baseline router and repeated runs.
  6. ML and tool evaluation report.
  7. Browser end-to-end tests.
  8. Performance check.
  9. Final documentation.
- **Files:** root Compose, `infra/**`, `evaluation/**`, `docs/evaluation/**`, cross-service tests.
- **Deliverable:** a reproducible local product and an evidence-backed evaluation.
- **Acceptance:** every PRD section 15 criterion from 1 to 14 has test or run evidence; numbers come from saved outputs.
- **Verification:** clean-checkout smoke run, CI, saved harness CSV and JSON.
- **Status (2026-12-29):** Completed (29/29). P7-01: `scripts/smoke/full-stack.ps1`, 18 of 18 steps. P7-02: 229 of 229 live auth and RBAC checks. P7-03: 104 of 104 live injection and privacy checks plus a 104-case jest matrix. P7-04: 25 deterministic Host fault cases. P7-05 and P7-06: 56-question tool-selection set, hosted model 88.7 percent over 168 executions against a 55.4 percent baseline, ML artifact verified. P7-07: 10 of 10 live browser scenarios. P7-08: read-only plan review with one recommended MongoDB index. P7-09: final report, PRD section 15 matrix (criteria 1 to 14) and user guide. Evaluation code is in `host/tools/evaluation/` and `server/evaluation/` (not a root `evaluation/` folder, which has no dependency resolution); reports are in `docs/evaluation/` and `docs/phase7/`.
- **Dependencies:** Phase 8.

### Phase 8: Containers, AWS deployment and production operation (P8-01 to P8-10)

- **Objective:** a secure, monitored, repeatable AWS deployment.
- **Prerequisites:** Phase 7 accepted.
- **Steps:**
  1. Production Dockerfiles.
  2. Compose and Nginx (SSE without buffering, read timeout above the agent budget).
  3. CI image build and audit.
  4. EC2 provisioning.
  5. Database hosting, migrations and backups.
  6. Secrets.
  7. Continuous deployment with smoke test and rollback.
  8. Logs and alarms.
  9. TLS.
  10. Final production release: review every commit that exists on `main` and not on `develop`, then open one PR from `develop` into `main` (P8-10). `main` is untouched until this step.
- **Files:** service Dockerfiles, `infra/docker-compose.prod.yml`, `infra/nginx/**`, `.github/workflows/**`, deployment runbook.
- **Deliverable:** a monitored production URL.
- **Acceptance:** P8 checks; a backup restore is demonstrated; no secrets in images or logs; `main` receives only the reviewed final release PR.
- **Verification:** deployment workflow run, smoke output, restart and restore tests.
- **Dependencies:** final gate.

## 6. Dependencies and parallel work

```mermaid
flowchart TD
    P1[Phase 1 Host baseline] --> P2A[P2-01 docs PR merged]
    P2A --> P2C[P2-03 feat/python-mcp-server]
    P2B[P2-02 Project Owner approval, 2026-12-23] --> P2T[P2-05..P2-08 transport and auth]
    P2C --> P2T
    P2T --> P3[Phase 3 data]
    P3 --> P4[Phase 4 tools and live run]
    P3 --> P5[Phase 5 ML]
    P5 --> P4V[P4-08 full verifier]
    P4 --> P6[Phase 6 APIs and screens]
    P5 --> P6
    P6 --> P7[Phase 7 integration and evaluation]
    P7 --> P8[Phase 8 AWS]
```

Phase 3 task dependencies (from `TASK_BREAKDOWN.md`; the corrections of 2026-12-23 add P3-04 before P3-05 and P3-07 before P3-11):

```mermaid
flowchart LR
    P202[P2-02] --> P302[P3-02]
    P301[P3-01] --> P303[P3-03]
    P302 --> P303 --> P304[P3-04]
    P302 --> P305[P3-05]
    P303 --> P305
    P304 --> P305
    P301 --> P306[P3-06]
    P305 --> P306 --> P307[P3-07]
    P305 --> P307
    P301 --> P308[P3-08]
    P303 --> P309[P3-09]
    P304 --> P309
    P308 --> P309
    P306 --> P310[P3-10]
    P308 --> P310
    P309 --> P311[P3-11]
    P307 --> P311
    P307 --> P312[P3-12]
    P310 --> P312
```

Parallel opportunities without shared-file conflicts:
- Work normally runs on one feature branch at a time. Independent tasks are split into a second branch only for a genuine technical reason, for example a Host migration that blocks nothing in Python.
- In Phase 3, PostgreSQL and MongoDB work proceed in parallel after P3-05 produces the shared generator output.
- In Phase 4, `get_customer_metrics` and `search_activity_logs` are independent.
- Phase 5 EDA can start once P3-07 passes, while Phase 4 integration continues.
- In Phase 6, P6-04 (Python) and P6-05 (Host) proceed in parallel after P6-03 fixes the REST contract.
- Shared files (contracts, Compose, CI, root docs) change on one branch at a time, so two open PRs never edit the same file.

## 7. Git and pull-request workflow

### 7.1 Branch roles

| Branch | Role | Rules |
|---|---|---|
| `develop` | Primary development and integration branch | All application code, documentation and finished features end up here, only through merged pull requests |
| `main` | Production branch | **Not touched during development.** No commits, no branches created from it, no testing, no unfinished work, no development merges |
| `feat/*`, `docs/*` | Short-lived work branches | Created from the latest `origin/develop` |

### 7.2 Procedure for every feature

1. `git fetch origin --prune`. Confirm the working tree is clean (`git status --short` prints nothing).
2. Create the feature branch from `origin/develop`. Never from `main`, a stale local branch or an old feature branch.
3. Implement the complete feature in small, descriptive commits.
4. Run the relevant tests and checks, and record real results.
5. Commit and push the branch (never force-push).
6. Open a pull request into `develop`.
7. Merge it only after verification passes.
8. Fetch again before starting the next feature.

One feature branch is active at a time unless there is a genuine technical reason to split work. Nothing is merged automatically; the Project Owner approves each merge. No secrets or `.env` files are committed. Old branches are never deleted or reset by the Coding Agent.

### 7.3 Current state

- PRs #9 to #12 are merged (documentation and decisions, single-developer workflow, wording cleanup, and P2-04). `origin/develop` is `a3121f460dd079a995fcdc62481e5c0dedadabe7`.
- `feat/python-mcp-server` was created from that exact commit (`--no-track`, then pushed with upstream tracking). It is the active feature branch for Phase 2.
- The branch is kept current with `develop` by fast-forward only. P2-04 is complete; P2-05 is next.

### 7.4 Phase-by-phase cycles (W-07, replaces W-06)

By the Project Owner's direction (2026-12-22), each phase is a separate development cycle. The earlier rule W-06 (one continuous cycle for Phases 2 to 6) no longer applies.

- Phase 2 is built on `feat/python-mcp-server`. Each completed task gets its own small local commit, with a clean working tree at every checkpoint.
- No pull request per task. At the end of the phase there is one consolidated pull request into `develop`.
- The Coding Agent never approves or merges its own pull request; the Project Owner reviews and merges it. Nothing is committed to `develop` or `main`, and nothing is force-pushed.
- Quality controls stay the same: every task runs its unit and integration tests, formatting, linting and type checks, and records the real results in `PROGRESS_LOG.md`.
- A task counts as `Completed` when its acceptance checks pass locally and it is committed. Python 3.11 runs only in CI, so the Phase 2 pull request's CI run re-confirms it.
- The next phase starts only after the Project Owner reviews the previous phase and explicitly authorizes it.

### 7.5 GitHub postponed until Phase 6 is complete (W-08)

**Ended 2026-12-29.** The Project Owner authorised publishing. Each workstream was merged into `develop` through its own pull request with green CI: #14 Phase 3, #15 Phase 4, #16 Phase 5, #17 Phase 6 stages 1 to 5, #18 Phase 6 BYOK providers, #19 External Data Sources Extension, #20 Phase 6 closeout. `main` was not modified. The text below is kept as the record of the rule while it applied.

By the Project Owner's direction (2026-12-23), GitHub integration is postponed until Phase 6 (frontend) is complete. W-08 changes only when GitHub integration happens; the W-07 phase gates stay.

- No `git fetch`, `pull` or `push`, no pull requests, no merges and no other GitHub operation until Phase 6 is complete.
- Each phase gets a local branch created from the previous phase's head. Lineage: `feat/python-mcp-server` (`d981059`, Phase 2 head; an ancestor of the reported merge commit `595d642` of PR #13) -> `feat/phase3-data` (Phase 3) -> one local branch per later phase.
- Each completed task gets a meaningful local commit. `main` and `develop` are never modified locally.
- Each phase ends with a report to the Project Owner; the next phase starts only when the Project Owner authorizes it.
- A task counts as `Completed` when its acceptance checks pass locally and it is committed. CI (Python 3.11) runs only when the branches reach GitHub after Phase 6; any failure there reopens the affected tasks.
- The local `origin/*` refs are stale and are not refreshed. Branch state recorded in `PROGRESS_LOG.md` section 2 dates from 2026-12-22.

### 7.6 Pull-request sequence

1. The consolidated Phase 2 pull request from `feat/python-mcp-server` (includes P2-09, the unchanged copy of `design-preference/` read from `origin/main`).
2. Under W-08, the Phase 3 to 6 branches are pushed and reviewed only after Phase 6 is complete. The Project Owner then chooses one pull request per phase or one for the lineage.
3. Deployment branches from Phase 8.
4. **Final production release (P8-10):** only after the whole product is complete and tested, review every commit that is on `main` and not on `develop` (currently `abfb518` and `1922ef6`), then open one PR from `develop` into `main`. The old planning documents on `main` will conflict with the `develop` versions; the `develop` versions win. Nothing is merged into `main` before then.
## 8. Progress calculation

- Progress = completed points ÷ total points × 100, over the complete project only.
- S = 1, M = 3, L = 5. Partial, unmerged or unreviewed work counts as 0.
- The existing Host is counted once (P1-01 to P1-11). Documentation counts only as P2-01, now merged.
- **Current: 370 of 396 points = 93.4%** (114 tasks: 104 Completed, 0 In Progress, 0 Blocked, 10 Not Started).
- Changes in this update (logged in `PROGRESS_LOG.md`):
  - P2-01 Completed: PR #9 is merged (+3).
  - P2-03 Completed: `feat/python-mcp-server` exists on `origin` at `f911736` (+1).
  - P2-04 Completed: PR #12 merged as `a3121f4`; Python 3.11 CI passed (+3). Total weight unchanged at 306.
  - Added P2-09: copy `design-preference/` into `develop` (+1 total). Needed because `main` is frozen.
  - Added P8-10: final production PR from `develop` into `main` (+1 total). Required by the new branching strategy.
  - P2-02 reworded for a single approver and P6-08 reworded to selective reuse of the frontend foundation. Their weights are unchanged.
## 9. Risks and open items

| Risk | Effect | Handling |
|---|---|---|
| Contract freeze (R2) | Resolved 2026-12-23: contract v1.1.0 approved and frozen on 2026-12-23 | P2-02 Completed: approval and freeze date recorded in `CONTRACT_DECISIONS.md` D2. Later changes need the Project Owner's approval and a version bump (D2) |
| `main` and `develop` both contain the four planning documents (different versions) | Conflicts in the final PR | P8-10: review main-only commits, keep the `develop` versions |
| `design-preference/` exists only on `main` | Frontend work on `develop` cannot see the Stitch reference | P2-09 copies it unchanged into `develop` through a PR |
| `feat/fe-foundation` unmerged; tokens differ from Stitch; fonts and Tailwind CDN in the Stitch HTML conflict with its strict CSP | Rework | Section 1.5: selective reuse in P6-08; self-hosted fonts and local Tailwind in P6-09 |
| Python 3.11 is not installed locally (3.12, 3.14 and 3.15 are) while CI uses 3.11 | Dependency and CI mismatch | Install 3.11, or change the CI version in a separate, reviewed PR |
| Docker, `psql` and `mongod` are not on PATH (R18) | Phase 3 cannot start | Resolved in P3-01 (2026-12-23): native PostgreSQL 16.16 and MongoDB 8.0.40 from portable archives, started by `scripts/dev-db/*.ps1`; see `docs/data/local-setup.md` |
| FastMCP pin (R12) | Transport API mismatch or missed security fixes | Resolved in P2-05 (`fastmcp 4.2.7`, `mcp 2.3.0`). Reviewed 2026-12-23: newer releases are under 14 days old and their fixes do not touch features in use. Re-review at the start of Phase 4 |
| Old dev-tool pins with advisories (`black 25.1.0`, `pytest 8.3.5`) | Local-only risk; not shipped at runtime | Project Owner to decide on upgrading to fixed versions (black >= 26.10.1, pytest >= 9.0.3) once they pass the 14-day policy; add a lock file for transitive pins |
| Synthetic-data limits (R1) | Metrics do not reflect real performance | D8 controls; always stated in reports |
| Figure check is context-blind (R21) | `[unverified]` markers must stay visible | The UI keeps the marker; never claimed as proof |
| Prisma advisory (R22), per-process limits (R23), refresh shares the login rate bucket (frontend O1) | Host hardening items | Tracked; change the Host only through a justified feature branch |
| IDE Git actions: background fetch (`git.autofetch: true` in the user settings) and a branch publish of `feat/phase3-data` at `d981059` | Remote refs and the remote branch change without an agent command, which conflicts with W-08 | Project Owner may set `git.autofetch` to `false`; the Coding Agent runs no fetch and never bases work on refreshed remote refs without checking |
| A single developer has no second reviewer | Fewer independent checks | Every PR runs CI; the Coding Agent reports real verification output; the Project Owner reviews before each merge |
