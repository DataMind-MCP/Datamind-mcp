# DataMind MCP: Implementation Plan

Last updated: 2026-12-22
Status: **planning complete; implementation waits for the documentation PR merge and the contract approvals**
Verified baseline: `origin/develop` `3fc73f3`, `origin/main` `1922ef6`, `origin/feat/backend-completion` `6af8194`, `origin/feat/fe-foundation` `ef879e7`

Related documents: `CONTRACT_DECISIONS.md` (D1 to D10), `TASK_BREAKDOWN.md` (tasks, weights, status), `ARCHITECTURE.md`, `PROGRESS_LOG.md`, `prd.md` (requirements, primary source), `design-preference/` (UI reference, read only).

---

## 1. Verified repository state

### 1.1 Branches

| Ref | Commit | State |
|---|---|---|
| `origin/develop` | `3fc73f3` | Integration branch. Contains all backend-completion work and `prd.md`. Does **not** contain `design-preference/` or the planning documents. |
| `origin/main` | `1922ef6` | Older Host state plus two commits that are not in `develop`: `abfb518` (design-preference) and `1922ef6` (first planning documents). Behind `develop` by 15 commits. |
| `origin/feat/backend-completion` | `6af8194` | Ancestor of `develop`. Nothing left to merge. |
| `origin/feat/fe-foundation` | `ef879e7` | **13 commits not in `develop`**: Vite + React 19 scaffold, tokens, app shell, ESLint, Playwright skeleton, `client-ci` job, `docs/frontend/*`. Owned by Member H; base `8aa3c8e`. |
| Other remote branches | n/a | `chore/infra-ci-and-env-hardening`, `database-and-auth`, `feat/core-config-and-error-engine`, `feat/database-and-auth`, `feat/mcp-agent-orchestrator`, `feat/node-core-architecture`, `feature/project-foundation`, `project-setup`: no commits beyond `develop`. Owner-brief risk R17: never push the stale local `feature/project-foundation`. |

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

The completion brief records 28 suites with 554 passed, 1 skipped, and 4 database tests. These were not rerun for this plan. The Python side is a FastAPI `/health` stub.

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

## 2. Team ownership

Names and roles are pending confirmation (CONTRACT_DECISIONS D2).

| Member | Lane | Owns | Must not |
|---|---|---|---|
| H | Host and frontend | `host/**`, `client/**`, `docs/api/**`, `docs/frontend/**`, Host Prisma migrations, Host and client CI | n/a |
| P | Python, data, ML | `server/**`, `ml/**`, `docs/data/**`, `docs/ml/**`, Python CI | Rebuild or rewrite Host auth, JWT, refresh, RBAC, rate limits, LLM adapters, orchestration, SSE, MCP client, sessions, audit or tests. Edit H's branches. |
| Joint | n/a | `docs/contracts/**`, root Compose, `infra/**`, root `.env.example`, `README.md`, shared CI sections, the five planning documents | Edit the same shared file in parallel; one PR owner at a time |

Any Host change required by integration is proposed first, with its impact, and Member H reviews and merges it.

## 3. Contract decisions (summary)

The full decisions are in `CONTRACT_DECISIONS.md`. In short:

| ID | Decision |
|---|---|
| D1 | Implement contract v1.1.0 exactly: Streamable HTTP `/mcp`, per-request HS256 token, strict schemas, safe errors, Python RBAC |
| D2 | Freeze on the date of the second approval; names proposed from Git evidence, pending confirmation |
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

### Phase 2: Contract agreement, branch setup, Python transport and service auth (P2-01 to P2-08)

- **Objective:** a secure Python MCP peer that the unmodified Host can initialize and ping.
- **Prerequisites:** the documentation PR is merged into `develop` (P2-01), the working tree is clean, and D1 is approved (P2-02) before conformance is claimed.
- **Steps:**
  1. Merge the documentation PR.
  2. Record the two-person approval and freeze.
  3. Create `feat/python-mcp-server` from the updated `develop`.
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
- **Prerequisites:** Phase 2 settings; D5 to D9 approved; a local PostgreSQL 16 and MongoDB (P3-01). `docker`, `psql` and `mongod` are not on PATH on this workstation.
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
- **Prerequisites:** Phases 2 and 3; D1, D4, D5 and D6 approved.
- **Steps:**
  1. Write the strict Pydantic models.
  2. Implement `get_customer_metrics`.
  3. Implement `search_activity_logs`.
  4. Implement `retrieve_domain_context` with the curated rules.
  5. Implement the three resources.
  6. Add masking, limits and errors.
  7. Write the tests.
  8. Run the live Host multi-tool question.
  9. After Phase 5, run the full `contract:verify`.
- **Files:** `server/app/models/contract.py`, `server/app/tools/**`, `server/app/resources/**`, `server/app/domain_context/**`, `server/app/services/**`, `server/tests/**`.
- **Deliverable:** a live answer from PostgreSQL and MongoDB with `meta.demoFallbackMode=false`.
- **Acceptance:** P4-01 to P4-09 checks pass. Before Phase 5, `predict_churn.advertised` is the only expected verifier failure.
- **Verification:** pytest; Host `contract:verify`; live SSE run; inspection of the session and audit rows.
- **Dependencies:** P4-08 also waits for P5-09.

### Phase 5: Churn ML pipeline and prediction integration (P5-01 to P5-10)

- **Objective:** a trained, evaluated, versioned model served through `predict_churn` and batch scoring.
- **Prerequisites:** P3-07 materialised data; D3 and D8 approved.
- **Steps:**
  1. Snapshot, label, EDA and leakage report.
  2. Shared feature builder.
  3. Baseline, Logistic Regression, Random Forest (and XGBoost if it installs cleanly on CI and locally).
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

### Phase 6: Remaining Host APIs and all eight Stitch screens (P6-01 to P6-18)

- **Objective:** a complete UI on real data, without changing the established Host internals.
- **Prerequisites:** D10 approved; Phase 4 live run; Phase 5 for churn views; `feat/fe-foundation` reviewed by its owner; `design-preference/` available in `develop` (separate PR; see section 9).
- **Steps:**
  1. Hosted-LLM tuning with the real Python server.
  2. Conformance in CI.
  3. REST contract documents.
  4. Python `/internal/v1/*` endpoints.
  5. Host data, session-detail, trace, status and admin endpoints.
  6. Merge the frontend foundation.
  7. Align its tokens with the Stitch `DESIGN.md` (dark-first, Inter and JetBrains Mono). This is the Host owner's decision: the branch currently has light and dark themes with system fonts.
  8. Auth and API client, SSE client and components.
  9. The eight screens.
  10. Responsive and accessibility pass, then tests.
- **Files:** `server/app/api/internal/**`; agreed additions under `host/src/**`, `host/prisma/migrations/**`, Host tests, `docs/api/**`; `client/**`. Never `design-preference/**`.
- **Deliverable:** Login, Overview Dashboard, AI Analytics Workspace, Customer Analytics, Churn Prediction, Execution Traces, Query History and Settings, all backed by authenticated APIs.
- **Acceptance:** P6-03 to P6-18 checks; no hard-coded analytics; demo data labelled.
- **Verification:** Host and client CI, component tests, visual comparison with the Stitch PNGs, role-based manual walkthroughs.
- **Dependencies:** Phase 7.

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
- **Dependencies:** Phase 8.

### Phase 8: Containers, AWS deployment and production operation (P8-01 to P8-09)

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
- **Files:** service Dockerfiles, `infra/docker-compose.prod.yml`, `infra/nginx/**`, `.github/workflows/**`, deployment runbook.
- **Deliverable:** a monitored production URL.
- **Acceptance:** P8 checks; a backup restore is demonstrated; no secrets in images or logs.
- **Verification:** deployment workflow run, smoke output, restart and restore tests.
- **Dependencies:** final gate.

## 6. Dependencies and parallel work

```mermaid
flowchart TD
    P1[Phase 1 Host baseline] --> P2A[P2-01 docs PR merged]
    P2A --> P2C[P2-03 feat/python-mcp-server]
    P2B[P2-02 contract approval] --> P2T[P2-05..P2-08 transport and auth]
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

Parallel opportunities without shared-file conflicts:
- Member H can review and merge `feat/fe-foundation`, record the D2 approval, and start P6-06 (trace persistence) and P6-10 (auth client) while Member P runs Phases 2 and 3.
- In Phase 3, PostgreSQL and MongoDB work proceed in parallel after P3-05 produces the shared generator output.
- In Phase 4, `get_customer_metrics` and `search_activity_logs` are independent.
- Phase 5 EDA can start once P3-07 passes, while Phase 4 integration continues.
- In Phase 6, P6-04 (Python) and P6-05 (Host) proceed in parallel after P6-03 fixes the REST contract.
- Shared files (contracts, Compose, CI, root docs) have one PR owner at a time.

## 7. Git and pull-request workflow

**Rules:**
- New branches start from the latest `develop`.
- Never commit to `main` or `develop`, force-push, reset or clean destructively, or merge automatically.
- Never edit a teammate's branch.
- Keep the working tree clean before switching branches.
- Make small, descriptive commits.
- Open PRs against `develop`.
- No secrets or `.env` files are committed.

**Integration sequence:**
1. `docs/contract-decisions-and-roadmap` (the five planning documents) goes to `develop` by PR. **Prepared; waits for review and merge.**
2. Member H records the D2 freeze in Host-owned docs (separate PR).
3. Refresh `develop`, then create `feat/python-mcp-server`.
4. Python PRs from `feat/python-mcp-server`, or short child branches of it, into `develop`, in order: transport and auth (Phase 2); data (Phase 3); tools and resources (Phase 4); ML and `predict_churn` (Phase 5); internal REST (P6-04).
5. Host and frontend PRs by Member H (P6-*), including the `feat/fe-foundation` merge.
6. Later, a `develop` to `main` release PR when the owner decides.

**Commands to create the Python branch, only after P2-01 is merged:**

```powershell
git status --short          # must print nothing
git fetch origin --prune
git switch --create develop --track origin/develop   # or: git switch develop
git pull --ff-only origin develop
git merge-base --is-ancestor <P2-01 merge commit> HEAD   # exit code 0 = the docs are included
git switch --create feat/python-mcp-server
git push --set-upstream origin feat/python-mcp-server
```

## 8. Progress calculation

- Progress = completed points ÷ total points × 100, over the complete project only.
- S = 1, M = 3, L = 5. Partial, unmerged or unreviewed work counts as 0.
- The existing Host is counted once (P1-01 to P1-11). Documentation counts only as P2-01, and only once merged.
- **Current: 43 of 304 points = 14.1%** (86 tasks: 11 Completed, 1 In Progress, 2 Blocked, 72 Not Started).
- Changes since the previous plan (logged in `PROGRESS_LOG.md`):
  - Added P6-04, Python internal REST endpoints (+5); it was missing.
  - Added P3-01, local database environment (+3).
  - Raised P3-07 materialisation and consistency from S to M (+2).
  - Reclassified P2-01 to In Progress until merged (−3 completed).

## 9. Risks and open items

| Risk | Effect | Handling |
|---|---|---|
| Contract not frozen (R2) | Conformance cannot be claimed | P2-02 sign-off; Phase 2 transport work may proceed |
| `main` and `develop` both add the four planning documents | The future `main` → `develop` sync or `develop` → `main` release hits add/add conflicts on those four files | Resolve by keeping the `develop` versions; or, with approval, first merge `main` into `develop` through a sync PR, as PR #8 did |
| `design-preference/` is only on `main` | Frontend work on `develop` cannot see the Stitch reference | Separate approved PR to bring `design-preference/` into `develop` before P6-09 |
| `feat/fe-foundation` unmerged; tokens differ from Stitch; renames the CI job | Possible rework and CI conflict | Host owner decides token alignment (P6-09) and merges; shared CI edits coordinated |
| Python 3.11 not installed locally (3.12, 3.14, 3.15 present) | Dependency wheels and CI mismatch | Install 3.11 or approve a version change through CI in a separate PR |
| Docker, `psql`, `mongod` not on PATH (R18) | Phase 3 cannot start | P3-01 decides between Compose and native setup |
| `fastmcp==2.3.4` pin may be outdated (R12) | Transport API mismatch | Verify against official docs in P2-05; pin the tested version |
| Synthetic-data limits (R1) | Metrics do not reflect real performance | D8 controls; always stated in reports |
| Figure check is context-blind (R21) | `[unverified]` markers must stay visible | UI keeps the marker; never claimed as proof |
| Prisma advisory (R22), per-process limits (R23), refresh shares the login rate bucket (frontend O1) | Host-owned | Tracked by Member H |
