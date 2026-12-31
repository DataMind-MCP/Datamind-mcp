# DataMind MCP: Progress Log

Task status and weights live in `TASK_BREAKDOWN.md`. Contract decisions live in `CONTRACT_DECISIONS.md`. Add each new entry at the top of section 6. Record only real changes and verified results.

Ownership: one Project Owner (the sole developer) directs the work. The Coding Agent (Kiro) implements, tests, debugs and documents it. No personal names or signatures are recorded here.

## 1. Current progress (complete project only)

Formula: completed points ÷ total points × 100. S = 1, M = 3, L = 5. Partial, unreviewed or unmerged work counts as 0.

| Scope | Completed points | Total points | Progress |
|---|---:|---:|---:|
| Complete project | 370 | 396 | **93.4%** |

There are 114 tasks: 104 Completed, 0 In Progress, 0 Blocked, 10 Not Started. The completed points are:
- 43 for the existing Host baseline (P1-01 to P1-11), counted once, based on committed evidence that was not rerun in this session.
- 3 for P2-01 (PR #9 merged).
- 1 for P2-03 (`feat/python-mcp-server` created and pushed).
- 3 for P2-04 (PR #12 merged; Python 3.11 CI passed).
- 5 for P2-05 (Streamable HTTP at `/mcp`; local checks, W-06).
- 5 for P2-06 (per-request service-token verification and RBAC gate).
- 3 for P2-07 (transport, authentication and shared-session identity tests).
- 1 for P2-09 (`design-preference/` on the working branch).
- 3 for P3-01 (local PostgreSQL 16 and MongoDB environment).
- 3 for P2-08 (live Host readiness with Python running, stopped and restarted).
- 3 for P3-08 (connection lifecycle, timeouts and dependency health).
- 5 for P3-03 (PostgreSQL business migrations, constraints and Migration_Runner).
- 1 for P3-04 (PostgreSQL roles and table privileges).
- 5 for P3-05 (deterministic synthetic generator and PostgreSQL loader).
- 5 for P3-06 (MongoDB validator, indexes, users and event loader).
- 3 for P3-07 (materialised metrics, reset command and consistency check).
- 5 for P3-09 (parameterised customer and metrics repository).
- 3 for P3-10 (validated MongoDB activity repository).
- 3 for P3-11 (PostgreSQL migration and repository integration tests).
- 3 for P3-12 (MongoDB and cross-database integration tests).
- 3 for P3-02 (data dictionary and dataset specification).
- 3 for P2-02 (Project Owner approval of D1 to D10 and contract freeze recorded on 2026-12-23).
- 30 for P4-01 to P4-07 and P4-09 (Phase 4 MCP tools and resources; local, W-08).
- 3 for P5-01 (snapshot, label, EDA and leakage report; local, W-08).
- 5 for P5-02 (shared Feature_Builder and preprocessing; local, W-08).
- 5 for P5-03 (baseline, Logistic Regression, Random Forest; local, W-08).
- 3 for P5-04 (class-imbalance experiments and threshold selection; local, W-08).
- 9 for P5-05, P5-06 and P5-07 (evaluation report, feature importance, versioned artifact and metadata; local, W-08).
- 3 for P5-08 (serving feature extraction at the as-of date; local, W-08).
- 5 for P5-09 (prediction service, `predict_churn` and batch scoring; local, W-08).
- 3 for P5-10 (ML and prediction tests, both modes; local, W-08).
- 5 for P4-08 (full `contract:verify` against Python, all four tools, 26 passed; local, W-08).
- 3 for P6-03 (REST contract 1.0.0 approved by the Project Owner; local, W-08).
- 5 for P6-04 (Python internal REST `/internal/v1/*`; local, W-08).
- 3 for P6-06 (session detail and stored observable trace; local, W-08).
- 3 for P6-07 (user administration API and refresh bucket; local, W-08).
- 5 for P6-05 (Host data and status APIs with demo fixtures; local, W-08).
- 3 for P6-08 (frontend foundation adopted and re-verified; local, W-08).
- 3 for P6-09 (fonts, shell and routes for the eight screens, shared visual components; local, W-08).
- 5 for P6-10 (API client, session and refresh, guards, Login, stream reader; local, W-08).
- 5 for P6-11 (data table and chart wrappers with table alternatives; local, W-08).
- 5 for P6-12 (AI Analytics Workspace on the real Host stream; local, W-08).
- 5 for P6-13 (Query History and Execution Traces; local, W-08).
- 3 for P6-14 (Overview Dashboard; local, W-08).
- 3 for P6-15 (Customer Analytics; local, W-08).
- 3 for P6-16 (Churn Prediction; local, W-08).
- 3 for P6-17 (Settings and administration; local, W-08).
- 5 for P6-18 (responsive and accessibility pass, frontend tests; local, W-08).
- 3 for P6-01 (hosted LLM smoke run and tuning on the admin-managed Groq and Anthropic/FableAI providers, 2026-12-29; this line was missing from the 2026-12-29 closeout records although the total included it).
- 3 for P6-02 (real-Python conformance in CI: GitHub Actions, Python 3.11.18, PostgreSQL 16, MongoDB 8.0, 2026-12-29).
- 3 for P7-01 (full local stack smoke run, 18 of 18 steps, 2026-12-29).
- 3 for P7-02 (cross-system authentication and RBAC matrix, 229 of 229 live checks, 2026-12-29).
- 3 for P7-03 (injection and privacy tests, 104 of 104 live checks and a 104-case jest matrix, 2026-12-29).
- 3 for P7-04 (timeout and failure tests, 25 deterministic Host cases and the Python suites, 2026-12-29).
- 5 for P7-05 (tool-selection evaluation set, harness and baseline run, 2026-12-29).
- 3 for P7-06 (hosted tool-selection evaluation over 168 executions and ML verification, 2026-12-29).
- 5 for P7-07 (10 live browser scenarios, 2026-12-29).
- 1 for P7-08 (read-only performance and index review, 2026-12-29).
- 3 for P7-09 (final technical, user and evaluation documentation, 2026-12-29).
- 90 for P9-01 to P9-26 (External Data Sources Extension, 2026-12-28; local, W-08).

### Current blockers

- P6-01 was completed on 2026-12-29 (see the entry of that date); P7-04 and P7-05 no longer wait for it.
- P6-02 was completed on 2026-12-29 on GitHub Actions (see the entry of that date). No task is blocked.
- P4-08 (blocked by P5-09 since Phase 4 Checkpoint C) was completed on 2026-12-25: `contract:verify` exit 0, 26 passed, 0 failed.

## 2. Verified branch state (after `git fetch origin --prune`, 2026-12-22)

| Ref | Commit | Notes |
|---|---|---|
| `origin/develop` | `a3121f460dd079a995fcdc62481e5c0dedadabe7` | Merge of PR #12 (P2-04), after PR #11 (`282e68e`), PR #10 (`a4365c6`) and PR #9 (`f911736`); primary development and integration branch |
| `origin/feat/python-mcp-server` | created at `f9117363113962157d24f304da2f9e5b9593a617`; carried the workflow commit `a6db7b6` into PR #10 | Active feature branch, kept up to date with `develop` by fast-forward only |
| `origin/main` | `1922ef6` | Production branch, frozen until the final release PR (P8-10). 2 commits not in `develop` (`abfb518`, `1922ef6`) |
| `origin/feat/backend-completion` | `6af8194` | Ancestor of `develop`; nothing unmerged |
| `origin/feat/fe-foundation` | `ef879e7` | 13 commits not in `develop`; 5 behind; conflict-free trial merge; not merged, not edited (see `IMPLEMENTATION_PLAN.md` section 1.5) |
| Other remote branches | n/a | No commits beyond `develop`; kept |

## 3. Decision register

All decisions are approved by the Project Owner. The external supervisor is consulted only where the academic programme requires it.

| ID | Decision (full text in `CONTRACT_DECISIONS.md`) | Status |
|---|---|---|
| D1 | Implement contract v1.1.0 exactly | Approved 2026-12-23 (contract v1.1.0 frozen 2026-12-23) |
| D2 | Single Project Owner; approval record and freeze date; no invented names | Approved 2026-12-23; approval record filled (role only, no names or signatures); W-08: recorded locally, PR deferred until after Phase 6 |
| D3 | `predict_churn` ids only; unknown and already-churned ids in `not_found` | Approved 2026-12-23; FC-04 not adopted |
| D4 | Three resources; business rules through `retrieve_domain_context` | Approved 2026-12-23 |
| D5 | `user_id` = business customer id = MongoDB `customer_id` | Approved 2026-12-23 |
| D6 | Nine contract event types stored; PRD names mapped with `metadata` | Approved 2026-12-23 |
| D7 | PRD tables + contract columns; fixed as-of date; labelled `rule-v1` risk until a model exists | Approved 2026-12-23 |
| D8 | Deterministic synthetic dataset; 90-day label; leakage controls | Approved 2026-12-23 by the Project Owner; academic supervisor confirmation pending, required only if the academic programme requires it |
| D9 | Separate Host database, `datamind_business`, `datamind_activity`; separate credentials | Approved 2026-12-23 |
| D10 | Deterministic Host REST endpoints backed by Python `/internal/v1/*`; trace persistence | Approved 2026-12-23 |
| W-01 | One continuous project; no stage split | Approved |
| W-02 | Single developer: Project Owner plus Coding Agent (Kiro); separate lanes and multi-person sign-off no longer apply | Approved 2026-12-22 |
| W-03 | `develop` is the integration branch; `main` is frozen until the final release PR (P8-10) | Approved 2026-12-22 |
| W-04 | Feature branches start from the latest `origin/develop`, return by PR, one active branch at a time, never force-pushed | Approved 2026-12-22 |
| W-05 | `feat/fe-foundation` is reused selectively (P6-08), never merged or edited | Proposed; Project Owner to confirm |
| W-06 | Phases 2 to 6 are built in one cycle on `feat/python-mcp-server`: local commits per task, occasional backup pushes, one comprehensive PR into `develop` at the Phase 6 milestone after CI; a task is Completed when its checks pass locally and it is committed | Superseded by W-07 (2026-12-22) |
| W-07 | Each phase is a separate cycle: local commits per task on the phase branch, one consolidated PR into `develop` at the end of the phase, reviewed and merged by the Project Owner; the next phase starts only when the Project Owner authorizes it | Approved 2026-12-22; GitHub timing changed by W-08 |
| FC-01 to FC-05 | Future contract changes (`CONTRACT_DECISIONS.md` section 13) | Not approved, not implemented |
| W-08 | GitHub operations (fetch, pull, push, PRs, merges) are postponed until Phase 6 is complete. Local phase branches form a lineage (`feat/python-mcp-server` `d981059` -> `feat/phase3-data` -> ...), with meaningful local commits; each phase ends with a report; W-07 phase gates stay | Approved 2026-12-23 |

The approval of D1 to D10 (2026-12-23) is recorded in the D2 table of `CONTRACT_DECISIONS.md`, by role only. No name or signature is recorded.
## 4. Task ID renumbering (2026-12-22)

The phases were renumbered 1 to 8 so phase numbers and task prefixes match. Entries in section 6 dated before this change use the old IDs.

| Old ID | New ID |
|---|---|
| E-01 … E-11 | P1-01 … P1-11 |
| P1-01 (reconcile plans) | P2-01 (now requires the merge into `develop`) |
| P1-02 (create branch) / P1-03 (sign-off) | P2-03 / P2-02 |
| P1-04 … P1-08 | P2-04 … P2-08 |
| P2-01 … P2-11 (data) | P3-02 … P3-12 (new P3-01: local database environment) |
| P3-01 … P3-09 (tools) | P4-01 … P4-09 |
| P4-01 … P4-10 (ML) | P5-01 … P5-10 |
| P5-01 … P5-03 | P6-01 … P6-03 (new P6-04: Python internal REST endpoints) |
| P5-04 … P5-17 | P6-05 … P6-18 |
| P6-01 … P6-09 | P7-01 … P7-09 |
| P7-01 … P7-09 | P8-01 … P8-09 |
| (new, 2026-12-22 single-developer update) | P2-09 `design-preference/` into `develop`; P8-10 final production release PR |

## 5. Entry template

```markdown
### YYYY-MM-DD: Title
- Branch/ref:
- Tasks and new status:
- Evidence (commands and real results):
- Files changed:
- Decisions:
- Issues and blockers:
- Next steps:
- Progress after entry: complete project X.X% (completed/total points)
```

## 6. Entries
### 2026-12-31: Supervisor-demo deployment code prepared (Phase 8 preparation; nothing deployed)
- Branch/ref: `feat/phase8-supervisor-demo` from `develop` at `7e96d73`. `main` untouched; nothing pushed; no AWS resource created, no `RunInstances`, security group, IAM object, Elastic IP or billing change.
- Read-only AWS preflight (profile `datamind-demo`, eu-north-1): default VPC and three public subnets, no instances or volumes, `m7i-flex.large` offered in all three zones, list prices read from the Pricing API (about USD 0.1102 per hour for the whole stack). The account reports plan type PAID with USD 64.80 of credit remaining; the CLI signs in as the root user (no access keys).
- Added: three production Dockerfiles, `infra/compose/docker-compose.prod.yml` (only Nginx publishes ports; databases and Python on an internal network; memory caps; no Redis), Nginx with unbuffered SSE and an ACME path on port 80, Certbot configuration for a Let's Encrypt short-lived certificate for the public IP, database bootstrap mirroring the existing provisioning, on-server scripts (secrets, deploy, certificate, verify), plan-only AWS launch and teardown scripts, IAM policy drafts, first-boot user data with a 48-hour self-termination timer, `server/tests/test_deployment_static.py` (16 tests) and `docs/deployment/`.
- Verified locally: shell syntax of every script; PowerShell parse and plan-only run; secret generation (18 distinct values, idempotent); the Host's production configuration and the Python production settings accept the generated secrets; the compiled Host with production dependencies only starts and answers `health/live` and `health/ready` with 200; the release bundle contains no `.env`, model or dataset and the local churn model matches the committed SHA-256. NOT verified: any Docker build, `nginx -t`, Certbot, SSE through Nginx, any AWS write.
- Points: none. Phase 8 tasks are not accepted until built, deployed and verified; P8-10 is a separate release PR.
- Progress after entry: 370/396 points = 93.4% (unchanged).
### 2026-12-29: Phase 7 completed (P7-02 to P7-09)
- Branch/ref: `feat/phase7-integration-evaluation` from `develop` at `39ba491`; one commit per task; published as one pull request into `develop`. `main` was not touched. REST 1.2.0 and MCP 1.3.0 unchanged; no product source file changed.
- P7-02: 229 of 229 live auth and RBAC checks as expected; `client/e2e/rbac.spec.ts` 3 of 3.
- P7-03: 104 of 104 live injection and privacy checks over 322 payloads; 104-case jest matrix. Not run: a live hosted-model run over planted database text (disclosed).
- P7-04: 25 of 25 deterministic Host fault cases; Python model, database and timeout suites 267 passed.
- P7-05 and P7-06: 56 questions in 14 categories. Hosted Anthropic `claude-sonnet-5-5` (FableAI): 88.7 percent selection accuracy over 3 runs (168 executions), invalid-call rate 4.5 percent, completion 98.2 percent; local-rule baseline 55.4 percent. Dataset v1.0 to v1.1 and two harness fixes were made after the first hosted run and are disclosed. Groq not evaluated. Churn artifact checksum and Phase 5 metrics verified; no retraining.
- P7-07: 10 of 10 live browser scenarios, console and failed requests clean.
- P7-08: read-only plans and latency. Finding: the dashboard daily activity aggregation scans all 395,311 events (p50 281 ms of the 387 ms overview); an index on `timestamp` took the aggregation from 26.5 to 11.7 ms on the test database; recommended, not applied.
- P7-09: `docs/phase7/PHASE7_FINAL_REPORT.md`, `docs/evaluation/p7-prd-acceptance-matrix.md` (PRD section 15 criteria 1 to 14), `docs/guides/user-guide.md`; README, plan and this log updated in this commit only (a disclosed deviation from per-task updates).
- Tests: Host jest 1498 passed, 1 skipped (was 1352); client vitest 523; Python unit run recorded in the pull request CI.
- Findings for later: MongoDB `timestamp` index; entity ids such as `ABC123` pass validation; Python advertises all tools to any authenticated identity and enforces the role at call time (documented).
- Progress after entry: 370/396 points = 93.4% (114 tasks: 104 Completed, 0 In Progress, 0 Blocked, 10 Not Started). Phase 8 (26 points) is not started.
### 2026-12-29: P7-01 full local stack smoke run (Phase 7 started)
- Gate: Phase 6 complete and every workstream merged into `develop` with green CI (PRs #14 to #21); `main` unchanged; points reconciled (341/396 before this entry); no open pull requests.
- Branch/ref: `feat/phase7-local-stack` from `develop` at `5a22168`.
- New: `scripts/smoke/full-stack.ps1` (Windows PowerShell) checks every tier and writes a redacted Markdown summary: database ports; Python `/health`, `/health/ready` and `contract:verify`; Host liveness, readiness and `smoke:dev` (login, `auth/me`, capabilities, one streamed question, session history); client page and the same-origin `/api` proxy. The seed password is read from the git-ignored devtools secrets and never printed.
- Run (stack started from the checkout with no tracked changes; native PostgreSQL 16 and MongoDB 8.0; Python 3.12.10 on port 8010; Host on 4000; Vite on 5173): 18 of 18 steps passed in 14 s; `contract:verify` 40 passed; the streamed question used the active hosted provider (Anthropic `claude-sonnet-5-5` via FableAI) with `get_customer_metrics` and `predict_churn`, 0 invalid events, session completed. Saved: `docs/evaluation/p7-01-full-stack-smoke-2026-12-29.md`.
- Limits: the run reused the provisioned local databases and installed dependencies (not a fresh machine); Redis is down by design (per-instance rate-limit fallback); Compose is not part of P7-01 (native setup approved in P3-01; containers are Phase 8).
- Progress after entry: 344/396 points = 86.9% (114 tasks: 96 Completed, 0 In Progress, 0 Blocked, 18 Not Started).
### 2026-12-29: Project published to `develop` phase by phase; P6-02 Completed on GitHub Actions; Phase 6 complete
- Authorisation: the Project Owner ended W-08 and authorised fetch, push of the phase branches, pull requests into `develop`, GitHub Actions and merging green pull requests. `main` stays untouched (`1922ef6`).
- Pull requests (each its own CI, merged with a merge commit, original commits kept):
  - #14 Phase 3 (`feat/phase3-data`, 29 commits), #15 Phase 4 (`feat/phase4-mcp-tools`, 16), #16 Phase 5 (`feat/phase5-ml`, 14).
  - #17 Phase 6 stages 1 to 5 (`feat/phase6-ui-core`, 25 + 1 fix commit).
  - #18 Phase 6 product audit, data-source part A and BYOK providers (`feat/phase6-ai-providers`, 13 + 1 merge of `develop`).
  - #19 External Data Sources Extension, P9-01 to P9-26 (`feat/external-data-sources`, 23 + 1 fix commit).
  - #20 Phase 6 closeout, P6-01 (`feat/phase6-ui`, 2).
- CI defects found and fixed (no test weakened):
  - #17: the MCP 1.1.0 checksum test pinned the hash of a stale CRLF working copy (the repository stores LF), so it passed only on that Windows checkout; the pin now matches the committed bytes. The conformance job's throwaway development database had no business schema, which `test_it_reset` needs to prove the read-only runtime login is refused there; the job now migrates the development profile (schema only, no data).
  - #19: three mypy errors in `server/tests/test_legacy_profile.py` (since `54ce28f`); typing-only fix, the same change as in `cad7b85`.
- **P6-02 Completed (+3):** `python-conformance-ci` passed on CPython 3.11.18 with `postgres:16` and `mongo:8.0`. First pass on PR #17 (run 52483768283, commit `44338dc`): provisioning, dataset reset and checks, `ml.train` with `ci_compare_model` 10 fields, 0 failures (holdout PR-AUC 0.379, ROC-AUC 0.906, F1 0.500 reproduced on 3.11), `contract:verify` 26 passed, integration 297 passed, 1 skipped. Latest `develop` push (run 52493620575, `be9a41c`): Python unit 1570 passed, 370 skipped; `contract:verify` 40 passed (MCP 1.3.0); integration 319 passed, 37 skipped (external-store tests need live external test databases, which CI does not have); Host 1351 passed; Host DB 35 passed; client 523 passed.
- Records: the itemised list in section 1 lacked the P6-01 line although the total counted it; added with P6-02.
- Publication checks: all 123 published commits scanned (49 exact local secret values and key patterns): no secret; the one pattern hit is the fake test key in `host/tests/fakes/providerFetch.ts`. No `.env`, `.scratch/`, `.vscode/`, `tasks.meta.json`, dumps or model artifacts are tracked. The 14 registered external sources were not touched.
- Progress after entry: 341/396 points = 86.1% (114 tasks: 95 Completed, 0 In Progress, 0 Blocked, 19 Not Started). Phase 6 68/68.
### 2026-12-29: Phase 6 closeout: P6-01 Completed, gateway SSRF policy, provider tool-argument repair, acceptance (local)
- Branch/ref: `feat/phase6-ui`, local only (W-08); started at `a738a76`. No fetch, pull, push, pull request, merge or Actions run. No Phase 7 or Phase 8 work.
- Tasks and new status: P6-01 Completed (+3). P6-02 unchanged: Not Verified, Blocked Pending GitHub Authorization.
- Providers, as configured by the Project Owner in Settings:
  - Groq `openai/gpt-oss-120b`;
  - Anthropic `claude-sonnet-5-5` through FableAI (`https://api.fableaiapi.com`, Bearer), active at the end of the run.
- Live evidence (bounded, `LLM_PROVIDER_DESIGN.md` section 5, real browser → Host → Python):
  - Model lists: FableAI returned 18 models through the new gateway policy.
  - Tool-probe inference tests: Groq 181 ms; FableAI 1,264 ms.
  - "Hi" and "What can you do?": Groq 818 ms and 719 ms; FableAI 2.09 s.
  - Churn-risk question with `get_customer_metrics`: Groq 1.89 s; FableAI 4.07 s. Figures verified, the session stored, the trace stored.
  - FableAI multi-tool comparison: 13 MCP tool calls, 7.78 s.
  - FableAI `get_customer_metrics` then `predict_churn`: 5.76 s.
  - Timeout (`LLM_TIMEOUT_MS=1000`, a separate Host on port 4010): 504 `LLM_UPSTREAM_TIMEOUT`.
  - Cancel: the session is stored as `aborted` with `CLIENT_DISCONNECTED`.
  - Switching local-rule ↔ Groq ↔ FableAI takes effect on the next question.
  - Groq multi-step questions: the tools run, then the account limit of 8,000 tokens per minute returns 429, shown as the rate-limit message. A three-step question needs about 13,000 tokens.
- Fixes:
  - **Gateway SSRF policy** (`host/src/infrastructure/llm/gatewayEgress.ts`). Exact host allowlist: built in `api.anthropic.com` and `api.fableaiapi.com`, others only through the new operator setting `LLM_GATEWAY_ALLOWED_HOSTS`. https on port 443 with DNS names only (no IP literals). Every request resolves the name again and every address must be public unicast: loopback, private, link-local and metadata, reserved, multicast, NAT64 and mapped forms are refused. The socket is pinned to a checked address and the peer is checked before any byte is written. Redirects are refused; 10 s connect and 30 s idle timeouts; an 8 MB response cap. Refusals are final and name no host. The admin service refuses a host that is not on the allowlist (422 `INVALID_BASE_URL`).
  - **Provider-rejected tool arguments** (Groq 400 `tool_use_failed`): retried once with a fixed note, inside the same deadline; the provider's text is never sent back.
  - **mypy in `server/tests/test_legacy_profile.py`**: a typing-only fix. The three errors had been there since `54ce28f`.
- Tests:
  - Host jest 1350 passed, 1 skipped (new: `llm.gatewayEgress.test.ts`, `llm.toolArgumentRepair.test.ts`, allowlist cases in `aiProviders.endpoint.test.ts`); Host DB tests 35 passed; Host typecheck clean.
  - Client vitest 523 passed; lint, typecheck, Prettier and build clean.
  - Python 3.12.10: unit 1566 passed, 18 skipped; integration 355 passed, 1 skipped; flake8, black and mypy clean; `test_rest_contract.py` 16 passed.
  - `contract:verify` 40 passed.
  - Playwright: live 9 passed, 2 skipped (fault runs); offline 17 passed, 15 skipped. `external.spec.ts` was not re-run, because every run adds two E2E sources.
- Data sources:
  - Internal databases are up: `datamind_host` 5 ms, `datamind_business` 10 ms, `datamind_activity` 8 ms.
  - External: discovery and masked preview on both showcase sources (ADMIN only, 403 otherwise); answers with provenance; Legacy_Profile without `predict_churn`; `aiProcessing` false on every source; the viewer sees only the internal dataset.
  - 14 registered sources inventoried read-only; a cleanup proposal is waiting for approval and nothing was deleted.
- Security:
  - The `dm_ext_mongo_reader` rotation holds: reads work, insert, update and delete are refused (code 13), the only role is `read`, and a wrong password is refused. The five MongoDB sources are on connection version 2, with the version-1 secrets purged and settings identical. No audit row names a secret.
  - The revoked old value is still in the live Kiro session transcript, which was left untouched while in use.
  - Secret scan of 25,556 files against 49 exact values plus patterns: no real secret in a tracked file. One untracked P6-18 Playwright trace in `%TEMP%` contains the seeded viewer password.
- Progress after entry: 338/396 points = 85.4% (114 tasks: 94 Completed, 0 In Progress, 0 Blocked, 20 Not Started).
### 2026-12-29: AI provider runtime repair: Groq tool-calling models, Anthropic-compatible gateways (local)
- Branch/ref: `feat/phase6-ui`, local only (W-08). No GitHub operation, no Phase 7 or Phase 8 work, no task status or points change.
- Groq root cause: the active model `allam-2-7b` does not support tool calling. Every analytics question sends tools, so Groq returned 400 "`tool calling` is not supported with this model" and the answer showed the generic `LLM_UPSTREAM_ERROR` text. The credential check (`GET /models`) and the inference test (no tools) both passed, so activation succeeded. The reported reference `6cc8af6f-…` was not found (trace ids are kept only in the Host log of that run); a reproduction (trace `bfadd304-…`) showed the same upstream error.
- Groq fixes: the inference test of every adapter now sends one tool (`datamind_probe`), so a model without tool calling fails with `model_unavailable` (live: `allam-2-7b` now fails). The Groq configuration was switched to `openai/gpt-oss-120b` (listed by `/models`) through the audited admin API and activated (live inference test ok, 178 ms). The client now shows reason-specific texts for `LLM_UPSTREAM_ERROR` (`auth`, `model`, `rate_limited`), also on SSE error frames; provider text is never shown.
- Anthropic root cause: the adapter hard-coded `https://api.anthropic.com/v1` and the `x-api-key` header, and a configuration had no base-URL field, so a FableAI key could not be used. Fix: an optional per-configuration `endpoint { baseUrl, authScheme: x-api-key | bearer }` for `anthropic` only (https origin, no path, query or credentials; never replaced by the official URL), bound into the sealed key's AAD (existing rows unchanged), migration `20261229100000_llm_provider_endpoint` (two nullable columns, CHECK `llm_endpoint_parts`; backup taken, applied to `datamind_host_test` and `datamind_host`), REST contract additive `ProviderEndpoint`, and an "Endpoint" fieldset in the Anthropic add dialog. Not tested live: no Anthropic or FableAI key exists on this machine.
- Number verification: identifiers joined by U+2010/U+2011 hyphens (`CUST‑0259`) were flagged as unverified figures; such hyphens now join identifiers.
- Evidence: Host jest 1249 passed, 1 skipped; Host DB tests 35 passed; Host typecheck clean; client vitest 523 passed, lint, typecheck, Prettier and build clean; Python `test_rest_contract.py` 16 passed. Browser on Groq `openai/gpt-oss-120b`: "Hi" answered (0 tools, "Answered by Groq · openai/gpt-oss-120b"); a churn question answered with `get_customer_metrics` and verified figures; on `allam-2-7b` the browser shows the model-specific message with a reference id. Switching local-rule ↔ Groq takes effect on the next question.
- Next steps: an ADMIN adds the FableAI key in Settings → AI providers (Anthropic, gateway `https://api.fableaiapi.com`, Bearer), picks a model from the gateway's list, runs the inference test, activates, and asks in AI Analytics.
- Progress after entry: 335/396 points = 84.6% (unchanged).

### 2026-12-28: Exposed MongoDB test-reader credential rotated (local)
- Branch/ref: `feat/phase6-ui`, local only (W-08). No GitHub operation, no Phase 7 work, no task status or points change.
- Scope: only `dm_ext_mongo_reader`, the read-only login of the external test database `datamind_ext_shop_test` (role `read` on that database only). Not used by any internal configuration (`server/.env`, `server/.env.scripts`, `host/.env`, the internal secret files). Five registered sources used it: "Showcase Shop (MongoDB)" and four "E2E Legacy Shop …" (all kept, none deleted).
- Rotation: a new 256-bit URL-safe password from Python `secrets`; MongoDB `updateUser` (password only, roles unchanged) with the admin login; stored only in `E:\MCP-FYP\.devtools\secrets\ext-sources.env` (reader URI and reader password entries, atomic write), whose ACL is now a single explicit full-control entry for the current Windows user, inheritance removed. Each source got connection version 2 through the Host API `POST /admin/data-sources/:id/connection-versions` (password only): Python re-inspected the login and sealed the credential; the Host kept the settings (identical v1 and v2, 5 of 5), re-activated mapping version 1, kept status `active`, grants (row counts unchanged) and AI-processing flags, purged the version-1 ciphertext (rows kept as history) and wrote one audit row per source (5, none naming a password or ciphertext). No password was printed.
- Verification: the new credential authenticates and reads; inserts are refused (code 13); privileges are `read` only; the exposed old value (found in the Kiro session transcript, outside the repository) and 17 other candidates extracted from local artifacts are all refused (18 of 18); a wrong password is refused. Integration `test_it_semantic.py`, `test_it_legacy.py`, `test_it_binding.py`, `test_it_connections.py` (MongoDB discovery and queries, Legacy_Profile, interleaved-session isolation, connection lifecycle): 37 passed, secret masking hits 0. Through the running app, questions on two rotated sources answered (`analyze_metric`, `get_customer_metrics`) with no password or ciphertext in the responses.
- Exposure cleanup: `client/test-results` and `client/playwright-report` do not exist. Scan of 30,850 text files (`%TEMP%`, `client`, `host`, `server`, `.scratch`, the Kiro session folder): the new password in 0 files; the old exposed value only in the Kiro session transcript (`messages.jsonl`, one snapshot-field match and one URI-form match, both refused); other matches are the scan script's own patterns. The old value no longer authenticates.
- Progress after entry: 335/396 points = 84.6% (unchanged).

### 2026-12-28: External Data Sources Extension final completion: P9-21 Legacy_Profile, reliability, final acceptance (local)
- Branch/ref: `feat/phase6-ui`, local only (W-08). No fetch, pull, push, pull request, merge or GitHub Actions run. No Phase 7 or Phase 8 work. `main` (`1922ef6`) and every other branch head unchanged (checked against the saved list).
- Tasks and new status: P9-21 Completed (5 points). External Data Sources Extension 90/90.
- Commits: `54ce28f` (P9-21 Legacy_Profile, Python and Host), `672e628` (timing tests made deterministic), `48f15dd` (per-login connection bound, lifecycle and concurrency tests), `2740f37` (live browser acceptance and the client fixes it found), this commit (records).
- P9-21: `get_customer_metrics` and `search_activity_logs` serve a bound external source only when its mapping names every input of their unchanged MCP 1.2.0 results (customer identity, contact name, valid email, every enum value-mapped, seats, usage score, support tickets, last login, signup, a churn band or the Rule_V1 derivation; subscription price, term, start, status; activity type and time; `history.latest`) and a bounded sample of its data (5,000 rows per concept) converts without one error. Each reason is a validation warning with an existing issue code; semantic analysis stays available. The check runs at validation and again at every load; the Host offers the tools only when both report Legacy_Profile, and Python lists and accepts them only for a loaded binding whose fresh check passed (`UNKNOWN_TOOL` "… does not satisfy Legacy_Profile; use analyze_metric" otherwise; an unloaded binding gets SOURCE_NOT_LOADED, so the Host loads and retries). A bad row at query time fails the call; nothing falls back to internal data. `predict_churn` is never offered externally. Contract unchanged: SHA-256 `cd9e0fcc7ff4f90dd20868aaf9599f954f58410253c3a1e567371dab8e74df91`, the four 1.2.0 tool schemas byte-identical.
- P9-21 evidence: unit `tests/test_legacy_profile.py` 45 passed (each missing field, wrong type, unmapped enum, null, bad email, out-of-range value, duplicate key, unsupported derivation; caps; MCP gate for legacy, non-legacy, unloaded bindings and VIEWER). Integration `tests/integration/test_it_legacy.py` 16 passed on the external test databases (`datamind_ext_crm_test` schema `legacy`, `datamind_ext_shop_test` collections `legacy_*`): for nine customer argument sets and six activity argument sets on four accounts plus an unknown one, both external sources return exactly the internal services' results (metadata compared as `{}`); incompatible mapping, missing field, wrong type, unmapped region, NULL email and bad region rows, the semantic CRM mapping, a mapping version change (v2 not legacy, v1 runs keep working), retire, 24 concurrent bound calls across three sources with isolated, identical answers, frozen result schemas. Host routing tests 13 passed (both flags required, server gate, re-push and retry, version change, viewer limits).
- Host stability: the three wall-clock tests fixed by cause without weaker assertions (scheduler tests on a fake clock; argon2 anti-enumeration timing compared by interleaved median pairs; Python tool-service timeout measured around the awaited call). Full Host suite five times in parallel: 1211 passed, 1 skipped each run (the POSIX-signal drain test is skipped on Windows; CI runs it on Linux), 0 failures. Host DB tests 32 passed.
- Connections: the per-call model is retained. New bound: at most `poolMaxSize` open connections per source login, `capacity` after the connect plus query timeout. `tests/integration/test_it_connections.py` 7 passed: 24 concurrent calls on two sources (peak exactly 2 per login, all answers identical), setup latency, PostgreSQL and MongoDB query timeouts (fixed code `timeout`), cleanup in `pg_stat_activity`, exhaustion and recovery, unreachable port, rotation and retire during running calls, loaded-source eviction. Measured locally: PostgreSQL connection 40 ms median; MongoDB 503 ms median (about 470 ms is client close); `analyze_metric` 67 ms median sequential; 24 concurrent calls 3.1 s wall. Single-machine figures, no capacity claim.
- Browser (live, real Host, Python and external `_test` databases, one Playwright worker): new `e2e/external.spec.ts` 4 passed (ADMIN adds PostgreSQL and MongoDB sources through the form, discovers, maps all concepts with value maps and the Rule_V1 derivation, validates with Legacy_Profile shown, tests, activates, grants analysts only; DATA_ANALYST: fresh answers labelled "External source: <name>" mapping v1, `get_customer_metrics` on both legacy sources with identical answers, `analyze_metric` on the semantic-only Showcase source, the internal source labelled internal, no demo label, sessions keep their source, sign out and in again; VIEWER: sources not offered, `403 FORBIDDEN_SOURCE` with the id); `auth.spec.ts` 3, `screens.spec.ts` 3, `acceptance.spec.ts` 3 role runs passed; outage fault run passed (503 `MCP_UNAVAILABLE` before any stream byte). Not passed: the tool-timeout fault run (`E2E_TOOL_TIMEOUT=1`, `MCP_TIMEOUT_MS=100`, the allowed minimum): warm, the real `get_customer_metrics` call now finishes inside 100 ms; cold, discovery times out first; no fault was injected, so it is recorded as not executable here. Offline Playwright 17 passed. Fixes found by these runs: long dialogs scroll inside the viewport; long source names truncate at 375 px; the `/traces` redirect keeps keyboard focus; the mapping wizard has the latest-date field, the Rule_V1 option and the Legacy_Profile status; live specs updated to the current Data sources and Settings screens and to the local-rule trend answers of `dc32068`.
- Environment notes: the active AI provider configuration (`groq` `allam-2-7b`, set outside this work at 12:18 UTC) rejects tool calling, so internal questions failed with `LLM_UPSTREAM_ERROR`; for the acceptance runs the stored local-rule configuration was activated through the audited admin API. At 16:30 UTC the groq configuration was activated again (not by this work), so in the final showcase internal questions failed at the first LLM step with that model; external sources (AI processing off) ran on local-rule and answered. The provider was not switched back without the Project Owner. Login and per-user rate limits were raised only for the acceptance Host process (environment variables, not files).
- Internal regression: the four tools on internal data pass the Python unit and integration suites and `contract:verify` (40 passed, 0 failed, including `predict_churn` with the trained Random Forest `churn-rf-ds-6f4f387c9517-v1`); internal answers in the browser are labelled internal; dashboards unchanged. Business and activity data snapshot (2,000 customers, 6,870 subscriptions, 15,260 transactions, 2,000 metric rows, 50 predictions, dataset `ds-6f4f387c9517`, 395,311 events) compared again after the showcase.
- Security gate: 11 of 11 guard and append-only triggers enabled; 14 of 14 stored connection versions sealed, no `password` key in stored settings, no clear-text test password in any data-source, audit or session row; the master key only in `server/.env`; no test password in the checked Host and Python logs or test outputs; egress, SSRF classes, forged and replayed `dms` (replay guard on `jti`), writable logins and grants are covered by the threat-model and binding suites; every external query runs in a read-only transaction or a read-only MongoDB user. One finding: a Playwright failure snapshot (git-ignored `client/test-results`) recorded the typed MongoDB test reader password; the folder was deleted. Rotating that local test password is recommended.
- Supabase: no Owner project, no service-role credential requested; presets unit-tested only; live verification pending.
- Gates: Python black, flake8, mypy clean; unit 1566 passed, 18 skipped; integration 355 passed, 1 skipped (Phase 3 final-gate opt-in). Host typecheck and lint clean; 1211 passed, 1 skipped (x5); DB 32 passed. Client prettier, lint, typecheck clean; 519 tests; build. Contract files and archives unchanged.
- Progress after entry: 335/396 points = 84.6% (External Data Sources Extension 90/90).

### 2026-12-28: External Data Sources Extension, stages 1 to 8 implemented (local)
- Branch/ref: `feat/phase6-ui`, local only (W-08). No fetch, pull, push, pull request or GitHub Actions run. No Phase 7 or Phase 8 work. `main` (`1922ef6`) and every other branch head unchanged.
- Commits: `1ac3afd` (stage 1); `670fc15`, `66550ac`, `98b23b5`, `e05c0a6` (stage 2: sealing, egress, migration, registry API, UI); `7d0eeb6` (stage 3 discovery and preview); `6dcf409` (stage 4 mapping, validation, probes); `424dff6` (MCP 1.3.0, `dms`, Python loading and binding, Host routing); `51251cf` (workspace selector, provenance, prompt, local-rule semantic answers); `09db040` (Supabase presets); `5b5bfaa`, `072ee95`, `fed8a96` (internal history bound, threat-model tests, readiness guard check, DB provenance test); this commit (records and guides).
- Contracts: MCP 1.3.0 SHA-256 `cd9e0fcc7ff4f90dd20868aaf9599f954f58410253c3a1e567371dab8e74df91` (four 1.2.0 tools byte-identical, tested); REST 1.2.0 with `$defs.McpTool` extended by the two new tools. `contract:verify` against the live Python server: 40 passed, 0 failed.
- Migration `20261228100000_eds_external_data_sources` applied to `datamind_host_test` and `datamind_host` with `migrate deploy`; existing row counts identical before and after. Backup note: the pre-migration dump was verified before the deploy but later overwritten by a verification rerun; kept are `datamind_host_after_eds_extension.dump` and a data-only dump of the pre-existing tables (`datamind_host_data_pre_eds_tables.dump`).
- Live local showcase through the running app (Vite → Host → Python): a separate external PostgreSQL test database (`datamind_ext_crm_test`, schema `crm`, read-only login) and a separate MongoDB test database (`datamind_ext_shop_test`, read-only user) were registered, discovered, mapped, validated, tested, activated and granted; revenue by month, customers per plan tier and MRR agree between both sources (same business data, different physical schemas); answers and sessions carry "External source: <name>" with mapping version and as-of; a VIEWER without a grant gets `403 FORBIDDEN_SOURCE`.
- Not done: P9-21 Legacy_Profile backends (In Progress; the original tools stay internal-only). Not verified: Supabase against a live project (no project supplied). Deferred: audit hash chain (triggers protect against the application login, not the database owner).
- Gates: Python black, flake8, mypy clean; unit 1518 passed; integration 332 passed, 1 skipped. Host typecheck clean; 1204 passed, 1 skipped, 2 wall-clock timing tests failed under parallel load and passed serially (`maintenance.test.ts`, `security.test.ts`, unchanged by this work); DB tests 32 passed. Client format, lint, typecheck clean; 518 tests; build; Playwright 17 passed, 11 opt-in live suites skipped.
- Progress after entry: 330/396 points = 83.3% (External Data Sources Extension 85/90).

### 2026-12-27: External Data Sources Extension, Stage 0: final decisions, amendments applied, contract review package (no implementation)
- Branch/ref: `feat/phase6-ui`, local only (W-08). Documents and planning records only: no code, migration, credential, data or external connection; contracts in force unchanged (`mcp-tool-contract.json` 1.2.0 `bd5881b5…f88d7`, `rest-api-contract.json` 1.1.0 `ff38ac3b…5770a`).
- Approved by the Project Owner (2026-12-27): EDS-3 (as-of policy of the validated mapping, default request-time snapshot; time zone, timestamp fields and history boundaries recorded; no invented history), EDS-4 ("External source" label with provenance kept outside tool results), EDS-9 with conditions (test-only loopback flag only with `APP_ENV` test or development and refused in production; operator-managed `DATA_SOURCE_ALLOWED_CIDRS`; metadata and link-local always refused; every DNS result and the connected peer address validated; TLS verification kept; fail closed; no MongoDB SRV; OS-level egress restriction where the MongoDB driver cannot pin), EDS-11 (dashboards internal; ADMIN Data Sources screen; ten-record masked preview). Earlier approvals unchanged.
- `CONTRACT_DECISIONS.md`: dated amendment blocks for D1, D3, D4, D5, D7, D8, D9 (Host row, rules 1, 2 and new rule 6), D10 and a D2 approval-record row; the original text and approval dates stay (45 lines added, 0 removed). Old and new wording with security and compatibility consequences: `docs/architecture/EXTERNAL_DATA_SOURCES_DECISIONS.md` section 4.
- Decision record rewritten as the final Stage 0 record: EDS-9 rule (PostgreSQL `hostaddr` pinning plus connected-peer check and `verify-full`; MongoDB DNS names only with the operator attestation `DATA_SOURCE_MONGODB_EGRESS_ENFORCED`, otherwise one IP-literal host with `directConnection`), migration DDL with seven trigger functions (append-only audit with the `ON DELETE SET NULL` exception, version tables, discoveries, soft-delete sources, immutable session provenance, TRUNCATE allowed only in `_test` databases), readiness check of trigger state, role permissions, Prisma modelling limits, rollback script and implications.
- Contracts archived in `docs/contracts/archive/`: MCP 1.1.0 `fc83ba8e…a9a0f`, MCP 1.2.0 `bd5881b5…f88d7`, REST 1.0.0 `2cba4d05…a8bab`, REST 1.1.0 `ff38ac3b…5770a`, README 1.1.0 `a74d75a0…12b17`, README 1.2.0 `1412055f…39d18`.
- Strict delta schemas `docs/contracts/drafts/mcp-tool-contract-1.3.0.delta.schema.json` (`4c409a6c…ef666`) and `rest-api-contract-1.2.0.delta.schema.json` (`cdf8bc00…03f04`), generated from the contracts in force and checked: MCP 9 valid and 10 invalid examples; REST 17 new endpoints, 6 internal, 30 new and 4 replaced `$defs`, 31 examples and 14 negative cases; strictness and forbidden-field checks passed. Markdown drafts rewritten; the JSON is authoritative.
- Spec: `tasks.md` 0.2 and 0.3 done; `design.md` approval status; `requirements.md` Requirement 5 (EDS-9), 7.5 preview, 8.4 mapping time fields, 16.3 provenance.
- Roadmap label: "Phase 9" renamed to the **External Data Sources Extension** workstream in `TASK_BREAKDOWN.md` (heading, P9-26 title, summary row); task ids P9-01 to P9-26 kept for the progress checker. Phase 7 and Phase 8 remain Not Started.
- Progress after entry: complete project 61.9% (245/396 points), unchanged. Next: Project Owner approval before Stage 1 (P9-01, P9-02).

### 2026-12-27: External data sources: decision approval recorded, amendments and contract drafts (no implementation)
- Branch/ref: `feat/phase6-ui`, local only (W-08). Documents and planning records only: no code, migration, contract file, `CONTRACT_DECISIONS.md` D1-D10 text, credential or data change.
- Approved by the Project Owner (2026-12-27): DS-1 (EDS-1), DS-2 (EDS-2), DS-3 (EDS-6), DS-4 (EDS-7, subject to migration review), DS-5 (EDS-8), DS-6 (EDS-5), DS-7 (egress, see open EDS-9), DS-8, EDS-10 option (b) (MCP 1.3.0 `describe_data_source`, `analyze_metric`), EDS-12 (90 points). Scope decisions 1-9 recorded.
- Open for review: EDS-9 (the approved DS-7 refuses loopback always; the design allowed loopback in development: recommendation is a test-only flag refused in production, operator-managed CIDR allowlist, DNS rebinding protection by resolve-validate-pin for PostgreSQL and TLS hostname verification plus no `+srv` for MongoDB), EDS-11 (confirm; scope decision 5 covers dashboards and the workspace), EDS-3 and EDS-4 (needed by the D7 and D8 texts, not named in the approval).
- New: `docs/architecture/EXTERNAL_DATA_SOURCES_DECISIONS.md` (id mapping, decision matrix, EDS-9 and EDS-11 original wording with recommendations and consequences, exact old and new text of D1, D3, D5, D7, D9 incl. the one-time relay steps, D10, notes for D4 and D8, the additive migration with append-only audit triggers and role permissions, the final stage sequence); `docs/contracts/drafts/mcp-tool-contract-1.3.0.draft.md`; `docs/contracts/drafts/rest-api-contract-1.2.0.draft.md` (includes a required rule change: `host`/`port` allowed only inside ADMIN source settings). Spec `design.md` and `tasks.md` point to them.
- Records: Phase 9 (P9-01 to P9-26, 90 points) added to `TASK_BREAKDOWN.md`; denominator 306 → 396.
- Progress after entry: complete project 61.9% (245/396 points); no points earned or lost, the denominator changed.

### 2026-12-27: Specification for external data sources with schema mapping (for review)
- Branch/ref: `feat/phase6-ui`, local only (W-08). Documents only: no code, migration, contract, decision, credential or data change; no external connection.
- New spec `.kiro/specs/external-data-sources/` (requirements 1-17; design with decisions EDS-1 to EDS-12, exact old and new wording for D1, D3, D5, D7, D8, D9, D10, contract changes, connector compatibility matrix, mapping specification, validation, capability catalog, semantic query layer, MCP tool assessment, routing dependency map, credentials, migration proposal, REST 1.2.0 endpoints, STRIDE threat model, test matrix, 8 stages / 90 proposed points; tasks with review stops). `docs/architecture/DATA_SOURCE_MANAGEMENT.md` points to it.
- Key finding: the four v1.2.0 tools can serve an external source only through a complete ("Legacy_Profile") mapping, because every customer field and enum in their results is required and strict; partial mappings need the proposed MCP 1.3.0 semantic tools (EDS-10).
- Progress 245/306 (80.1%), unchanged; the proposed 90 points are not added to `TASK_BREAKDOWN.md` until EDS-12 is decided.

### 2026-12-27: Admin-managed AI providers (BYOK), MCP contract 1.2.0, REST contract 1.1.0
- Branch/ref: `feat/phase6-ui`, local only (W-08). No fetch, pull, push, PR or GitHub Actions run. No Phase 7 work. No real provider request.
- Approved by the Project Owner (BYOK prompt): MCP contract 1.2.0 (provider identities `xai`, `anthropic`; optional `meta.modelId`; the four tools byte-identical), REST contract 1.1.0 (ten ADMIN `admin.aiProviders.*` endpoints, `CapabilitiesData.llmModel`, new error codes incl. `LLM_NOT_AVAILABLE`), the reviewed migration. Records in `CONTRACT_DECISIONS.md` (D2, D9, D10) and `docs/architecture/AI_PROVIDER_MANAGEMENT.md`.
- Commits: `6c62f95` design and migration review; `91ad969` contracts (MCP SHA-256 now `bd5881b590aab2f1252e4e6c9f5ae84303e13e74a0ebcfaa1a381eb78e7f88d7`); `cd058b2` adapters (xAI, Anthropic, OpenAI, Gemini, Groq, local-rule; mocked-fetch tests); `be0aced` persistence (migration `20261227100000_p6_llm_provider_configs` applied to `datamind_host` after a pg_dump backup, existing row counts unchanged; AES-256-GCM sealing; `llm:rekey`); `3384cef` resolver, per-run snapshots, admin API, durable audit; `d84fa65` tests; `aa7d2a7` Settings → AI providers; this commit: audit note and records.
- Migration review finding: the reviewed `llm_key_parts` CHECK accepted a keyed row without nonce or tag (`octet_length(NULL) = 12` is NULL); fixed before `datamind_host` was migrated, design doc updated.
- Local setup: a random Host-only `LLM_CREDENTIALS_KEYS` (v1) was generated into the git-ignored `host/.env` (value never printed). Live check through the Vite proxy: list 200 (`storage: ready`), 403 for DATA_ANALYST and VIEWER; local-rule configuration created (201) and activated (200, `source: admin`); capabilities `local-rule` / `baseline-keyword-router-v1`, contract 1.2.0; a question answered with `meta.modelId`; no key field in any response; `admin_audit_events` holds `configured` and `activated` rows.
- Gates: client 30 files `486 passed` (settings 28 after the audit-note fix), Playwright without a Host `17 passed, 11 skipped`, live `screens` 3 roles passed (incl. Settings → AI providers and Data Sources); Host typecheck 0, `1115 passed, 1 skipped` (44 suites), `test:db` 21 passed; Python black 200 unchanged, flake8 0, mypy 0, pytest `1376 passed, 321 skipped`; `contract:verify` 26 passed.
- Status: P6-01 stays Blocked Pending Provider Configuration: the BYOK path is built, but no hosted provider has a key and no real inference or multi-tool run has been made. Progress 245/306 (80.1%), unchanged.

### 2026-12-26: Design package for external connectors and the xAI provider (for review)
- Branch/ref: `feat/phase6-ui`, local only (W-08). Documents only; no code, migration, contract, decision, model or data change. No provider request.
- New: `docs/architecture/EXTERNAL_CONNECTOR_DECISIONS.md` (DS-1 to DS-8 matrix, proposed D9, D1 token-rule, D3 and D10 amendment text, contract changes, STRIDE threat model, sequence, test matrix, DataMind-compatible versus unsupported schemas); `docs/architecture/LLM_PROVIDER_DESIGN.md` (xAI on the existing OpenAI-compatible adapter, configuration, tool continuation, streaming, errors, usage limits, explicit identity, bounded verification plan, LLM-1 to LLM-6).
- Configuration fix (git-ignored `host/.env`, no key read or changed): `LLM_PROVIDER=groq` set to `local-rule`, the Groq `LLM_MODEL` and `LLM_BASE_URL` lines commented out; the file parses. `XAI_API_KEY` is absent. The `xai-` key under `LLM_API_KEY` must be revoked by the Project Owner.
- Status: P6-01 Blocked Pending Provider Configuration; P6-02 Not Verified. Progress 245/306 (80.1%), unchanged.

### 2026-12-26: Data source management, part A built and part B data-plane library (correction sprint)
- Branch/ref: `feat/phase6-ui`, local only (W-08). No fetch, pull, push, PR or GitHub Actions run. No Phase 7 work.
- Commits: `dc32068` local-rule intents ("What can you do?" from the role's tools, segment comparison, explanations of missing data, tool failures reported); `56a7a14` ADMIN Data Sources screen, "Live database connection" and "Synthetic dataset" labels, fixed error text on the unauthenticated readiness probe; `236ad96` `server/app/datasources/` library and `docs/architecture/DATA_SOURCE_MANAGEMENT.md`.
- Evidence: client vitest 29 files `447 passed` (twice), lint, format, typecheck and build exit 0; Host typecheck 0 and `686 passed, 1 skipped` (33 suites); Python black, flake8, strict mypy 0 (200 files), pytest `1375 passed, 321 skipped`, datasources integration `10 passed` on the `_test` stores (read-only); live `e2e/screens.spec.ts` 3 roles passed against the running Host, including the Data Sources step with axe at four widths.
- Seven example questions on the live stack (local-rule, `demoFallbackMode: false`): capability answer with no tool call; three data-gap answers with no tool call; Starter vs Enterprise comparison from two filtered `get_customer_metrics` calls (1,094 vs 230 customers); churn question with `get_customer_metrics` then `predict_churn`; churn explanation from `retrieve_domain_context`. VIEWER gets no prediction tool.
- Not changed: MCP contract v1.1.0 (checksum unchanged), D1-D10, REST contract 1.0.0, schemas, data, model.
- Open decisions DS-1 to DS-8 (`docs/architecture/DATA_SOURCE_MANAGEMENT.md` section 9). P6-01 stays blocked (no `XAI_API_KEY`; the key under `LLM_API_KEY` must be rotated).
- Progress after entry: complete project 80.1% (245/306 points), unchanged.

### 2026-12-26: Phase 6 finalization re-check and local showcase (P6-01 xAI check, P6-02 review)
- Branch/ref: `feat/phase6-ui`, local only (W-08), on `1aa9501`. No fetch, pull, push, PR or GitHub Actions run. No application code changed.
- P6-01 (xAI selected by the Project Owner): `host/.env` has no `XAI_API_KEY` (variable names checked only, no values read). The Host's hosted providers share one OpenAI-compatible Chat Completions adapter with per-provider presets (`host/src/infrastructure/llm/`); xAI is not among them, and adding it (preset, `LLM_PROVIDERS` entry, which also appears in the REST and stream schemas) was not started without a key to verify it. During the run `host/.env` was changed to `LLM_PROVIDER=groq` with a Groq key; two bounded test questions (live e2e) returned 502 `LLM_UPSTREAM_ERROR`, and no further Groq calls were made. The Hosts were restarted with a process-level `LLM_PROVIDER=local-rule` (dotenv does not override it); `host/.env` was not edited. Status: Blocked Pending Provider Configuration, 0 points.
- P6-02: workflow job `python-conformance-ci` reviewed (Python 3.11, pinned requirements, provision.py bootstrap with masked generated passwords, `_test` targets, dataset build and checks, training compare with the SHA informational, `contract:verify` with a masked generated secret, destructive tests last; the four existing job ids unchanged). Python 3.11 is not installed locally (`py -0p`: 3.12, 3.14, 3.15), so 3.11 compatibility is not claimed. Status unchanged: Not Verified, Blocked Pending GitHub Authorization, 0 points.
- Client: `npm ci` 0 vulnerabilities; `npm audit --omit=dev --audit-level=high` 0; format, lint, typecheck exit 0; vitest 28 files `437 passed`; build exit 0; Playwright without a Host `17 passed, 11 skipped`.
- Host: typecheck exit 0; `npm test` 32 suites `672 passed, 1 skipped` (includes the RBAC, session and trace suites); `npm run test:db` 9 passed.
- Python: black 188 unchanged; flake8 0; mypy 0 issues in 188 files; pytest `1185 passed, 311 skipped`; integration on the `_test` stores `297 passed, 1 skipped`; model `churn-rf-ds-6f4f387c9517-v1` loaded; `/health/ready` 200; `contract:verify` `26 passed, 0 failed -> CONFORMS`.
- Live (verification Host 4010 on `local-rule`, Python 8010): `screens` 3 passed (first attempt on the Groq configuration failed at the workspace answer, see above), `auth` 3 passed, `acceptance` 3 passed and 2 skipped (opt-in fault cases).
- Showcase (left running): Python MCP 8010, Host 4000 (`DEMO_FALLBACK_MODE=false`, `LLM_PROVIDER=local-rule`, MCP at 8010), Vite 5173. Through the Vite proxy: readiness 200 (postgres and MCP up, Redis down and non-critical); ADMIN, DATA_ANALYST and VIEWER sign in; overview, customers and churn return live data for all three; system status and admin users 200 for ADMIN, 403 for the others. One AI question as DATA_ANALYST streamed 10 frames with `get_customer_metrics`, `search_activity_logs` and `predict_churn` (all success), result `llmProvider: local-rule`, `demoFallbackMode: false`.
- Preserved: MCP contract SHA-256 `df6b40b03e8e38a5a1219d6620bf8b7ea0c310bd96fc209a77935f6c1fe4fdf0`; refs unchanged; Host users 3 (roles and active flags unchanged); 50 stored predictions (high 7, medium 11, low 32); no dataset reset of the development stores, no scoring batch, no migration; verification logs 0 secret hits.
- Progress after entry: complete project 80.1% (245/306 points).

### 2026-12-26: Phase 6 final gate and final report (spec `phase6-ui` task 5.3)
- Branch/ref: `feat/phase6-ui`, local only (W-08), on `bd52a53`; this entry, the records and `docs/phase6/PHASE6_FINAL_REPORT.md` are in the next commit. No fetch, pull, push, PR or GitHub Actions run.
- Test isolation fix (`server/tests/test_prediction_service.py`, test code only): `test_build_tool_services_with_and_without_a_model` now uses the existing `clean_env` fixture. A `CHURN_MODEL_VERSION` exported in the shell for a server run made its "no model" case load the local model. Assertions unchanged. Full pytest `1185 passed, 311 skipped` twice after the fix.
- Client: `npm ci` 338 packages; `npm audit --omit=dev --audit-level=high` 0 vulnerabilities; format check, lint, typecheck exit 0; `vitest` 28 files `437 passed`; build exit 0; Playwright without a Host `17 passed, 11 skipped`.
- Live (Host 4010, Python 8010): `screens` 3 passed, `auth` 3 passed, `login` 7 passed, `acceptance` 3 passed and 2 skipped (the opt-in fault cases). Fault runs during P6-18: `E2E_OUTAGE=1` 1 passed, `E2E_TOOL_TIMEOUT=1` 1 passed (warm Python server). Demo (Host 4011, Python stopped): `screens` 3 passed. axe WCAG 2.2 AA 0 violations at 375, 768, 1024 and 1280 px on every screen for the three roles, live and demo, and on Login.
- Host: typecheck exit 0; `npm test` 32 suites `672 passed, 1 skipped`; `npm run test:db` 9 passed.
- Python: black 188 files unchanged; flake8 0; mypy 0 issues in 188 files; pytest `1185 passed, 311 skipped`; integration on the `_test` stores `297 passed, 1 skipped` (the final-gate case is opt-in through `DATAMIND_FINAL_GATE`); `verify_dataset --profile dev` 5 PASS; `check_consistency --profile dev` 7 checks at 0; model `churn-rf-ds-6f4f387c9517-v1` loaded, `/health/ready` 200 with postgres and mongodb up; `contract:verify` `26 passed, 0 failed -> CONFORMS`.
- Security: staged-diff secret scan 0 hits; the production bundle calls the same origin only (the React Router internal `http://localhost` URL-parse base and its sessionStorage view-transition state are noted, neither is a request or app storage); no tracked `.env`; 34 run logs 0 secret hits.
- Preserved: MCP contract SHA-256 `df6b40b03e8e38a5a1219d6620bf8b7ea0c310bd96fc209a77935f6c1fe4fdf0`; `main` `1922ef6`, `feat/phase3-data` `577cc8d`, `feat/phase4-mcp-tools` `9486ccb`, `feat/phase5-ml` `0dfc80c`, `feat/python-mcp-server` `d981059`, `docs/contract-decisions-and-roadmap` `385d385`, `origin/feat/fe-foundation` `ef879e7`; no change since `e4debd0` under `host/prisma`, `server/migrations`, `server/models`, `docs/ml` or `docs/contracts`; Host users 3 (roles and active flags unchanged); 50 stored predictions (high 7, medium 11, low 32).
- Observations: the Host logs a request abandoned by the browser (client disconnected on `/api/v1/analytics/overview`) as an error-level 500 `INTERNAL_SERVER_ERROR`; pre-existing and cosmetic, not changed (no Host change in this cycle); a follow-up is recommended. Redis was not running locally, so the Host used the in-memory rate-limit fallback and logged warnings.
- Docs: `docs/phase6/PHASE6_FINAL_REPORT.md` (new); `docs/phase6/PHASE6_READINESS_REPORT.md` (final outcome); `IMPLEMENTATION_PLAN.md` (Phase 6 status); `ARCHITECTURE.md` section 9 (as built); `docs/frontend/SCREENS.md` (final-gate line); `client/README.md` (live, fault and demo e2e). `docs/foundation.md` already describes the five CI jobs.
- Status: P6-18 Completed (5); P6-01 Blocked Pending Provider Authorization (3, 0 earned); P6-02 Not Verified, Blocked Pending GitHub Authorization (3, 0 earned). Phase 6 62/68 (91.2%).
- Open: provider authorisation (OD-P6-5), GitHub push and CI run (W-08, OD-P6-14), academic supervisor approval (OD-P6-15), admin audit persistence decision. No Phase 7 work started.
- Progress after entry: complete project 80.1% (245/306 points).

### 2026-12-26: Phase 6 Stage 5: P6-02 Python 3.11 conformance CI job prepared (local validation only)
- Branch/ref: `feat/phase6-ui`, local only (W-08), on `266f063`. No fetch, pull, push, PR or GitHub Actions run.
- Workflow: new job `python-conformance-ci` in `.github/workflows/ci.yml`, appended after the existing jobs. The file still starts with the previous text byte for byte; `python-server-ci`, `node-host-ci`, `node-host-db-ci` and `react-client-ci` parse identical to `HEAD` (PyYAML 6.0.5 from `server\.venv`), as do `on`, `permissions` and `concurrency`. Pins: `actions/checkout@v6`, `actions/setup-python@v6` (3.11, pip cache), `actions/setup-node@v6` (24.x, npm cache), services `postgres:16` and `mongo:8.0` with health checks, `server/requirements-dev.txt` (pytest 8.3.5, flake8 7.2.0, black 25.1.0, mypy 1.15.0, numpy 2.4.6, scipy 1.17.1, scikit-learn 1.9.1, joblib 1.6.0). No Windows path, user credential, committed `.env`, dataset or model binary; no `secrets.*` context. Steps: install; `provision.py ensure-secrets`, `bootstrap`, `write-env` with `DM_DEVTOOLS` under `$RUNNER_TEMP`, throwaway superuser and Mongo root passwords for the CI containers only, every generated value masked; migrate and `mongo_setup` (test); `reset_dataset --profile test` (seed 20261223, as-of 2026-12-23, 2,000 customers); `verify_dataset` and `check_consistency` (test); `ml.train --profile test` into temporary directories; `scripts.ci_compare_model`; `npm ci` and `contract:verify` against the Python server on a free port with a generated, masked 64-character `INTERNAL_SERVICE_SECRET`; the destructive integration tests last.
- New script `server/scripts/ci_compare_model.py`: fails (exit 1) on any difference in model version, dataset reference, feature schema, candidate, model type, training counts, bands, confusion matrix or holdout metrics (floats within 1e-9); artifact SHA-256 and library versions are informational only; exit 2 on a usage or file error. Tests `server/tests/test_ci_compare_model.py`: `9 passed` (one seeded property over 100 cases: any changed numeric leaf gives exactly one FAIL line naming it).
- Local equivalent (Python 3.12.10, `server\.venv`, local `_test` targets; output masked, 0 secret hits in every run): `migrate --profile test` "up to date"; `mongo_setup --profile test` exit 0; `reset_dataset --profile test ... --customers 2000` exit 0 in 150 s (customers 2000, subscriptions 6870, transactions 15260, events 395311, `dataset_checksum 6f4f387c95176fbcd383a77be7490ae77a7a9573ed5a5f48b63940b1673bbae5`, equal to the committed metadata); `verify_dataset` 5 PASS; `check_consistency` 7 checks at 0; `ml.train --profile test` into `%TEMP%` exit 0 in 232 s (`churn-rf-ds-6f4f387c9517-v1`, rf, threshold 0.1808, holdout PR-AUC 0.379, ROC-AUC 0.906, F1 0.500); `ci_compare_model` 10 fields compared, 0 failures, artifact SHA-256 equal on 3.12; Python server on port 8010 against the test stores with the temporary model, `contract:verify --url http://localhost:8010/mcp` exit 0, `26 passed, 0 failed, 0 warnings -> CONFORMS`, secret and URLs absent from the report and server log; `pytest tests/integration` with the destructive variables `297 passed, 1 skipped` (final gate, opt-in).
- Python gate: black 188 files unchanged, flake8 0, mypy 0 issues in 188 files, pytest `1477 passed, 19 skipped` (the destructive variables were still loaded in the shell, so this run also covered the destructive suite; 1496 collected = the previous 1176 passed and 311 skipped plus 9 new tests).
- Not verified until a GitHub run: the YAML on GitHub's parser and runner; service start-up and health checks; `provision.py` on Linux; Python 3.11 reproducing the same holdout metrics and dataset (the artifact SHA-256 may differ and is informational); `localhost` resolution for Node 24 on the runner; job duration within 45 minutes.
- Unchanged: MCP contract SHA-256 `df6b40b03e8e38a5a1219d6620bf8b7ea0c310bd96fc209a77935f6c1fe4fdf0`; `server/models/churn/churn-rf-ds-6f4f387c9517-v1.json` and `docs/ml/*`; no schema, migration or dev dataset change; no scoring batch; no paid provider. The local `_test` stores were rebuilt by the reset and the destructive suite, as in every destructive run.
- Docs: `docs/foundation.md` (CI workflow: five jobs, the new job's steps and the Python 3.11 artifact caveat).
- Status: P6-02 (3 points) Not Verified — Blocked Pending GitHub Authorization (W-08), 0 points earned. Progress 245/306 (80.1%).
- Next: task 5.3 final gate; the job is confirmed only by a GitHub Actions run after the Project Owner authorises the GitHub boundary.

### 2026-12-26: Phase 6 Stage 5: P6-01 recorded as Blocked Pending Provider Authorization
- Branch/ref: `feat/phase6-ui`, local only (W-08), on `266f063`; records only, no code. Part of the P6-02 commit.
- Assessment (names and counts only, no value printed or copied): `host/.env` holds `LLM_PROVIDER=local-rule` and `LLM_TIMEOUT_MS`, and no `LLM_API_KEY`; `host/.env.example` holds only a placeholder; the process environment has 0 `LLM_*` variables; `E:\MCP-FYP\.devtools\secrets` holds only `dev-db.env` and `host-seed.env`. No hosted provider is authorised.
- Status: P6-01 (3 points) Blocked Pending Provider Authorization, 0 points earned. Status counts: Blocked 0 to 1, Not Started 21 to 20; points unchanged at 245/306.
- To unblock (OD-P6-5): the Project Owner chooses one supported provider (`openai`, `groq`, `openrouter`, `ollama` or `gemini`), puts a real key in the git-ignored `host/.env` and authorises paid usage. Until then `local-rule` stays the default and is labelled an offline baseline. No placeholder credential was added anywhere.
- Knock-on: P7-04 and P7-05 depend on P6-01.
- Progress after entry: complete project 80.1% (245/306 points).

### 2026-12-26: Phase 6 Stage 5: P6-18 responsive, accessibility and three-role acceptance
- Branch/ref: `feat/phase6-ui`, local only (W-08), on `e4debd0`; this entry is part of the P6-18 commit.
- Defects found and fixed: text inputs had no visible keyboard focus (Tailwind 4 `focus:outline-none` cancelled `focus-visible` in `Field`, Churn, Predict, Customers, History, Traces and Workspace; source guard test `src/styles/focus.test.ts`); the Customers search debounce reset the page on mount; Query History kept showing Running after a cancel (it now polls every 2 s while a session is running); `e2e/login.spec.ts` expected an offline-only notice in live mode.
- Offline client gate: `vitest` 28 files `437 passed`; format check, lint 0 warnings, typecheck and build exit 0. Playwright without a Host `17 passed, 11 skipped` (live-only).
- Live (Python MCP 8010 with the model, real Host 4010, `vite preview` proxy): `e2e/screens.spec.ts` `3 passed` (three roles, sign-out); `e2e/login.spec.ts` `7 passed` (offline also 7); `e2e/auth.spec.ts` `3 passed`; new `e2e/acceptance.spec.ts` `3 passed, 2 skipped` (the fault cases, by design): DATA_ANALYST and ADMIN get 10 stored trace frames with tools `get_customer_metrics` > `search_activity_logs` > `predict_churn`, VIEWER 7 frames with `get_customer_metrics` only; customers 2,000 in total, the high-risk page has 25 rows and its CSV equals the visible masked rows; own-account admin mutations return 422 `SELF_*` for ADMIN and 403 for the other roles; keyboard: skip link, sidebar, focus moves to main, focus trap in the 768 px drawer and the admin dialogs; cancel and the two interruption cases end correctly and can be retried.
- Fault runs: `E2E_OUTAGE=1` `1 passed` (503 `MCP_UNAVAILABLE`, safe message, "Try again"); `E2E_TOOL_TIMEOUT=1` with `MCP_TIMEOUT_MS=100` `1 passed` against a warm Python server. The first try failed because cold-start tool discovery took about 1.2 s; precondition: run it against a warm Python server.
- Demo mode (Python stopped, Host 4011 with `DEMO_FALLBACK_MODE=true`): `e2e/screens.spec.ts` `3 passed`.
- axe WCAG 2.2 AA: 0 violations at 375, 768, 1024 and 1280 px on every screen for every role, live and demo, and on Login. The Overview and Churn charts each have a working "Show data table" alternative.
- Data unchanged: users 3 with their original roles, all active; 50 stored predictions (high 7, medium 11, low 32). MCP contract SHA-256 `df6b40b03e8e38a5a1219d6620bf8b7ea0c310bd96fc209a77935f6c1fe4fdf0` unchanged; nothing changed under `host/`, `server/` or `docs/contracts/`. Log secret scan of every run 0 hits.
- Known limitations: the SSE stream carries no session id, so an answer is linked to its Host session by exact or masked title; two identical questions within 5 minutes are told apart only by creation time and the set of sessions already linked; the masked-title path is covered by unit tests only. Admin audit is structured log events only, not persisted; no audit history is shown.
- Docs: `docs/frontend/SCREENS.md` (P6-18 acceptance section).
- Status: P6-18 Completed. Progress 245/306 (80.1%).
- Next: Stage 5 remainder (P6-02 at the GitHub boundary, final gate) after Project Owner review.

### 2026-12-26: Phase 6 Stage 4 checkpoint (seven screens complete; awaiting Project Owner review)
- Branch/ref: `feat/phase6-ui` at `cba5a24`, local only (W-08). Stage 4 commits: `5a59456` (P6-12), `e7b580e` (P6-13), `5f1cfad` (P6-14), `516d318` (P6-15), `26a0704` (P6-16), `cba5a24` (P6-17), and this record.
- 1 Client: fresh `npm ci`, `npm audit` and `npm audit --omit=dev` 0 vulnerabilities; format check, lint 0 warnings, typecheck, `vitest` 27 files `432 passed` (Stage 3: 341), `vite build` exit 0. Playwright without a Host `15 passed` (shell, Login, chart harness).
- 2 Gates: Python black 186 unchanged, flake8 0, mypy 0 (186 files), pytest `1176 passed, 311 skipped`; Host typecheck exit 0, `npm test` 32 suites `672 passed, 1 skipped`, `npm run test:db` 9 passed. Unchanged from Stage 3.
- 3, 5 Browser, three roles, live (Python 8010 with the model, Host 4010, `vite preview` proxy): `e2e/screens.spec.ts` `3 passed` (one sign-in per role; every screen; axe WCAG 2.2 AA 0 violations and no horizontal overflow at 375, 768 and 1280 px on all seven screens) and the Stage 3 `e2e/auth.spec.ts` `3 passed` again (fresh Host instance for the login rate limit).
- 4 Stitch mappings: all eight folders mapped in `docs/frontend/SCREENS.md` (built elements, omitted illustrative elements, contract gaps); Login from Stage 3. Full-page 1280 px screenshots of the eight screens against the real Host were compared with each folder's `screen.png`: same layout order (header, KPI row, chart grid, lists) with real values in place of the Stitch figures.
- 6 Demo mode separately: Host on 4011 with `DEMO_FALLBACK_MODE=true` and Python stopped, `E2E_HOST_MODE=demo` `3 passed`: demo notice on every page, `dataMode: demo` on overview, model metrics not trained, no Random Forest claim, no question asked and no user changed in demo mode (D29); demo Host log 0 server errors.
- 7 Same origin: no request to another origin on any screen (recorded in every live run); production bundle has no reference to `/internal/v1`, `/mcp`, the Host or Python ports, `EventSource`, `WebSocket`, `XMLHttpRequest`, `localStorage`, `indexedDB`, `document.cookie` or `credentials: 'include'` (new absolute URLs in the bundle are documentation links in Recharts' Redux error messages).
- 8 Storage: web storage empty after every live walk; Stage 3 token checks (memory only, HttpOnly `dm_rt`) passed again.
- 9 PII: customer tables and both CSV exports contain masked emails only (checked on real data); admin emails are shown to ADMIN only (contract); answers re-mask email-like columns; Host, demo Host and Python logs of every run 0 secret hits.
- 10 Real values: Overview KPIs, customer rows and totals, churn bands and the model metrics on screen equal the Host responses captured in the browser; the charts are drawn from those responses; `sourceCounts.model` stays 50 (no scoring batch).
- 11 MCP contract SHA-256 `df6b40b03e8e38a5a1219d6620bf8b7ea0c310bd96fc209a77935f6c1fe4fdf0`, unchanged; Stage 4 changed nothing under `host/`, `server/`, `docs/contracts/` or `design-preference/`.
- 12 Stage 3 foundation tests all pass (`http`, `session`, `sse`, `contract`, `auth`, charts, tables, tokens, headers); the placeholder route assertion was replaced by per-screen heading checks and a check that no placeholder is left.
- 13 P6-18 Not Started; P6-01 deferred; P6-02 not started (GitHub boundary).
- Host database: schema unchanged (6 tables, 57 columns, 15 constraints, 21 indexes, 3 migrations); rows grew from the Stage 4 questions and sign-ins only (query_sessions 7 to 36, query_session_events 0 to 203, mcp_tool_audit_logs 12 to 41, refresh_tokens 20 to 61); users still 3 with their original roles and all active; `pg_dump` backup taken before the admin run. Business stores not written (50 stored predictions).
- Docs: `docs/frontend/SCREENS.md` (new), `ARCHITECTURE.md` (screens section, layout, testing), `DECISIONS.md` (D27 to D31), `client/README.md`.
- Known limitations: no session id in the stream (title matching, D27); answers not stored; no session-list filters or tool counts; no customer subscription filter, spending history or per-driver churn explanation; no feature-importance values; admin audit in logs only; scatter answers shown as tables.
- Blockers: P6-02 cannot be verified before the GitHub boundary (W-08); P6-01 deferred; Supervisor approval pending; admin audit persistence decision open.
- Progress 240/306 (78.4%).
- Next: Project Owner review of Stage 4; Stage 5 (P6-18, P6-02, final gate) only after approval.

### 2026-12-26: Phase 6 Stage 4: P6-17 Settings and administration
- Branch/ref: `feat/phase6-ui`, local only (W-08), on `26a0704`; this entry is part of the P6-17 commit.
- Screen (Stitch `settings`, with the P6-07 administration section in the same visual language): your account (email and role from the session, how the session is held); analytics configuration from `GET /analytics/capabilities` for every role (data mode, LLM provider, MCP contract version, tools for the role, question, step, time, row and date-range limits); service connectivity for ADMIN from `GET /system/status` (component state and latency, LLM provider and configuration, dataset, model); user administration for ADMIN (`/admin/users*`): status and role filters sent to the Host, cursor pages, table of email, role, status, created and updated; "Create user" dialog (email, initial password with show/hide, role; validated before the request; the password is sent once, cleared after the request and never shown or logged), "Change role" and "Deactivate"/"Reactivate" behind confirmation dialogs that state the effects (deactivation keeps the account and revokes its sessions; an issued access token expires within 15 minutes; a role change applies from the next token); the own row offers no actions; no deletion exists. Errors use the Host's issue codes (`SELF_ROLE_CHANGE`, `SELF_DEACTIVATION`, `LAST_ACTIVE_ADMIN`) and error codes (409, 404, 400), never server text; lists refetch after every successful change; toasts confirm.
- Admin audit limitation (Stage 3 finding): the section says that changes are written to the Host's structured logs as audit events and that there is no audit table, so no change history is shown. No migration or table was added.
- Not shown (no API, OD-P6-12): full name, "ENTERPRISE ADMIN", notification toggles, application preferences (time range, theme, auto-refresh, export format), Vault/TLS/SOC2 claims, "Enterprise LLM Gateway", "Claude 3.5 Sonnet / GPT-4o", "Save Changes". No control claims to persist a preference.
- Stage 3 placeholder removed: `pages/ScreenPlaceholder.tsx` is deleted (all seven screens are built); the route test now also checks that no placeholder text is left.
- Tests: `settings.test.tsx` 13 (error mapping, account and capabilities for every role, no admin section or admin/status requests for DATA_ANALYST and VIEWER, no inert controls or invented claims, connectivity, own row without actions and the audit note, create with validation and no password left on screen, duplicate email, role change with refresh, deactivate and reactivate with confirmation and no delete, last-active-admin refusal, Host-side filters); `vitest` 27 files `432 passed`; format, lint 0, typecheck, build exit 0.
- Real Host (`e2e/screens.spec.ts`, live): DATA_ANALYST and VIEWER see no administration and make no admin or status request; ADMIN sees connectivity and the three seed users, no actions on their own row and the audit note; creating a user with an existing email gets 409 and the safe message (nothing written); the VIEWER seed account was changed to DATA_ANALYST and back, deactivated and reactivated (all 200; Host log has the matching `admin_user_*` audit events); afterwards the Host DB still has 3 users, all with their original role and active (checked read-only); a `pg_dump` backup of `datamind_host` was taken before the run. axe 0 and no overflow at 375/768/1280 px.
- Status: P6-17 Completed. Progress 240/306 (78.4%).
- Next: Stage 4 checkpoint.

### 2026-12-26: Phase 6 Stage 4: P6-16 Churn Prediction
- Branch/ref: `feat/phase6-ui`, local only (W-08), on `516d318`; this entry is part of the P6-16 commit.
- Screen (Stitch `churn_prediction`): header with `dataMode`, model version, algorithm (`RandomForestClassifier`), synthetic-data badge and as-of date; risk-band KPIs from `GET /churn/overview` (customers evaluated with the model/Rule_V1 split, high, medium, low with shares) and a source note (Rule_V1 is a fixed rule, not a prediction); probability histogram of the stored predictions only (with their count; empty state "No stored model predictions" when the Host sends `null`); risk-by-segment stacked bars; label definition, dataset version and training time; model performance from `GET /churn/model-metrics` (holdout PR-AUC 0.379, ROC-AUC 0.906, F1 0.500, recall 78.95%, precision 36.59%, accuracy 87.50%, i.e. the recorded 0.7895 and 0.3659 at full precision; holdout 240, training 958, 5-fold cross-validation; decision threshold 0.1808, medium from 0.0904, high from 0.1808; confusion matrix 15/4/26/195) with a fixed notice that the evaluation is on synthetic data, is not production performance and that probabilities are not calibrated; model selection table of the six cross-validation candidates as recorded; feature importance as ranked names and method only (no values, OD-P6-10); customers at highest risk (`topAtRisk`, stored predictions) with a labelled list-only id filter and masked-safe CSV export (formula guard tested with a company name starting with `=`), shown as permission-denied for VIEWER (field rule); on-demand scoring (`POST /churn/predict`, ADMIN and DATA_ANALYST) with id validation before any request, results, not-found list and "computed on request, not stored".
- Demo mode: the bands are described as a fixed demo formula, not the trained model; model metrics show the not-trained state; no Random Forest claims.
- Not built (no data or API): "XGBoost Classifier · 30d Horizon", "Model v4.2.1", "Retrain Model", "Run Churn Scan", "HEALTHY", the invented metrics, SHAP values, "Top Risk Driver", "Recommended Retention Action". No scoring batch was run.
- Tests: `churn.test.tsx` 12 (id parsing, bands, real metrics with synthetic and calibration notices, no invented terms, ranked features without values, candidates, histogram, VIEWER restrictions, ranked list, filter and CSV with formula guard, scoring and not-found, validation before request, model-unavailable scoring, demo mode, empty histogram); `vitest` 26 files, all passing; format, lint 0, typecheck, build exit 0.
- Real Host (`e2e/screens.spec.ts`, live, three roles): evaluated total and high band equal the captured `/churn/overview` response; `sourceCounts.model` is 50 (development scoring coverage unchanged); the metrics on screen are 0.379, 0.906, 0.500, 78.95%, 36.59% with holdout 240, training 958 and 5 folds; `days_to_renewal` ranked first; no XGBoost, Retrain or Churn Scan text; VIEWER gets `topAtRisk` null, the permission state and no scoring panel; DATA_ANALYST and ADMIN see one row per `topAtRisk` entry and scored a real customer plus an unknown id (200, prediction shown, unknown id listed as not found); axe 0 and no overflow at 375/768/1280 px.
- Status: P6-16 Completed. Progress 237/306 (77.5%).
- Next: P6-17 (Settings and administration).

### 2026-12-26: Phase 6 Stage 4: P6-15 Customer Analytics
- Branch/ref: `feat/phase6-ui`, local only (W-08), on `5f1cfad`; this entry is part of the P6-15 commit.
- Screen (Stitch `customer_analytics`): header with `dataMode`, total and as-of date; search (customer id prefix or company name, debounced) and filters for segment (plan tier), industry, region, status and risk level, plus a sort selector, all sent to `GET /customers` (Host-side, all customers); server-side header sorting on the contract sort keys only; pages of 25. Columns: customer id, company (button that opens the detail) with the server-abbreviated contact name, masked email, segment, subscription, total spending, last activity, churn probability, risk level with the per-customer source badge.
- Churn source per customer (OD-P6-11): `model` rows show the stored prediction of `churn-rf-ds-6f4f387c9517-v1` (VIEWER: "Hidden for your role", the field rule nulls it); `rule` rows show "Rule_V1 band" and never a probability. VIEWER is not offered the probability sort (contract: forbidden).
- Detail panel (`GET /customers/{id}`): spending, monthly spend, support tickets, last login, seats, tenure, purchases, usage score, masked contact, industry, region, status, signup, login frequency; subscription (type, term, price, status, start, end); churn block: model (probability, will churn, model version, scoring time, "synthetic data, 90-day horizon, scores are not calibrated likelihoods") or Rule_V1 (stated as a rule band, not a machine-learning prediction, no probability). Activity (`GET /customers/{id}/activity`, ADMIN and DATA_ANALYST): event counts and the latest 20 events with up to four metadata values (email-like values re-masked); VIEWER sees the permission state and no request is made.
- CSV export (OD-P6-12): `lib/csv.ts`, client-side only, the rows of the current page and the table's columns, masked emails, Rule_V1 rows without a probability; formula injection neutralised (leading `= + - @` tab or CR gets an apostrophe), quoting per RFC 4180, CRLF, UTF-8 BOM, safe file name, temporary object URL (no request, nothing stored).
- Not built (no API, OD-P6-12): "Run Churn Scan", "ML Churn Risk Breakdown" per-driver percentages, "Spending History", the subscription filter (the list query has no subscription parameter), "12,480 customer records synced", full emails.
- Tests: `customers.test.tsx` 12 (per-source probability rule, masked rows, VIEWER rules, search/filters/sort/page sent to the Host, model and Rule_V1 details, activity forbidden for VIEWER with no request, CSV content, empty, permission and safe error states, demo label), `csv.test.ts` 14; `vitest` 25 files, all passing; format, lint 0, typecheck, build.
- Real Host (`e2e/screens.spec.ts`, live, three roles): first row and total equal the captured `/customers` response; no unmasked email in the table; for the first ten rows the Rule_V1 rows show "Rule_V1 band" with a null probability in the response, model rows the response's probability (VIEWER: hidden, null in the response); Host search returns the searched company first; detail panel opens; DATA_ANALYST and ADMIN see activity, VIEWER sees the permission state and never requests it; the downloaded CSV has one line per displayed row and no unmasked email; axe 0 and no overflow at 375/768/1280 px.
- Status: P6-15 Completed. Progress 234/306 (76.5%).
- Next: P6-16 (Churn Prediction).

### 2026-12-26: Phase 6 Stage 4: P6-14 Overview Dashboard
- Branch/ref: `feat/phase6-ui`, local only (W-08), on `e7b580e`; this entry is part of the P6-14 commit.
- Screen (Stitch `overview_dashboard`): header with the response's `dataMode` badge and as-of date and a "New AI question" link; KPI cards from `GET /analytics/overview` (total with churned and inactive, active with share, at risk, predicted churn rate with its basis: the customers with a stored prediction, or "no stored model predictions"); revenue area chart with current MRR; customer segmentation donut by plan tier; daily activity lines per event type actually present; churn risk donut in band colours with the per-customer source split (model vs Rule_V1, labelled as a rule band, not a prediction), model version and scoring time; churn model card from `GET /churn/model-metrics` (version, algorithm, synthetic-data badge, holdout PR-AUC and ROC-AUC, holdout size, "not production performance"; not-trained state); recent AI questions linked to their traces; system status (component state and latency, dataset, LLM provider) for ADMIN only, never requested for other roles.
- Not shown because no API provides them (OD-P6-11/12): personal greeting and title, "LAST SYNC", KPI deltas, ARR, MRR/ARR toggle, "MODEL: XGBOOST-CHURN-V4", "Predicted 30-day cohort risk" (the model horizon is 90 days), "LIVE STREAM" system activity, connectivity chips for non-admins.
- Every chart has its table alternative and accessible summary; empty states for empty months, activity and bands; a failed overview shows the safe error with a reference id.
- Test infrastructure: lazy screen chunks now import Recharts, so their first import in a test file can take seconds under parallel load; Testing Library's async timeout is 8 s and the Vitest test timeout 30 s. No assertion changed.
- Tests: `overview.test.tsx` 8 (KPIs equal the contract example values, charts and tables, model card, recent questions, system status ADMIN-only with no request for other roles, demo labels and not-trained model in demo mode, empty states, safe error); `vitest` 23 files `381 passed`; format, lint 0, typecheck, build exit 0.
- Real Host (`e2e/screens.spec.ts`, live, three roles): the KPI values on screen equal the Host's `/analytics/overview` response captured in the browser (total, active, at risk, Rule_V1 count); `dataMode` live and "Live data" shown, no demo note; revenue and risk charts drawn; model card shows `churn-rf-ds-6f4f387c9517-v1`, synthetic data and PR-AUC 0.379; system status visible to ADMIN only and not requested by DATA_ANALYST or VIEWER; axe 0 and no overflow at 375/768/1280 px.
- Status: P6-14 Completed. Progress 231/306 (75.5%).
- Next: P6-15 (Customer Analytics).

### 2026-12-26: Phase 6 Stage 4: P6-13 Query History and Execution Traces
- Branch/ref: `feat/phase6-ui`, local only (W-08), on `5a59456`; this entry is part of the P6-13 commit.
- Query History (Stitch `query_history`): the user's own sessions (`GET /analytics/sessions`, owner only for every role) in an accessible table: masked question, safe error text from the stored error code, start time (UTC), status badge, duration from `finishedAt - createdAt`, "View trace" link (replaces "Reopen Result": answers are not stored); cursor pages of 20 with Previous/Next; search and status filter on the loaded page only, labelled as such (the Host has no filter parameters, OD-P6-11); loading, empty, no-match and safe error states. Omitted Stitch values without data: "142 Total Queries", per-row tool counts and data sources (not in the list response), date-range and data-source filters.
- Execution Traces (Stitch `execution_traces`): session selector of recent sessions, `/traces` opens the newest; question (masked, as stored) with a note that the answer text is not stored; summary tiles from `GET /analytics/sessions/{id}` (run time, tool-call count with unsuccessful calls, distinct tools, status with safe error text); stage strip built from the stages actually observed; timeline of the stored events from `GET /analytics/sessions/{id}/trace` (progress, each MCP tool call with step, status, duration and summary, completed or error marker with status and code); 100-event truncation notice; sessions recorded before P6-06 list their audit tool calls instead. A 404 (another user's or an unknown session, ADMIN included) is shown as "Session not found"; a malformed id never reaches the Host. Not shown because the Host never returns them: trace ids like `TR-8942`, a fixed 10-stage pipeline, PARAMETERS and OUTPUT PREVIEW, context tokens, model names.
- Workspace improvement found on the real Host: a 13-digit number in a question was masked in the stored title as `[CARD ****2679]`, so the exact-title link from an answer to its session failed. `titleMatches` now treats the Host's masking placeholders as wildcards (literal pieces in order, no regular expression built from Host text, 255-character cut handled).
- Router: a route-level lazy object shared by `/traces` and `/traces/:sessionId` was mutated by React Router across routers (test isolation failure); each route now gets its own lazy definition.
- Tests: `history.test.tsx` 13 (formatting, table, loaded-page filters with no extra request, cursor pages, empty, safe error, stored timeline in order, no parameters shown, 404 not found, invalid id not sent, newest session, pre-trace sessions, selector, no sessions), workspace matcher test; `vitest` 22 files, all passing; lint 0, typecheck, build.
- Real Host (`e2e/screens.spec.ts`, live, one sign-in per role in the order DATA_ANALYST, VIEWER, ADMIN): each role asked a question, followed "View execution trace" to its stored trace (question accepted, real `get_customer_metrics` call, answer sent, status completed), found the session in Query History as Completed; VIEWER and ADMIN opening the other users' sessions got Host 404 and "Session not found" (owner-only holds for ADMIN); axe 0 violations and no overflow at 375/768/1280 px on both screens (an accessible-name mismatch on the trace links was found and fixed).
- Status: P6-13 Completed. Progress 228/306 (74.5%).
- Next: P6-14 (Overview Dashboard).

### 2026-12-26: Phase 6 Stage 4: P6-12 AI Analytics Workspace
- Branch/ref: `feat/phase6-ui`, local only (W-08), on `ce74551`; this entry is part of the P6-12 commit. Stage 4 authorised by the Project Owner (Stage 3 approved).
- Screen (Stitch `ai_analytics_workspace`): composer (textarea, Enter sends, Shift+Enter new line, character limit from `capabilities.limits.maxQuestionChars`), the five Stitch suggested questions (static copy), conversation of question and "AI Analyst Response" cards, status pill ("Running", "Completed in <measured time> • <n> MCP tool calls", "Failed after", "Cancelled after"), live progress text, "MCP tool execution" panel with one `ToolCallPill` per real tool call (step, status word and colour, duration, summary) and the step in progress, executive summary with the Host's `[unverified]` markers kept and highlighted, chart from `chartConfig` (bar, line, area, pie through the P6-11 wrappers; scatter shown as a table), answer table (`DataTable`, email-like columns re-masked), demo label when `meta.demoFallbackMode`, provider badge, Cancel (aborts the fetch; the Host records the session as aborted), Try again / Ask again, Copy response (Clipboard API only where available), "View execution trace" link, recent sessions panel and the tools allowed for the role (from `/analytics/capabilities`).
- Data flow: `useConversation` drives the Stage 3 `streamAnalyticsQuery` (same-origin POST, Bearer, one refresh and one retry on 401, strict frame validation, malformed or unknown frames fail closed); state is in the page only. Illustrative Stitch content (fixed KPIs, invented accounts, data-source panel, "3 Data Sources Indexed") is not shown (OD-P6-12).
- Contract gap recorded: the stream does not carry the Host session id, so a turn is linked to its session only when the refreshed session list has a session with exactly the same (masked, collapsed) title around the same time; otherwise the card links to Query History. Answers are not stored by the Host, so a past answer cannot be reopened.
- Fix found while wiring: `AnalyticsQueryBody.dateRange` used `start`/`end`; the contract has `startDate`/`endDate` (not yet sent by any caller). `ApiError` now keeps `details.issues` as allow-listed path and code pairs (messages dropped) for P6-17.
- Shell: a persistent demo notice on every page when `/analytics/capabilities` reports demo mode. `PageHeader` and `DataModeBadge` shared components. Build: Recharts stays in a lazily loaded chunk; `chunkSizeWarningLimit` 600 (a manual chunk group made Rolldown preload the chart chunk everywhere, so it was not used).
- Tests: `workspace.test.tsx` 18 (adapters, streaming with tool calls and timing, session link, running and cancel, safe error with retry, error frame, malformed frame, demo label, length limit, copy, keyboard, 401 refresh during a question); the route test now checks every screen heading instead of the placeholder text. `vitest` 21 files `359 passed`; format, lint 0, typecheck, build exit 0.
- Real Host (Python 8010 with the model, Host live 4010, `vite preview` proxy, `e2e/screens.spec.ts`): ADMIN, DATA_ANALYST and VIEWER each asked a real question; SSE response, completed with real `get_customer_metrics` calls, summary, VIEWER without `predict_churn` in its tools, answer linked to its session, axe WCAG 2.2 AA 0 violations and no horizontal overflow at 375/768/1280 px (a grid without `grid-cols-1` overflowed at 375 px; fixed), no request to another origin, empty web storage, no console output.
- Status: P6-12 Completed. Progress 223/306 (72.9%).
- Next: P6-13 (Query History and Execution Traces).

### 2026-12-26: Phase 6 Stage 3 checkpoint (frontend foundation complete; awaiting Project Owner review)
- Branch/ref: `feat/phase6-ui` at `4ad27b6`, local only (W-08). Stage 3 commits: `cc83e26` (P6-08), `ed89915` (P6-09), `c063c65` (P6-10), `4ad27b6` (P6-11), and this record.
- Task mapping used (prompt and spec `tasks.md`): P6-08 foundation, primitives, state views, toasts, responsive shell, CI; P6-09 fonts, seven-entry navigation and eight routes as placeholders, formatters, badges, chart foundation; P6-10 API client, session and refresh, schemas, endpoints and query hooks, route guards (`RequireAuth` here rather than P6-08), Login, SSE stream reader as a library (the AI Workspace screen stays P6-12); P6-11 data table and chart wrappers with table alternatives.
- 1 Build: fresh `npm ci` (345 packages), `npm audit` and `npm audit --omit=dev` 0 vulnerabilities; format check, lint 0 warnings, typecheck, `vitest` 20 files `341 passed`, `vite build` exit 0.
- 2 to 8, 12 Real Host (no mocks; Python on 8010 with the model, Host live on 4010, `vite preview` proxy, `e2e/auth.spec.ts` with the seed passwords from the local secret file, never printed): `3 passed`. One form sign-in per role (Host log: 3 logins); token not in storage, cookie or URL; `dm_rt` `httpOnly: true`, path `/api/v1/auth`, SameSite Lax, not sent to data routes; reload restores with exactly one `/auth/refresh`; three tabs restoring at once each send one refresh and all stay signed in (Host grace window); sign-out 200, cookie cleared, protected path goes to Login; a replaced cookie gives a safe signed-out state with the return path; replaying a rotated cookie after the grace window shows the reuse notice (Host logged `refresh_token_reuse_detected` once). Per-tab deduplication of concurrent refreshes is proven by `session.test.ts` (five failing requests, one `/auth/refresh`); the production build cannot be made to expire a token on demand, so the live check covers one refresh per tab. Roles: real responses of 13 endpoints parsed with the client schemas; activity for ADMIN and DATA_ANALYST, 403 `FORBIDDEN_ROLE` for VIEWER; system status and admin users for ADMIN only, 403 for the other two (5 403s in the Host log); each role sees its own email and role badge only.
- 9 Contract validation: `contract.test.ts` parses every REST contract 1.0.0 example and compares 14 enums and the MCP `finalResponse`/`sseEvents` keys; the live run parses real Host responses with the same strict schemas.
- 10 Stream parser: `sse.test.ts` 28 passed (byte-by-byte and other chunk sizes give identical frames, UTF-8 split inside a character, CR/CRLF incl. a CR at a chunk end, comments, malformed and unknown frames, error frame, interruption, abort, connection drop, 401 with one refresh and one retry).
- 11 Charts and tables: `dataTable.test.tsx` 18 and `charts.test.tsx` 8 with MSW contract examples through the real hooks; chart harness in Chromium under the production CSP and Trusted Types `6 passed` (five charts drawn, no console output, tooltip, table toggle, keyboard sort, masked emails, 375/768/1280 px, axe 0).
- 12 Same origin: production bundle has no reference to `/internal/v1`, `/mcp`, ports 4000/4010/8000/8010, `EventSource`, `WebSocket`, `XMLHttpRequest`, `localStorage`, `indexedDB`, `document.cookie` or `credentials: 'include'`; its absolute URLs are library constants (`http://localhost` as React Router's URL parsing base, schema and docs links). `sessionStorage` appears only in React Router's view-transition persistence, which writes only when view transitions are used (they are not; the live run found storage empty). The e2e check found no request to another origin.
- 13 Gates: Python black 186 unchanged, flake8 0, mypy 0 (186 files), pytest `1176 passed, 311 skipped`; Host typecheck exit 0, `npm test` 32 suites `672 passed, 1 skipped`, `npm run test:db` on `datamind_host_test` 9 passed. Server and Host logs of every run: 0 secret hits.
- 14 MCP contract SHA-256 `df6b40b03e8e38a5a1219d6620bf8b7ea0c310bd96fc209a77935f6c1fe4fdf0`, unchanged. `git diff c5192f6..HEAD` touches no file under `host/`, `server/`, `docs/contracts/` or `design-preference/`.
- 15 P6-12 to P6-18 Not Started; the seven screen routes are labelled placeholders (`ScreenPlaceholder`); no screen was built.
- Host database: schema unchanged (6 tables, 57 columns, 15 constraints, 21 indexes, 3 migrations); only `refresh_tokens` grew (7 to 20 rows) from the six real sign-ins and their rotations in the two live runs. No other row count changed.
- Admin mutation audit (read-only check, no schema change): P6-07 writes one structured pino line per mutation (`event: admin_user_created | admin_user_role_changed | admin_user_deactivated | admin_user_reactivated`, `audit: true`, actor id, target id, change, trace id; no email or password) to stdout (`pino.destination({ dest: 1, sync: true })`). There is no database table for it; `mcp_tool_audit_logs` covers MCP tool calls only, and `users.updated_at` records when, not who or what. Findings: (a) it meets Requirement 6 as written (which has no audit clause) and the P6-07 task wording ("audit events"); (b) it is not a persisted audit trail: retention depends on whoever collects stdout, the line is written after the database change rather than in the same transaction, and `LOG_LEVEL=warn` or higher would drop it (it is logged at `info`). If a durable admin audit is required, it needs a Project Owner decision on an additive table written in the same transaction (a schema change, not made here) or a mandated durable log sink.
- Blockers and open items: P6-02 cannot be verified before the GitHub boundary (W-08); P6-01 deferred; Supervisor approval pending; admin audit persistence (above) for the Project Owner; `react-client-ci` changes not run on GitHub.
- Progress 218/306 (71.2%).
- Next: Project Owner review of Stage 3; Stage 4 (screens P6-12 to P6-17) only after approval.

### 2026-12-25: Phase 6 Stage 3: P6-11 data table and chart wrappers with table alternatives
- Branch/ref: `feat/phase6-ui`, local only (W-08), on `c063c65`; this entry is part of the P6-11 commit. No new dependency.
- `DataTable`: real `<table>` with caption; sortable headers as buttons inside `<th aria-sort>` (server sort through `onSortChange`, or stable client sort with missing values last); server pagination ("Showing a–b of n", Previous/Next) or client pagination; skeleton rows with one status message and `aria-busy`; empty state; safe error state through `ApiErrorState` (403 forbidden, `MODEL_UNAVAILABLE` model unavailable, else the mapped message, reference id and a retry for transient errors); horizontal scroll and column hiding below 768/1024 px.
- Masking and formatting: `lib/mask.ts` (`maskEmail` keeps a server-masked value, re-masks a full address, hides anything else; `displayCustomerId`); all numbers, money, dates through `lib/format.ts`; missing values as an em dash.
- Charts (`components/charts/charts.tsx`): `TimeSeriesChart` (line or area over months or days; a single point is drawn as a dot), `BarSeriesChart` (grouped, stacked, histogram), `DonutChart` (total in the middle, shares), `chartState` (query to loading, safe error, empty, ready). Each inside `ChartFrame` with summary, HTML legend and a data table with the plotted values; tooltips with formatted values; no animations; no default data. `apiSeries.ts` adapts validated overview data (revenue, activity by event type, segments, churn source) and churn overview data (risk distribution, risk by plan, probability histogram, which is empty when the Host sends `null`).
- Findings fixed in the real browser: Recharts 3 made the `aria-hidden` SVG (and the Pie layer) focusable (axe `aria-hidden-focus`); now `accessibilityLayer={false}` and Pie `rootTabIndex={-1}`, with a jsdom regression check. The harness also confirmed that Zod's jitless import must come first in any entry (a missing import produced a Trusted Types violation).
- Real-browser evidence: test-only harness (`harness/charts.html`, `vite.harness.config.ts`, `dist-harness/`, port 4174, production headers, never in `dist/`; `dist` checked: no harness text) renders the wrappers on REST contract examples parsed with the app schemas. `e2e/charts.spec.ts` `6 passed`: five charts drawn under the production CSP and Trusted Types with no console output, width from ResizeObserver, tooltip on hover, table toggle with the same values, keyboard sort with `aria-sort`, masked emails only, 375/768/1280 px without horizontal overflow and axe WCAG 2.2 AA 0 violations.
- Tests (MSW contract examples through the real hooks and API client): `dataTable.test.tsx` 18, `charts.test.tsx` 8; `vitest` 20 files `341 passed`; format, lint 0, typecheck, build exit 0. Playwright `15 passed, 3 skipped` (the skipped tests are the opt-in real-Host `auth.spec.ts`, which passed in P6-10 and runs again at the checkpoint).
- Docs: `docs/frontend/ARCHITECTURE.md` (tables and charts section, layout, testing), `DECISIONS.md` (D25, D26).
- Status: P6-11 Completed. Progress 218/306 (71.2%).
- Next: Stage 3 checkpoint.

### 2026-12-25: Phase 6 Stage 3: P6-10 API client, session and refresh, guards, Login, stream reader
- Branch/ref: `feat/phase6-ui`, local only (W-08), on `ed89915`; this entry is part of the P6-10 commit.
- Dependency (exact, `--before=2026-12-11T00:00:00Z`, dev only, 41 lockfile entries, `npm audit` and `npm audit --omit=dev` 0 vulnerabilities): `msw` 3.0.10 (published 2026-12-08), test-only.
- API client (`src/api/http.ts`): same-origin URLs only (`<page origin>/api/v1<path>`, path checked per segment, origin re-checked), Bearer token from memory, `X-Correlation-ID`, timeout (15 s, auth 10 s) and caller cancellation, `redirect: 'error'`, `cache: 'no-store'`, `credentials: 'same-origin'` on the three auth routes only and `omit` elsewhere; strict envelope and `data` parsing (`invalid_response` on any mismatch); `ApiError` with kind, status, code, trace id and `Retry-After`, message chosen from the code (never the server text). A 401 `UNAUTHORIZED` on a Bearer request triggers one shared refresh and one retry; a second 401 ends the session.
- Session (`src/api/session.ts`): access token in a private field only; refresh token is the Host's HttpOnly `dm_rt`; single-flight refresh per tab; generation counter so a refresh in flight during sign-out cannot sign the user back in; end reasons `signed_out`, `expired`, `reuse`, `rate_limited`, `unavailable`; every end clears the token, the user and the whole TanStack Query cache. Restore on page load costs one `/auth/refresh`.
- Schemas (`src/api/schemas/`): strict Zod mirrors of REST contract 1.0.0 (auth, me, capabilities, overview, customers, activity, predict, churn overview, model metrics, sessions, trace, system status, admin users, error envelope) and of the MCP `finalResponse` and four `sseEvents`. Typed endpoint functions for all 21 non-stream endpoints (`endpoints.ts`, path parameters checked before any request) and TanStack Query hooks (`queries.ts`, signal passed through, at most one retry for transient failures).
- Stream reader (`src/api/sse.ts`): fetch POST with `Accept: text/event-stream`; incremental parser with streaming UTF-8 decoding, LF/CRLF/CR, split and multiple frames per chunk, heartbeat comments, 1,000,000-character frame limit; every frame validated; unknown event, bad JSON or schema mismatch fail closed; stops at the one terminal frame; `interrupted` without one; abort and connection drop handled; JSON errors before the stream with one refresh and one retry on 401. Library only; the AI Workspace screen is P6-12.
- UI: `ServicesProvider`, `RequireAuth` ("Checking your session" during restore, redirect to `/login?returnTo=` with an allow-listed path), `RequireRole` (forbidden state; the Host still enforces roles), `PublicOnly`; shell header shows the signed-in email, role badge and Sign out. Login per `design-preference/login` (logo copied byte-identical, title, tagline, card, "Work email", password with show/hide, "Sign in to Workspace"/"Authenticating…"); omitted per OD-P6-12: "Forgot password?", "Remember this device", the certification footer; radial gradient dropped, grid kept. Errors: 401 (wrong credentials and deactivated accounts get the same message), 429 with the `Retry-After` wait, network, validation; password cleared after a failure and never logged; session-end notices on Login.
- Finding fixed: the new Login e2e console check found that Vite had inlined a small font subset as a `data:` URI since P6-09, which the production CSP (`font-src 'self'`) blocked; fonts are now never inlined (`build.assetsInlineLimit`), and `dist` has 13 woff2 files and no `data:font`.
- Tests (MSW 3, test-only fake Host): `vitest` 18 files `315 passed` (http 22, session 18, sse 28, contract 46 (every REST contract example, 14 enums, MCP `finalResponse` and `sseEvents` keys), errors 19, auth UI 29, plus the earlier suites); format, lint 0 warnings, typecheck, build exit 0. Playwright without a Host `9 passed` (adds Login at 375/768/1280 px with axe 0 violations, protected path to Login with a safe return path and no console output, client-side validation without a request).
- Real Host (no mocks; Python on 8010 with the model, Host live on 4010, `vite preview` proxy): `e2e/auth.spec.ts` `3 passed` with one sign-in per role: token not in storage, cookie or URL; `dm_rt` `httpOnly: true`, path `/api/v1/auth`, SameSite Lax, not sent to data routes; real responses of me, capabilities, overview, customers (masked emails), customer detail, churn overview, model metrics, sessions, session detail and trace, activity (ADMIN, DATA_ANALYST), system status and admin users (ADMIN) parsed with the client schemas; 403 `FORBIDDEN_ROLE` for the other roles; reload restores with exactly one refresh; three tabs restoring at once each send one refresh and stay signed in; sign-out revokes and clears the cookie; a replaced cookie lands on Login with the return path; replaying a rotated cookie after the grace window shows the reuse notice (Host logged `refresh_token_reuse_detected`). Host log: 0 secret hits.
- Docs: `client/README.md`, `docs/frontend/ARCHITECTURE.md` (authentication and API section, folder layout, testing), `DECISIONS.md` (D10, D12, D14 updated; D20 to D24 added), `DEPENDENCIES.md`.
- Status: P6-10 Completed. Progress 213/306 (69.6%).
- Next: P6-11 (data table, chart wrappers with table alternatives).

### 2026-12-25: Phase 6 Stage 3: P6-09 fonts, shell and routes for the eight screens, shared visual components
- Branch/ref: `feat/phase6-ui`, local only (W-08), on `cc83e26`; this entry is part of the P6-09 commit.
- Dependencies (exact, `--before=2026-12-11T00:00:00Z`, 40 packages added, `npm audit` 0 vulnerabilities): `recharts` 3.11.3, `react-is` 19.3.1 (Recharts peer), `@fontsource-variable/inter` 5.3.1, `@fontsource-variable/jetbrains-mono` 5.3.1.
- Fonts: Inter and JetBrains Mono self-hosted (12 woff2 files bundled into `dist/assets`, `font-src 'self'`); no Google Fonts or Material Symbols CDN (icons are inline SVG).
- Shell and routes: the seven Stitch sidebar entries in Stitch order (Overview, AI Analytics, Customer Analytics, Churn Prediction, Execution Traces, Query History, Settings) with per-entry roles and `navItemsFor(role)` (every role sees all seven; restricted parts are gated inside the screens, and UI hiding is never the check); routes `/`, `/workspace`, `/customers`, `/churn`, `/traces`, `/traces/:sessionId`, `/history`, `/settings` inside the shell and `/login` outside it. Each screen route is a labelled placeholder naming its Stage 4 task, Stitch folder and Host endpoints; it contains no figures (a test checks that no digits appear apart from the task id).
- Shared visual components: `lib/format.ts` (en-US numbers, money, counts, percent, probability, calendar dates without time-zone shift, labelled UTC timestamps, durations; missing values as an em dash, never 0); `MetricCard` (mono KPI, no invented delta or sparkline); session, churn-risk and churn-source badges; `ToolCallPill` (DESIGN.md MCP Tool Call Pill, status in words); chart foundation `chartTheme.ts` (token colours repeated for SVG, checked against `tokens.css`), `ChartFrame` (loading skeleton, empty, safe error with reference id, accessible summary with the SVG hidden, "Show data table" toggle), `ChartTooltipContent`, `ChartLegend`. Tested with deterministic fixtures only; no business figures in production components.
- Tests: client format check, lint 0, typecheck 0, `vitest` 12 files `153 passed`, build exit 0; Playwright `4 passed` (adds: Inter and JetBrains Mono loaded from same-origin `/assets/*.woff2`).
- Docs: `docs/frontend/DEPENDENCIES.md`, `docs/frontend/ARCHITECTURE.md`.
- Status: P6-09 Completed. Progress 208/306 (68.0%).
- Next: P6-10 (API client, authentication, refresh, guards, Login, stream parser).

### 2026-12-25: Phase 6 Stage 3: P6-08 frontend foundation adopted and re-verified
- Branch/ref: `feat/phase6-ui`, local only (W-08), on `c5192f6`; this entry is part of the P6-08 commit.
- Authorisation: Phase 6 Stage 3 prompt (Stage 2 approved; P6-08 to P6-11 only; React 19, Vite, strict TypeScript, TanStack Query, Zod, Recharts, self-hosted Inter and JetBrains Mono, MSW in tests only; dark only on the approved Stitch palette; no CDN).
- Re-verification of `origin/feat/fe-foundation` (`ef879e7`, local ref, read with `git archive`/`git show` only, never edited or merged) in a temporary export: `npm ci` (257 packages, 0 vulnerabilities), format check, lint, typecheck, `vitest` 7 files `91 passed`, `vite build` all exit 0.
- Copied 45 files byte-identical (checked with `git hash-object` against the branch blobs): client configuration (Vite, Vitest, ESLint, Prettier, TypeScript, npm), lockfile, security headers and their test, app entry, router, shell, query client, error boundaries, env schema, logger, Zod jitless config, styles, tests, Playwright config and spec, and `docs/frontend/` (four files). Not copied: the light theme and theme selector (`theme.ts`, `ThemeSelect`, `public/theme-init.js`, the only `localStorage` use), the two placeholder pages, the old README.
- Adapted for Phase 6: dark only with the DESIGN.md prose palette and type scale (`tokens.css`, `index.css`; `tokens.test.ts` checks 50 WCAG pairs: text 4.5:1, controls, focus and chart series 3:1; where a DESIGN.md colour fails its role a nearby shade is used for that role only); same-origin only (`VITE_API_BASE_URL` must be a path; absolute URLs fail the build; nothing added to `connect-src`); ESLint now also bans `fetch`, `XMLHttpRequest`, `EventSource` and `WebSocket` outside `src/api/http.ts` and `src/api/sse.ts`.
- Built: responsive `AppShell` (skip link, persistent navy sidebar from 1024 px, modal drawer below with focus trap, Escape and focus return, focus to `<main>` after navigation), route tree with lazy pages and in-shell error boundary and not-found page, primitives (`Button`, `TextField`, `SelectField`, `Dialog` with focus trap and inert background, `Badge`, `Card`, `Skeleton`, `Tooltip` per WCAG 1.4.13, table primitives with keyboard-scrollable captioned region, inline SVG `Icon` set instead of the Material Symbols CDN font), state views (loading, empty, error with reference id, forbidden, model unavailable, demo notice) and a toast system (polite and assertive regions, errors persist until dismissed). The product screens are not built.
- CI: the `react-client-ci` job keeps its id and name (branch protection, foundation issue O3) and now runs `npm ci`, format check, lint, typecheck, tests, build and `npm audit --omit=dev --audit-level=high`. Not run on GitHub (W-08).
- Tests: client format check, lint (0 warnings), typecheck, `vitest` 8 files `108 passed`, `vite build` exit 0; `npm audit` and `npm audit --omit=dev` 0 vulnerabilities; Playwright (Chromium) against the production preview `3 passed`: production CSP and headers, dark background with no third-party request, axe-core WCAG 2.2 AA 0 violations.
- Docs: `client/README.md`, `docs/frontend/ARCHITECTURE.md` (rewritten for the Phase 6 state), `DECISIONS.md` (D4, D6, D9, D17, O1, O3 updated), `SECURITY_HEADERS.md`.
- Status: P6-08 Completed. Progress 205/306 (67.0%).
- Next: P6-09 (fonts, shell and routes for the eight screens, shared visual components).

### 2026-12-25: Phase 6 Stage 2 Checkpoint C (backend complete; awaiting Project Owner review)
- Branch/ref: `feat/phase6-ui` at `90d402c`, local only (W-08). Stage 2 commits: `a5f3ce4` (P6-03 approved, P6-04), `472a2f5` (P6-06), `fcf867a` (P6-07 and refresh bucket), `90d402c` (P6-05), and this record.
- Python gate: black 186 files unchanged, flake8 0, mypy 0 (186 files), pytest `1176 passed, 311 skipped`. Destructive suite on the `_test` stores with `DATAMIND_FINAL_GATE=1`: `298 passed` (290 before Stage 2 plus 8 new), 0 masked secret hits. Development smoke over `/mcp` with the model: 8 passed.
- Host: `npm run typecheck` exit 0; `npm test` 32 suites, `672 passed, 1 skipped` (baseline 28 suites, 554 passed); `npm run test:db` on `datamind_host_test` 9 passed.
- Contracts: REST contract tests 14 passed; Host mirrors parse every contract example (40 tests). `contract:verify` against Python (port 8010, model active): 26 passed, 0 failed, CONFORMS. MCP contract SHA-256 `df6b40b0...4fdf0` unchanged.
- Endpoints: 8 internal (`/internal/v1`) and 15 new Host routes implemented (overview, customers list, detail and activity, churn predict, overview and model metrics, system status, session detail and trace, five admin routes); the 7 existing routes unchanged apart from the refresh bucket.
- Roles: live and demo checks of 8 data routes by 3 roles (24 pairs each) match the contract; admin routes 401/403/403 for no token, DATA_ANALYST and VIEWER; session detail and trace owner only (404 for every other user, ADMIN included). Admin protections tested (self role change, self deactivation, last active ADMIN including concurrent demotion on PostgreSQL).
- Demo and live checked separately: live on the development stores (2000 customers, sources model 50 and rule 1621, no rule customer with a probability, model metrics 958/240/5); demo with Python stopped (every business answer `dataMode: demo`, model metrics `not_trained`).
- Databases: the only migration added is `host/prisma/migrations/20261225120000_p6_query_session_events`, applied with `prisma migrate deploy` after a `pg_dump` backup; `datamind_host` rows unchanged (users 3, refresh_tokens 7, query_sessions 7, mcp_tool_audit_logs 12); fingerprint `2a6939aa...c652e3` unchanged since the migration. Business data: `verify_dataset --profile dev` exit 0 (5 PASS), `check_consistency --profile dev` exit 0, 50 stored churn predictions unchanged; no scoring batch run; no business or activity schema change.
- Readiness: Python `/health/ready` 200 ready (postgres up, mongodb up); Host `/api/v1/health/ready` 200 ready in live mode (postgres up, mcp_server up, redis down and non-critical as before). Both unchanged.
- `client/` untouched since `ee578fa`. Other branches unchanged (`main` 1922ef6, `feat/phase3-data` 577cc8d, `feat/phase4-mcp-tools` 9486ccb, `feat/phase5-ml` 0dfc80c). No GitHub operation.
- Logs of every server run: 0 secret hits.
- Open: P6-02 cannot be verified before the GitHub boundary; P6-01 deferred; Supervisor approval pending. Progress 202/306 (66.0%).
- Next: Project Owner review of Stage 2; Stage 3 (frontend foundation) only after approval.

### 2026-12-25: Phase 6 Stage 2: P6-05 Host data and status APIs with demo fixtures
- Branch/ref: `feat/phase6-ui`, local only (W-08), on `fcf867a`; this entry is part of the P6-05 commit.
- Routes (REST contract 1.0.0): `GET /analytics/overview`, `GET /customers`, `GET /customers/{customerId}`, `GET /customers/{customerId}/activity` (ADMIN, DATA_ANALYST), `POST /churn/predict` (ADMIN, DATA_ANALYST), `GET /churn/overview`, `GET /churn/model-metrics`, `GET /system/status` (ADMIN). Strict Zod query, params and body; `eventTypes` comma-separated; activity `from` after `to` is 422.
- Layers: `DashboardService` reads only through a `DashboardDataSource` (no database access in the handlers). Roles and VIEWER field rules are enforced by the route, re-applied by the service to every answer, and enforced by Python.
- Live source `InternalRestClient`: `/internal/v1` at the origin of `FAST_MCP_SERVER_URL`; a fresh service token per attempt (the Python replay guard rejects reuse); `MCP_TIMEOUT_MS` per attempt; one retry on a network error or transient 5xx, never on 4xx or `MODEL_UNAVAILABLE`; strict Zod parsing of every 200 (`502 INVALID_UPSTREAM_RESPONSE` otherwise); the contract's internal error mapping; Python messages never forwarded; trace id as `X-Correlation-ID`. New Host error codes `MODEL_UNAVAILABLE` (503) and `INVALID_UPSTREAM_RESPONSE` (502).
- Demo source `DemoDashboardData` (`DEMO_FALLBACK_MODE=true`): deterministic fixtures from the 12 demo customers and their seeded events (as-of 2026-11-30), `dataMode: 'demo'`, no network, no writes. Demo churn comes from the fixed formula `demo-logistic-v1` (not a trained model), so demo model metrics are `not_trained` and the demo status shows the business stores as `unknown`. Live and demo are wired exclusively; there is no fallback between them.
- System status: Host health components (`hostDatabase`, `redis`, `mcpServer`) plus `/internal/v1/status` (`businessPostgres`, `mongodb`, dataset, model); state and latency only; Python unreachable gives `unknown` and 200. `/health/ready` unchanged.
- Zod mirrors of every business `data` schema in `host/src/domain/rest/restContract.schemas.ts`; `tests/restContract.schemas.test.ts` parses all contract examples (40 tests).
- Tests: `tests/dashboard.test.ts` (demo: 8 endpoints by 3 roles against the mirrors, determinism, VIEWER rules, filters, sorting, paging, activity cursor walk, 15 invalid queries and 4 invalid bodies, 404, 422, 401, model metrics and status without invented values; live with a fake Python: every contract example passed through, query encoding, one fresh token per request, user role in the token, VIEWER rules re-applied, retry on network and 503, ten failure mappings with no upstream text leaked, `MODEL_UNAVAILABLE` without retry, bad cursor 400, timeout 504 with status still 200 and `unknown`, roles refused before any upstream call, no secret in logs; isolation of demo and live). Host typecheck exit 0; `npm test` 32 suites, `672 passed, 1 skipped`.
- Live check (dev stores, Python on port 8010 with the model, Host live on 4010; access tokens signed locally, so no login rows): 24 role and endpoint pairs, every 200 valid against the contract JSON schema, forbidden pairs 403 (VIEWER with `sort=churnProbability` refused by design; a VIEWER list without it is 200 with no probability); 2000 customers, model 50 and rule 1621 counted, no rule customer with a probability, `predictedChurnRate` 0.14, model metrics split 958/240/5, system status `hostDatabase` up, `redis` down, `mcpServer` up, business stores up. Demo check (Host on 4011 with Python stopped): the same 24 pairs, every business answer `dataMode: demo`, 12 customers, model metrics `not_trained`. Logs: 0 secret hits. Host DB fingerprint unchanged (`2a6939aa...c652e3`).
- Docs: `docs/api/README.md` (dashboard routes), `ARCHITECTURE.md` (implemented internal REST, trace, data sources, user administration).
- Status: P6-05 Completed. Progress 202/306 (66.0%).
- Next: Checkpoint C, then the Stage 2 report.

### 2026-12-25: Phase 6 Stage 2: P6-07 user administration and the refresh rate-limit bucket
- Branch/ref: `feat/phase6-ui`, local only (W-08), on `472a2f5`; this entry is part of the P6-07 commit.
- Routes (ADMIN only; authenticate, `requireRole('ADMIN')`, strict validation, and the service checks the role again): `GET /admin/users` (status, role, limit, keyset cursor), `POST /admin/users` (201; email normalised; initial password set by the admin and hashed with the existing Argon2id hasher; 409 on a duplicate), `POST /admin/users/{userId}/role`, `/deactivate`, `/reactivate`. POST only, so CORS is unchanged. No permanent delete.
- Protections: 422 `SEMANTIC_VALIDATION_ERROR` with issue codes `SELF_ROLE_CHANGE`, `SELF_DEACTIVATION`, `LAST_ACTIVE_ADMIN`. `PrismaUserRepository.updateRoleGuarded` and `updateStatusGuarded` lock every active ADMIN row and then the target row in one transaction, re-check and write, so two admins demoting each other at once cannot both succeed (DB test). Unknown user 404.
- Sessions: deactivation revokes every refresh token of the user (always, idempotent); refresh, `/auth/me` and login fail at once; an access token already issued keeps working on other routes until it expires (`JWT_ACCESS_EXPIRES_IN`, 15 min by default). A role change applies from the next access token. The refresh use case re-checks the account after saving the rotated token, so a refresh racing a deactivation never leaves a usable token.
- Audit: one structured log event per mutation (`admin_user_created`, `admin_user_role_changed`, `admin_user_deactivated`, `admin_user_reactivated`) with actor id, target id, change and trace id; no email, password or hash. No audit table (only the trace migration was authorised).
- Refresh bucket: limiter `refresh` on `POST /auth/refresh` with `RATE_LIMIT_REFRESH_MAX` (default 30) and `RATE_LIMIT_REFRESH_WINDOW_MS` (default 900000), added to `env.schema.ts`, `config.service.ts` and `.env.example`; login keeps `RATE_LIMIT_AUTH_*`. Contract tier `refresh` marked implemented.
- Docs: `docs/api/README.md` now documents the P6-06 session detail and trace routes, the admin routes and both auth buckets.
- Tests: `tests/admin.users.test.ts` (every admin route for no token, DATA_ANALYST and VIEWER; list filters and pages; create, hash, duplicate, invalid bodies; role change applied on refresh; deactivation and reactivation; self and last-admin protections, including concurrent demotion; audit events and no PII or password in logs; separate refresh bucket and its defaults; six concurrent refreshes with one cookie give one rotation and no reuse alarm; refresh racing deactivation); contract mirrors for the five admin endpoints. Host typecheck exit 0; `npm test` 31 suites, `602 passed, 1 skipped`; `npm run test:db` on `datamind_host_test` 9 passed. Python contract tests 14 passed. No change to the development Host database in this task.
- Status: P6-07 Completed (API; the Settings section is Stage 4). Progress 197/306 (64.4%).
- Next: P6-05 (Host data and status APIs, demo fixtures), Checkpoint C.

### 2026-12-25: Phase 6 Stage 2: P6-06 session detail and stored observable trace
- Branch/ref: `feat/phase6-ui`, local only (W-08), on `a5f3ce4`; this entry is part of the P6-06 commit.
- Migration: `host/prisma/migrations/20261225120000_p6_query_session_events/migration.sql`, additive only (one new table `query_session_events`, primary key (session_id, seq), FK to `query_sessions` ON DELETE CASCADE, hand-written CHECKs: seq 1-100, type, trace status, step/duration/http status ranges). SQL generated with `prisma migrate diff` from the previous schema (no database), CHECKs added by hand.
  - Development `datamind_host`: `pg_dump` backup first (`E:\MCP-FYP\.devtools\backups\datamind_host_before_p6-06.dump`, outside the repository), then `prisma migrate deploy` (never `migrate dev`, no reset). Rows before and after: users 3, refresh_tokens 7, query_sessions 7, mcp_tool_audit_logs 12; Prisma migrations 2 -> 3; new table 0 rows. Fingerprint before `e1abfa32...51f69ede`, after `2a6939aa...8cc652e3` (schema change only).
  - New local `datamind_host_test` (owner `datamind_host`), all three migrations applied with `migrate deploy`, used by `npm run test:db`.
- Code: `SessionTraceRecorder` (`application/services/sessionTrace.ts`) observes every agent event in `AnalyticsQueryService.run`, so JSON and SSE runs are both recorded; writes are queued per session (seq order), the terminal marker is `completed` or `error` with HTTP status and code only, at most 100 events with `truncated` on the marker; a store failure is logged with the trace id and never fails the question. `PrismaQuerySessionTraceRepository` masks the tool summary again and bounds every text. `IQuerySessionRepository.findForUser` and the new `IMcpAuditReader.listForSession` (no parameters, no error text). Routes `GET /api/v1/analytics/sessions/:sessionId` (detail with `durationMs` and audited `toolCalls`) and `/:sessionId/trace`, owner only for every role (404 otherwise, with `meta.traceId` as the reference id). Sessions recorded before the migration: `available: false`, `events: []`. Zod mirrors of the session contract schemas in `domain/rest/restContract.schemas.ts`.
- Tests: `tests/sessions.trace.test.ts` (JSON and SSE runs equal the streamed frames, failure marker, cap and truncation, no question/arguments/result in the store, store outage, owner-only 404 for ADMIN/DATA_ANALYST/VIEWER, 400/401, pre-migration and running sessions, recorder units) and `tests/restContract.schemas.test.ts` (contract examples parse; extra keys refused): 23 passed. Host typecheck exit 0; `npm test` 30 suites, `577 passed, 1 skipped`; `npm run test:db` on `datamind_host_test` 7 passed (constraints, seq order, masking, out-of-range refusal, owner-only find, calls without parameters, cascade delete).
- Status: P6-06 Completed. Progress 194/306 (63.4%).
- Next: P6-07 (user administration, refresh bucket), P6-05, Checkpoint C.

### 2026-12-25: Phase 6 Stage 2: P6-03 approved; P6-04 Python internal REST (`/internal/v1/*`)
- Branch/ref: `feat/phase6-ui`, local only (W-08), on `ee578fa`; this entry is part of the P6-04 commit.
- Authorisation: Phase 6 Stage 2 prompt. The Project Owner approved the Stage 1 spec and the P6-03 contract, with OD-P6-11 adopted as a per-customer churn source, history filters client-side over loaded pages, CSV export over displayed masked rows only (OD-P6-12) and deterministic labelled demo fixtures behind `DEMO_FALLBACK_MODE=true` (OD-P6-13).
- P6-03 (Completed): contract version `1.0.0`, status approved. Changes for OD-P6-11: `churnRiskSource` required on every customer row (`CustomerSummary`, `CustomerDetailData.customer`); the list-level `churnRiskSource` removed; `sourceCounts { model, rule }` added to `churn.overview` and `analytics.overview` `churn`; `predictedChurnRate` defined as the `willChurn` share among customers with a stored prediction; examples updated (a model and a rule customer). `test_open_items_are_listed_not_adopted` replaced by `test_approved_open_items_are_adopted`; 14 contract tests pass.
- P6-04 (Completed):
  - `server/app/api/internal.py`: 8 routes under `/internal/v1`, registered before the `/` MCP mount. Authentication by the same `ServiceTokenVerifier` and `ReplayGuard` as `/mcp` (401 `UNAUTHORIZED`); endpoint roles from the token (403 `FORBIDDEN_ROLE` before any read); strict query parsing (unknown or repeated keys, malformed integers, timestamps without an offset, bad bodies: 400 `INVALID_ARGUMENTS`); `{code, message}` errors with fixed texts; `Cache-Control: no-store`; `X-Correlation-ID` echoed and logged with the route template only.
  - `server/app/services/internal_api.py`: Internal_Data_Service; As_Of_Date from `dataset_metadata`; email masking and contact-name shortening; per-customer source; no probability for rule customers; VIEWER rules (no probability, no `willChurn`, no `topAtRisk`, `sort=churnProbability` 403); model metrics copied from the loaded metadata (split 958/240, five folds, ranked feature names and method only); status with component state and latency only. Every store failure maps to `UNAVAILABLE` 503, `TIMEOUT` 504 or `INTERNAL_ERROR` 500; predict without a model is `MODEL_UNAVAILABLE` 503.
  - `server/app/repositories/dashboard.py` (Dashboard_Repository, read-only, allowlisted parameterised SQL composed from `sql_fragments`) and Activity_Repository `page` (keyset cursor, counts over the whole filter), `last_activity` and `daily_counts`. `app.repositories.dashboard` added to the import-boundary query repositories.
- Tests:
  - `tests/test_internal_api.py`: 134 passed, 5 skipped by design (VIEWER-allowed cases of the forbidden-role check). All 8 endpoints by 3 roles validated against the contract schemas; bad tokens (8 cases) and replay; 28 invalid queries and 9 invalid bodies; 404; store failures (5 kinds by 7 endpoints); call-budget timeout; value errors; no PII, secret or driver text in bodies and logs; model metrics equal to the contract example.
  - `tests/integration/test_it_internal_api.py` on the `_test` stores: 8 passed (per-customer source and sorting, paging, search with literal `%` and `_`, parity of filtered counts with the Phase 3 Customer_Repository, aggregates, keyset walk of a full history equal to `search`, last activity and daily counts against direct MongoDB queries, service end to end against the schemas). `test_it_activity_repository.py` still 9 passed.
  - Live check on the development stores (Python server on port 8010, model `churn-rf-ds-6f4f387c9517-v1`): 24 role and endpoint pairs, every 200 valid against the schema, every forbidden pair 403, correlation id echoed; 2000 customers, `sourceCounts` model 50 and rule 1621, no rule customer with a probability, `predictedChurnRate` 0.14; no token 401. No write to any store; the 50 stored predictions are unchanged.
- Quality_Gate: black 186 files unchanged; flake8 0; mypy 0 (186 files); pytest `1176 passed, 311 skipped`. MCP contract checksum unchanged. No Host, client or database schema change.
- Status: P6-03 Completed, P6-04 Completed. Progress 191/306 (62.4%).
- Next: P6-06 (session trace migration), P6-07 (user administration and refresh bucket), P6-05 (Host data APIs), Checkpoint C.

### 2026-12-25: Phase 6 Stage 1: baseline, spec `phase6-ui` and the P6-03 REST contract (awaiting review)

- Branch/ref: `feat/phase6-ui`, created locally from `0dfc80c` (W-08). Commits: `30aec31` (readiness report), `944b9a1` (spec), and the P6-03 commit with this entry.
- Authorisation: Phase 6 Stage 1 prompt (five stages on one branch, review between stages). Approved direction recorded in `.kiro/specs/phase6-ui/requirements.md`. P6-01 deferred until a hosted provider and key are separately authorised.
- Baseline (before any change): Python black 180 files unchanged, flake8 0, mypy 0 (180 files), pytest `1028 passed, 298 skipped`; Host `npm run typecheck` exit 0, `npm test` 28 suites, `554 passed, 1 skipped`; MCP contract SHA-256 `df6b40b03e8e38a5a1219d6620bf8b7ea0c310bd96fc209a77935f6c1fe4fdf0`, diff against `d981059` exit 0.
- Screens: the eight Stitch `code.html` files were read (visible text, controls, tables and charts extracted with a read-only parser). Mapping: Login P6-10; AI Analytics Workspace P6-12; Query History and Execution Traces P6-13; Overview P6-14; Customer Analytics P6-15; Churn Prediction P6-16; Settings P6-17 (the Stitch Settings file has no user-administration section; P6-07 adds one). Illustrative values per screen are listed in the spec design section 2.
- P6-03 deliverables:
  - `docs/contracts/rest-api-contract.json` (version `1.0.0-draft`): 22 Host endpoints (7 existing, including the D10 session list; 10 new from D10; 5 new user-administration routes) and 8 internal endpoints; JSON Schema 2020-12 for every query, body and `data`; field rules; error table with the new `MODEL_UNAVAILABLE` (503) and `INVALID_UPSTREAM_RESPONSE` (502); internal error mapping; rate-limit tiers including the new `refresh` bucket (`RATE_LIMIT_REFRESH_MAX`, `RATE_LIMIT_REFRESH_WINDOW_MS`, proposed default 30 per 15 min); open items.
  - `docs/api/rest-contract.md`: the prose version for review.
  - Approved refinements of D10 applied: model-metrics `split` = `{train, test, cvFolds}`; candidates carry cross-validation metrics; feature importance as ranked names and method without values; user administration ADMIN-only with deactivation instead of deletion; POST-only actions (no CORS change).
  - Kept as D10 and listed as open, not adopted: OD-P6-10 remainder, OD-P6-11, OD-P6-12, OD-P6-13, OD-P6-8 details.
- Tests: `server/tests/test_rest_contract.py`, `14 passed`: schema validity, every example (47 checked parts), strict objects, refused bad requests, camelCase, no forbidden response field, defined error codes, endpoint set equal to D10 plus user administration plus the existing routes, Host and internal schemas shared, VIEWER field rules in the examples, model-metrics example equal to the committed metadata (rounded to 4 decimals), open items not adopted, MCP contract checksum.
- Quality_Gate: black 181 files unchanged; flake8 0; mypy 0 (181 files); pytest `1042 passed, 298 skipped`. No Host, client, database or configuration change.
- Status: P6-03 In Progress; its acceptance requires the Project Owner's review of the contract. P6-01 Not Started (deferred). Progress unchanged: 183/306 (59.8%).
- Next: Project Owner review of the contract and the open decisions; then Stage 2.

### 2026-12-25: Phase 5 final gate and completion (spec `phase5-ml` tasks 11 to 13)

- Branch/ref: `feat/phase5-ml`, local only (W-08), on `9486ccb`. Commits: `8e20f1f` (readiness report), `bf107e4` (spec, pins, Checkpoint A), `6e75396` (P5-01), `feaf75b` (P5-02), `568688d` (P5-03), `2f59aef` (P5-04), `3d0cdfc` (P5-05, P5-06, P5-07), `920b821` (P5-08), `9cfe44f` (Checkpoint B), `660d901` (P5-09), `9a919a3` (P5-10), `2e2e2ba` (Checkpoint C), `57312e0` (P4-08), and this documentation commit.
- Task matrix: P5-01 to P5-10 Completed (36/36); P4-08 Completed (Phase 4 35/35). Project 183/306 (59.8%): 51 Completed, 0 In Progress, 0 Blocked, 37 Not Started.
- Final gate:
  - Quality_Gate: black 180 files unchanged; flake8 0; mypy 0 (180 files); pytest `1028 passed, 298 skipped` (skips: opt-in destructive, health, cross-interpreter and development smoke tests).
  - Destructive suite with `DATAMIND_FINAL_GATE=1`: `290 passed in 489.46s`, 0 masked secret hits.
  - Development smoke over `/mcp`: model mode 8 passed; no-model mode 7 passed, 1 skipped.
  - `verify_dataset --profile dev` exit 0 (5 PASS: the business and activity data are unchanged); `check_consistency --profile dev` exit 0 (all seven 0); `status.ps1 -Verify` 31 passed, 0 failed.
  - Python `/health` ok; `/health/ready` ready (postgres up, mongodb up) with the model active.
  - Contract SHA-256 `df6b40b03e8e38a5a1219d6620bf8b7ea0c310bd96fc209a77935f6c1fe4fdf0`; diff against `d981059` exit 0. `CONTRACT_DECISIONS.md` and `docs/contracts/` unchanged; FC-01 to FC-05 not implemented. No Host file changed.
- Model: `churn-rf-ds-6f4f387c9517-v1`, artifact SHA-256 `5321837c8e435c47391bdde89419bb68370f662ab2587d9dd806eedc9d5b783a` (git-ignored); holdout on synthetic data PR-AUC 0.379 (0.227 to 0.577), ROC-AUC 0.906, F1 0.500 at `t` = 0.1808.
- Data writes: `churn_predictions` only, through the Scoring_Role: test store 165 rows (plus rows of the synthetic test model written by the destructive tests), development store 50 rows (smoke batch). No schema, migration, role, privilege or password change; no dataset regeneration; no deletion.
- Host database: rows created by the running Host during Checkpoint C only (2 sessions, 3 audit rows, 2 refresh tokens); structure unchanged.
- Documentation: spec `tasks.md`; `TASK_BREAKDOWN.md`; `IMPLEMENTATION_PLAN.md`; `ARCHITECTURE.md`; `docs/data/dataset.md` (OD-P5-7 clarification); `docs/ml/README.md` (model card and runbook) and the ML reports; `server/README.md`; `server/.env.example`; readiness report section 10.
- Known limitations:
  1. Synthetic data, one snapshot, 94 positives: wide intervals; renewal timing dominates (a generator property).
  2. Short-history customers are scored outside the training range (OD-P5-13).
  3. The artifact loads only with the recorded library versions; Python 3.11 (CI) is not verified locally (R-13) and would need its own artifact.
  4. Only 50 development customers have stored predictions; `get_customer_metrics` shows Rule_V1 bands for the others.
  5. scikit-learn 1.9.1 imports pandas by itself when it is installed; the runtime does not need it (clean venv check).
  6. Academic supervisor confirmation (R-12) is pending.
  7. Redis is not installed (Host degraded, not unready).
- The Coding Agent ran no fetch, pull, push, sync, pull request, merge or GitHub Actions run. Phase 6 has not been started.
- Progress after entry: complete project 59.8% (183/306 points).

### 2026-12-25: P4-08 full `contract:verify` against Python, all four tools (spec `phase5-ml` task 10, OD-P5-12)

- Branch/ref: `feat/phase5-ml`, local only (W-08). Phase 4 branch history not rewritten; `feat/phase4-mcp-tools` stays `9486ccb`.
- Task and status: P4-08 Completed (5 points); unblocked by P5-09.
- Command (from `host/`, verifier unchanged): `npm run contract:verify -- --url http://localhost:8000/mcp`, Python server with `CHURN_MODEL_VERSION=churn-rf-ds-6f4f387c9517-v1`. Exit code 0. `Summary: 26 passed, 0 failed, 0 warnings -> CONFORMS`.
  - Includes `predict_churn.input_schema`, `predict_churn.valid_call`, `predict_churn.not_found`, `predict_churn.reject.feature_payload_instead_of_ids`, `.empty_ids`, `.more_than_50_ids`, `predict_churn.rbac` (VIEWER refused) and `host_client` (4 tools discovered).
  - Checkpoint C of Phase 4 had 19 passed, 1 failed (`predict_churn.advertised`).
- Both server modes stay tested: without a model `predict_churn` is absent (Phase 4 tests); with a model it is advertised (`tests/test_ml_mcp.py`).
- Contract SHA-256 unchanged: `df6b40b03e8e38a5a1219d6620bf8b7ea0c310bd96fc209a77935f6c1fe4fdf0`. No Host file changed.

### 2026-12-25: Phase 5 Checkpoint C: clean runtime, Host SDK and live Host churn question (spec task 9)

- Branch/ref: `feat/phase5-ml`, local only (W-08).
- Clean runtime (OD-P5-11): a new venv in `%TEMP%` from `server/requirements.txt` only (CPython 3.12.10) has numpy 2.4.6, scipy 1.17.1, scikit-learn 1.9.1, joblib 1.6.0 (plus scikit-learn's own dependency narwhals 2.31.0) and no pandas or matplotlib. In it, the application loaded `churn-rf-ds-6f4f387c9517-v1`, advertised four tools and answered `predict_churn` for 10 development customers plus one unknown id: 9 predictions, 2 `not_found` (one churned, one unknown); `pandas` and `matplotlib` not imported.
- Python server started with `CHURN_MODEL_VERSION=churn-rf-ds-6f4f387c9517-v1` in its own process (not in `server/.env`): log `Churn model loaded: churn-rf-ds-6f4f387c9517-v1`; `GET /health/ready` ready (postgres up, mongodb up).
- Host SDK check (Host's installed `@modelcontextprotocol/sdk` `Client.callTool`, which validates `structuredContent` against the advertised `outputSchema`): four tools with output schemas; all calls including `predict_churn` accepted; the three resources read (metadata resource 7,108 characters, `application/json`).
- Live Host question (local-rule LLM, `demoFallbackMode` false) "Predict churn for our starter customers":
  - DATA_ANALYST: `get_customer_metrics` success (10 customers), then `predict_churn` success (8 scored, 2 not found); summary names the three highest probabilities with their bands; table 8 rows, bar chart; no email, no `event_id` or `churn_risk_source`.
  - VIEWER: `get_customer_metrics` only; the answer says predict churn is not available for the role.
- Host database: structure unchanged (5 tables, 43 columns, 9 constraints, 20 indexes, 2 migrations). Rows created by the running Host during this check: `query_sessions` 5 -> 7, `mcp_tool_audit_logs` 9 -> 12, `refresh_tokens` 5 -> 7 (two logins), `users` 3. Fingerprint `b7336738...5d47d41` -> `e1abfa32...51f69ede` (row counts only). No script wrote to the Host database.
- Console capture (Phase 4 limitation 2 closed for this run): the Host and Python consoles were redirected to files from start to stop; those files and every command output of this cycle's checks were scanned against 39 known secret values plus URL-with-password and JWT patterns: 0 hits in 13 files.

### 2026-12-24: P5-10 ML and prediction tests (spec task 8)

- Branch/ref: `feat/phase5-ml`, local only (W-08).
- Task and status: P5-10 Completed (3 points).
- Both modes are tested (OD-P5-12). No-model mode: the Phase 4 tests stay as they were (`predict_churn` absent, `UNKNOWN_TOOL` for ADMIN and DATA_ANALYST, `FORBIDDEN_ROLE` for VIEWER, metadata `{"status":"not_trained"}`). Model mode:
  - `tests/test_ml_mcp.py` (19 test cases): four tools advertised; `predict_churn` description, input and output schemas equal the contract; RBAC (ADMIN, DATA_ANALYST ok; VIEWER refused before any read); ids only and 1 to 50 at the boundary (feature payloads, extra keys, 0 or 51 ids, bad ids refused); service failure is `TOOL_FAILED` with a fixed message; metadata resource is the public metadata for every role, without paths; the schema resource names the model; the churn domain context separates Rule_V1 from the model, names version, threshold and holdout PR-AUC, says "synthetic" and "not a production system", deterministically; the real app advertises `predict_churn` only with a verified model and logs `Churn model not loaded: metadata_missing` (no path) otherwise.
  - `tests/test_prediction_service.py` (14 test cases): unknown and churned ids in `not_found`, short history scored, order and duplicates, probabilities and bands from the metadata, repeated calls identical, store and model failures mapped, wiring with and without a model, every load failure leaves the no-model state with one log line, worker-thread call and schema text.
  - `tests/integration/test_it_score_batch.py` (destructive, 5 test cases): target and model refusals write nothing; dry run writes nothing; every scorable customer scored once, rerun and `--limit 5` unchanged; stored values equal the shared scoring path; `CustomerRepository` returns model bands (source `model`) for scored customers and Rule_V1 for churned ones only with the active version. `5 passed in 53.92s`.
  - `tests/test_dev_smoke.py` is mode-aware and has a model-mode `predict_churn` test. Development stores: with `CHURN_MODEL_VERSION=churn-rf-ds-6f4f387c9517-v1` `8 passed in 9.03s`; without, `7 passed, 1 skipped in 8.10s`. The variables were set in a child process only.
- Earlier P5 tests (artifact loading and refusals, output schema, probability range, determinism, unknown ids, features, leakage) are listed in the P5-01 to P5-08 entries.
- Quality_Gate: pytest `1028 passed, 298 skipped`; black, flake8, mypy clean (180 files).

### 2026-12-24: P5-09 prediction service, `predict_churn` and batch scoring (spec task 7)

- Branch/ref: `feat/phase5-ml`, local only (W-08).
- Task and status: P5-09 Completed (5 points).
- Code:
  - Settings `CHURN_MODEL_VERSION` (unset = no model), `CHURN_MODEL_DIR` (default `server/models/churn`), `CHURN_ARTIFACT_DIR` (default `server/.artifacts/churn`); the version is in the safe start-up summary.
  - `app/services/runtime.py`: `load_active_model` (exact version, Model_Loader checks; on failure one line `Churn model not loaded: <reason>` and the no-model state); with a model, a `PredictionService`, `CustomerService(active_model_version=...)` (D7 source switch), the model-state domain context, and a prediction budget of 5 statements (31 s with the defaults).
  - `app/services/prediction.py`: `A` from `dataset_metadata`; facts at `A` through the Facts_Reader; unknown and already-churned ids in `not_found`; duplicates answered once in first-seen order; rounding, bands and `will_churn` from `app.ml.scoring` and the metadata.
  - `app/tools/predict_churn.py`, registered only when `prediction_available` (`MODEL_TOOLS`, `advertised_tools`); description and schemas from the contract; ids only.
  - Resources (OD-P5-15): the metadata resource returns the public Model_Metadata plus `"status": "active"` (no path), else exactly `{"status":"not_trained"}`; the PostgreSQL schema text names the model as the `churn_risk` source for the customers it scored and Rule_V1 for the others. No new URI.
  - Domain context: `app/domain_context/churn_model.json` holds model-state variants of `CTX-CHURN-01`, `02`, `04`, `05` with fixed placeholders filled from the metadata (version, model type, dataset, threshold, bands, holdout PR-AUC with interval, prior PR-AUC, ROC-AUC); validated at every start; the no-model wording is unchanged.
  - `scripts/score_batch.py`: Scoring_Role only, target and `--confirm-business-db` checks, shared reader, builder and scoring; one-transaction upsert `ON CONFLICT ... DO UPDATE ... WHERE ... IS DISTINCT FROM`; counts and version only in the output.
- Batch scoring runs (OD-P5-9), model `churn-rf-ds-6f4f387c9517-v1`:
  - Test store `datamind_business_test` (200-customer test dataset): first run `customers read: 200; scored: 165; inserted: 165; updated: 0; unchanged: 0`; second run `inserted: 0; updated: 0; unchanged: 165`.
  - Development store `datamind_business`, limited smoke batch `--limit 50`: first run `customers read: 2000; scored: 50; inserted: 50`; second run `unchanged: 50`. Stored bands: high 7 (`will_churn` true), medium 11, low 32. No other table was written; no row was deleted.
- Quality_Gate: black 180 files unchanged; flake8 0; mypy 0 (180 files); pytest `1028 passed, 298 skipped` (includes the P5-10 tests committed next).

### 2026-12-24: P5-08 serving feature extraction at the as-of date; Checkpoint B (spec tasks 5 and 6)

- Branch/ref: `feat/phase5-ml`, local only (W-08).
- Task and status: P5-08 Completed (3 points). Checkpoint B (parity and leakage audit) passed.
- Serving path: `FeatureFactsRepository.load(A, ids)` (in `app/repositories/features.py` since P5-01) runs the same `read_postgres`/`read_events` code as training on the runtime read-only pool (`datamind_analytics_ro`, `default_transaction_read_only`) and the `activity_reader` client; rows come from the one `build_row`.
- Destructive tests `tests/integration/test_it_ml_features.py` on the reset-built test stores (200 customers, seed `20261223`, `A` 2026-12-23): `dm_it2.ps1` -> `5 passed in 13.16s`, 0 masked secret hits.
  - Runtime repository rows equal training-reader rows for a sample of at least 20 customers, at `T` and at `A` (NaN-aware equality); an unknown id is simply absent.
  - Rows at `A` equal the Phase 3 `customer_metrics` values (support tickets, usage score, last-login days, purchase count, total spending) for every scorable customer.
  - D8 control 3: after changing every transaction and subscription dated after `T` and the excluded sources (`customers.status`, `churned_at`, `customer_metrics`), then deleting every transaction, subscription and MongoDB event after `T` and the later end and cancel dates, every feature row at `T` is unchanged; rows at `A` did change (the mutation was real).
  - The reader returns no row dated after its cut-off.
- Checkpoint B audit: excluded sources appear in `app/ml/`, `app/repositories/features.py` and the model code (`ml/candidates.py`, `threshold.py`, `evaluate.py`, `importance.py`, `train.py`) only in docstrings; `t.status` there is `transactions.transaction_status`. `customers.status`, `customer_metrics` and `churned_at` are read only by `ml/eda.py` (leakage evidence) and `ml/dataset.py` (labels).
- Quality_Gate on the working tree: black, flake8 and mypy (174 files) clean.

### 2026-12-24: P5-05 evaluation report, P5-06 feature importance, P5-07 artifact and metadata (spec task 4)

- Branch/ref: `feat/phase5-ml`, local only (W-08). One commit for the three tasks: the report renderers (`ml/evaluate.py`, `ml/importance.py`) read the Model_Metadata model of `app/ml/artifact.py`, so they cannot be committed before it.
- Tasks and status: P5-05 Completed (3), P5-06 Completed (3), P5-07 Completed (3).
- Command: `python -m ml.train --profile dev` (read-only logins; no database write), about 25 s. Output `model_version churn-rf-ds-6f4f387c9517-v1`, `artifact_sha256 5321837c8e435c47391bdde89419bb68370f662ab2587d9dd806eedc9d5b783a`.
- P5-05 (`docs/ml/evaluation.md`, `docs/ml/figures/roc.svg`, `pr.svg`, `reliability.svg`). Holdout (240 customers, 19 positive), used once, at `t` = 0.1808, with 95% percentile bootstrap intervals (2,000 resamples):
  - accuracy 0.875 (0.833 to 0.917), precision 0.366 (0.225 to 0.519), recall 0.789 (0.600 to 0.950), F1 0.500 (0.333 to 0.652), ROC-AUC 0.906 (0.860 to 0.946), PR-AUC 0.379 (0.227 to 0.577); Brier 0.0584; prevalence 0.079.
  - Confusion matrix: TN 195, FP 26, FN 4, TP 15.
  - Same holdout: prior PR-AUC 0.079 / ROC-AUC 0.500; Rule_V1 at `T` PR-AUC 0.076 / ROC-AUC 0.480.
- P5-06 (`docs/ml/feature_importance.md`): permutation importance (average precision) on the 5 CV validation folds, 10 repeats. Top: `days_to_renewal` 0.2616 ± 0.1317, `history_days` 0.0334, `purchase_count` 0.0308, `last_login_days` 0.0263, `seats` 0.0236. The generator cancels only at renewal points, so renewal timing dominates; documented as a dataset property.
- P5-07: full fitted `Pipeline` at `server/.artifacts/churn/churn-rf-ds-6f4f387c9517-v1/model.joblib` (git-ignored, 430,666 bytes); committed metadata `server/models/churn/churn-rf-ds-6f4f387c9517-v1.json` (all OD-P5-8 fields: versions, dataset version and checksum, seed, dates, sizes and class counts, features, preprocessing, model type and parameters, Python 3.12.10, NumPy 2.4.6, SciPy 1.17.1, scikit-learn 1.9.1, joblib 1.6.0, CV and holdout metrics, confusion matrix, threshold and bands, importance reference, artifact name and SHA-256, `synthetic_data: true`).
- Model_Loader (`app/ml/artifact.py`): loads only the named version; checks the strict metadata, version and file name, path inside the artifact directory, SHA-256 before opening, Feature_Schema and feature list, exact scikit-learn, NumPy, SciPy and joblib versions, then `Pipeline`, `predict_proba`, `classes_ == [0, 1]` and 22 inputs. Fixed reason words; no fallback. The real artifact loads (`Pipeline`, 22 inputs, bands 0.1808 / 0.0904).
- Reproducibility: two more runs into temporary directories gave the same artifact SHA-256, the same two reports and the same three SVG files, byte for byte.
- Tests: `tests/test_ml_evaluate.py`, `tests/test_ml_training.py` (orchestrator on 260 synthetic customers, once per session; outputs, metadata round trip, reproducibility), `tests/test_ml_artifact.py` (success and every refusal; a tampered artifact is never opened).
- Quality_Gate: black 173 files unchanged; flake8 0; mypy 0 (173 files); pytest `995 passed, 287 skipped`.

### 2026-12-24: P5-04 class-imbalance experiments and threshold selection (spec task 4.1)

- Branch/ref: `feat/phase5-ml`, local only (W-08).
- Task and status: P5-04 Completed (3 points).
- Code: `server/ml/threshold.py` (threshold that maximises F1 on the out-of-fold probabilities, rounded as in serving; ties to the higher precision, then the higher threshold) and `server/app/ml/scoring.py` (one rounding rule, 4 decimals half to even; bands low `p < t/2`, medium `t/2 <= p < t`, high `p >= t`; `will_churn = p >= t`), shared by training, `predict_churn` and the Batch_Scorer.
- Class imbalance: each family run with and without class weighting (`balanced`, `balanced_subsample`); no resampling library (OD-P5-4). Out-of-fold F1 at each candidate's own threshold: `lr` 0.397, `lr_balanced` 0.414, `rf` 0.441, `rf_balanced` 0.448; `prior` 0.145, `rule_v1` 0.143. Weighting changed the threshold scale (`lr` 0.3459, `lr_balanced` 0.8584) more than the ranking quality.
- Result for the selected `rf`: `t` = 0.1808, `medium_from` = 0.0904 (stored in the Model_Metadata; inference reads them from there). Out-of-fold precision 0.349, recall 0.600.
- Tests: `tests/test_ml_threshold.py`, `tests/test_ml_scoring.py` (rounding, edges at exactly `t/2` and `t`, refused band values, round-then-band).

### 2026-12-24: P5-03 baseline, Logistic Regression and Random Forest (spec task 4.1)

- Branch/ref: `feat/phase5-ml`, local only (W-08).
- Task and status: P5-03 Completed (5 points). XGBoost deferred (OD-P5-4).
- Code: `server/ml/candidates.py`. Candidates `prior` (`DummyClassifier(prior)`), `rule_v1` (Rule_V1 recomputed at `T` from the same facts, scored 1.0 / 0.5 / 0.0, not fitted), `lr`, `lr_balanced`, `rf`, `rf_balanced`. Stratified 5-fold CV (seed `20261223`) on the training split only; each fold clones and fits the whole pipeline, preprocessing included. Selection: highest mean CV PR-AUC among the four ML candidates; within 0.005 the simpler (earlier) one wins.
- Evidence (`python -m ml.train --profile dev`, run with the committed P5-07 orchestrator; training split 958 rows, 75 positive), mean ± std CV PR-AUC / ROC-AUC:
  - `prior` 0.078 ± 0.000 / 0.500; `rule_v1` 0.088 ± 0.016 / 0.517 ± 0.035;
  - `lr` 0.402 ± 0.115 / 0.859 ± 0.022; `lr_balanced` 0.404 ± 0.137 / 0.860 ± 0.025;
  - `rf` 0.415 ± 0.155 / 0.858 ± 0.038; `rf_balanced` 0.404 ± 0.079 / 0.870 ± 0.019.
  - Selected: `rf` (0.011 above `lr_balanced`, outside the 0.005 tie band). The fold spread (0.23 to 0.62 for `rf`) is large: 15 positives per validation fold.
- Tests: `tests/test_ml_candidates.py` (selection and tie rule, baselines never selected, no XGBoost, Rule_V1 at the cut-off, stratified out-of-fold CV, every candidate is a full pipeline).
- Quality_Gate (working tree with all Phase 5 training code): black 173 files unchanged; flake8 0; mypy 0 (173 files); pytest `995 passed, 287 skipped`.

### 2026-12-24: P5-02 shared Feature_Builder and preprocessing (spec task 3)

- Branch/ref: `feat/phase5-ml`, local only (W-08).
- Task and status: P5-02 Completed (5 points).
- Code:
  - `server/app/ml/features.py`: Feature_Schema `fs-1` (22 features: 3 categorical, 19 numeric) and `build_row(facts)`, the one Feature_Builder for training at `T` and serving at `A`. Uses the Status_Rules functions; categorical values are vocabulary indices (`-1` unknown); `NaN` only for `failed_payment_share` (no transaction) and `days_since_last_activity` (no event). `matrix()` gives `float64`; no pandas.
  - `server/app/ml/pipeline.py`: `ColumnTransformer` (numeric: median `SimpleImputer` with missing indicators, `StandardScaler`; categorical: `OneHotEncoder` with fixed categories, `handle_unknown="ignore"`) inside a `Pipeline`, so every fit (each CV fold, the final model) learns preprocessing from its own training rows.
  - `ml/eda.py` section 3: per-feature summaries by label and single-feature ROC-AUC at `T` from the shared builder (pandas used here only).
- Evidence: `python -m ml.eda --profile dev`: `days_to_renewal` ROC-AUC 0.206 (lower values go with churn; the generator cancels only at renewal points), `contract_months` 0.354, `seats` 0.379, `monthly_price` 0.407, `history_days` 0.659, `tenure_months` 0.658, `purchase_count` 0.655; behavioural features 0.46 to 0.56. No missing value at `T`.
- Tests: `tests/test_ml_features.py` (docs table equals the code; every feature on hand-built facts; short history; missing values; unknown vocabulary; not scorable; determinism; pipeline width and imputation; runtime fits and predicts with `pandas`, `matplotlib` and `ml` blocked). Finding: scikit-learn 1.9.1 imports pandas by itself when it is installed; that optional import is not ours, and the runtime works without it.
- Quality_Gate: black 159 files unchanged; flake8 0; mypy 0 (159 files); pytest `933 passed, 287 skipped`.
- Next: P5-03 to P5-07 (training, evaluation, importance, artifact) and P5-08 (serving).

### 2026-12-24: P5-01 snapshot, label, EDA and leakage report (spec task 2)

- Branch/ref: `feat/phase5-ml`, local only (W-08).
- Task and status: P5-01 Completed (3 points).
- Code:
  - `server/app/ml/facts.py`: raw-fact dataclasses and `ActivityFacts` (wraps `status_rules.EventAccumulator`; skips events after the cut-off and `billing_update` `cancelled` events).
  - `server/app/repositories/features.py`: the Facts_Reader. Customers signed up by the cut-off, subscriptions started by it (later `end_date` and `cancelled_at` read as NULL), transactions and events before the end of the cut-off day; one read-only `REPEATABLE READ` transaction; bound parameters only. Used by training, batch scoring and serving.
  - `server/ml/` (training package; OD-P5-2 location of the "`ml/`" entry points): `dataset.py` (snapshot check `T = A - 90`, eligibility, labels; the only reader of `churned_at`), `eda.py`, `_stores.py` (read-only logins, target checks).
  - Import rules 9 (no `pandas`, `matplotlib` or `ml` under `app/`) and 10 (`ml/` uses no service or query repository). mypy covers `ml`; `ignore_missing_imports` for sklearn, joblib, scipy and pandas (no `py.typed`; stub packages would be unapproved dependencies).
- Evidence: `python -m ml.eda --profile dev` (6.6 s) wrote `docs/ml/eda_leakage.md`: eligible 1,198, positives 94 (7.85%); excluded 219 churned by `T`, 441 signed up after `T`, 142 signed up in `(T - 30 days, T]`. `status` at `A` reproduces the label (churned 94/94, others 0); stored `rule_churn_risk` high has 66 of the 94 positives; Rule_V1 recomputed at `T` high: 8 positives of 61. Post-`T` rows excluded for eligible customers: 972 subscriptions, 428 hidden end dates, 64 hidden cancel dates, 3,374 transactions, 92,280 events; 0 `cancelled` events on or before `T`.
- Candidate allowlist: `docs/ml/features.md` (22 features with source, logic, time boundary, kind, missing values, leakage assessment).
- Quality_Gate: black 156 files unchanged; flake8 0; mypy 0 (156 files); pytest `923 passed, 287 skipped`.
- Next: P5-02.

### 2026-12-24: Phase 5 start and Checkpoint A (spec `phase5-ml`, task 1)

- Branch/ref: `feat/phase5-ml` created locally from `9486ccb5278c11b33d504981a3704c12bbc752c6` (OD-P5-16, W-08). Readiness report committed as `8e20f1f`.
- Authorisation: the Phase 5 master implementation prompt approved OD-P5-1 to OD-P5-16 and the whole Phase 5 cycle plus P4-08 in one run. Academic supervisor confirmation (R-12) stays pending.
- Baseline (before any Phase 5 code): black 146 files unchanged; flake8 0; mypy 0 (146 files); pytest `900 passed, 287 skipped`; `status.ps1 -Verify` 31 passed; Host fingerprint `b73367387a38bc6fc404e0debb2d47af17134e6cf30fddbe918e4535b5d47d41` (users 3, refresh_tokens 5, query_sessions 5, mcp_tool_audit_logs 9, 2 migrations); contract SHA-256 `df6b40b03e8e38a5a1219d6620bf8b7ea0c310bd96fc209a77935f6c1fe4fdf0`.
- Dependencies (OD-P5-1): runtime `numpy==2.4.6`, `scipy==1.17.1`, `scikit-learn==1.9.1`, `joblib==1.6.0` in `server/requirements.txt`; training-only `pandas==3.1.2`, `matplotlib==3.11.2` in `server/requirements-dev.txt`. Each is the newest release at least 14 days old with `cp311` and `cp312` `win_amd64` wheels; numpy 2.5.x, scipy 1.18.x and scikit-learn 1.10.x had no qualifying release. Installed in `server/.venv` only; `pip check` reports no broken requirement.
- Files: `.kiro/specs/phase5-ml/` (requirements, design, tasks), `.gitignore` (`server/.artifacts/`), the two requirement files, this entry.
- Next: P5-01.
- Progress after entry: complete project 46.4% (142/306 points).

### 2026-12-24: Phase 4 final gate and completion (spec task 12)

- Branch/ref: `feat/phase4-mcp-tools`, local only (W-08), 14 commits on `577cc8d` before this entry.
  - Commits: `d4e621a` (report), `fe2a52e` (spec), `781bb02`, `710fc02`, `af69e37` (P4-01), `3232dbd` (P4-02), `3207ede` (P4-03), `0538d88` (Checkpoint B), `b77f291` (P4-04), `5dc0e35` (P4-05), `f81c714` (P4-06), `e1e6aec` (P4-07), `86f2918` (Checkpoint C, P4-08 Blocked), `31c1eea` (P4-09).
- Task matrix:
  - P4-01 to P4-07 and P4-09 Completed (30 points).
  - P4-08 **Blocked by P5-09** (5 points, not counted). No `predict_churn` tool or placeholder exists, and the verifier was not changed.
  - Phase 4: 30/35. Project: 142/306 (46.4%); 40 Completed, 1 Blocked, 47 Not Started.
- Code quality (`server/`): `black --check --diff .` exit 0 (146 files unchanged); `flake8 .` exit 0; `mypy` strict exit 0 (146 source files); `pytest` exit 0, `900 passed, 287 skipped`. The skips are the opt-in destructive, health, cross-interpreter and development smoke tests.
- Destructive integration on the Test_Targets with `DATAMIND_FINAL_GATE=1`: `280 passed in 336.12s`, no skip. This includes the two full 2,000-customer test resets and the new open-ended date-range test.
- Development smoke over `/mcp` (`DATAMIND_DEV_SMOKE=1`): 7 passed. All three tools and all three resources ran on the real development data with read-only logins.
- Database and service checks:
  - `verify_dataset --profile dev` exit 0, 5 PASS (export checksum equals `dataset_metadata`; all four files equal the regenerated ones). The business and activity data are unchanged.
  - `check_consistency --profile dev` exit 0, all seven checks 0.
  - `status.ps1 -Verify` 31 passed, 0 failed.
  - Python `GET /health/ready` 200 `ready`, postgres up (4 ms), mongodb up (27 ms).
- MCP checks:
  - Exactly three advertised tools (`get_customer_metrics`, `search_activity_logs`, `retrieve_domain_context`) and exactly three resources with the D4 MIME types. `predict_churn` is absent.
  - Schemas match the contract recursively, and the Host SDK accepts every advertised `outputSchema` (Checkpoint C).
  - The role matrix, error mapping and correlation-id logging are covered by tests.
  - Checkpoint C `contract:verify`: 19 passed, 1 failed (`predict_churn.advertised` only).
- Host checks (P4-09):
  - The live question as DATA_ANALYST used both data tools, each with status `success`; `demoFallbackMode: false`; `llmProvider: local-rule`.
  - Sessions and audit rows were persisted. No credential or unmasked email appeared in any recorded output.
- Host database changes (OD-5): rows only.
  - `users` 0 → 3 (seed), `refresh_tokens` 0 → 5, `query_sessions` 0 → 5, `mcp_tool_audit_logs` 0 → 9.
  - Structure is unchanged (5 tables, 43 columns, 9 constraints, 20 indexes, 2 migrations). Fingerprint `7b0bf736...91441` became `b7336738...5d47d41` because of the row counts only.
- Preservation:
  - Contract SHA-256 `df6b40b03e8e38a5a1219d6620bf8b7ea0c310bd96fc209a77935f6c1fe4fdf0`; diff against `d981059` exit 0.
  - `CONTRACT_DECISIONS.md` (D1 to D10, FC-01 to FC-05) and `docs/contracts/README.md` unchanged since `577cc8d`.
  - No `churn_risk_source` in any wire model, tool or resource.
  - No tracked `.env`, `.env.scripts` or `server/data/` file. 0 Host files changed.
  - `main` `1922ef6` unchanged. Remote-tracking refs equal the recorded snapshot (last reflog entries: `origin/feat/phase3-data` and `origin/develop` 2026-12-23, `origin/main` 2026-12-22). `feat/phase3-data` is still `577cc8d`.
  - The Coding Agent ran no fetch, pull, push, sync, publish, PR, merge or GitHub Actions run.
- Approved Phase 3 changes:
  - UI-1: `CustomerRepository.validate_date_range` and its SQL (open-ended ranges).
  - UI-2: `ActivityRepository.validate` (`{}` means no range).
  - UI-3: `services/dto.py` re-exports and a typed `filters`.
  - Their tests were updated, and the data dictionary section 8 records the rules.
- Dependency change: `jsonschema==4.26.0` in `requirements-dev.txt` only (UI-4). No runtime pin changed.
- Documentation: spec `tasks.md` ticked with implementation notes; `TASK_BREAKDOWN.md`; `IMPLEMENTATION_PLAN.md` Phase 4 status; `ARCHITECTURE.md` components and MCP surface; `server/README.md`; `docs/data/data-dictionary.md` section 8; the readiness report outcome.
- Known limitations:
  1. P4-08 is Blocked by P5-09.
  2. The P4-09 console logs were not captured for a credential scan.
  3. The P4-09 run count is higher than one (five sessions; see the P4-09 entry).
  4. The start-up summary log prints database host and port without credentials (Phase 2 behaviour).
  5. Redis is not installed (Host degraded, not unready).
  6. Python 3.11 is not verified locally; CI runs after Phase 6.
  7. IDE `git.autofetch` is still `true`.
- Phase 4 is complete except P4-08. Phase 5 has not been started.
- Progress after entry: complete project 46.4% (142/306 points).

### 2026-12-24: P4-09 live Host multi-tool run on PostgreSQL and MongoDB (spec task 11)

- Branch/ref: `feat/phase4-mcp-tools`, local only (W-08). Checkpoint C commit: `86f2918`.
- Pre-inspection (read-only):
  - `datamind_host`: 5 tables, 43 columns, 9 constraints, 20 indexes, 2 Prisma migrations; rows `_prisma_migrations` 2, every other table 0 (no users, no valuable data); fingerprint `7b0bf736...91441`.
  - `npx prisma migrate status`: "2 migrations found", "Database schema is up to date!".
  - `host/prisma/seed.ts` creates three accounts only when absent, never changes an existing one, and prints a generated password only when `SEED_*_PASSWORD` is unset.
- UI-6 credentials:
  - `E:\MCP-FYP\.devtools\secrets\host-seed.env` (outside the repository) was created with three `secrets.token_urlsafe(24)` values. Its ACL was reduced to the current Windows user (`icacls /inheritance:r /grant:r`; 1 entry).
  - No value was printed, and none was put on a command line: a wrapper placed them only in the seed's child-process environment.
- Seed (OD-5, minimum writes):
  - `npx prisma db seed` from `host/` created `admin@datamind.com` (ADMIN), `analyst@datamind.com` (DATA_ANALYST) and `viewer@datamind.com` (VIEWER).
  - The first run's captured output could not be decoded by the wrapper (cp1252), so it was neither shown nor scanned. A second, idempotent run (UTF-8) printed "already exists (unchanged)" for all three and "password in output: False".
  - No migrate, reset, push or SQL write was run. `datamind_business` and `datamind_activity` were not written.
- Run, with `host/.env` unchanged (`DEMO_FALLBACK_MODE=false`, `LLM_PROVIDER=local-rule`, no paid key):
  - Python: `.venv\Scripts\python.exe main.py` in `server/`. Host: `npx tsx src/server.ts` in `host/`; no build output was created.
  - `GET /api/v1/health/ready`: HTTP 200 `ready`, with postgres up (critical), `mcp_server` up (critical), `mcpMode` `live`, and redis down (non-critical, not installed).
  - Analyst login HTTP 200. Capabilities: `mode` `live`, `demoFallbackMode` false, `llmProvider` `local-rule`, `contractVersion` `1.1.0`.
- Question as DATA_ANALYST (`POST /api/v1/analytics/query`, JSON mode): "Show enterprise customers and their recent login activity".
  - HTTP 200, `meta` `{"demoFallbackMode": false, "llmProvider": "local-rule"}`.
  - Trace step 1: `get_customer_metrics` success, "10 customers returned". Step 2: `search_activity_logs` success, "22 events returned".
  - Summary: "Found 230 customers (enterprise) with total monthly spend of 172,064.65 (average 748.11). CUST-0009 has 22 recent activity events; the latest is page view at 2026-12-23T12:38:36.246Z."
  - Host-built table (9 columns, 10 rows) and bar chart.
  - No email in the answer (the Host masks before the model; any email would be masked). No `"event_id"`, `churn_risk_source`, `"_id"` or connection URL.
- The same question as VIEWER: HTTP 200 live. Only `get_customer_metrics` ran ("Not available for your role: search activity logs"). The Host withholds the analyst-only tool, as the Python gate would.
- Run count, recorded as observed: the live script ran four times.
  - Two early runs printed nothing to the tool console and stopped at an over-broad `_id` check (it matched inside `customer_id`) after their analyst question.
  - One run printed and stopped at the same check.
  - The fixed run completed both roles.
- Host rows after the run (read-only aggregates, no parameters):
  - `users` 3;
  - `refresh_tokens` 5 (five logins);
  - `query_sessions` 5, all `COMPLETED` (analyst 4, viewer 1);
  - `mcp_tool_audit_logs` 9, all `SUCCESS` and all linked to a session (analyst 4 × `get_customer_metrics`, 4 × `search_activity_logs`; viewer 1 × `get_customer_metrics`), with 5 distinct trace ids;
  - the latest analyst session has exactly the two tool rows in order;
  - no audit parameter holds an `@`.
- After:
  - `datamind_host` structure unchanged (5 tables, 43 columns, 9 constraints, 20 indexes, 2 migrations). Rows `users` 3, `refresh_tokens` 5, `query_sessions` 5, `mcp_tool_audit_logs` 9. The new fingerprint `b73367387a38bc6fc404e0debb2d47af17134e6cf30fddbe918e4535b5d47d41` differs only by these row counts.
  - `check_consistency --profile dev` exit 0, all seven checks 0.
  - `status.ps1 -Verify` 31 passed, 0 failed.
  - 0 Host files changed.
- Limitation: the Python and Host console logs of this run were not captured to a file and were not scanned for credentials before the processes were stopped. The P2-08 run and the Python unit tests (`test_mcp_boundary.py`) cover the redaction. All recorded output above was scanned by the scripts (passwords replaced, JWTs masked) before display.
- Progress after entry: complete project 46.4% (142/306 points).

### 2026-12-24: Checkpoint C (spec task 10): conformance and Host compatibility; P4-08 Blocked

- Branch/ref: `feat/phase4-mcp-tools`, local only (W-08). P4-07 work commit: `e1e6aec`.
- Server from `server/` (`main.py`, runtime read-only logins, development stores). `GET /health/ready`: 200.
- `npm run contract:verify -- --url http://localhost:8000/mcp` (from `host/`): exit 1, `19 passed, 1 failed, 0 warnings`.
  - The only FAIL is `predict_churn.advertised` ("not in tools/list"), expected under D3 and OD-3.
  - PASS:
    - `auth.no_token`, `auth.wrong_secret`, `auth.expired` (401);
    - `connect`;
    - `input_schema` of all three tools;
    - `valid_call` of all three tools;
    - `get_customer_metrics.reject.limit_over_cap`, `.value_outside_whitelist`, `.unknown_key`;
    - `search_activity_logs.reject.missing_user_id`, `.bad_identifier`;
    - `retrieve_domain_context.reject.empty_query`, `.unknown_topic` (all "refused with isError { code, message }");
    - `search_activity_logs.rbac`;
    - `host_client` ("Host client discovered 3 tools and read 3 customers").
  - No WARN.
- Host SDK `outputSchema` check (OD-7, design 10): a throw-away ES module in `%TEMP%` used the Host's installed `@modelcontextprotocol/sdk` 1.32.1 `Client.callTool`, which validates `structuredContent` against the advertised `outputSchema`. The service secret was read from `host/.env` inside the script and never printed. Result, exit 0:
  - all three tools advertise `outputSchema`;
  - accepted: `get_customer_metrics` (start-only date range), `search_activity_logs` (`timestamp_range: {}`), `retrieve_domain_context` (churn topic), and an empty-match `get_customer_metrics`;
  - all three resources read with their D4 MIME types (3196, 1498 and 24 characters).
  - No schema was refused. Requirement 10.4 was not triggered.
- P4-08: recorded as **Blocked by P5-09** in `TASK_BREAKDOWN.md`, not Completed. No `predict_churn` tool, placeholder or verifier change was made.
- Invariants:
  - `check_consistency --profile dev` exit 0, all seven checks 0;
  - development smoke (`DATAMIND_DEV_SMOKE=1`) 7 passed;
  - `status.ps1 -Verify` 31 passed, 0 failed;
  - `datamind_host` fingerprint `7b0bf736...91441`, unchanged;
  - contract diff against `d981059` exit 0;
  - 0 files under `host/` changed since `577cc8d`.
- Next: P4-09, the only task that writes to `datamind_host` (OD-5).
- Progress after entry: 137/306 (44.8%). P4-08 Blocked (5 points, not counted).

### 2026-12-24: P4-07 Python tool, resource, schema and RBAC tests (spec task 9)

- Branch/ref: `feat/phase4-mcp-tools`, local only (W-08). P4-06 work commit: `f81c714`.
- New cross-cutting tests (the per-task tests of P4-01 to P4-06 stay):
  - `tests/test_tool_schemas.py` (10): the production server (in-memory FastMCP client) advertises exactly the three Phase 4 tools, with no `predict_churn`. Each has `readOnlyHint`, draft 2020-12 valid input and output schemas without `$ref` or `$defs`, an input schema equal to the contract arguments and an output schema equal to the contract result (recursive comparison). Sample results, including empty and open-ended ones, validate against both the advertised `outputSchema` and the contract. A `churn_risk_source` key is refused by both.
  - `tests/test_mcp_rbac_matrix.py` (4): 3 roles × 4 contract tools, twice, interleaved on one Host session with a different user token per call. Outcomes are stable and equal the design 9 matrix. Refused calls never reach the services. Every role reads all three resources on the same session. A token with an unknown role gets 401 for tools, resource read and list. `tools/list` is identical for all roles.
  - `tests/test_mcp_properties.py` (3): 60 seeded argument sets per tool (`tests/prop.py`), mixing valid values, wrong types, `null`, operator objects, unknown keys and marker strings. Every response is either a contract-valid result (the model accepts the arguments) or `INVALID_TOOL_ARGUMENTS` (the model refuses them) with no marker in the message, and never plain text. Results hold no `churn_risk_source`, `event_id` or unmasked email. Both branches occur for each tool.
  - `tests/test_mcp_layering.py` (3): `app/tools`, `app/resources`, `app/mcp` and `app/models` import no database driver and nothing under `app.repositories`. `app/models` depends only on `app.domain`. Tools hold no `execute(`, `.find(` or `connections`. `tests/test_import_boundary.py` is unchanged and green.
- Coverage of the P4-07 list:
  - Already covered: exact tool and resource lists (`test_mcp_transport.py`, `test_resources.py`, `test_tool_schemas.py`); explicit `null` and extra-property refusal (`test_contract_models.py` and the three tool files); authentication (Phase 2 `test_mcp_auth.py`, 401 for resources); UI-7 (`test_mcp_boundary.py`); sanitised errors and timeouts (`test_mcp_errors.py`, `test_tool_services.py`, `test_mcp_boundary.py`); correlation ids (`test_mcp_boundary.py`); data minimisation (contract email pattern in every result check; development smoke).
  - New in this task: the role matrix and the property and layering tests.
- Destructive integration suite on the Test_Targets (`tests/integration`, variables loaded by the masked helper): `279 passed, 1 skipped in 158.57s`. The skip is the opt-in final-gate test (`DATAMIND_FINAL_GATE=1`); it runs in the Phase 4 final gate.
- Quality_Gate: `black --check` 0; `flake8` 0 (one over-long docstring line fixed after the first run); `mypy` 0; `pytest` exit 0, `900 passed, 287 skipped`.
- Contract JSON unchanged.
- Progress after entry: complete project 44.8% (137/306 points).

### 2026-12-24: P4-06 boundary validation, limits and safe error mapping (spec task 8)

- Branch/ref: `feat/phase4-mcp-tools`, local only (W-08). P4-05 work commit: `5dc0e35`.
- Implementation: the error layer was built during P4-02 (`ContractMiddleware`, `app/mcp/errors.py`, `app/tools/_common.py`) and applied to every tool and resource since. This task closes the remaining paths and proves them:
  - Unknown and unregistered tools (UI-7): a non-contract name gives `UNKNOWN_TOOL` for every role. `predict_churn` gives `UNKNOWN_TOOL` for ADMIN and DATA_ANALYST and `FORBIDDEN_ROLE` for VIEWER, whatever the arguments. The role comes from the verified token only (a `role` argument is refused as an unknown key). No placeholder tool is registered.
  - FastMCP's own outcomes: a plain-text `ToolError` and a masked crash both give `TOOL_FAILED` "The tool failed"; a contract-shaped `ToolError` passes unchanged. The exception text never reaches the client.
  - Limits at the boundary: `limit` 1 and 50 accepted, 0 and 51 refused; `user_id` 64 characters accepted, 65 refused; `query` 500 accepted, 501 refused; a 365-day range accepted, 366 refused. The repositories re-check the same rules.
  - Logs: one record per refusal or failure with tool, role and `X-Correlation-ID`; no arguments, values or exception text.
  - Store outage with the real Tool_Services (unreachable PostgreSQL and MongoDB): both data tools return `TOOL_FAILED` with a fixed store message; the PostgreSQL schema resource returns "Resource unavailable"; the static MongoDB resource still works. No URL, host or password appears in any result or log line.
  - Cancellation: the middleware and tool wrapper catch `Exception` only, so cancellation propagates (tested in `test_tool_services.py`).
- Known, pre-existing behaviour (recorded, not changed): the Phase 2 start-up summary log line prints database host and port without credentials (`settings.safe_summary()`).
- Tests: `tests/test_mcp_boundary.py` (31):
  - UI-7 for three roles × three argument sets;
  - role from the token, not the arguments;
  - 3 roles × 4 non-contract names;
  - plain-text, masked and shaped error normalisation;
  - 12 limit cases;
  - correlation ids and no arguments in logs (`capfd`);
  - the real outage case.
- Results: Quality_Gate `black --check` 0; `flake8` 0 (after shortening two comment rules); `mypy` 0; `pytest` exit 0, `880 passed, 287 skipped`.
- Contract JSON unchanged.
- Progress after entry: complete project 43.8% (134/306 points).

### 2026-12-24: P4-05 three MCP resources (spec task 7)

- Branch/ref: `feat/phase4-mcp-tools`, local only (W-08). P4-04 work commit: `b77f291`.
- `server/app/resources/catalog.py` registers exactly three resources: `datamind://schema/postgresql` (`text/markdown`), `datamind://schema/mongodb` (`text/markdown`) and `datamind://models/churn/metadata` (`application/json`). `datamind://business/rules` is not exposed (FC-02). A failure gives a fixed "Resource unavailable" protocol error and no partial content; logs carry the URI, category and correlation id only.
- `server/app/services/resources.py`:
  - **PostgreSQL text:** the 17 customer fields with source column and rule (data dictionary 6.1, D7), the filter values, the ordering, limit, summary, date-range, status and Rule_V1 rules, plus live `dataset_metadata` values (as-of date, dataset version, customer count). It states "Active `churn_risk` source: `rule` (Rule_V1, an operational business rule). No trained churn model is active."
  - **MongoDB text:** the event fields, the nine event types with metadata keys, the channel, priority and billing values, timestamp rules (UTC `Z`, `{}` means no range), the `user_id` = `customer_id` mapping, and the statement that no internal event id is returned.
  - **Model metadata:** exactly `{"status":"not_trained"}`.
- `ToolServices` gained `metadata` and `read_postgres_schema` (metadata read through the worker-thread bridge; repository errors become `ServiceError`), plus `read_mongo_schema` and `read_model_metadata`.
- Access (OD-8):
  - No valid token gives 401 from the service-token guard before MCP.
  - `ContractMiddleware.check_resource_access` (FastMCP's documented resource authorization hook) and `on_list_resources` require a verified identity whose role is in `RESOURCE_ROLES` (ADMIN, DATA_ANALYST, VIEWER). The Host's connection identity (`datamind-host`/VIEWER) may read.
- UI-8: `tests/test_mcp_transport.py` asserts that `resources/list` holds exactly `REGISTERED_RESOURCES` and no `datamind://business/rules`.
- Tests:
  - `tests/test_resources.py` (19):
    - every source column named in the PostgreSQL text exists in `0001_business_schema.sql`;
    - the event types and metadata keys of the MongoDB text match `activity_events.validator.json`;
    - no role names, credentials, hosts, `event_id` or `churn_risk_source`;
    - the exact `not_trained` JSON;
    - the metadata bridge (no dataset gives `no_dataset`, slow gives `timeout`);
    - exactly three resources with D4 MIME types;
    - 3 roles × 3 resources allowed;
    - the Host identity may read;
    - list and read without a token give 401;
    - unknown or unapproved URIs refused;
    - a failing read returns no content and no secret.
  - `tests/test_dev_smoke.py` `test_mcp_resources`, on the development stores: as-of `2026-12-23`, `ds-6f4f387c9517`, 2000 customers, MIME types, `not_trained`, the verifier's domain question, and exactly three tools.
- Results:
  - Quality_Gate: `black --check` 0; `flake8` 0; `mypy` 0; `pytest` exit 0, `849 passed, 287 skipped`.
  - Development smoke (`DATAMIND_DEV_SMOKE=1`): 7 passed in 4.36 s.
- Contract JSON unchanged. No database write.
- Progress after entry: complete project 42.8% (131/306 points).

### 2026-12-24: P4-04 `retrieve_domain_context` and curated business rules (spec task 6)

- Branch/ref: `feat/phase4-mcp-tools`, local only (W-08). Checkpoint B commit: `0538d88`.
- Curated content: `server/app/domain_context/churn.json` (5 entries), `metrics.json` (8), `schema.json` (6) and `guardrails.json` (7), version `1.0.0` each.
  - Ids follow `CTX-<TOPIC>-NN`.
  - Every entry records its source (data dictionary sections, `dataset.md` 7, D1 to D9, the contract, OD-4, OD-8, UI-1, UI-2, UI-5).
  - Nothing was invented: text is copied or paraphrased from those documents only.
- OD-4 and UI-5:
  - `CTX-CHURN-01` states the Rule_V1 thresholds exactly as in data dictionary 11.2 and labels Rule_V1 an operational business rule: "not a trained machine-learning prediction, not a probability and not a model-derived risk band".
  - `CTX-CHURN-02` says "No trained churn model is available in this version." and that there are no probabilities, no model version, no model bands and no model threshold.
  - `CTX-CHURN-03` gives the D8 label definition (training data, not a prediction). `CTX-CHURN-04` gives the D3 `not_found` meaning, framed as "when churn prediction becomes available". `CTX-CHURN-05` explains churned status versus churn risk.
- `server/app/services/domain_context.py`:
  - Loads exactly the four file names from the package directory and validates them with strict models (ids, topic and file name agree, lengths, semver, no extra keys, unique ids).
  - A broken or missing file raises `ConfigurationError` naming the file and field, never its content, so `main.py` refuses to start.
  - Deterministic matcher: NFKC and casefold, `[a-z0-9_]` tokens, stop words; score 3 per keyword, 2 per title token, 1 per content token; score 0 dropped; order by score then id; at most 5.
- `ToolServices` gained `domain_context` and `retrieve_domain_context` (pure, no worker thread). The tool is `server/app/tools/retrieve_domain_context.py`:
  - contract description, `readOnlyHint`;
  - `query` 1 to 500 and optional `topic` (no `null`);
  - `outputSchema` from `DomainContextOutput`;
  - echoes `query`, and `topic` as `null` when none was given;
  - every role may call it.
- `REGISTERED_TOOLS` now holds all three Phase 4 tools.
- Tests: `tests/test_domain_context.py` (34):
  - four topics, versions, ids and lengths;
  - every cited source file exists;
  - Rule_V1 equality with the data dictionary;
  - the business rule kept separate from ML, with no percentages or probability-like numbers in the churn topic;
  - no credentials, internal role names or emails (only the masked example);
  - eight broken-file cases and missing or unreadable files;
  - the verifier question returns `CTX-CHURN-01` first;
  - topic filter, five-match cap, empty result, normalised tokens;
  - 200 seeded queries give identical results from two independent loads;
  - advertised schemas vs the contract, all three roles, nine invalid argument sets.
- Quality_Gate: `black --check` 0; `flake8` 0; `mypy` 0; `pytest` exit 0, `830 passed, 286 skipped`.
- Contract JSON unchanged.
- Progress after entry: complete project 41.8% (128/306 points).

### 2026-12-24: Checkpoint B (spec task 5): early verifier run on the development stores

- Branch/ref: `feat/phase4-mcp-tools`, local only (W-08). P4-03 work commit: `3207ede`.
- Server started from `server/` with `.venv\Scripts\python.exe main.py` (runtime read-only logins from `server/.env`). `GET /health/ready`: 200.
- `npm run contract:verify -- --url http://localhost:8000/mcp`, run from `host/`: exit 1, `15 passed, 2 failed, 0 warnings`.
  - PASS: `auth.no_token`, `auth.wrong_secret`, `auth.expired` (all 401); `connect`; `get_customer_metrics.input_schema`, `search_activity_logs.input_schema`; both `valid_call` checks; `get_customer_metrics.reject.limit_over_cap`, `.reject.value_outside_whitelist`, `.reject.unknown_key`; `search_activity_logs.reject.missing_user_id`, `.reject.bad_identifier` (all "refused with isError { code, message }"); `search_activity_logs.rbac` (VIEWER refused); `host_client` ("Host client discovered 2 tools and read 3 customers"). The Host SDK validates `structuredContent` against the advertised `outputSchema` there.
  - FAIL, as expected at this point: `retrieve_domain_context.advertised` (built in P4-04) and `predict_churn.advertised` (D3; Blocked by P5-09).
- Both data tools were also exercised on the real data by the development smoke test (P4-02 and P4-03 entries).
- `predict_churn`: not in `tools/list`.
- Data and invariants:
  - `check_consistency --profile dev` exit 0, all seven checks 0.
  - The smoke test `test_dataset_metadata` still sees checksum `6f4f387c...bbae5`.
  - `status.ps1 -Verify` 31 passed, 0 failed.
  - `datamind_host` fingerprint `7b0bf736...91441` (unchanged).
  - Contract diff against `d981059` exit 0.
  - No file under `host/` changed since `577cc8d`.
- Progress unchanged: 125/306 (40.8%).

### 2026-12-24: P4-03 `search_activity_logs` (spec task 4)

- Branch/ref: `feat/phase4-mcp-tools`, local only (W-08). P4-02 work commit: `3232dbd`.
- `server/app/tools/search_activity_logs.py`:
  - Contract description verbatim and `readOnlyHint: true`.
  - Required `user_id` (contract id pattern); optional `event_types` (1 to 9 contract values), `timestamp_range` (each bound optional, offset-aware order check) and `limit` (1 to 50). None of them may be `null`.
  - Explicit `outputSchema` from `ActivityLogsOutput`.
  - Calls the Phase 3 Activity_Service through Tool_Services; VIEWER is refused by the middleware before the call.
  - `REGISTERED_TOOLS` is now `get_customer_metrics`, `search_activity_logs`.
- UI-2 (repository part done in P4-01): `timestamp_range: {}` is no range (full history up to the As_Of_Date). A start or end alone is honoured. An explicit `null` is refused at the boundary.
- Unknown customer: the Activity_Service returns `returned: 0`, `event_counts: {}`, `events: []`. Seen in `tests/test_services_unit.py` and on the development stores (`CUST-99999`).
- Tests:
  - `tests/test_tool_search_activity_logs.py` (44):
    - advertised schemas vs the contract (`required == ["user_id"]`);
    - ADMIN and DATA_ANALYST results validated against the contract;
    - VIEWER gets `FORBIDDEN_ROLE` with no service call;
    - the token `sub` is never the data filter;
    - nine argument combinations reach the service unchanged;
    - unknown customer gives an empty valid result;
    - 23 invalid argument sets refused safely (including `customer_id` and `sub` as extra keys, operator objects, 10 event types, reversed ranges, explicit `null` values);
    - six `ServiceError` categories.
  - `tests/test_dev_smoke.py` `test_mcp_search_activity_logs` (development stores over `/mcp`):
    - `returned == min(50, total)`;
    - newest first with `Z` timestamps and no `event_id`;
    - `{}` gives the same result as no range;
    - start-only plus end-only counts add up to the full total;
    - unknown customer empty;
    - VIEWER refused.
- Results:
  - Quality_Gate: `black --check` 0; `flake8` 0; `mypy` 0; `pytest` exit 0, `798 passed, 286 skipped` (smoke tests skipped without the opt-in).
  - Development smoke with `DATAMIND_DEV_SMOKE=1`: 6 passed in 4.67 s.
- Contract JSON unchanged. No database write.
- Progress after entry: complete project 40.8% (125/306 points).

### 2026-12-24: P4-02 service wiring and `get_customer_metrics` (spec task 3)

- Branch/ref: `feat/phase4-mcp-tools`, local only (W-08). P4-01 work commit: `af69e37`.
- Service wiring:
  - `server/app/services/runtime.py` (new) holds `ToolServices`, `ToolServicesPort` (the protocol the tools use) and `build_tool_services(connections, settings)`. It composes MetadataRepository, CustomerRepository and ActivityRepository (query timeout from settings), CustomerService and ActivityService on the application's single `DatabaseConnections`.
  - Every call runs through `run_blocking` in a worker thread with budget `(max(pool, connect, server-selection timeout) + 3 × query timeout) / 1000 + 1` s (21 s with the defaults). Expiry gives `ServiceError("timeout")`. The worker is not killed; the driver timeouts end it.
  - Cancellation propagates.
  - `churn_risk_sources` is dropped (FC-01).
- `server/app/main.py`: connections and Tool_Services are built first. The default MCP server is `build_contract_server(tool_services)`. `app.state.tool_services` is set. The lifespan is unchanged (open once, close once).
- `server/app/mcp/server.py`: `build_mcp_server()` is unchanged in behaviour (bare, for Phase 2 tests); `build_contract_server(services)` registers the tools.
- `server/app/mcp/rbac_middleware.py`: `ContractMiddleware` (`RoleGateMiddleware` kept as an alias) keeps the Phase 2 role gate and adds error shaping:
  - FastMCP argument validation gives `INVALID_TOOL_ARGUMENTS` with a safe message (FastMCP's own text repeats the input value, probe F1).
  - `NotFoundError` gives `UNKNOWN_TOOL`.
  - A non-contract `ToolError` text gives `TOOL_FAILED`.
  - Any other exception gives `TOOL_FAILED`.
  - It also adds the resource access check used in P4-05.
  - Logs carry the tool, role and correlation id only.
- `server/app/mcp/errors.py`:
  - The `ServiceError` → code table with fixed messages (`validation` → `INVALID_TOOL_ARGUMENTS` "Invalid value for '<field>'"; every other category → `TOOL_FAILED` with a fixed text).
  - `validation_message` builds `<path>: <rule>` from Pydantic `errors(include_input=False)`. Path segments are shown only if plain identifiers, and unknown keys always become `<field>`.
  - `is_contract_error`, and a 300-character cap.
- `server/app/mcp/identity.py`: `current_correlation_id()`. `server/app/security/guard.py`: public `correlation_id(scope)`. `server/app/security/rbac.py`: `RESOURCE_ROLES` and `can_read_resource` (OD-8).
- `server/app/tools/_common.py` (`invoke`, `supplied`, `READ_ONLY`) and `server/app/tools/get_customer_metrics.py`:
  - The contract description is used verbatim, with `readOnlyHint: true`.
  - Parameters are the contract properties, typed with the strict models (optional, no `null`).
  - The explicit `outputSchema` comes from `CustomerMetricsOutput` via `app.models.contract.json_schema` (dereferenced).
  - The result is `structuredContent` plus the same JSON as text.
- Defect found and fixed during the task: a caller-supplied unknown argument name was echoed in the validation message (`zz-marker...: unknown argument`). Unknown keys are now always shown as `<field>`. A test covers it.
- UI-8: `tests/test_mcp_transport.py` now asserts that `tools/list` holds exactly `REGISTERED_TOOLS` and no `predict_churn` (was `== []`). `resources/list` is still `[]` until P4-05.
- New tests:
  - `tests/mcp_client.py`: a live MCP client with a Host session and a fresh token per request.
  - `tests/fake_services.py`.
  - `tests/test_tool_get_customer_metrics.py` (43 tests):
    - advertised schemas vs the contract, with no `$ref`;
    - a valid call validated against the contract and the advertised `outputSchema`;
    - all three roles;
    - supplied arguments reach the service unchanged, including every allowed filter value and open-ended date ranges;
    - 21 invalid argument sets refused with no service call and no marker or input in the message;
    - all seven `ServiceError` categories;
    - an unexpected exception leaks no SQL or URL;
    - caller field names sanitised.
  - `tests/test_tool_services.py` (10): budget formula, argument passing, timeout without killing the worker, error propagation, cancellation, composition on the given connections, `create_app` wiring, no store configured.
  - `tests/test_mcp_errors.py` (18): mapping table, path sanitising, no input echo, placeholder, contract-error detection, cap.
  - `tests/test_dev_smoke.py`: an MCP-level `get_customer_metrics` call over `/mcp` on the development stores.
- Results:
  - Quality_Gate: `black --check` 0; `flake8` 0; `mypy` 0 (133 source files); `pytest` exit 0, `759 passed, 280 skipped`. The shell still had `DATAMIND_DEV_SMOKE=1` set, so the 5 development smoke tests ran and passed inside this run.
  - Separate development smoke run: 5 passed in 4.12 s, including the MCP call. Results: 20 customers, summary 2000, emails masked, numeric id order, start-only plus end-only counts add to 2000, the `at_risk` filter count equals `by_status.at_risk`.
- Contract JSON unchanged. No database write, credential or Host change.
- Progress after entry: complete project 39.2% (120/306 points).

### 2026-12-24: P4-01 strict contract models (spec task 2)

- Branch/ref: `feat/phase4-mcp-tools`, local only (W-08). Base: `710fc02`.
- `server/app/models/contract.py` (new) is the single definition of every contract v1.1.0 shape:
  - Argument models for the four tools: `GetCustomerMetricsArgs`, `SearchActivityLogsArgs`, `PredictChurnArgs`, `RetrieveDomainContextArgs`.
  - Result models for the four tools, plus the nested `CustomerFilters`, `DateRange`, `TimestampRange`, `SummaryDTO`, `CustomerDTO`, `ActivityEventDTO`, `ChurnPredictionDTO`, `DomainMatchDTO` and the error body `ContractErrorBody`.
  - All models are strict, frozen and `extra="forbid"`.
  - Optional properties use `omittable()`: they may be absent, an explicit `null` is refused, and the schema has no `null` branch and no default.
  - The all-optional objects drop unset keys when dumped.
  - Semantic validators: `date_range` start ≤ end and at most 365 days when both bounds are present; `timestamp_range` start ≤ end with offset-aware ordering; `returned == len(events)`.
  - The `predict_churn` models exist for P5-09 and are not registered.
- UI-3: `server/app/services/dto.py` now re-exports these classes (same objects; Phase 3 import paths unchanged). `CustomerMetricsOutput.filters` is the typed `CustomerFilters` (was `dict[str, str]`), and the Customer_Service builds it with `model_validate`. Contract bounds were added where the old DTOs had none (event metadata string ≤ 200 and key ≤ 64; counts ≤ 2**53-1). Event `metadata` is optional as in the contract, and the service always sets it.
- UI-1 (Phase 3 change, approved): `CustomerRepository.validate_date_range` accepts `start` only, `end` only and `{}`. Each bound is bound on its own (`signup_date >= start`, `signup_date <= end`), the 365-day cap applies only when both are given, and an explicit `null` bound is refused. `CustomerPage.date_range` is `(start | None, end | None)`, and the service echoes exactly the supplied bounds (`null` when no range was given).
- UI-2 (Phase 3 change, approved): `ActivityRepository.validate` treats `timestamp_range: {}` like no range (D6 as-of cap). A supplied bound is honoured on its own, as before.
- UI-4: `jsonschema==4.26.0` added to `server/requirements-dev.txt` only (already installed at that version as a dependency of `mcp`; no runtime change). `mypy.ini` gains `[mypy-jsonschema.*] ignore_missing_imports = True`, because the package has no type information and the stub package would be an unapproved dependency.
- Tests:
  - `tests/contract_schema.py` (new helper) compares any schema with the contract recursively: properties, required, `additionalProperties`, nullability, types, enum, pattern, numeric, length and item bounds.
  - `tests/test_contract_models.py` (38 tests): every argument and result model vs the contract; a mutation test proving the comparison reports drift; strictness; draft 2020-12 validity; forbidden field names; no `null` or default on optional arguments; re-export identity; valid samples accepted by both model and contract schema; invalid samples refused by the model (and by the contract schema where it can express the rule); exclude-unset dumps; offset ordering; sample results round-trip and validate against both schemas; unmasked email, `churn_risk_source`, `event_id` and over-long metadata refused; open-ended echo and required `null` values.
  - `tests/test_customer_repository_unit.py`: the old "start only is refused" case was replaced by explicit-`null` and non-mapping cases; accepted open-ended windows and their bound parameters were added.
  - `tests/test_activity_repository_unit.py`: the empty range, end only and both bounds with offsets.
  - `tests/integration/test_it_customer_repository.py`: start only, end only and `{}` counts checked against the owner's own SQL counts.
- Results:
  - `black --check` exit 0; `flake8` exit 0; `mypy` exit 0 (125 source files).
  - `pytest` unit run: 680 passed, 284 skipped (before the last lint fixes); the model and repository unit files 101 passed.
  - Destructive integration on the Test_Targets: `test_it_customer_repository.py` 34 passed, `test_it_activity_repository.py` 9 passed (output masked, 0 secret hits).
- Contract JSON unchanged. No database, credential or Host change.
- Progress after entry: complete project 37.6% (115/306 points).

### 2026-12-24: Phase 4 start, baseline and spec (Checkpoint A, spec tasks 1.1 to 1.5)

- Authorisation: the Project Owner approved the Phase 4 readiness report decisions OD-1 to OD-10 (OD-4, OD-5 with limits and safeguards) and asked for Checkpoint A only: branch, baseline, report commit, spec. No Phase 4 task is implemented.
- Branch: `git switch -c feat/phase4-mcp-tools 577cc8d` from `feat/phase3-data` at `577cc8d` (clean apart from the untracked report). Afterwards `feat/phase3-data` `577cc8d`, `main` `1922ef6`, both unchanged.
- Baseline on `feat/phase4-mcp-tools` at `577cc8d`:
  - Quality_Gate (`server/`): `black --check --diff .` exit 0 (122 files unchanged); `flake8 .` exit 0; `mypy` exit 0 (122 source files); `pytest` exit 0 (`635 passed, 283 skipped`).
  - `status.ps1 -Verify`: `verify: 31 passed, 0 failed`.
  - `datamind_host`: 5 tables, 43 columns, 9 constraints, 20 indexes, 2 Prisma migrations; rows `_prisma_migrations` 2, `mcp_tool_audit_logs` 0, `query_sessions` 0, `refresh_tokens` 0, `users` 0; fingerprint `7b0bf736da78c24c3658cf864cc03e49707108a45111590bb65acaf248f91441`.
  - Contract: SHA-256 `df6b40b03e8e38a5a1219d6620bf8b7ea0c310bd96fc209a77935f6c1fe4fdf0`; `git diff --exit-code --quiet d981059 -- docs/contracts/mcp-tool-contract.json` exit 0.
  - Working tree: only `docs/phase4/` untracked.
- Readiness report committed: `d4e621a` (`Phase 4: readiness report (W-08, local)`), staged-diff secret scan 0 hits.
- Dependency verification (OD-9, read-only, no change):
  - Installed `fastmcp 4.2.7`, `mcp 2.3.0`, `pydantic 2.14.4`; `jsonschema 4.26.0` is installed only as a dependency of `mcp`.
  - PyPI JSON API: newest `fastmcp 4.2.11` (2026-12-22) and `mcp 2.4.1` (2026-12-23); no advisory listed for the pinned versions. No pin change is proposed.
- FastMCP 4.2.7 behaviour, observed with two throw-away scripts in `%TEMP%` (not committed; design 1.4, F1 to F12):
  - Strict input validation returns plain Pydantic text that repeats the input value, not `{code, message}`.
  - A tool exception is masked into plain text before middleware.
  - An unregistered tool gives plain `Unknown tool`.
  - `X | None = None` accepts an explicit `null`.
  - Middleware can catch `ValidationError` and `NotFoundError`.
  - Resource MIME types and the `on_read_resource` and `on_list_resources` hooks work.
  - The spec designs around each of these.
- Seed inspection for P4-09 (read-only): `host/prisma/seed.ts` creates three accounts only when absent and never changes an existing one, but prints a generated password when `SEED_*_PASSWORD` is unset. The spec therefore requires the variables from a protected file.
- Gap found: the contract (and the Host schema) allow a half-open or empty `date_range`, but the Phase 3 `CustomerRepository.validate_date_range` requires both bounds. Recorded as UI-1 for a Project Owner decision. No code was changed.
- Spec: `.kiro/specs/phase4-mcp-tools/` (`requirements.md` with 18 requirements, `design.md`, `tasks.md` with 12 tasks, `.config.kiro`). Open items UI-1 to UI-10 are in design section 13.
- Not changed: application code, tests, Host files, contract, decisions, databases, credentials, dependencies. No fetch, pull, push, PR or merge.
- Commits: `d4e621a` (readiness report), `fe2a52e` (spec files only), `781bb02` (this entry), plus a follow-up that records these SHAs and ticks spec task 1.5.
- Next: Project Owner review of the spec (task 1.6). Implementation of P4-01 waits for that approval.
- Progress after entry: complete project 36.6% (112/306 points), unchanged.

### 2026-12-24: Authorised development reset and smoke checks (spec tasks 10.7 and 12.7)

- Branch/ref: `feat/phase3-data`, local only (W-08). Base commit: `48561f9`.
- Authorisation: the Project Owner authorised one controlled development reset with seed `20261223`, As_Of_Date `2026-12-23`, 2,000 customers, targets `datamind_business` (PostgreSQL) and `datamind_activity` (MongoDB). It ran once; no second reset.
- Pre-flight (read-only, before the reset): target names are not `_test` databases and are the only two the dev profile allows. Session as `datamind_analytics_ro` on `datamind_business` with read-only `on`. All six business tables held 0 rows; the public schema held those six tables and `migration_history`; no Host table was present. `datamind_activity` held only `activity_events` with 0 documents, the strict validator and the four indexes (`_id_`, `customer_id_1_timestamp_-1`, `event_id_1`, `event_type_1_timestamp_-1`). No unexpected or valuable data. `datamind_host` excluded; fingerprint `7b0bf736...91441`.
- Reset (from `server/`): `python -m scripts.reset_dataset --profile dev --confirm-business-db datamind_business --confirm-activity-db datamind_activity --seed 20261223 --as-of 2026-12-23 --customers 2000`, exit 0 in 72.6 s. Rows: customers 2000, subscriptions 6870, transactions 15260, customer_metrics 2000, churn_predictions 0, dataset_metadata 1; events activity_events 395311. Dataset_Checksum `6f4f387c95176fbcd383a77be7490ae77a7a9573ed5a5f48b63940b1673bbae5`, Dataset_Version `ds-6f4f387c9517` (same as the P3-05 generator run and the final-gate test-target resets).
- Checks after the reset, each actually run:
  - `verify_dataset --profile dev`: exit 0 in 50.5 s, 5 PASS.
  - `check_consistency --profile dev`: exit 0 in 1.8 s; all seven checks 0.
  - New `server/tests/test_dev_smoke.py` (opt-in `DATAMIND_DEV_SMOKE=1`; only the runtime read-only logins from `server/.env`): 4 passed in 0.91 s. It checks the session login and read-only flag, the metadata (as-of, seed, count, checksum, version), Customer_Service (20 customers by default, summary 2000 equal to the sum of `by_status`, every email masked, no `churn_risk_source` in the DTO, every source `rule`, a `status=active` filter agreeing with `by_status`) and Activity_Service for one customer (`returned = min(50, total)`, UTC `Z` timestamps in descending order, no `event_id`).
  - `GET /health/ready`: 200 `ready`, postgres up (4 ms), mongodb up (51 ms).
  - `status.ps1 -Verify`: 31 passed, 0 failed.
  - `datamind_host` after: 5 tables, `_prisma_migrations` 2 rows and the other four tables 0; fingerprint `7b0bf736...91441`, unchanged.
  - Contract JSON: `git diff --exit-code --quiet d981059 -- docs/contracts/mcp-tool-contract.json` exit 0.
  - Quality_Gate (`server/`): `black --check --diff .` exit 0 (122 files); `flake8 .` exit 0; `mypy` exit 0 (122 source files); `pytest` exit 0 (`635 passed, 283 skipped`; the 4 new skips are the opt-in smoke tests).
- Failures: none.
- Commit: `f58b2c7` (`Phase 3: development reset and smoke checks ...`); a follow-up commit records it here.
- Documentation: `tasks.md` 10.7 and 12.7 ticked with these results; `docs/data/dataset.md` section 12.2 and open point 2; `docs/data/reset-runbook.md` safety rules; TASK_BREAKDOWN status texts of P3-07 and P3-09.
- Not changed: credentials, roles, migrations, contract files, `datamind_host` and every other database. No fetch, pull, push, PR, merge or GitHub Actions. Phase 4 not started.
- Progress after entry: complete project 36.6% (112/306 points), unchanged; the two sub-tasks belong to P3-07 and P3-09, which were already counted.

### 2026-12-24: Checkpoint D (task 16) and Phase 3 final gate (task 17)

- Branch/ref: `feat/phase3-data`, local only (W-08). Phase 3 completion-cycle commits: `a436f99` (P3-04 and test-login rotation), `32d911d` (Checkpoint B), `54fb888` (P3-05), `b3f35c7` (P3-06), `702c985` (P3-07), `b85926d` (Checkpoint C), `f8c2982` (P3-09), `ad10da7` (P3-10), `0c838a3` (P3-11), `b0aed7d` (P3-12). Earlier Phase 3 commits: `cbac8c0`, `2c9e836`, `ca7ff1f`, `7a56328`, `459f749`, `12dc979`, `13d9767`, `9ee66a8`, `ce051ef` (P3-03).
- Checkpoint D: P3-01 to P3-12 are Completed in `TASK_BREAKDOWN.md` with evidence and SHAs in this log. Two sub-criteria are deferred, not blocked: task 10.7 (load the development stores through the Reset_Command) and task 12.7 (smoke check on the development stores), both waiting for the Project Owner's authorisation of a development reset.
- Final gate evidence (all on the final tree; this entry's commit adds only documentation and `tests/integration/test_it_final_gate.py`):
  - Quality_Gate from `server/`, one process per tool: `black --check --diff .` exit 0 (121 files unchanged); `flake8 .` exit 0; `mypy` exit 0 (`no issues found in 121 source files`); `pytest` exit 0 (`635 passed, 279 skipped`; the skips are the 274 destructive tests without their variables, the 2 opt-in health tests and the 3 opt-in cross-interpreter tests).
  - Full integration suite with every Destructive_Test_Variable set and `DATAMIND_FINAL_GATE=1`: exit 0, `279 passed` in 545 s, **0 skipped, 0 failed**; the wrapper masked 0 known passwords in the output. The final-gate test ran two 2,000-customer resets on the Test_Targets with identical output (`rows customers: 2000`, `rows subscriptions: 6870`, `rows transactions: 15260`, `rows customer_metrics: 2000`, `rows churn_predictions: 0`, `rows dataset_metadata: 1`, `events activity_events: 395311`, `dataset_checksum: 6f4f387c...bbae5`, equal to the standalone generator run of P3-05), `check_consistency` 0 on all seven checks and `verify_dataset` all PASS; it left both test stores empty.
  - Without the variables: `pytest tests/integration` exit 0, `5 passed, 267 skipped`, every skip naming `DATAMIND_DESTRUCTIVE_TEST_BUSINESS_OWNER_URL, DATAMIND_DESTRUCTIVE_TEST_TARGETS` (measured before the final-gate test file was added).
  - P3-08 health tests with the Health_Test_Variables (read-only runtime logins): `pytest tests/test_connections.py` exit 0, `19 passed`, 0 skipped.
  - `status.ps1 -Verify`: `verify: 31 passed, 0 failed`. `GET /health/ready` with the server running: 200, postgres up, mongodb up.
  - Host: `datamind_host` fingerprint `7b0bf736da78c24c3658cf864cc03e49707108a45111590bb65acaf248f91441` (5 tables, 43 columns, 9 constraints, 20 indexes, 2 Prisma migrations, 0 rows in the four application tables), unchanged since before P3-03.
  - Contract: `git diff --exit-code --quiet d981059 -- docs/contracts/mcp-tool-contract.json` exit 0 (byte-identical).
- Secrets (task 17.3): 39 known secret values (every password in the devtools secrets file, `server/.env.scripts`, `server/.env` and `host/.env`, plus each URL's password part; non-secret settings excluded) searched in all 352 tracked files, in `git log -p d981059..HEAD`, in `git log -p --all` and in the staged diff. No password, key or credential-bearing URL was found. The only matches were non-secret configuration values that also appear in committed examples and tests (`CORS_ORIGIN`, `FAST_MCP_SERVER_URL`, `JWT_AUDIENCE`, and a 22-character `REDIS_URL` with no credentials). `git ls-files` lists no `.env`, `.env.scripts`, secrets file, data directory, log, CSV or JSONL file; `git check-ignore -v` reports `server/.env.scripts`, `server/.env`, `host/.env` and `server/data/` as ignored. Test-login passwords were rotated at the start of the cycle (P3-04 entry); the pre-rotation scan found the old value in no file outside the two legitimate stores and in no git history.
- Diff review (task 17.4): `git diff --name-status d981059..HEAD` lists 123 paths: 105 added, 18 modified, 0 deleted. All are under `server/`, `scripts/dev-db/`, `docs/`, `.kiro/specs/` or are the planning documents. None is the contract JSON, an env file, a secrets file, a data directory, a log or a generated dataset file.
- Git state (task 17.5): `main` `1922ef6` (unchanged); `origin/main` `1922ef6`, `origin/develop` `595d642`, `origin/feat/phase3-data` `d981059` (16 remote-tracking refs, last reflog entries 2026-12-23 10:40:34 push and 10:40:48 fetch, both before Phase 3 work and not made by the Coding Agent); `git rev-list --left-right --count origin/feat/phase3-data...feat/phase3-data` = `0 25` before this commit. No commit message mentions a push, pull, merge or pull request. The Coding Agent ran no fetch, pull, push, PR, merge or GitHub Actions operation. The IDE's own background fetch (`git.autofetch` is `true`, a user setting left unchanged) rewrote `.git/FETCH_HEAD` during the cycle without moving any ref.
- Correction to the P3-12 entry: the PostgreSQL part of `test_it_isolation.py` holds 16 refusal tests (12 for the test logins on three databases, 4 for the development logins on the test database) plus the catalog test, not 12.
- Open items for the Project Owner: (1) authorise, or not, a development Reset_Command run to load `datamind_business` and `datamind_activity` (tasks 10.7 and 12.7) (resolved 2026-12-24: authorised and run once, see the entry above); (2) Python 3.11 verification pending (not installed, not authorised); (3) the total churned share is 16.45%, below the 20 to 35% design target (tuning is P5-01); (4) IDE `git.autofetch` is `true`; (5) `template1` keeps PostgreSQL's default PUBLIC `CONNECT` (isolation from it not claimed); (6) D8 supervisor confirmation pending only if academically required; FC-01 to FC-05 unapproved; no `churn_risk_source` in any v1.1.0 DTO.
- Final gate commit: `3442d7b` (`Phase 3 final gate: ...`); this follow-up commit records it. Phase 3 stops here; no Phase 4 code or file was created and every Phase 4 task stays Not Started until the Project Owner authorises Phase 4.
- Progress after entry: complete project 36.6% (112/306 points). Phase 3: 12 tasks, 42 of 42 points. Phase 4 not started.

### 2026-12-24: P3-12 MongoDB and cross-database integration tests (spec task 15)

- Branch/ref: `feat/phase3-data`, local only (W-08). P3-11 commit: `0c838a3`.
- Files: new `server/tests/integration/test_it_activity_repository.py`, `test_it_consistency.py`; additions to `test_it_reset.py` (owner URL redirected to `datamind_host` and `postgres`, Host-table refusal, the read-only runtime login against `datamind_business`) and `test_it_isolation.py` (MongoDB role-set isolation); `server/scripts/reset_dataset.py` gains a test-only keyword argument `credentials` (no flag, no variable), refused when its profile differs from `--profile`.
- Evidence: `pytest tests/integration` with the Destructive_Test_Variables: exit 0, `278 passed` (211 s); `test_it_isolation.py` alone: `23 passed`. Without the variables: `5 passed, 267 skipped`, each skip naming the two missing variables.
- Requirement 17 criterion matrix:

| Criterion | Test(s) |
|---|---|
| 17.1 validator refusals, count unchanged | `test_it_mongo_validator.py::test_validator_refuses` (41 named cases) |
| 17.2 64-character keys, 200-character strings, punctuation, spaces, non-ASCII | `test_it_mongo_validator.py::test_validator_accepts` (`key-64`, `string-200`, `key-dash`, `key-space`, `key-cyrillic`, `key-japanese`, `key-64-non-ascii`, `key-64-kana`, `key-64-emoji`, `string-200-non-ascii`) |
| 17.3 indexes, duplicate `event_id`, explain plan | `test_it_mongo_validator.py::test_indexes_and_query_plan`, `::test_duplicate_event_id_is_refused` |
| 17.4 reader, loader and owner privileges | `test_it_mongo_validator.py::test_reader_cannot_write`, `::test_loader_cannot_change_structure`, `::test_owner_administers_but_cannot_read_or_write` |
| 17.5 injection values reach no database | `test_it_activity_repository.py::test_injection_values_never_reach_the_database` (5; the connections stand-in fails on any store access) |
| 17.6 order, default 50, limits 1 to 50, 0 and 51 refused, full counts | `test_it_activity_repository.py::test_order_default_limit_and_full_counts` |
| 17.7 no-offset equals `Z`, empty range, `Z` through the service | `test_it_activity_repository.py::test_event_type_filter_and_offsets`, `::test_activity_service_end_to_end` |
| 17.8 clean checker run | `test_it_consistency.py::test_clean_dataset_passes`; `test_it_reset.py::test_reset_check_verify_and_rerun` |
| 17.9 orphan event, deleted purchase event | `test_it_consistency.py::test_orphan_event`, `::test_deleted_purchase_event` |
| 17.10 identical resets, refusals without change | `test_it_reset.py::test_reset_check_verify_and_rerun` (same checksum, counts and output bytes), `::test_confirmation_mismatch_and_wrong_password_refuse_without_change`, `::test_owner_url_pointing_at_another_database_fails_to_connect` (`datamind_host`, `postgres`: exit 2, `business database: permission`), `::test_read_only_runtime_login_against_the_development_database_is_refused` (exit 1, `login is not the owner`, development counts unchanged, read-only sessions only), `::test_host_table_refusal` (`users`, `_prisma_migrations`) |
| 17.11 materialiser 0 changes, export after materialisation | `test_it_reset.py::test_reset_check_verify_and_rerun` (second materialiser run 0 changes, values unchanged); `verify_dataset` PASS on the same data |
| 17.12 Requirement 25, skips name variables | `conftest.py` guard; the skip run above |
| 17.13 status and overlap checks | `test_it_consistency.py::test_changed_subscription_status`, `::test_overlapping_subscription` (restored, then a clean run) |
| 17.14 as-of cap and start-only range | `test_it_activity_repository.py::test_as_of_cap_and_explicit_range` (inserted as the loader, removed in `finally`) |
| 17.15 one valid document per type and per `billing_action` | `test_it_mongo_validator.py::test_validator_accepts` (9 types and 6 actions) |
| 17.16 separate named refusal tests | the 41 parametrised ids of `test_validator_refuses` |
| 17.17 decimal round trip | `test_it_loaders.py::test_event_load_round_trip`; `test_it_mongo_validator.py::test_purchase_amount_keeps_decimal128_scale` |
| 17.18 role-set isolation both ways | `test_it_isolation.py` (PostgreSQL: 12 refusals plus catalog facts; MongoDB: `test_test_mongo_users_are_refused_by_the_development_database`, `test_development_mongo_users_are_refused_by_the_test_database`, 3 each, authentication refused) |

- Requirement 25.10 (no change on validation failure): `test_it_reset.py::test_staging_failure_changes_nothing` (corrupted staged file and hook exception).
- Progress after entry: complete project 36.6% (112/306 points).

### 2026-12-24: P3-11 PostgreSQL migration and repository integration tests (spec task 14)

- Branch/ref: `feat/phase3-data`, local only (W-08). P3-10 work commit: `ad10da7`.
- Files: `server/tests/integration/conftest.py` (`build_dataset_with_reset`, module-scoped `built_dataset` that runs the Reset_Command in-process with `--seed 20261223 --as-of 2026-12-23 --customers 200`, and `runtime`, a P3-08 `DatabaseConnections` built from the read-only test analytics and reader logins only); new `test_it_customer_repository.py`, `test_it_predicate_parity.py`. The design named a separate `test_it_numeric.py`; the numeric cases live in `test_it_predicate_parity.py`.
- Evidence: `pytest tests/integration` with the Destructive_Test_Variables: exit 0, `278 passed` (211 s). Without them: exit 0, `5 passed, 267 skipped`, every skip reading `destructive tests need DATAMIND_DESTRUCTIVE_TEST_BUSINESS_OWNER_URL, DATAMIND_DESTRUCTIVE_TEST_TARGETS` (the 5 passing tests are the database-free injection checks of `test_it_activity_repository.py`). Report redaction: the wrapper found 0 known passwords in the output (`secret_hits_masked=0`).
- Requirement 16 criterion matrix:

| Criterion | Test(s) |
|---|---|
| 16.1 fresh migration and idempotent re-run | `test_it_migrations.py::test_fresh_apply_creates_the_dictionary_schema`, `::test_second_run_is_up_to_date_and_changes_nothing` |
| 16.2 enum, numeric and format `CHECK` refusals, count unchanged | `test_it_constraints.py::test_violating_insert_is_refused` (70 cases) |
| 16.3 foreign-key refusals incl. `transactions.subscription_id` | `test_it_constraints.py::test_violating_insert_is_refused` (FK cases), `::test_referenced_rows_cannot_be_deleted_or_rekeyed` |
| 16.4 analytics refusals, read-only, `search_path`, timeout | `test_it_privileges.py::test_analytics_writes_and_ddl_are_refused`, `::test_analytics_session_is_read_only_with_timeout_and_path` |
| 16.5 scoring writes only `churn_predictions` | `test_it_privileges.py::test_scoring_writes_only_churn_predictions` |
| 16.6 loader no `DELETE`/`TRUNCATE`/predictions, `INSERT`/`UPDATE` succeed | `test_it_privileges.py::test_loader_can_insert_and_update_its_five_tables`, `::test_loader_cannot_delete_truncate_or_touch_predictions_or_ddl` |
| 16.7 repository filters, ranges, limits, order, summary, empty, `repr`, source | `test_it_customer_repository.py::test_each_filter_returns_only_matching_customers` (21 values), `::test_defaults_order_limits_and_summary`, `::test_date_range_rules`, `::test_no_match_gives_an_empty_summary`, `::test_derived_fields_match_the_stored_facts`, `::test_model_source_only_for_the_inserted_prediction` |
| 16.8 SQL-injection literals | `test_it_customer_repository.py::test_injection_literals_never_reach_sql` (4 cases, counts unchanged) |
| 16.9 error text without SQL, URL or credential | `test_it_customer_repository.py::test_store_errors_carry_no_sql_or_secret`; unit `test_customer_repository_unit.py::test_error_mapping_has_no_driver_text` |
| 16.10 failing file and checksum mismatch | `test_it_migrations.py::test_failing_file_rolls_back_and_adds_no_history_row`, `::test_failing_first_file_leaves_only_the_empty_history`, `::test_checksum_mismatch_is_refused_and_changes_nothing` |
| 16.11 Requirement 25 harness, health tests unchanged | `conftest.py` `targets` guard on every destructive test; `test_connections.py` unchanged |
| 16.12 advisory lock | `test_it_migrations.py::test_second_runner_waits_for_the_lock_then_refuses` |
| 16.13 misnamed, duplicate, lower-numbered | `test_it_migrations.py::test_misnamed_or_duplicate_file_is_refused` (3), `::test_lower_numbered_new_file_is_refused` |
| 16.14 non-transactional statements | `test_it_migrations.py::test_non_transactional_statement_is_refused_before_any_pending_file` (4) |
| 16.15 subscription invariants on the dataset | `test_it_customer_repository.py::test_subscription_invariants_on_the_dataset`, `::test_derived_fields_match_the_stored_facts` |
| 16.16 predicate parity | `test_it_predicate_parity.py::test_active_predicate_sql_equals_python` (48 rows), `::test_overlap_formula_equals_day_by_day_activity` |
| 16.17 numeric policy | `test_it_predicate_parity.py::test_persisted_money_equals_python_half_even` (with the PostgreSQL `round(0.125, 2) = 0.13` contrast), `::test_summary_averages_equal_python_from_exact_sums` |

- Progress after entry: complete project 35.6% (109/306 points).

### 2026-12-24: P3-10 Activity_Repository and Activity_Service (spec task 13)

- Branch/ref: `feat/phase3-data`, local only (W-08). P3-09 work commit: `f8c2982`.
- Files added: `server/app/repositories/activity.py`, `server/app/services/activity.py`; tests `test_activity_repository_unit.py`, `test_services_unit.py` (minimisation, Customer_Service and Activity_Service with fakes). The activity DTOs were committed with P3-09 in `app/services/dto.py`.
- Behaviour: one entry point with a single mapping (unknown keys refused, naming the key); `customer_id` must be a plain string matching `^[A-Za-z0-9_-]{1,64}$` (mappings, lists and `$where` refused before any query); `event_types` 1 to 9 contract values, duplicates removed; contract timestamp bounds, no offset means UTC, offsets converted, sub-millisecond digits round a start up and an end down, `start > end` refused; limit 1 to 50, default 50, `bool` refused; with no `timestamp_range` the filter caps at 23:59:59.999 UTC on the As_Of_Date, with a range only the supplied bounds apply; read-only `find` (fixed projection without `event_id`, newest first, then `event_id`) and an `aggregate` count over every matching event; decimal128 comes back as `Decimal`; errors become fixed `RepositoryError` kinds. The Activity_Service takes no token, `sub`, role or principal (signature test), passes the As_Of_Date from the Metadata_Repository, maps `customer_id` to `user_id`, turns a `Decimal` amount into a JSON number at this boundary only, and sets `returned = len(events)`.
- Evidence: 19 validation cases naming the field, the timestamp parsing table (Z, no offset, minutes only, `+02:30`, sub-millisecond rounding both ways), the filter shape including the as-of cap and the start-only range with no cap, plain records and counts from a fake collection, error mapping for `ExecutionTimeout`, `ServerSelectionTimeoutError` with a URI in its text, authentication and other failures; service tests for the `user_id` mapping, `Z` timestamps, float amounts, `returned == min(limit, sum(counts))`, no `event_id` in output, the no-dataset error before any search, validation mapping, and an empty result. Integration evidence is in the P3-12 entry. Quality_Gate as recorded for P3-09 (same tree).
- Progress after entry: complete project 34.6% (106/306 points).

### 2026-12-24: P3-09 Customer_Repository, Metadata_Repository and Customer_Service (spec task 12)

- Branch/ref: `feat/phase3-data`, local only (W-08). Checkpoint C commit: `b85926d`.
- Files added: `server/app/repositories/errors.py`, `records.py`, `metadata.py`, `customers.py`; `server/app/services/errors.py`, `minimisation.py`, `dto.py` (customer and activity DTOs; the activity models are used by P3-10), `customers.py`; tests `test_customer_repository_unit.py`, `test_contract_dto_keys.py`, `test_import_boundary.py`, `test_sql_construction.py`. Changed: `app/domain/constants.py` (contract `DATE_PATTERN`, `TIMESTAMP_PATTERN` copied verbatim, `MASKED_EMAIL_PATTERN`). `app/repositories/connections.py` (P3-08) is unchanged.
- Design notes and deviations:
  - `tenure_months` and `last_login_days` are computed in Python by `status_rules.tenure_months` and `status_rules.last_login_days` from the raw columns the query returns, because the data dictionary names Status_Rules as their single implementation. `monthly_spend` (through `ACTIVE_ON_DATE_SQL`) and the effective `churn_risk` stay in the SQL CTE, because the filter and the summary need them before the limit. Design 11.3 put all derived fields in SQL; no SQL form of `whole_months` exists.
  - Page and summary run in one `REPEATABLE READ` transaction of the pool's read-only Analytics_Role; SQL computes only exact `count` and `sum`; averages are `div_round_half_even` over hundredths in Python.
  - `churn_risk_source` is a Raw_Record attribute and is returned beside the DTO in `CustomerMetricsResult.churn_risk_sources`; no DTO has the field (FC-01 not approved).
  - Phase 4 note: the MCP adapter emits `CustomerMetricsResult.output` (and P3-10's `ActivityLogsOutput`) as is; money and scores are already JSON numbers from rounded `Decimal` values.
- Evidence: unit tests without a database cover 22 validation cases that each name the field and send no SQL (filter keys and values including `$`-prefixed and nested values, the five filter keys with every contract value, 365-day ranges accepted, 366-day and start-after-end ranges and invalid calendar dates refused, limits 1/50 accepted and 0/51/`True`/`5.0`/`"5"` refused, model version), bound parameters and the snapshot statement, SQL constants holding only named placeholders and no `round`/`avg`/`trunc`, the half-even summary (0.125 average to 0.12, 0.175 to 0.18; empty result gives 0 and null averages with the three status keys), out-of-range values as `database_error`, error mapping without driver text (timeout, pool timeout, unavailable, database error, not configured), the redacted `repr`, and the Metadata_Repository (`no_dataset` with no wall-clock fallback, two rows as `database_error`). `test_contract_dto_keys.py` compares the six DTOs with `docs/contracts/mcp-tool-contract.json` (field sets, `extra=forbid`, strict, required fields, the 17 customer fields, enums, the date and timestamp patterns, the `CHURN_FEATURE_RANGES` bounds) and finds no `churn_risk_source`. `test_import_boundary.py` applies the eight rules of design 13 to every module under `app/` and `scripts/` with no violation. `test_sql_construction.py` finds no runtime SQL formatting in `app/repositories` or `scripts`. Integration evidence is in the P3-11 entry. Quality_Gate on the combined P3-09 to P3-12 code: `black` exit 0 (120 files), `flake8` exit 0, `mypy` exit 0 (120 source files), `pytest` exit 0 (`635 passed, 272 skipped`).
- Task 12.7 (smoke check on the development stores): not possible, because the development stores are not loaded (task 10.7 deferred). The same Customer_Service call ran on the test target in `test_it_customer_repository.py::test_customer_service_end_to_end` (P3-11).
- Progress after entry: complete project 33.7% (103/306 points).

### 2026-12-24: Checkpoint C (spec task 11) passed: data stores built and verified on the test targets

- Commits of this cycle so far: `a436f99` (P3-04), `32d911d` (Checkpoint B), `54fb888` (P3-05), `b3f35c7` (P3-06), `702c985` (P3-07).
- Checks on the code of `702c985`:
  - Quality_Gate exit 0 for each tool (`552 passed, 221 skipped`); destructive tests `216 passed`.
  - Reset on both Test_Targets (seed 20261223, as-of 2026-12-23, 200 customers): exit 0, `dataset_checksum b88f2c5d...c248f9`; `check_consistency --profile test` exit 0 with all seven counts 0; `verify_dataset --profile test` exit 0 with five `PASS` lines.
  - Development stores: `check_consistency --profile dev` exits 2 with `no dataset is loaded`, as expected, because the development load (task 10.7) is deferred until the Project Owner authorises it.
  - `status.ps1 -Verify`: `verify: 31 passed, 0 failed`. `GET /health/ready`: 200, postgres up, mongodb up.
  - Host: `datamind_host` fingerprint `7b0bf736...91441`, unchanged since before P3-03. Contract JSON unchanged since `main` (`git diff --quiet 1922ef6 HEAD -- docs/contracts/mcp-tool-contract.json` exit 0).
  - Git: `main` `1922ef6`, `origin/develop` `595d642`, `origin/main` `1922ef6`, `origin/feat/phase3-data` `d981059` (last reflog entry 2026-12-23 10:40:34, no later move); 20 local commits ahead, nothing pushed. No `.env`, `.env.scripts`, CSV, JSONL or `server/data/` file is tracked; `git check-ignore -v` reports `server/.env.scripts`, `server/data/`, `server/.env` and `host/.env` as ignored.
- Realised figures in `docs/data/dataset.md` are the generator's (P3-05); there is no development-store figure yet.
- Result: Checkpoint C passed for everything except the deferred development load. Progress unchanged at 98/306 (32.0%).

### 2026-12-24: P3-07 materialised metrics, Reset_Command, Consistency_Checker and verify_dataset (spec task 10)

- Branch/ref: `feat/phase3-data`, local only (W-08). P3-06 work commit: `b3f35c7`.
- Files added: `server/scripts/materialize_metrics.py`, `check_consistency.py`, `verify_dataset.py`, `reset_dataset.py`; `docs/data/reset-runbook.md`; tests `test_consistency_logic.py`, `test_reset_order.py`, `tests/integration/test_it_reset.py`. Changed: `app/domain/sql_fragments.py` (`eff_end_sql(alias)` for the overlap self-join, fixed aliases only), `app/domain/dataset_files.py` (`swap_into`, used by the generator and by reset step 8), `tests/integration/conftest.py` (`migrated` also empties the business tables of the test target).
- Evidence:
  - Reset on the Test_Targets: `python -m scripts.reset_dataset --profile test --confirm-business-db datamind_business_test --confirm-activity-db datamind_activity_test --seed 20261223 --as-of 2026-12-23 --customers 200 --dataset-dir <temp>`: exit 0 in 9 s; `rows customers: 200`, `rows subscriptions: 695`, `rows transactions: 1468`, `rows customer_metrics: 200`, `rows churn_predictions: 0`, `rows dataset_metadata: 1`, `events activity_events: 36966`, `dataset_checksum: b88f2c5d86b8c2bbbc2cfbd039ab8f6881ec5da14a74189c05bff8eaf7c248f9`. Then `check_consistency --profile test`: exit 0, all seven checks 0 (`orphan-event`, `transaction-to-event`, `event-to-transaction`, `support-ticket`, `metrics-row`, `subscription-status`, `subscription-overlap`); `verify_dataset --profile test`: exit 0, five `PASS` lines (export checksum equals `dataset_metadata`, each of the four files equals the regenerated file).
  - Destructive tests (`pytest tests/integration`): exit 0, `216 passed`. The reset tests cover: reset, checker and verify as above; a second materialiser run prints `customer_metrics rows written: 200` and `customer status changes: 0` and leaves every metric value, metric `id` and status unchanged; a reset on a populated store replaces it (one `dataset_metadata` row, a later `generated_at`, the same output bytes); a corrupted staged file (`step 2 (validate) failed: sha256 mismatch: transactions.csv`) and a hook exception (`step 1 (generate) failed (RuntimeError)`) each exit 1 and leave the table counts, event count, metadata row, metrics, statuses and output directory digests unchanged, with no staging directory left; a confirmation mismatch is refused (`refused database datamind_business_test (confirmation differs)`) and a wrong MongoDB password exits 2 (`activity database: authentication`) with nothing changed and no marker printed; a materialiser run with a wrong reader password exits 2 and changes nothing; removing one in-window `support_ticket` event makes the checker exit 1 with `support-ticket 1` and that customer id, and `verify_dataset` exit 1 with `FAIL export checksum equals dataset_metadata`.
  - Unit tests without a database: the reset call-order log shows the five guard calls (three pre-flight, two repeated) before the first destructive call, then `TRUNCATE`, `delete_many`, load PostgreSQL, load MongoDB, materialise, checks, swap; a corrupted staged file, a hook exception and a generator `OSError` make zero destructive calls; failures in steps 4, 5 and 6 print the observed states (`empty/empty`, `loaded/empty`, `loaded/loaded`) and the recovery line; only the test targets' hosts and databases are requested; a parameter error exits 2 before any connection. Checker logic: orphan set, exact `Decimal` amount and millisecond comparison, duplicate and missing purchase events, support counts, ascending numeric order and the 20-id cap. Materialiser model check: the streamed accumulation of a 50-customer dataset equals the generator's reference values for two seeds.
  - Quality_Gate (`server/`): `black --check --diff .` exit 0 (100 files); `flake8 .` exit 0; `mypy` exit 0 (100 source files); `pytest` exit 0 (`552 passed, 221 skipped`).
- Deferred (not run, needs the Project Owner): task 10.7, loading the development stores through the Reset_Command with `--seed 20261223 --as-of 2026-12-23 --customers 2000`. The instruction for this cycle allows destructive operations only on the `_test` targets unless a development reset is separately authorised. `datamind_business` and `datamind_activity` hold the schema, privileges, validator and indexes and no rows. The development realised figures in `docs/data/dataset.md` therefore come from the generator run (P3-05), not from a loaded store.
- Progress after entry: complete project 32.0% (98/306 points).

### 2026-12-24: P3-06 MongoDB validator, indexes, users and Event_Loader (spec task 9)

- Branch/ref: `feat/phase3-data`, local only (W-08). P3-05 work commit: `54fb888`.
- Files added: `server/migrations/mongodb/activity_events.validator.json`, `activity_events.indexes.json`; `server/scripts/_mongo.py`, `mongo_setup.py`, `load_mongo.py`; tests `test_mongo_validator_schema.py`, `tests/integration/test_it_mongo_validator.py`, MongoDB parts of `test_loaders_unit.py` and `tests/integration/test_it_loaders.py`; `tests/integration/conftest.py` (`mongo_db`, `empty_activity`, `ensure_mongo_setup`). Changed: `scripts/_config.py` (`Credentials.get` for the non-secret `MONGODB_DB`), `scripts/dev-db/provision.py` (custom loader role, new verify check), `tests/test_provision_helpers.py`, `docs/data/data-dictionary.md` (12.5, 16 item 1), `docs/data/local-setup.md` (user table).
- Defects found and fixed (both against the approved design, recorded here for review):
  1. **Loader privileges.** Design 3.2.4 assigned the built-in `readWrite` role to `activity_loader` and `activity_test_loader`. A real `connectionStatus` with `showPrivileges` on MongoDB 8.0.40 showed that `readWrite` also grants `createIndex`, `dropIndex`, `dropCollection`, `createCollection`, `renameCollectionSameDB` and `convertToCapped`, which contradicts Req 9.10 and 10.8 (no drop or index privilege for the Event_Loader). Fix in provisioning: a custom role `activityEventWriter` in each activity database with only `find`, `insert`, `update`, `remove` on `activity_events`, assigned to both loader users (`provision.py bootstrap`: `mongodb: 6 application users (0 new, 2 role update, 0 password reset) ...; loader role activityEventWriter (2 created or updated)`; PostgreSQL part unchanged: `0 new, 0 password reset ... role settings changed for 0`). After the change the test loader holds `find`, `insert`, `update`, `remove` and none of the index, drop or collection actions. New verify check `mongodb activityEventWriter: only find, insert, update, remove on activity_events (no index or drop actions)`; `status.ps1 -Verify` now prints `verify: 31 passed, 0 failed` (30 before; the count is the count printed).
  2. **Metadata key length.** Design 3.2.2 assumed MongoDB's PCRE counts code points. A real insert of a 64 × `é` key was refused: `patternProperties` counted 128 bytes. A read-only `$documents` + `$jsonSchema` probe showed that the pattern `\A[\s\S]{0,64}\z` refuses 33 × `é`, while `(*UTF)\A[\s\S]{0,64}\z` accepts 64 × `é`, 64 × `キ` and 64 emoji and refuses 65 of each. The validator uses the `(*UTF)` form, so the rule equals the contract (at most 64 code points, no minimum, no character-set narrowing).
- Field-name facts on MongoDB 8.0.40 (design open issue 2; recorded in the data dictionary section 16, the validator not narrowed): `a.b`, `$x`, the empty key, `a$b`, `x.`, `.x` and `$` are stored and read back intact; a key containing NUL is refused by the PyMongo driver (`InvalidDocument`).
- Evidence:
  - `python -m scripts.mongo_setup --profile test`, twice: exit 0 both; first `collection activity_events: created`, then `updated`; `validator: applied`; indexes `_id_`, `customer_id_1_timestamp_-1`, `event_type_1_timestamp_-1`, `event_id_1`. Collection options identical after the second run (test).
  - Destructive tests (`pytest tests/integration`): exit 0, `210 passed`. MongoDB coverage: 41 validator refusals (65-character ASCII and non-ASCII keys, nested object, array, 201-character ASCII and non-ASCII strings, date, ObjectId, binary and regex values, a missing required metadata key for each of the six branches, wrong `channel`, `priority`, `billing_action`, `purchase` without `transaction_id` or `amount`, bad or newline-terminated `transaction_id`, double and string `amount`, a 7-digit `event_id`, `CUST-001`, `cust-0001`, newline-terminated ids, string and number `timestamp`, unknown `event_type`, an extra top-level field, each of the five required fields missing), each with code 121 and the count unchanged; 29 acceptances (64-character keys in ASCII, `é`, kana and emoji, 200-character ASCII and non-ASCII strings, `a-b`, `a b`, `ключ`, `キー`, `a.b`, `$x`, the empty key, every primitive type, one valid document per event type and per `billing_action`, `purchase` with decimal128 `amount`), each raising the count by one and reading back equal; decimal128 `100.00` keeps its scale; duplicate `event_id` refused (11000); the explain plan of `{customer_id}` sorted by `timestamp` descending is an `IXSCAN` on `customer_id_1_timestamp_-1` with no `COLLSCAN` and no `SORT`; the reader is refused `insert`, `update`, `delete` and `collMod` (13); the loader is refused `collMod`, `createIndex`, `dropIndex` and `drop` (13) with options, indexes and count unchanged; the owner is refused `insert` and `find` (13), can `collMod` and `createIndex`, a looser validator on a populated collection keeps every event, and `mongo_setup` then restores the strict validator and prints `dropped unexpected index probe_extra`. Event_Loader (200 customers): the count equals the manifest; every purchase `amount` is decimal128 with exponent -2; the export reproduces the activity part of the checksum; a second load is refused (`activity collection is not empty (no override exists)`); a validator refusal in a later batch (`--batch-size 1000`) prints `first refused event_id EVT-...: validator` and leaves 0 events; a wrong password prints only `activity database: authentication`.
  - Development database: `python -m scripts.mongo_setup --profile dev` twice as `activity_owner`: exit 0, `created`, then `updated`, the same four indexes. No event was loaded into `datamind_activity` (see the P3-05 entry: the development stores stay empty until the Project Owner decides). `status.ps1 -Verify`: `verify: 31 passed, 0 failed`, including `PASS datamind_activity holds only expected collections (strict allowlist)` and the same for `datamind_activity_test`.
  - Quality_Gate (`server/`): `black --check --diff .` exit 0 (93 files); `flake8 .` exit 0; `mypy` exit 0 (93 source files); `pytest` exit 0 (`537 passed, 215 skipped`).
- Progress after entry: complete project 31.0% (95/306 points).

### 2026-12-24: P3-05 deterministic synthetic generator and PostgreSQL loader (spec task 8)

- Branch/ref: `feat/phase3-data`, local only (W-08). Previous commits of this cycle: `a436f99` (P3-04), `32d911d` (Checkpoint B).
- Files added: `server/app/domain/ids.py`, `formats.py`, `status_rules.py`, `dataset_files.py`; `server/scripts/gen/__init__.py`, `rng.py`, `params.py`, `lists.py`, `simulate.py`, `assemble.py`; `server/scripts/generate_dataset.py`, `load_postgres.py`, `_export.py` (PostgreSQL part and the event writer used by P3-06), `_dataset_dir.py`; tests `test_domain_ids.py`, `test_domain_formats.py`, `test_status_rules.py`, `test_dataset_files.py`, `test_gen_rng.py`, `test_gen_params.py`, `test_gen_simulation.py`, `test_gen_determinism.py`, `test_gen_cross_interpreter.py` (opt-in), `test_loaders_unit.py`, `tests/prop.py`, `tests/integration/test_it_loaders.py` (PostgreSQL part); extended `test_numeric_policy.py` (no `float` annotation or literal in money paths) and `test_sql_fragments.py` (parity of `ACTIVE_ON_DATE_SQL` with `is_active_on` on 48 boundary rows by an in-memory evaluator); `tests/integration/conftest.py` (`truncate_business`, `table_counts`). Docs: `docs/data/dataset.md` sections 3.3 and 12 (realised figures, implementation choices where the design was silent).
- Evidence:
  - Quality_Gate (`server/`): `black --check --diff .` exit 0 after formatting one test file (`88 files`); `flake8 .` exit 0; `mypy` exit 0 (`88 source files`); `pytest` exit 0 (`515 passed, 138 skipped`).
  - Destructive tests (`pytest tests/integration` with the Destructive_Test_Variables): exit 0, `133 passed`. The loader tests (200 customers, seed 20261223, as-of 2026-12-23) cover: commit with printed counts equal to the manifest; `customer_metrics` and `churn_predictions` stay empty; `dataset_metadata` equals the manifest with a load-time `generated_at`; the export of the loaded rows reproduces the business part of the checksum; a second load is refused (`refused: table customers is not empty (no override exists)`) with rows unchanged; a `CHECK` violation in `subscriptions.csv` rolls back every table and prints only `table subscriptions, constraint subscriptions_price_ck, row id SUB-...`; a tampered file is refused before any write; a wrong password prints `business database: authentication` and a missing variable `missing setting DATAMIND_DESTRUCTIVE_TEST_BUSINESS_LOADER_URL`, with no marker, URL or traceback.
  - Cross-interpreter (task 8.7): `py -0p` lists the server venv, 3.15 (`C:\Python315`), 3.14 and 3.12; 3.11 absent. `test_gen_cross_interpreter.py` with Python 3.12.10 and 3.14.10: `3 passed` (seed 42 as-of 2026-12-31, 60 customers; seed 4294967295 as-of 2028-02-29, 60; seed 0 as-of 2026-12-23, 200): every file digest, the manifest and the checksum equal. Information only: 3.12.10 against 3.15.2 also `3 passed`. Python 3.11: not installed, not authorised; **Python 3.11 compatibility is not verified**; CI after Phase 6 is the first 3.11 evidence. `mypy` with `python_version = 3.11` is syntax and typing evidence only.
  - Realised figures (task 8.8): `python -m scripts.generate_dataset --seed 20261223 --as-of 2026-12-23 --customers 2000 --output-dir data\generated`, exit 0, 39.1 s: customers 2000, subscriptions 6870, transactions 15260, activity_events 395311; churn label rate at T=2026-09-24: 94 of 1198 eligible (7.85%); 329 customers churned by the as-of date (16.45%, below the 20 to 35% design target; not tuned, P5-01); `dataset_version` `ds-6f4f387c9517`, `dataset_checksum` `6f4f387c95176fbcd383a77be7490ae77a7a9573ed5a5f48b63940b1673bbae5`. `git check-ignore -v server/data/generated/customers.csv` reports `.gitignore:52:server/data/`.
  - Security (task 8.9): the structural leakage test records every Latent_Risk of a 30-customer run and finds none (repr or six decimals) in any output file, stdout or stderr. The loader connects only with the Loader_Role variable; its SQL texts are constants and its identifiers come from the `COPY_PLAN` allowlist. Names come from built-in lists and emails use only `example.com`, `example.org`, `example.net`. No generated file is tracked or staged.
- Decisions and deviations:
  - The development stores were **not** loaded. Loading `datamind_business` and `datamind_activity` is not destructive, but once loaded any later change needs a development reset, which the Project Owner has not authorised. All loads in this cycle ran on the test targets. Recorded as an open decision for the Project Owner.
  - `dataset_files.write_atomically` restores the previous directory if the second rename fails (stricter than design 8.6 step 3).
  - The logout channel equals its login's channel (design 7.6 does not say); listed with the other draw-order choices in `dataset.md` 12.1.
- Progress after entry: complete project 29.4% (90/306 points).

### 2026-12-24: Checkpoint B (spec task 7) passed: schema and privileges ready

- Commits: P3-04 work commit `a436f99` (`P3-04: table privileges migration 0002; rotate test logins; report redaction`). This entry is the follow-up that records it.
- Checks, all on the code of `a436f99` (run immediately before the commit, no code change since): Quality_Gate exit 0 for each tool (`396 passed, 130 skipped`); destructive tests `128 passed`; `status.ps1 -Verify` `30 passed, 0 failed`; `GET /health/ready` 200.
- Git (Req 19.7): `main` `1922ef6` unchanged; remote-tracking refs equal the snapshot (`origin/develop` `595d642`, `origin/feat/phase3-data` `d981059`, `origin/main` `1922ef6`, 16 refs listed); `git rev-list --left-right --count origin/feat/phase3-data...feat/phase3-data` = `0 16`; the remote-ref reflogs show no entry after 2026-12-23 10:40:48. `.git/FETCH_HEAD` was rewritten at 2026-12-24 14:07:56 by the IDE background fetch (`git.autofetch` is `true`, user setting left unchanged); no remote-tracking ref moved. The Coding Agent ran no fetch, pull or push.
- Python 3.11: the Project Owner's instruction stands (no install without separate authorisation). P3-05 verifies determinism on 3.12 and 3.14 only and records 3.11 as pending.
- Result: Checkpoint B passed. Progress unchanged at 85/306 (27.8%).

### 2026-12-24: Test credential rotation and P3-04 PostgreSQL roles and table privileges (spec task 6)

- Branch/ref: `feat/phase3-data`, local only (W-08). Authorised by the Project Owner as part of the Phase 3 completion cycle (P3-04 to P3-12).
- Credential remediation (first, before any further integration test):
  - Cause: during P3-03 a failing pytest report printed a fixture holding the `datamind_test_loader` URL. Scan before rotation (`dm_leakscan.py`: repository, `%TEMP%`, devtools logs, `git log -p --all`, tracked files; prints paths and counts only): 0 files outside the two legitimate stores, 0 git-history hits, 0 tracked files.
  - New provisioning command `provision.py rotate-test-pg`: four new `secrets.token_hex(24)` passwords for `datamind_test_owner`, `datamind_test_loader`, `datamind_test_scoring`, `datamind_test_analytics_ro`, written to the secrets file first, applied with `ALTER ROLE` as the superuser, each new password proven by a real login and each old one by a refused login, then `write-env`. Output: `rotate-test-pg: 4 test logins rotated; new passwords log in, old passwords refused; 26 other secrets unchanged`; `host\.env unchanged`, `server\.env unchanged` (file hashes equal before and after). `icacls`: one entry (current user) on `server/.env.scripts` and on the secrets file (re-applied after `write-env`; the command now does this itself).
  - Independent check from `server/.env.scripts`: the four `DATAMIND_DESTRUCTIVE_TEST_BUSINESS_*_URL` logins connect as the expected role to `datamind_business_test`.
  - Report redaction: `tests/report_redaction.py` plus a `pytest_runtest_makereport` hook in `tests/conftest.py` mask every database URL found in the environment, its raw and decoded password, and every secret registered by the integration `targets` fixture, in failure text and captured output of every test phase. `tests/test_report_redaction.py` runs an inner pytest session with `-l` whose fixture holds a marker URL and asserts the marker is absent from its output.
- P3-04 files: `server/migrations/postgresql/0002_table_privileges.sql` (design 3.1.5: two literal role maps selected by `current_database()`, owner check, `format('%I')`, revoke-then-grant); `server/tests/integration/test_it_privileges.py`, `test_it_isolation.py` (PostgreSQL part); `conftest.py` (`connect_role`, shared `migrated` fixture); `test_migration_files.py` and `test_migrate_unit.py` (0002 checks); `test_it_migrations.py` (two canonical files); `docs/data/data-dictionary.md` 4.11 (privilege matrix); `docs/data/local-setup.md` (rotation command); `scripts/dev-db/provision.py` (`rotate-test-pg`).
- Evidence:
  - Destructive tests (`pytest tests/integration` with the Destructive_Test_Variables from `server/.env.scripts`): exit 0, `128 passed` (first run: 1 failure, a wrong expectation in the test, `statement_timeout=5000` where PostgreSQL stores `5s`; fixed). Covered: the full `has_table_privilege` matrix of the four test roles and the four development roles on seven tables and seven privileges; schema `USAGE`/`CREATE`, sequence `USAGE`; PUBLIC holds no privilege on any relation or on schema `public`; no `datamind%` superuser; analytics session `default_transaction_read_only = on`, `statement_timeout = 5s`, `search_path = public, pg_catalog`, `pg_sleep(1)` completes, `pg_sleep(6)` cancelled (`57014`); analytics `INSERT`, `UPDATE`, `DELETE`, `TRUNCATE`, `CREATE`, `DROP` refused with the read-only default and again with it switched off (`42501`); owner, loader, scoring sessions not read-only, timeout 0; a loader `SET statement_timeout` changes no `pg_db_role_setting` row; loader `INSERT`/`UPDATE` on its five tables succeed (rolled back), `DELETE`/`TRUNCATE` on all six tables, every statement on `churn_predictions` and `migration_history`, and `CREATE`/`ALTER`/`DROP`/`CREATE INDEX` refused; scoring `INSERT`/`UPDATE`/`DELETE` on `churn_predictions` succeed, writes to the other five tables refused; a second execution of the `0002` body leaves the ACLs of the seven tables, the sequence and the schema identical; the body run as `datamind_test_loader` fails with `P0001` "must run as the owner" and changes no ACL; history holds versions 1 and 2 with the file checksums; test logins refused by `datamind_business`, `datamind_host`, `postgres`; development logins refused by `datamind_business_test`; the same facts by `has_database_privilege`; `template1` still accepts the test logins (recorded, not claimed as isolation).
  - Development database: `python -m scripts.migrate --profile dev` exit 0 `applied: 0002_table_privileges.sql`; second run exit 0 `up to date`. Catalog check as the runtime role (`dm_dev_matrix.py`, read-only session, `has_*_privilege` only): `dev matrix: 56 of 56 role/table checks match the design`; loader sequence `USAGE` True; analytics and loader schema `CREATE` False; PUBLIC grants on public relations 0 and on schema `public` 0; superuser application roles 0; analytics read of `migration_history` refused (`42501`).
  - `status.ps1 -Verify`: `verify: 30 passed, 0 failed`. `GET /health/ready` with the server running: 200, postgres up, mongodb up (the runtime role still reads after the revokes).
  - Quality_Gate (`server/`): `black --check --diff .` exit 0 (62 files unchanged); `flake8 .` exit 0; `mypy` exit 0 (62 source files); `pytest` exit 0 (`396 passed, 130 skipped`; the skips are the 128 destructive tests without their variables and the 2 opt-in health tests).
  - Host fingerprint unchanged (`7b0bf736...91441`); contract JSON unchanged (`git diff --quiet` exit 0).
- Notes: Req 5.16 is now met (the same two files with the same checksums are applied on both business databases). Owner privileges are those of ownership (DDL and maintenance); the owner is used only by `migrate` and the reset command.
- Progress after entry: complete project 27.8% (85/306 points).

### 2026-12-24: P3-03 PostgreSQL business migrations and Migration_Runner (spec task 5)

- Branch/ref: `feat/phase3-data`, local only (W-08). Authorised by the Project Owner for P3-03 only. No fetch, pull, push or PR; `main` still `1922ef6`. Migration `0002` (P3-04) not created; Req 5.16 stays open until P3-04 supplies and verifies it.
- Tasks and new status: P3-03 Completed (local, W-08). P3-04 Not Started (P3-03 Completed; starts when the Project Owner authorises it). P3-05 and P3-09 still wait for P3-04.
- Files added: `server/app/domain/__init__.py`, `constants.py`, `sql_fragments.py`; `server/migrations/postgresql/0001_business_schema.sql`; `server/scripts/__init__.py`, `_cli_core.py`, `_config.py`, `_db.py`, `_report.py`, `migrate.py`; tests `test_migrate_unit.py`, `test_migration_files.py`, `test_scripts_config.py`, `test_scripts_output.py`, `test_sql_fragments.py`, `test_numeric_policy.py`, `test_domain_constants.py`, `tests/integration/__init__.py`, `conftest.py`, `test_it_migrations.py`, `test_it_constraints.py`. Changed: `server/mypy.ini` (`files = app, main.py, tests, scripts`), `server/pytest.ini` (markers `destructive`, `final_gate` only), `TASK_BREAKDOWN.md`, `IMPLEMENTATION_PLAN.md` (progress line), this log. The advisory lock key was already recorded in `docs/data/data-dictionary.md` 4.7 (P3-02); unchanged.
- Migration versions: `0001_business_schema.sql` (version 1) only. It creates the six tables of the data dictionary 4.1 to 4.6 with named `CHECK` constraints, the five `ON DELETE RESTRICT` foreign keys, the unique `customer_metrics.customer_id`, the composite primary key of `churn_predictions` and the eight named indexes. It holds no grant, no role name and no role setting. `migration_history` is created by the runner bootstrap (data dictionary 4.7).
- Migration_Runner (`python -m scripts.migrate [--profile dev|test] [--migrations-dir PATH] [--statement-timeout-ms N]`): Owner_Role URL only; session `TIME ZONE 'UTC'`, `search_path = public, pg_catalog` and a bound `statement_timeout` on its own connection; target guard on `current_database()`, login must equal the database owner, refusal when a `users` or `_prisma_migrations` table exists; `pg_try_advisory_lock(0x444D4D4947)` polled every 0.25 s for 10 s, then `another migration is running` (exit 1); idempotent bootstrap; SHA-256 of raw bytes checked for every applied file; missing applied file, lower-numbered pending file, bad name, duplicate number, `\r`, non-UTF-8, empty file and non-transactional statements refused naming the file; each file applied in one transaction with its parameterised history insert; a failure prints only the file and the SQLSTATE class. No down-migration and no rollback command.
- Evidence (commands and real results):
  - Quality_Gate from `server/` (one process per tool, real exit codes): `black --check --diff .` exit 0 (`58 files would be left unchanged`); `flake8 .` exit 0; `mypy` exit 0 (`Success: no issues found in 58 source files`, now covering `scripts`); `pytest` exit 0 (`377 passed, 100 skipped`; the 100 skips are the 98 destructive tests without their variables and the 2 opt-in P3-08 health tests).
  - Destructive tests with the Destructive_Test_Variables loaded from `server/.env.scripts` (`pytest tests/integration`): exit 0, `98 passed`. They cover fresh apply (columns, types, nullability and identity equal the data dictionary 4.1 to 4.7), second run `up to date` with history and schema unchanged, failing file rolled back with no history row (also as the first file), checksum tamper, missing applied file, lower-numbered file, misnamed and duplicate files, `CREATE INDEX CONCURRENTLY`, `VACUUM`, `CREATE DATABASE`, `ALTER SYSTEM` refused before any pending file, `users` and `_prisma_migrations` refusal, allowlist refusal, dev profile pointed at the test database refused, a second runner process exiting 1 with `another migration is running` after the 10 s wait while another session held the lock, `pg_db_role_setting` unchanged, catalog EQUALS `EXPECTED_BUSINESS_OBJECTS` (tables, sequence, indexes, constraints; no function, type or extra schema; all owned by `datamind_test_owner`), 70 violating inserts (each enum, format, range and rule `CHECK`, primary and unique keys, every foreign key including `transactions.subscription_id`, `NOT NULL`, identity `GENERATED ALWAYS`) each refused with the expected SQLSTATE and constraint name and the row count unchanged, `ON DELETE RESTRICT` refusals, exact `numeric` money and UTC millisecond `timestamptz(3)`. Every case runs inside a rolled-back transaction. End state: `datamind_business_test` migrated with the canonical `0001`.
  - Development database: `python -m scripts.migrate --profile dev` exit 0 `applied: 0001_business_schema.sql`; second run exit 0 `up to date`.
  - `powershell -ExecutionPolicy Bypass -File scripts\dev-db\status.ps1 -Verify`: `verify: 30 passed, 0 failed`, including `PASS datamind_business holds only expected objects (strict allowlist)` and `PASS datamind_business_test holds only expected objects (strict allowlist)`.
  - Host database: the read-only superuser fingerprint of `datamind_host` (5 tables, 43 columns, 9 constraints, 20 indexes, 2 Prisma migrations, 0 rows in the four application tables) is `7b0bf736...91441` before and after P3-03, identical. `git status` shows no change under `host/`.
  - Security: a manual run with a wrong password and a marker string exits 2 with `error: migrate: business database: authentication` only (marker, URL and traceback absent); the same is asserted by `test_scripts_output.py` in a subprocess against the local server. `0001` contains no role name, credential or `GRANT` (unit test). `git diff --exit-code -- docs/contracts/mcp-tool-contract.json` exit 0.
- Decisions and deviations (recorded for review):
  - Task 5.9 planned a read-only migrate connection to `datamind_host`. To keep the migration tooling away from the Host database entirely, the refusal is proven instead by unit tests, by real runs on `datamind_business_test` after a test creates `users` or `_prisma_migrations` there (dropped afterwards), and by the unchanged Host fingerprint above.
  - The runner validates all files (names, numbers, CR, UTF-8, empty, non-transactional scan) before connecting, and scans every file rather than only pending ones. This is stricter than the order of design 6.1, which bootstraps first.
  - Additions to the design: the login must be the database owner; the Host-table refusal also covers partitioned tables (`relkind` `p`); the scanner also refuses `END`, `ABORT` and `REINDEX DATABASE/SYSTEM`; empty and non-UTF-8 files are refused.
  - Messages carry the command prefix: `error: migrate: business database: connection` and `error: migrate: migration <file>: sqlstate class <cc>` (design 6.1 shows them without `migrate:`).
  - `ACTIVE_ON_DATE_SQL` uses the placeholder `%(day)s` and alias `s` (data dictionary 7.1; tasks.md wrote `%(d)s`). The id-order fragments use `::numeric` as the data dictionary section 3 states.
  - PostgreSQL 16 reports an `ON DELETE RESTRICT` refusal with SQLSTATE `23503`; the RESTRICT action itself is checked in the catalog (`confdeltype = 'r'` on all five foreign keys).
- Issues: during development one failing integration run printed the `Targets` fixture, including the `datamind_test_loader` URL with its password, into a local pytest report. The report file was deleted, the fixture now hides the URL and the environment from `repr` (asserted by a test), and the local test wrapper masks every known password. The value was not committed. Rotating the test-set passwords is recommended and needs the Project Owner's authorisation.
- Remaining risks: Req 5.16 open until P3-04 (`0002`); `template1` default PUBLIC `CONNECT` (kept by decision); Python 3.11 verification pending (not installed).
- Commits: work commit `9ee66a8` (`P3-03: business schema migration 0001 and forward-only Migration_Runner`, 26 files); this follow-up commit records the SHA and ticks spec task 5 (5.1 to 5.12) in `tasks.md`. Local only, nothing pushed.
- Progress after entry: complete project 27.5% (84/306 points).

### 2026-12-24: Checkpoint A (spec task 4) passed: provisioning ready

- Branch/ref: `feat/phase3-data`, local only (W-08). Review of tasks 1 to 3 with read-only checks only: no migration, no database write, no Python 3.11 install, no PUBLIC `CONNECT` change, no remote operation. P3-03 not started.
- Static checks (`dm_cpa.py`, reads files and git only): `checkpoint-a static: 51 passed, 0 failed`. The first run reported 2 FAIL caused by the check script itself (an inverted ahead/behind comparison, and the contract's id pattern `^[A-Za-z0-9_-]{1,64}$` matching a too-broad text test); both checks were corrected and re-run. They cover:
  - Git (Req 19.7): `main` and the 8 snapshot refs of task 1.2 unchanged (`main` `1922ef6`, `origin/develop` `595d642`, `origin/feat/phase3-data` `d981059`, ...; 16 remote-tracking refs present, none changed); `git rev-list --left-right --count origin/feat/phase3-data...feat/phase3-data` = `0 12` (nothing pushed); upstream still `origin/feat/phase3-data`; no local `develop`; working tree clean.
  - Commits: `cbac8c0` (spec, 4 spec files only), `2c9e836` (P2-02, exactly the 8 approval documents), `ca7ff1f` and `7a56328` (P3-02), `459f749` and `12dc979` (P3-01 extension) exist with the recorded messages; their SHAs are recorded in this log; no `.env` or `.env.scripts` file is tracked.
  - `tasks.md`: every box of tasks 1, 2 and 3 ticked (11, 8, 11), nothing from checkpoint A onward ticked before this run; the Project Owner's answers recorded in 3.1 (no cluster-wide PUBLIC `CONNECT` change) and 3.8 (check count as printed).
  - Contract and approval: `git diff --quiet d981059 HEAD -- docs/contracts/mcp-tool-contract.json` exit 0 and no branch commit touches the file; approval record rows "1.1.0 | 2026-12-23 | 2026-12-23 | Approved, frozen" and two "2026-12-23 | n/a | Approved" rows; ten "Approved decision (2026-12-23)." labels, no "Final proposed decision", no `__________` placeholder; section 13 (FC-01 to FC-05) byte-identical to `d981059` and still "not approved, not implemented"; FC-04 not adopted; D8 supervisor confirmation pending only if required, none recorded; contract README and Agent brief approved and frozen.
  - Statuses: P2-02, P2-08, P3-01, P3-02, P3-08 Completed; P3-03 Not Started; dependency corrections present (P3-05 `P3-02, P3-03, P3-04`; P3-11 `P3-07, P3-09`); P3-01 evidence text unchanged.
  - P3-02: the review checklist holds exactly 22 PASS entries (4.1 to 4.21, 4.25); synthetic-data statement, `HISTORY_MONTHS`, the 100,000 cap, no 9,999 limit, metadata keys "at most 64" with pattern `\A[\s\S]{0,64}\z`, no Python 3.11 claim.
  - Protection: `server/.env`, `server/.env.scripts`, `host/.env` and `server/data/` ignored; `server/.env.scripts.example` committed and not ignored; `icacls`: one entry (current user) on `server/.env`, `server/.env.scripts`, `host/.env`, the devtools `secrets` folder and `dev-db.env`; `server/.env` holds runtime names only; `local-setup.md` states that `template1` keeps PostgreSQL's default PUBLIC `CONNECT` and that isolation from it is not claimed; `provision.py` has no revoke on `template1` and no `DROP`, `TRUNCATE`, `DELETE` or drop call.
- Live checks (read-only):
  - `powershell -ExecutionPolicy Bypass -File scripts\dev-db\status.ps1 -Verify`: exit 0, `verify: 30 passed, 0 failed`, 0 FAIL lines; `NOTE template1 keeps its default PUBLIC CONNECT: 9 of 9 application logins can open a session there`.
  - The 15 P3-01 check names of the task 3 baseline, compared one by one with the current output: 13 present unchanged and PASS; 2 present in their replaced form and PASS (`datamind_business holds only expected objects (strict allowlist)`, `datamind_activity holds only expected collections (strict allowlist)`).
  - Database inventory as the superuser in read-only sessions (`dm_cpa_db.py`): PUBLIC `CONNECT` False on `datamind_business`, `datamind_business_test`, `datamind_host`, `postgres`, True on `template1`; owners `datamind_owner`, `datamind_test_owner`, `datamind_host`; `datamind_business` and `datamind_business_test` 0 user relations (no migration has run); `datamind_host` tables `_prisma_migrations`, `mcp_tool_audit_logs`, `query_sessions`, `refresh_tokens`, `users`, 2 Prisma migrations applied (as after P2-08), 0 rows in the four application tables (no seed was ever run); MongoDB databases `admin`, `config`, `local` only; `datamind_activity` and `datamind_activity_test` hold no collection.
  - PostgreSQL log for 2026-12-23 and 2026-12-24: 522 lines, 0 mentions of `DROP`, `TRUNCATE` or `DELETE`; 240 ERROR/FATAL lines: 230 are the expected connection refusals of the isolation probes (`permission denied for database`), 4 the P3-08 timeout test (`canceling statement due to statement timeout`), 4 the P3-08 read-only test (`cannot execute CREATE TABLE in a read-only transaction`, nothing created), 2 the P3-08 stop/start outage test. No write happened.
  - Quality_Gate (`server/`, one process per tool, real exit codes; Req 20.3): `black --check --diff .` exit 0 (`38 files would be left unchanged`); `flake8 .` exit 0; `mypy` exit 0 (`Success: no issues found in 38 source files`); `pytest` exit 0 (`200 passed, 2 skipped`). `provision.py` flake8 exit 0.
- Result: Checkpoint A passed (Req 19.7, 20.3, 21.9). No defect found; no implementation or completed-task document changed.
- Remaining risks: `template1` default PUBLIC `CONNECT` (all 9 application logins can open a session there; kept by decision); Python 3.11 verification pending (not installed); `EXPECTED_BUSINESS_OBJECTS` is compared with a real schema only after P3-03; IDE `git.autofetch` is still `true` (no ref moved).
- Progress unchanged: 79/306 (25.8%). Next: P3-03, only after the Project Owner authorises it.

### 2026-12-23: P3-01 provisioning extension (spec task 3)

- Branch/ref: `feat/phase3-data`, local only (W-08). Authorised by the Project Owner on 2026-12-23 for task 3 only.
- Integration reason, recorded before any edit (Req 20.7, 21.1):
  1. P3-01 verify checks 8 ("`datamind_business` has no schemas or tables yet") and 15 ("`datamind_activity` has no collections yet") cannot stay true after P3-03 and P3-05. They become strict object allowlists.
  2. P3-06 needs the MongoDB user `activity_owner` (`dbAdmin` on `datamind_activity` only) for validator and index administration. P3-04 needs role-level settings. Requirements 21 and 25 need test databases with their own role sets, so no development credential works on a test database and no test credential works on a development database.
  3. Credential separation moves the script-only URLs out of `server/.env` into the git-ignored `server/.env.scripts`.
  4. Idempotence (Req 21.7) needs "set a password only when the role or user is new, or when a login with the stored password fails".
- Project Owner restrictions for this task: no cluster-wide PUBLIC `CONNECT` change (no revoke on `template1`; the existing revoke on `postgres` from P3-01 stays as it is); no access to `datamind_host` for any new role; no drop, truncate, delete or reset of any database; no change of the IDE `git.autofetch` setting.
- Baseline before editing:
  - `py -0p`: Python 3.15, 3.14, 3.12 (server venv on 3.12). Python 3.11 not installed.
  - `powershell -ExecutionPolicy Bypass -File scripts\dev-db\status.ps1 -Verify`: `127.0.0.1:5432 - accepting connections`, `mongodb: ok (MongoDB 8.0.40; 0 collections)`, `verify: 15 passed, 0 failed`.
  - SHA-256 (first 16 hex characters only): `server/.env` `d05b9689a1cb084a`, `host/.env` `39c0a655f2d76ae9`, devtools `secrets/dev-db.env` `9631b6ccbd29c2a3`.
  - `server/.env` variable names: `APP_ENV`, `HOST`, `PORT`, `LOG_LEVEL`, `INTERNAL_SERVICE_SECRET`, `BUSINESS_DB_URL`, `BUSINESS_DB_LOADER_URL`, `BUSINESS_DB_SCORING_URL`, `MONGODB_URI`, `MONGODB_LOADER_URI`, `MONGODB_DB`.
- Implementation (`scripts/dev-db/provision.py`, comment-only change in `scripts/dev-db/init.ps1`; `start.ps1`, `stop.ps1`, `status.ps1`, `common.ps1` unchanged):
  - PostgreSQL test role set `datamind_test_owner`, `datamind_test_loader`, `datamind_test_scoring`, `datamind_test_analytics_ro` (`LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS`, as the development set). Database `datamind_business_test` (owner `datamind_test_owner`, `TEMPLATE template0`, `REVOKE ALL ... FROM PUBLIC`, `CONNECT` granted to the four test roles only, all privileges revoked explicitly from every other application login). The development role set and `datamind_host` keep their P3-01 grants; the business database now also revokes all privileges from the test set and the Host login.
  - Role-level settings by `ALTER ROLE ... IN DATABASE ...` (names via `sql.Identifier`, constant values only), written only when `pg_db_role_setting` differs: `search_path=public, pg_catalog` for the eight business roles; `default_transaction_read_only=on` and `statement_timeout=5s` for the two analytics roles. No cluster-wide setting.
  - MongoDB users per database: `activity_owner` (`dbAdmin`), `activity_loader` (`readWrite`), `activity_reader` (`read`) on `datamind_activity`; `activity_test_owner` (`dbAdmin`), `activity_test_loader` (`readWrite`), `activity_test_reader` (`read`) on `datamind_activity_test`, each with `authSource` equal to its database. No collection or document is created.
  - Idempotence: a password is set only for a new role or user, or when a login with the stored password fails (P3-01 reset every password on each run); `ALTER DATABASE ... OWNER` only when the owner differs; env and secrets files written only when their text differs. New command `state-digest` (one SHA-256 over role attributes and SCRAM verifiers, role settings, database owners and ACLs, MongoDB users with credentials; prints only the digest).
  - Credentials: `server/.env` keeps `BUSINESS_DB_URL`, `MONGODB_URI`, `MONGODB_DB` (script URLs `BUSINESS_DB_LOADER_URL`, `BUSINESS_DB_SCORING_URL`, `MONGODB_LOADER_URI` removed); `host/.env` unchanged; new git-ignored `server/.env.scripts` with `BUSINESS_DB_OWNER_URL`, `BUSINESS_DB_LOADER_URL`, `BUSINESS_DB_SCORING_URL`, `MONGODB_OWNER_URI`, `MONGODB_LOADER_URI` and the eight `DATAMIND_DESTRUCTIVE_TEST_*` variables (test logins and test databases only; `DATAMIND_DESTRUCTIVE_TEST_TARGETS=datamind_business_test,datamind_activity_test`); the devtools secrets file holds the same names in a derived section. Committed placeholder file `server/.env.scripts.example`; `server/.env.example` points to it. `.gitignore`: `server/.env.scripts`, `!server/.env.scripts.example`, `server/data/`.
  - File access: `server/.env`, `server/.env.scripts` and `host/.env` inherited the repository folder's access list (`BUILTIN\Users` read, `Authenticated Users` modify). `write-env` now applies `icacls /inheritance:r /grant:r <user>:F` after every write; afterwards each file lists only `DESKTOP-VQG2EKV\DELL` (FullControl). The devtools secrets folder already had that restriction (P3-01).
  - Not changed (Project Owner restriction): no revoke on `template1`; the P3-01 revoke on `postgres` stays; no grant on `datamind_host` to any new role; no database dropped, truncated or reset; no document or collection deleted.
- Verify checks: 15 P3-01 checks → 30. Two changed meaning (empty-database checks became strict object allowlists, now also run on the test databases); the per-database owner/outsider check also runs on `datamind_business_test`; new checks: role settings stored per database and none cluster-wide; role-set isolation by `has_database_privilege` over every `datallowconn` database (`template1` excluded and reported as a NOTE); real logins of all nine roles against `datamind_host`, `datamind_business`, `datamind_business_test` and `postgres` (each accepted only by its own database); real sessions of the eight business roles show the expected `search_path`, read-only default and timeout; `datamind_business_test` admits `datamind_test_owner`; exactly the expected MongoDB users exist and the activity owners hold only `dbAdmin`; MongoDB role-set isolation (no user authenticates or reads in the other activity database); activity owners and readers cannot write documents (real inserts refused with code 13); runtime env files hold no script variables; `server/.env.scripts` git-ignored and complete, example not ignored; env files accessible only by the current user; no tracked file contains a generated password.
- Evidence (all commands from the repository root unless noted):
  - Unit tests without a database: `server/tests/test_provision_helpers.py` (28 tests: env-file rendering, removal and idempotence, a second `update_env_file` run writes nothing and prints no URL, role-set disjointness and no route to `datamind_host`, role-setting comparison, password-change rule, MongoDB user plan and scoping, script URLs keep development and test credentials apart, example file completeness, strict allowlists with fake catalogs: an extra table, view, materialised view, sequence, index, foreign table, function, type, schema or constraint and a wrong owner fail, a subset and an empty database pass) and `server/tests/test_settings_script_vars.py` (2 tests: runtime `Settings` ignore every script variable; `app/` never names `.env.scripts`). Run per file: `28 passed` and `2 passed`.
  - `init.ps1` run 1 (via a capture script): `secrets: 8 generated, 9 kept`; `postgresql: 9 roles (4 new, 0 password reset); databases datamind_host, datamind_business, datamind_business_test; role settings changed for 8 role/database pairs`; `mongodb: 6 application users (4 new, 0 role update, 0 password reset)`; `env: server\.env updated (...; removed BUSINESS_DB_LOADER_URL, BUSINESS_DB_SCORING_URL, MONGODB_LOADER_URI)`; `server\.env.scripts updated`; `host\.env unchanged`; `verify: 28 passed, 0 failed`; exit 0.
  - `init.ps1` run 2: `secrets: 0 generated, 17 kept`; `9 roles (0 new, 0 password reset)`; `role settings changed for 0 role/database pairs`; `6 application users (0 new, 0 role update, 0 password reset)`; all env files and the derived section `unchanged`; `verify: 28 passed, 0 failed`; exit 0. `state-digest` after run 1 and run 2: `2d6933bf514fc3e24f73d4a180e805dc985b91a9fe14d1cbd69906f58730cc75` (equal). File hashes (first 16 hex) equal after both runs: `server/.env` `8fd0ee2f71211e81`, `host/.env` `39c0a655f2d76ae9` (unchanged from the baseline), `server/.env.scripts` `316265972e4d6be8`, secrets `8f1819de446ec0d8`.
  - After adding the MongoDB write probe and the env-file access check: two further `init.ps1` runs, each `0 new, 0 password reset`, `role settings changed for 0`, all files `unchanged`, `verify: 30 passed, 0 failed`, exit 0; `state-digest` before and after both runs `2d6933bf...0cc75` and identical file hashes (the access-list change does not alter content).
  - `powershell -ExecutionPolicy Bypass -File scripts\dev-db\status.ps1 -Verify`: `datamind_business accepts its 4 roles`, `datamind_business_test accepts its 4 roles`, `3 users authenticate on datamind_activity`, `3 users authenticate on datamind_activity_test`, `NOTE template1 keeps its default PUBLIC CONNECT: 9 of 9 application logins can open a session there`, `verify: 30 passed, 0 failed`, exit 0.
  - Deliberately failing step (`provision.py ping` with a wrong PostgreSQL port): exit 1; the output holds libpq's generic hint only.
  - `server/.env` names after the change: `APP_ENV`, `HOST`, `PORT`, `LOG_LEVEL`, `INTERNAL_SERVICE_SECRET`, `BUSINESS_DB_URL`, `MONGODB_URI`, `MONGODB_DB`.
  - `git check-ignore`: `server/.env.scripts` ignored; `server/.env.scripts.example` not ignored (matches only the negation); `server/data/generated/x` ignored.
  - P3-08 (Req 20.7): `python main.py` then `GET http://127.0.0.1:8000/health/ready` → 200, postgres up, mongodb up. `pytest tests/test_connections.py` with the runtime URLs: `19 passed`.
  - Secret scans: captured outputs of every run above, 17 passwords checked: 0 occurrences, 0 credential URLs. All 265 committable files (tracked and new, `git ls-files --cached --others --exclude-standard`), 29 secret values (passwords and derived URLs): none found. `server/.env`, `server/.env.scripts`, `host/.env` are not tracked or committable.
  - Quality_Gate (`server/`, one process per tool, real exit codes): `black --check --diff .` exit 0 (`38 files would be left unchanged`); `flake8 .` exit 0, no findings; `mypy` exit 0 (`Success: no issues found in 38 source files`); `pytest` exit 0 (`200 passed, 2 skipped`). `provision.py` (outside `server/`): black, flake8 with `server/.flake8`, `mypy --strict` all clean.
- **Correction of earlier evidence (P3-08):** the gate commands in earlier entries echoed `flake8=%ERRORLEVEL%` inside one `cmd /c` line, where `cmd` expands the variable before any command runs, so the printed exit codes were not real, and the summary filter hid flake8 output lines. `server/tests/test_connections.py` line 48 (committed in `20b160b`, P3-08) had one E501 (89 > 88 characters); `flake8` on that committed version exits 1. Fixed in this commit by splitting the string (test file only; the P3-08 module is unchanged). P3-08 stays Completed: its acceptance concerns behaviour, which the 19 passing tests and the readiness check confirm again; the "flake8 exit 0" statement in the P3-08 entry was wrong for that commit. Gate runs now use one process per tool with real exit codes.
- Spec updates (justified by the Project Owner's restriction and the real check count): `requirements.md` 21.10 (count as printed, 30) and 21.11 (no cluster-wide change; `template1` excluded and reported, no isolation claimed); `design.md` 4.1, 4.5, cross-set rule, decision 30, R20, open issues 3 and 4 resolved; `tasks.md` 3.1, 3.2, 3.4, 3.6, 3.7, 3.8, notes. `docs/data/local-setup.md` updated (role sets, users, settings table, credential split, isolation limit for `template1`, `state-digest`, the 30 checks, env-file access).
- Remaining limits: every application login can open a session on `template1` (default PUBLIC `CONNECT`, kept by decision). Python 3.11 is not installed (pending). `EXPECTED_BUSINESS_OBJECTS` is checked against the real catalog only after P3-03 creates the schema.
- Commits: work commit `459f749` (`P3-01 extension: test role sets and databases, ...`); this follow-up commit records that SHA and ticks task 3 in `tasks.md`.
- Status: P3-01 stays Completed with its evidence text unchanged (`TASK_BREAKDOWN.md`). No task weight changed. Progress unchanged: 79/306 (25.8%).

### 2026-12-23: P3-02 data dictionary and dataset specification (Completed)

- Branch/ref: `feat/phase3-data`, local only (W-08). Task 1 (P2-02) approval commit: `2c9e836` (recorded here because that commit could hold only the eight approval documents, Req 2.10). Spec commit: `cbac8c0`.
- Deliverables: `docs/data/data-dictionary.md` (new; 16 sections: identifiers, six business tables plus `migration_history`, enums, contract mapping, Active_Predicate and lifecycle, time windows, derived fields, `usage_score`, status rules and Rule_V1, MongoDB `activity_events`, data minimisation, canonical formats, numeric policy, open points) and `docs/data/dataset.md` (new; 13 sections: parameters, determinism, attributes, lifecycle and structural hazard, transactions and events, churn label, leakage controls 1 to 7, files and manifest, Dataset_Checksum, loading and rebuild lifecycle, realised figures "None yet", open points). Documentation only: no code, no database access, no development database touched.
- Review method (Req 4.22): an independent read-only review against Requirement 4, D5 to D8 (approved 2026-12-23) and `docs/contracts/mcp-tool-contract.json`, plus a scripted comparison (`dm_t2_enums.py`: every `CUSTOMER_FILTER_VALUES` list, the nine-value `event_type` enum, the D6 `billing_action`, `channel` and `priority` values, the D7 subscription and transaction enums, the 17 contract customer fields and the D7 9.3 Rule_V1 thresholds; result `OVERALL PASS`, no FAIL line).
- Review checklist (first review: 20 PASS, 2 FAIL; both fixed and re-checked):

| Criterion | Result | Where |
|---|---|---|
| 4.1 columns, types, nullability, ranges, contract mapping | PASS | data-dictionary 4.1 to 4.6 |
| 4.2 enum values | PASS | data-dictionary 5 |
| 4.3 derived fields against A | PASS | data-dictionary 9, 8 |
| 4.4 `usage_score` (weights 1/2/5/1/3, K = 60, ROUND_HALF_EVEN, 0 for no events, clamp 0 to 100) | PASS | data-dictionary 10, 15 |
| 4.5 status rules and Rule_V1 as D7 9.3; Status_Rules single implementation; "inactive" not stored | PASS | data-dictionary 11 |
| 4.6 D6 metadata per event type | FAIL, fixed, PASS | data-dictionary 12.2 (allowed `channel` values were given only for `login`; now stated for `logout`, `page_view`, `dashboard_view`, `report_export`, `api_call`, `feature_usage`) |
| 4.7 D6 metadata rules, decimal128 `amount`, UTC BSON dates | PASS | data-dictionary 12.2, 12.3, 12.5 |
| 4.8 D5 `user_id` to `customer_id`, never from `sub` | PASS | data-dictionary 6.2 |
| 4.9 parameters, `HISTORY_MONTHS` = 24 constant, 100,000 cap | PASS | dataset 2 |
| 4.10 churn label (T = A − 90, eligibility, `churned_within_90d`) | PASS | dataset 7 |
| 4.11 leakage controls 1 to 7 with excluded sources | PASS | dataset 8 |
| 4.12 synthetic-data statement | PASS | dataset 1 |
| 4.13 Dataset_Checksum recipe, exclusions | PASS | dataset 10 |
| 4.14 masking and contact-name rules incl. single-word names | PASS | data-dictionary 13 |
| 4.15 Active_Predicate, two implementations, drift tests | FAIL, fixed, PASS | data-dictionary 7.1 (the unit drift test now names its method: AST for imports, text search for Python, SQL and JSON) |
| 4.16 subscription lifecycle | PASS | data-dictionary 7.2 |
| 4.17 `subscriptions.status` agreement and at-most-one-active invariant | PASS | data-dictionary 7.3, 4.10 |
| 4.18 time windows | PASS | data-dictionary 8 |
| 4.19 stable ids, widening, no 9,999 cap | PASS | data-dictionary 3; dataset 6.3 |
| 4.20 canonical CSV, JSONL and manifest formats | PASS | data-dictionary 14; dataset 9 |
| 4.21 structural hazard; statistical checks deferred to P5-01 | PASS | dataset 5, 7, 8 |
| 4.25 numeric policy (Decimal, ROUND_HALF_EVEN, round once, SQL never rounds) | PASS | data-dictionary 15; dataset 3.1 |

- Further review findings, corrected (Req 4.23; none changes an approved D5 to D8 value, so nothing needed Project Owner approval under Req 4.24):
  - Metadata key length: the design and the first draft required 1 to 64 characters. The contract sets `maxLength: 64` with no minimum, and the Project Owner ruled that no narrower rule than the contract may be used. Corrected to "at most 64, no minimum" (`\A[\s\S]{0,64}\z`) in the data dictionary, `design.md` 3.2.2, `requirements.md` 9.15 and `tasks.md`. Whether MongoDB 8.0.40 stores the empty key, `a.b` and `$x` is recorded in P3-06.
  - `renewal_index` (hazard input) was used but not defined in design 7.4. Defined as the customer's 1-based count of renewal points reached so far; recorded in design 7.4 and dataset 5. Clarification only.
  - "Nothing after A" (data-dictionary 8) now applies to derived values; the activity read path keeps D6's rule (as-of cap only when `timestamp_range` is absent), and D6's "as-of time" is stated as the end of the UTC day A.
  - Default `as_of_date`: the current UTC date when the generator runs; in the reset flow that is the load date of D8.
  - History window: D8's 24 months is the versioned constant `HISTORY_MONTHS = 24` (Project Owner decision); value unchanged.
  - Price factors stated as `Decimal`; the six validator `oneOf` branches named; dataset 6.1 and 6.3 labelled as design targets or rules; "determinism is verified" replaced by "will be checked in P3-05" (no run has happened).
  - `tasks.md` held 9 mis-encoded character sequences (`âˆ’` for `−`, `â‰¤` for `≤`) from an earlier write; repaired.
- Security (task 2.6): scan of both documents: 0 credential URLs, 0 emails outside `example.com`, `example.org`, `example.net`, 0 generated passwords. One configured value appears: `JWT_ISSUER` = `datamind-host`, a public token-issuer name already in the contract, not a secret. No real person or company. Both documents state that the data is synthetic and that metrics on it do not estimate real-world performance.
- Project Owner restrictions recorded for the next tasks (not authorised): (1) no revoke of PUBLIC `CONNECT` on `postgres` or `template1` and no other cluster-wide access change. Read-only check (`has_database_privilege('public', datname, 'CONNECT')` as the provisioning superuser): `datamind_business` False, `datamind_host` False, `postgres` False (revoked by P3-01, unchanged), `template1` True (default, left as is). Any new test role therefore keeps PUBLIC `CONNECT` on `template1`; it can open a session there but is not its owner. Isolation of the business and test databases rests on per-database `REVOKE ALL ... FROM PUBLIC`, per-role `CONNECT` grants, the explicit allowlists and the test-target guards. No stronger isolation is claimed, and the design's planned revokes on `postgres` and `template1` are not applied; (2) no Python 3.11 install; 3.11 verification stays pending; (3) no reset, truncate or delete of any development database.
- Quality gate: no Python changed in tasks 1 and 2, so the gate was not re-run (last run: 170 passed, 2 skipped).
- Commits: work commit `ca7ff1f` (`P3-02: data dictionary and dataset specification ...`); this follow-up commit records that SHA and ticks tasks 1 and 2 in `tasks.md`.
- Progress after entry: 79/306 (25.8%).

### 2026-12-23: P2-02 approval of D1 to D10 recorded; Phase 3 re-statused (Completed)

- Branch/ref: `feat/phase3-data`, local only (W-08). Spec files committed first in their own commit `cbac8c0` (`docs(spec): add phase3-business-data spec ...`). The SHA of this approval commit is recorded in the first commit of task 2, because this commit may hold only the eight approval documents (Req 2.10).
- Authorisation: the Project Owner approved D1 to D10 exactly as documented, approval date and contract freeze date 2026-12-23. FC-01 to FC-05 stay proposals, not approved. D8 academic supervisor confirmation: pending, required only if the academic programme requires it. No name or signature is recorded.
- W-08 git-state snapshot (local commands only: `git rev-parse main feat/phase3-data`; `git for-each-ref refs/heads refs/remotes --format="%(refname) %(objectname)"`):
  - `main` `1922ef6af20bcc888a12fc8215b1b214bb562f18`; `feat/phase3-data` `42f7d518c56ae4692017e51147d903f6ca836b5a` before this task; no local `develop` (`git rev-parse --verify -q develop` exit 1).
  - Remote-tracking refs: `origin/main` `1922ef6`, `origin/develop` `595d642`, `origin/feat/phase3-data` `d981059`, `origin/feat/python-mcp-server` `d981059`, `origin/docs/contract-decisions-and-roadmap` `385d385`, `origin/feat/fe-foundation` `ef879e7`, `origin/feat/backend-completion` `6af8194`, plus the older branches `chore/infra-ci-and-env-hardening` `63a3636`, `database-and-auth` `50be2a9`, `feat/core-config-and-error-engine` `ad9ae1c`, `feat/database-and-auth` `d1859dd`, `feat/mcp-agent-orchestrator` `ac7cd46`, `feat/node-core-architecture` `e123916`, `feature/project-foundation` `396df70`, `project-setup` `42a2f60`. Unchanged against the values recorded earlier today.
  - `feat/phase3-data` has the upstream `origin/feat/phase3-data` (`d981059`, from the earlier IDE publish), recorded as a fact; `git rev-list --left-right --count origin/feat/phase3-data...feat/phase3-data` = `0 6` before this task. Upstream left unchanged; no remote operation run.
  - IDE user setting `git.autofetch` is `true` (Kiro user `settings.json`). `.git/FETCH_HEAD` was rewritten at 2026-12-23T23:41:25+05:00 by an IDE background fetch; no remote-tracking ref moved. Reported to the Project Owner as a W-08 risk; the user setting was not changed.
- Files changed (one commit): `CONTRACT_DECISIONS.md`, `docs/contracts/README.md`, `docs/DataMind_Agent_Handoff_Brief.md`, `docs/DataMind_Owner_Handoff_Brief.md`, `docs/data/local-setup.md`, `IMPLEMENTATION_PLAN.md`, `TASK_BREAKDOWN.md`, `PROGRESS_LOG.md`.
- `CONTRACT_DECISIONS.md`: header Status approved and frozen; section 1 table; the ten "Final proposed decision." labels became "Approved decision (2026-12-23)."; the ten "Approval required." paragraphs became approved records (D3 records that unknown and already-churned ids go to `not_found` and FC-04 is not adopted; D8 records supervisor confirmation as pending, only if the programme requires it); the D2 approval record rows filled with 2026-12-23 (contract 1.1.0 "Approved, frozen", freeze date 2026-12-23; D3 to D9 and D10 "Approved", freeze date n/a); W-08 note on D2 (recorded locally; PR deferred until after Phase 6).
- Other documents: contract README status line; Agent brief section 3 status and R2 row; Owner brief R2 row and section 5 note (dated status notes, original risk text kept); `local-setup.md` approval sentence; `IMPLEMENTATION_PLAN.md` prerequisites, P2-02 graph node, new Phase 3 dependency graph, R2 risk row, Phase 4 step 6 (P4-06 scope); this log's blockers and decision register (FC-01 to FC-05 row added as "Not approved, not implemented"). Dated entries were not changed.
- Dependency corrections (`TASK_BREAKDOWN.md`, exactly two "Depends on" cells): P3-05 now `P3-02, P3-03, P3-04` (the loader writes under the table privileges P3-04 defines); P3-11 now `P3-07, P3-09` (the integration tests run on a dataset built by the P3-07 Reset_Command). P4-06 scope: masking removed (delivered by the Phase 3 Customer_Service, P3-09); MCP-boundary validation, limits and safe error mapping stay. No weight changed; totals stay 88 tasks and 306 points.
- Verification (Req 1.9, 1.10, 2.5 to 2.8):
  - `git diff --exit-code -- docs/contracts/mcp-tool-contract.json`: exit 0, no output (contract byte-identical).
  - `git diff -U0 -- CONTRACT_DECISIONS.md`, classified by script: 37 lines added, 37 removed; header Status 1, section 1 table 11, decision labels 10, approval paragraphs 10, approval record 4, W-08 note 1; unmatched: none. Section 13 (FC-01 to FC-05) byte-identical to `HEAD`.
  - Stale-approval search (one run): `Select-String -Path CONTRACT_DECISIONS.md,docs\contracts\README.md,docs\DataMind_Agent_Handoff_Brief.md,docs\DataMind_Owner_Handoff_Brief.md,docs\data\local-setup.md,IMPLEMENTATION_PLAN.md,TASK_BREAKDOWN.md,PROGRESS_LOG.md -Pattern 'proposed|unapproved|not approved|pending approval|awaiting approval|not frozen|blocked by P2-02|Final proposed decision'` (8 distinct files; the Agent brief is in both document lists). 19 matches, 0 stale:
    - `CONTRACT_DECISIONS.md` L7 (new header; matches only on "FC-01 to FC-05 ... not approved"); L113 (D3 text referring to FC-04); L327, L359, L528, L531 (wording inside the approved D9 and D10 decision texts: "Proposed Python environment variables", "Proposed new codes", "Proposed Host migration", "the two proposed error codes"; Req 1.4 forbids changing decision text); L543 (FC section heading). Excluded: not a current status of D1 to D10, v1.1.0 or P2-02.
    - Agent brief L49 and Owner brief L87: R2 risk-title text; both rows now carry the 2026-12-23 approved-and-frozen status. Excluded.
    - `IMPLEMENTATION_PLAN.md` L78 and `PROGRESS_LOG.md` L65: W-05 (frontend reuse), not D1 to D10. `PROGRESS_LOG.md` L68: FC-01 to FC-05 row. Excluded.
    - `PROGRESS_LOG.md` L112, L167, L171, L296, L318, L348, L380: dated historical entries (Req 2.4). Excluded.
- Status changes: P2-02 Blocked -> In Progress (while verifying) -> **Completed**. P3-02 Not Started (P2-02 Completed); P3-03 waits for P3-02; P3-04 for P3-03; P3-05 for P3-02, P3-03, P3-04; P3-06 for P3-05; P3-07 for P3-05, P3-06; P3-09 for P3-03, P3-04; P3-10 for P3-06; P3-11 for P3-07, P3-09; P3-12 for P3-07, P3-10. P3-01, P3-08 and P2-08 stay Completed, evidence unchanged.
- Progress after entry: 76/306 (24.8%), from `dm_progress.py --check`: 88 tasks, 22 Completed, 0 In Progress, 0 Blocked, 66 Not Started. Phase 2: 27/27.

### 2026-12-23: Phase 3 close-out (W-08 report)

- Branch/ref: `feat/phase3-data`, local only, 5 commits on `d981059`. `main` is still `1922ef6`; no local `develop` branch exists; nothing was pushed, pulled or merged.
- Base check: the reported PR #13 merge `595d642` (parents `a3121f4` and `d981059`) has the same tree as `d981059` (`0ac01745`), so Phase 3 is built on exactly the merged Phase 2.
- **Push and fetch finding:** the reflog shows `update by push` at 10:40:34 (+05:00), which created `origin/feat/phase3-data` at `d981059` with upstream tracking, then `fetch: fast-forward` at 10:40:48, which moved `origin/develop` to `595d642`. `.git/FETCH_HEAD` was rewritten again at 11:33. The Coding Agent ran neither command; the pattern matches an IDE publish or sync action. Only `d981059`, already on GitHub as the Phase 2 head, was pushed. The five Phase 3 commits are local only (`feat/phase3-data` is 5 commits ahead of `origin/feat/phase3-data`). The IDE user setting `git.autofetch` is `true`, so the editor fetches on its own. This conflicts with W-08. The setting was left unchanged because it is user configuration; the Project Owner may turn it off.
- Phase 3 tasks: P3-01 and P3-08 Completed (6 of 42 points). P3-02 to P3-07 and P3-09 to P3-12 Blocked by P2-02 (36 points). None In Progress. P2-08 (Phase 2) was also completed in this phase, using the P3-01 databases.
- End-of-phase review:
  - Tests: `pytest` 170 passed, 2 skipped (opt-in database tests); with the local databases enabled, the database integration tests pass. `black`, `flake8` and strict `mypy` are clean. `scripts/dev-db/status.ps1 -Verify`: 15 passed, 0 failed.
  - Credentials: generated 48-character hex passwords; stored only in `.devtools\secrets\dev-db.env` (current Windows user only) and the git-ignored `host/.env` and `server/.env`. A scan of the full branch diff (`git log -p d981059..HEAD`) and of all 256 committable files found no password. The earlier fixed Host password is no longer used.
  - Permissions: application roles have no administrative attributes; PUBLIC cannot connect; each database admits only its own roles; the runtime PostgreSQL login is read-only by session default and gets no table privileges until P3-04; the MongoDB reader cannot write.
  - Validators and consistency: none exist yet. They belong to P3-06 and P3-07, which are blocked. The business stores are verified empty (no schemas, tables or collections).
- Next: Phase 3 cannot finish until the Project Owner records P2-02. After that, P3-02 to P3-07 and P3-09 to P3-12 continue on `feat/phase3-data`. Phase 4 does not start without authorization.
- Progress after entry: 73/306 (23.9%).

### 2026-12-23: P3-08 connection lifecycle, timeouts and dependency health (Completed)

- Branch/ref: `feat/phase3-data` (local, W-08).
- Design: `server/app/repositories/connections.py` owns one `psycopg_pool.ConnectionPool` (for `BUSINESS_DB_URL`) and one `pymongo.MongoClient` (for `MONGODB_URI`). They are opened in the FastAPI lifespan around the MCP session manager and closed at shutdown. Opening never waits for a database (`open(wait=False)`, `connect=False`). The synchronous drivers were chosen because async psycopg refuses Windows' `ProactorEventLoop`, which uvicorn uses locally; async callers use `run_blocking` (a worker thread with a timeout). Runtime PostgreSQL sessions set `statement_timeout` and `default_transaction_read_only = on`.
- Settings (bounded, defaults in brackets): `DB_CONNECT_TIMEOUT_MS` [5000], `DB_QUERY_TIMEOUT_MS` [5000], `DB_POOL_TIMEOUT_MS` [5000], `DB_POOL_MIN_SIZE` [1] <= `DB_POOL_MAX_SIZE` [5], `MONGODB_SERVER_SELECTION_TIMEOUT_MS` [5000]. MongoDB uses `socketTimeoutMS` for the query bound. `timeoutMS` was rejected: a measured run showed that PyMongo then uses it for server selection too (5.11 s instead of the configured 0.3 s). `postgresql+psycopg://` URLs are normalised for libpq. URL passwords (raw and decoded) were added to the log-redaction secrets. The `psycopg` and `pymongo` loggers now go through the redacting handler at WARNING or above.
- Health: new `GET /health/ready` reports `postgres` and `mongodb` as `up`, `down` (`timeout` or `unavailable`) or `not_configured`, with latency. It answers 503 when a configured store is down, and in production also when one is not configured. `GET /health` stays liveness only.
- Tests: `tests/test_connections.py` covers settings defaults, bounds and min/max, driver options from settings, the libpq minimum, scheme normalisation and redaction secrets. It also checks that the pool and client open once and close on shutdown (a second open or close is a no-op, open after close raises, the pool is closed, the Mongo client refuses use), that start-up stays under 3 s with unreachable stores, and that an outage gives 503 with both components down in under 5 s, with no password, user, URL or host in the body or logs. Opt-in integration tests (`DATAMIND_TEST_BUSINESS_DB_URL`, `DATAMIND_TEST_MONGODB_URI`) check readiness 200 on the live databases, `statement_timeout` `300ms`, `QueryCanceled` on `pg_sleep(2)`, and `ReadOnlySqlTransaction` on `CREATE TABLE`.
- Evidence:
  - Gate: `black --check .` 36 unchanged; `flake8` exit 0; `mypy` strict: no issues in 36 source files; `pytest` 170 passed, 2 skipped (the opt-in tests). With the two variables set to the runtime URLs: 169 passed before the scheme tests were added, all including both integration tests.
  - Live outage with `python main.py` on the local `.env`: (1) databases running -> **200** `ready`, postgres up 3 ms, mongodb up 84 ms; (2) `stop.ps1` -> **503** `not_ready`, postgres down 5009 ms `timeout`, mongodb down 5274 ms `timeout`, and `/health` still `{"status":"ok"}`; (3) `start.ps1` -> **200** `ready` again without restarting the service. No password appears in the server logs. Pool warnings name only `127.0.0.1` and port 5432.
  - Host `verify-mcp-contract.ts` against the changed app: 4 PASS (`auth.no_token`, `auth.wrong_secret`, `auth.expired`, `connect`), the same as Phase 2. The 5 tool checks fail as expected until Phase 4.
- Files changed: `server/app/repositories/connections.py` (new), `server/app/main.py`, `server/app/api/health.py`, `server/app/config/settings.py`, `server/app/config/log_config.py`, `server/tests/test_connections.py` (new), `server/tests/conftest.py` (blank database URLs so a developer's `server/.env` does not reach the tests), `server/.env.example`, `server/README.md`, `docs/data/local-setup.md`.
- Progress after entry: 73/306 (23.9%).

### 2026-12-23: P2-08 live Host readiness verified with PostgreSQL (Blocked -> Completed)

- Branch/ref: `feat/phase3-data` (local, W-08). No Host code was changed.
- Set-up: local PostgreSQL from P3-01. `npx prisma migrate deploy` in `host/` applied the two existing Host migrations to `datamind_host`; a second run printed `2 migrations found ... No pending migrations to apply.` The Host ran from `src/server.ts` through `tsx` in live mode (`DEMO_FALLBACK_MODE=false`, MCP URL `http://127.0.0.1:8000/mcp`). The Python service ran under uvicorn (`main:app`) on 127.0.0.1:8000. Redis was not running; it is non-critical.
- Evidence (`GET http://127.0.0.1:4000/api/v1/health/ready`):
  1. Host + Python + PostgreSQL: **HTTP 200**, `"status":"ready"`, `postgres` up (critical), `mcp_server` up (critical), `redis` down (non-critical), `"mcpMode":"live"`.
  2. Python process stopped: **HTTP 503** `SERVICE_UNAVAILABLE`, `"status":"not_ready"`, `postgres` up, `mcp_server` down with `"MCP server is unreachable or rejected the Host"`.
  3. Python restarted: **HTTP 200** again within 4 seconds, `mcp_server` up, without restarting the Host.
  - Python logs show authenticated `POST /mcp` 200 and 202 responses for the Host's initialize and ping. None of the generated database passwords appears in the Host or Python logs.
- Acceptance met: the Host reports `mcp_server` up in live mode with no Host change, readiness is 503 when Python stops, and it recovers when Python returns.
- Files changed: `TASK_BREAKDOWN.md`, `PROGRESS_LOG.md` (P2-08 blocker row removed).
- Progress after entry: 70/306 (22.9%).

### 2026-12-23: P3-01 local PostgreSQL 16 and MongoDB environment (Completed)

- Branch/ref: `feat/phase3-data` (local, W-08).
- Approach: native Windows processes from the portable archives already in `E:\MCP-FYP\.devtools` (not downloaded again). No Docker, WSL or Windows service. Scripts in `scripts/dev-db/` (`init.ps1`, `start.ps1`, `stop.ps1`, `status.ps1`, shared `common.ps1`, and `provision.py`); guide in `docs/data/local-setup.md`.
- Integrity: `postgres --version` -> `postgres (PostgreSQL) 16.16`; `mongod --version` -> `db version v8.0.40`. `postgres.exe`, `pg_ctl.exe` and `initdb.exe` have a Valid Authenticode signature (EnterpriseDB Corporation, DigiCert issuer). EDB publishes no archive checksum; the archive SHA-256 `5c0d06f3...c57a9f` is recorded. The MongoDB archive SHA-256 `24f564e8...9b2720` matches the published `.sha256` file; `mongod.exe` itself is unsigned.
- Set-up: `initdb` with SCRAM-SHA-256 and UTF-8; `listen_addresses = 'localhost'` (listeners `127.0.0.1:5432` and `::1:5432`); MongoDB `bindIp 127.0.0.1`, `authorization: enabled` (listener `127.0.0.1:27017`). Data, logs and passwords are in `.devtools\data`, `.devtools\logs` and `.devtools\secrets` outside the repository; the secrets folder is restricted to the current Windows user.
- Created (D9 layout, logins and empty databases only): PostgreSQL roles `datamind_host`, `datamind_owner`, `datamind_loader`, `datamind_scoring`, `datamind_analytics_ro` (no superuser, createdb, createrole, replication or bypassrls); databases `datamind_host` (owner `datamind_host`) and `datamind_business` (owner `datamind_owner`); PUBLIC cannot connect to either or to `postgres`. MongoDB users `datamind_admin` (root, scripts only), `activity_loader` (`readWrite`) and `activity_reader` (`read`) on `datamind_activity`. No schema, table, collection, validator, index or data was created (those wait for P2-02 through P3-02 to P3-06). Host `DATABASE_URL` now uses a generated password instead of the earlier fixed one.
- Drivers (D10), pinned in `server/requirements.txt` and resolved with `pip --uploaded-prior-to 2026-12-09T00:00:00Z`: `psycopg[binary]==3.3.10` and `psycopg-pool==3.3.4` (uploaded 2026-12-08, 14 days), `pymongo==4.20.2` (2026-11-25, 27 days); dependencies `dnspython 2.9.2` (48 days) and `tzdata 2026.6` (55 days). PyPI lists no vulnerabilities for any of them.
- Evidence:
  - `init.ps1` (first run): cluster created, both servers started, roles, users and env files written, `verify: 15 passed, 0 failed`.
  - `stop.ps1`: exit 0; MongoDB log `"Shutting down","attr":{"exitCode":0}`; PostgreSQL log `checkpoint starting: shutdown immediate` then `database system is shut down`; afterwards no listeners on 5432 or 27017 and no `postgres` or `mongod` process.
  - `start.ps1`: exit 0, both started. `init.ps1` again: `secrets: 0 generated, 9 kept`, existing cluster and config kept, `verify: 15 passed, 0 failed` (idempotent).
  - `status.ps1 -Verify`: `127.0.0.1:5432 - accepting connections`; `postgresql: ok (PostgreSQL 16.16)`; `mongodb: ok (MongoDB 8.0.40; 0 collections)`; 15 PASS (loopback only, SCRAM only, no admin attributes, PUBLIC cannot connect, per-database role isolation, `datamind_analytics_ro` refused by `datamind_host`, empty business database, MongoDB auth enforced, anonymous refused, `activity_reader` cannot write, no collections).
  - Secret scan: none of the generated passwords appears in the 253 committable files or in `initdb.log`, `postgresql.log` or `mongod.log`. `host/.env` and `server/.env` are git-ignored (`.gitignore:8`).
  - Server gate after installing the drivers: `black --check .` 34 unchanged; `flake8` exit 0; `mypy` strict no issues in 34 files; `pytest` 153 passed. `provision.py`: black, flake8 and `mypy --strict` clean.
- Files changed: `scripts/dev-db/*`, `docs/data/local-setup.md`, `server/requirements.txt`, `server/.env.example`, `IMPLEMENTATION_PLAN.md` (R18 resolved), `TASK_BREAKDOWN.md`, `PROGRESS_LOG.md`.
- Boundary note: creating the logins in P3-01 follows the instruction to provision separate credentials per the architecture. Table privileges (P3-04) and the MongoDB validator and indexes (P3-06) are untouched.
- Progress after entry: 67/306 (21.9%).

### 2026-12-23: Phase 3 started; GitHub postponed (W-08); Phase 3 tasks blocked by P2-02

- Branch/ref: new local branch `feat/phase3-data`, created from `d981059` (the Phase 2 head on `feat/python-mcp-server`). The Project Owner reports PR #13 merged as `595d642`; that commit is not in the local repository and was not fetched (W-08). `main` and `develop` are unchanged.
- Workflow: W-08 recorded. No GitHub operation until Phase 6 is complete; local branch lineage and local commits per task; W-07 phase gates stay.
- Tasks and new status: P3-02, P3-03, P3-04, P3-05, P3-06, P3-07, P3-09, P3-10, P3-11 and P3-12 -> **Blocked**. Each depends on P3-02 directly or through another task, and P3-02 depends on P2-02 (D5 to D9 are still Proposed). Only P3-01 and P3-08 can proceed in this phase. No D5 to D9 approval is claimed.
- Files changed: `TASK_BREAKDOWN.md`, `IMPLEMENTATION_PLAN.md`, `PROGRESS_LOG.md`.
- Progress after entry: 64/306 (20.9%), unchanged.

### 2026-12-23: Phase 2 final close-out: statuses corrected, dependency review

- Branch/ref: `feat/python-mcp-server`, on top of `15be4e2` (`origin/develop` `a3121f4` and `origin/main` `1922ef6` unchanged). No force push.
- **Phase 2 boundary: every Phase 2 task is either Completed or Blocked.** Completed: P2-01, P2-03, P2-04, P2-05, P2-06, P2-07, P2-09 (21 of 27 points). Blocked: P2-02 and P2-08 (6 points, not counted). Nothing is In Progress.
- Status corrections: P2-02 Not Started -> **Blocked** (owner: Project Owner; approval table in `CONTRACT_DECISIONS.md` D2 is blank). P2-08 In Progress -> **Blocked** (depends on P3-01; evidence in section 1, "Current blockers").
- Progress: 64/306 (20.9%). Counts: 18 Completed, 0 In Progress, 2 Blocked, 68 Not Started. Phase 2: 21/27.
- Dependency review (PyPI JSON API and the official changelog at gofastmcp.com/docs/changelog, read 2026-12-23 about 05:20 UTC; 14-day age policy):
  - Kept `fastmcp==4.2.7` (uploaded 2026-12-04, 18 days old) and `mcp==2.3.0` (2026-10-02). PyPI lists no known vulnerabilities for either.
  - `fastmcp` 4.2.8 was uploaded 2026-12-09 17:40 UTC: 13 days 11 hours old, so it does **not** pass the policy yet (it passes after 2026-12-23 17:40 UTC). 4.2.9 (11 days), 4.2.10 (7 days) and 4.2.11 (1 day) do not pass either.
  - Security fixes in 4.2.8 to 4.2.11 were checked against what this server uses: `FastMCP(...)` with `mask_error_details` and `strict_input_validation`, one `Middleware.on_call_tool`, `ToolError`, `get_http_request`, and `http_app(transport="http", stateless_http=False)` behind our own token guard. The fixes concern OAuth servers and routes (FastMCP auth is not used), token refresh in the FastMCP client (not used at runtime), subjectless-token sessions (FastMCP auth only), background tasks and mounted servers (not used), resource-template matching (no templates), `ResponseCachingMiddleware` (not used), proxies and URI screening (not used), OpenAPI tools (not used), generative UI (not used), and the loopback Host/Origin guard for `run()` (we serve through `http_app()`, which the release notes say is unchanged). **None affects a feature this server uses**, so no out-of-policy upgrade is justified. To revisit at the start of Phase 4, when tools and resources are added.
  - `mcp` 2.4.0 was uploaded 2026-12-18 (4 days old): not adopted.
  - Every installed distribution was also checked. Two old dev tools have advisories: `black 25.1.0` (cache-file path and GitHub Action issues; fixed in 26.3.1 and 26.10.1) and `pytest 8.3.5` (UNIX `/tmp/pytest-of-{user}` issue; fixed in 9.0.3). Neither ships at runtime, and CI does not use Black's GitHub Action. Their pins were left as they are in this phase to avoid scope creep; recorded as a risk for the Project Owner. Several transitive packages are under 14 days old because only direct dependencies are pinned; a lock file is the follow-up.
- Verification (Python 3.12.10; the venv was re-synced with `pip install -r requirements-dev.txt` and every runtime pin matches the installed version): `black --check .` 34 files unchanged; `flake8 .` exit 0; `mypy` strict: no issues in 34 source files; `pytest -q`: 153 passed. Python 3.11 is not installed locally; CI on the Phase 2 pull request runs 3.11.
- Files changed: `TASK_BREAKDOWN.md`, `IMPLEMENTATION_PLAN.md`, `PROGRESS_LOG.md`, and a review comment in `server/requirements.txt` (no pin changed).
- Phase 3 has not started.

### 2026-12-22: Phase 2 close-out; workflow W-07 replaces W-06; P2-08 reopened

- Branch/ref: `feat/python-mcp-server` at `2f5036a` before this commit (`origin/develop` = `a3121f4`, `origin/main` = `1922ef6`, both unchanged). No force push.
- Workflow: by the Project Owner's direction each phase is a separate cycle (W-07). W-06 (one cycle for Phases 2 to 6) is superseded. Phase 2 ends with one consolidated pull request into `develop`; the Project Owner reviews and merges it. Phase 3 does not start until the Project Owner authorizes it.
- Tasks and new status:
  - **P2-08 reopened: Completed -> In Progress (-3 points).** The live Host reported `mcp_server` up and then down after the Python server stopped, but overall `/health/ready` was HTTP 503 in both runs because PostgreSQL is not installed here. The acceptance check "stopping Python turns readiness to 503" is therefore not demonstrated. It is finished after P3-01 provides PostgreSQL.
  - P2-02 remains Not Started: it needs the Project Owner's recorded approval of D1 to D10 and the freeze date. No contract conformance is claimed.
  - P2-05, P2-06, P2-07 and P2-09 stay Completed under W-07 (local checks passed and committed; CI on the Phase 2 pull request re-confirms them).
- Evidence (re-run in this session, Python 3.12.10 venv in `server/`): `black --check .` 34 files unchanged; `flake8 .` exit 0; `mypy` strict: no issues in 34 source files; `pytest -q`: 153 passed. Python 3.11 is not installed locally.
- Scope note: before W-07 was given, the Coding Agent downloaded PostgreSQL 16.16 (EDB binaries) and MongoDB 8.0.40 (SHA-256 matched the published file) into `E:\MCP-FYP\.devtools`, outside the repository, as preparation for P3-01. Nothing was configured, started or committed. Kept for Phase 3 at the Project Owner's request.
- Files changed: `TASK_BREAKDOWN.md`, `IMPLEMENTATION_PLAN.md`, `PROGRESS_LOG.md`.
- Open blockers: P2-02 (Project Owner approval); P2-08 (needs PostgreSQL from P3-01).
- Progress after entry: see section 1.

### 2026-12-22: P2-06 to P2-09 service auth, identity tests, Host readiness, design reference (Completed)

- Branch/ref: `feat/python-mcp-server`, local commits `8aa306d` (P2-06), `bf83784` (P2-09) and the commit carrying this entry (P2-07, P2-08 evidence). W-06 applies.
- Tasks and new status: P2-06, P2-07, P2-08 and P2-09 -> **Completed** (+5, +3, +3, +1 points). P2-02 stays Not Started: it needs the Project Owner's recorded approval.
- P2-06 implementation: `app/security/service_token.py` mirrors the Host's `InternalTokenService` verifier (HS256 only, signature checked first, `iss`/`aud`, role enum, positive lifetime of at most 60 s, 5 s skew, string `jti`) and refuses a repeated `jti` within its lifetime (bounded in-memory guard). `app/security/guard.py` authenticates every HTTP request to `/mcp` (POST, GET, DELETE) and answers 401 with `WWW-Authenticate: Bearer` before MCP handling; `/health` stays public. The verified identity is stored in that request's scope and read in handlers through `app/mcp/identity.py`. `app/mcp/rbac_middleware.py` re-checks the role on every `tools/call`, mirroring `host/src/domain/policies/rbac.policy.ts`; refusals are `{code, message}` tool errors (`FORBIDDEN_ROLE`, `UNKNOWN_TOOL`).
- Evidence (Python 3.12.10 venv):
  - `black --check .` 34 files unchanged; `flake8 .` exit 0; `mypy` strict: no issues in 34 source files; `pytest -q`: **153 passed**.
  - Unit tests (`test_service_token.py`): every role, the Host connection identity, malformed tokens, wrong secret, tampered payload, `alg` none/HS512/RS256, wrong issuer/audience, invalid role, missing `sub`/`jti`/`exp`, non-numeric and boolean times, list audience, lifetime 0/61/negative, the skew edges (iat +5 accepted, +6 refused; 64 s after issue accepted, 65 s refused), replay, a bounded replay cache, and the RBAC matrix.
  - Live tests (`test_mcp_auth.py`, real uvicorn): 12 bad-token variants get 401 with no session id and no secret in the body; GET and DELETE also need a token; a replayed token is refused; rejections are logged with the reason and correlation id but never the token. On one shared session opened as `datamind-host`, calls with alice/ADMIN, bob/VIEWER and alice/ADMIN each see their own identity inside the tool. VIEWER gets `FORBIDDEN_ROLE` on `search_activity_logs` and DATA_ANALYST succeeds; a non-contract tool and an unknown tool get `UNKNOWN_TOOL`; a caller that gives up mid-call leaves the session usable (`ping` still answers); shutdown closes the port without hanging.
  - Found while testing: an early version of the identity test reused a client whose default auth hook overwrote the per-call token, so it appeared that identity stuck to the session. The SDK does attach each HTTP request to its message (`ServerMessageMetadata(request_context=request)` -> `ctx.request`). The test now sends each call's own token and passes.
- Host verification (unmodified Host, `npm ci` from its lockfile; local git-ignored `host/.env` and `server/.env` share a generated `INTERNAL_SERVICE_SECRET`):
  - `npm run contract:verify -- --url http://127.0.0.1:8000/mcp`: **PASS** `auth.no_token`, `auth.wrong_secret`, `auth.expired` (all "refused with 401") and `connect`. The 5 remaining FAILs are the four `*.advertised` checks and `host_client`, because no tool exists until Phase 4.
  - P2-08: Host started with `npx tsx src/server.ts`, `DEMO_FALLBACK_MODE=false`, `LLM_PROVIDER=local-rule`. The Python log shows the Host's real client: `POST /mcp` 200 (initialize), 202 (initialized), `GET /mcp` 200 (event stream), `POST /mcp` 200 (ping). `GET /api/v1/health/ready` reported `"mcp_server":{"status":"up","critical":true,"latencyMs":70}` and `"mcpMode":"live"`. After stopping Python it reported `"mcp_server":{"status":"down", ... "error":"MCP server is unreachable or rejected the Host"}`. No Host source change.
  - Limitation: overall readiness was HTTP 503 in both runs because PostgreSQL is not installed on this workstation (`postgres` is a critical Host component; Redis is non-critical). Overall readiness 200 is re-checked after P3-01 provides PostgreSQL.
- P2-09: `git checkout origin/main -- design-preference` staged 26 files; every staged blob equals `origin/main`'s; `origin/main` is still `1922ef6`.
- Files changed: `server/app/security/{service_token,rbac,guard}.py`, `server/app/mcp/{errors,identity,rbac_middleware}.py`, `server/app/mcp/server.py`, `server/app/main.py`, `server/tests/{tokens,test_service_token,test_mcp_auth}.py`, `server/tests/test_mcp_transport.py`, `design-preference/**` (copy), `TASK_BREAKDOWN.md`, `IMPLEMENTATION_PLAN.md`, `PROGRESS_LOG.md`, `server/README.md`.
- Issues and blockers:
  - **Environment:** PostgreSQL, MongoDB and Docker are not available on this workstation, and they are required from Phase 3. P3-01 must provide them (Compose, or official portable binaries outside the repository).
  - P2-02 (Project Owner approval of contract v1.1.0 and D1 to D10) is still open, so no conformance claim is made.
- Progress after entry: see section 1.

### 2026-12-22: P2-05 Streamable HTTP transport at `/mcp` (Completed)

- Branch/ref: `feat/python-mcp-server`, local commit on top of `15c73b9` (`origin/develop` = `a3121f4`). Workflow W-06 applies: no PR for this task.
- Tasks and new status: P2-05 Not Started -> **Completed** (+5 points). Workflow rule W-06 recorded.
- Dependency check (official documentation, gofastmcp.com "HTTP Deployment" and "FastAPI" guides, read 2026-12-22):
  - The pinned `fastmcp==2.3.4` (May 2025) left `mcp` unpinned, so the environment had resolved `mcp 1.30.0`. The current documentation describes FastMCP 4.x (`http_app(path=..., transport="http", stateless_http=...)`, lifespan passed to FastAPI, stateful sessions by default).
  - New pins, resolved with `pip --uploaded-prior-to 2026-12-08T00:00:00Z` (every package at least 14 days old): `fastmcp==4.2.7`, `mcp==2.3.0`, `fastapi==0.165.2`, `starlette==1.10.0`, `uvicorn[standard]==0.56.0`, `pydantic==2.14.4`, `pydantic-settings==2.16.4`, `python-dotenv==1.2.4`. FastMCP 4.2.x requires Python >= 3.11. `pip check`: no broken requirements. Dev tool pins unchanged.
- Implementation: `server/app/mcp/server.py` builds the FastMCP server (no tools, no resources; `mask_error_details=True`, `strict_input_validation=True`) and its stateful Streamable HTTP app at exactly `/mcp`. `create_app()` passes the MCP lifespan to FastAPI and mounts the app after `/health`. CORS, when configured, allows the MCP session headers.
- Evidence (Python 3.12.10 venv, `server/`):
  - `black --check .`: 25 files unchanged, exit 0. `flake8 .`: exit 0. `mypy` (strict, target 3.11): no issues in 25 source files.
  - `pytest -q`: 87 passed (79 earlier + 8 new transport tests).
  - The transport tests run the real app under uvicorn on a TCP port: `initialize` negotiates `2025-06-18` and returns `mcp-session-id`; `notifications/initialized` -> 202; session-bearing `ping` -> `{}`; `tools/list` and `resources/list` are empty; GET opens a `text/event-stream`; DELETE ends the session and the next request gets 404; an unknown session -> 404; a request without a session -> 400; `/health` -> 200 in the same process; `/sse` -> 404; FastMCP's own client connects and lists.
  - Host interoperability: with the unmodified Host (`npm ci` from the lockfile, no Host source change), `npm run contract:verify -- --url http://127.0.0.1:8000/mcp` against `uvicorn main:app` reported `PASS connect` ("initialize over Streamable HTTP accepted the Host token"). The other 8 checks FAIL as expected at this stage: 3 `auth.*` checks (P2-06) and 4 `*.advertised` plus `host_client` (tools arrive in Phase 4). The server log did not contain the service secret.
- Files changed: `server/requirements.txt`, `server/app/mcp/server.py` (new), `server/app/main.py`, `server/tests/live_server.py` (new), `server/tests/test_mcp_transport.py` (new), `server/tests/test_health.py`, `server/README.md`, `TASK_BREAKDOWN.md`, `IMPLEMENTATION_PLAN.md`, `PROGRESS_LOG.md`.
- Decisions: W-06 (Phase 2 to 6 integration cycle). Dependency upgrade to the documented FastMCP 4.x line.
- Issues and known limitations:
  - The 3.11 runtime is unverified locally; CI checks it at the Phase 6 milestone.
  - FastMCP's own client negotiates a newer protocol in which `ping` is not available, so `ping` is tested only with the Host's protocol version (`2025-06-18`), which is what the Host uses.
  - `host_origin_protection` is left at the `http_app()` default (off); the service token (P2-06) is the access control. To be revisited for deployment (P8-02).
- Progress after entry: see section 1.

### 2026-12-22: P2-04 completed after Python 3.11 CI passed

- Branch/ref: `feat/python-mcp-server`, fast-forwarded from `85351cf` to `origin/develop` `a3121f460dd079a995fcdc62481e5c0dedadabe7` (the merge of PR #12). No force push and no reset.
- Tasks and new status: P2-04 In Progress -> **Completed** (+3 points). Progress moved from 47/306 (15.4%) to **50/306 (16.3%)**. Status counts: 14 Completed, 0 In Progress, 0 Blocked, 74 Not Started. Total weight unchanged.
- Evidence (read from the GitHub API; not produced locally in this session):
  - PR #12 `feat(server): add package layout and validated settings (P2-04)`: closed, merged at 2026-12-22T19:47:26Z, merge commit `a3121f460dd079a995fcdc62481e5c0dedadabe7`, one commit (`85351cf6230ac72ec403555c9fe1863ee9412173`), 32 files, base `develop`.
  - Workflow run 51152618321 on head `85351cf`, four jobs, all `success`: Python Server CI, Node Host CI, Node Host DB tests (PostgreSQL), React Client CI.
  - Python Server CI steps, all `success`: Set up Python 3.11, Install dependencies, Flake8, Black check, Mypy, Pytest.
  - Locally: `git merge-base --is-ancestor 85351cf origin/develop` exited 0, and `origin/develop` resolves to `a3121f4`.
  - No tests or builds were run in this session; the local Python 3.12.10 results in the previous entry are unchanged.
- Files changed: `TASK_BREAKDOWN.md`, `IMPLEMENTATION_PLAN.md`, `PROGRESS_LOG.md`, and two state facts in `ARCHITECTURE.md` (Python service row; branch-diagram label). `CONTRACT_DECISIONS.md` needed no change: no decision changed, and its baseline line records the commit the decisions were written against. No source, dependency, contract JSON, `prd.md`, `design-preference/` or `main` change.
- Decisions: none. Contract v1.1.0 is unchanged and still awaits the Project Owner's recorded approval (P2-02).
- Issues and blockers:
  - P2-02 is still open and must be recorded before any conformance claim.
  - P2-05 must check `fastmcp` (pinned `2.3.4`) against the official documentation before building the transport.
- Next steps: open the PR for this documentation update; start P2-05 (FastAPI + FastMCP Streamable HTTP at `/mcp`) as the next task.
- Progress after entry: complete project 16.3% (50/306 points).

### 2026-12-22: P2-04 Python package layout and validated settings (implemented, CI on 3.11 pending)

- Branch/ref: `feat/python-mcp-server`, fast-forwarded to `origin/develop` `282e68e` (PR #11) before starting. No force push.
- Tasks and new status: P2-04 In Progress (0 points). It is not marked Completed because the acceptance check "the Python version matches CI (3.11)" has not been run on Python 3.11: this workstation has Python 3.12.10, 3.14 and 3.15 only. The first GitHub Actions run of `python-server-ci` (Python 3.11) on the PR decides it. Progress stays 47/306 (15.4%).
- Evidence (all run in `server/` with a Python 3.12.10 virtual environment, `pip install -r requirements-dev.txt`):
  - `black --check .`: 22 files unchanged, exit 0.
  - `flake8 .`: no findings, exit 0.
  - `mypy` (strict, `python_version = 3.11`, pydantic plugin): "no issues found in 22 source files", exit 0.
  - `pytest -q`: 79 passed, 1 deprecation warning from starlette's test client, exit 0.
  - Grammar check: every `.py` file parses with `ast.parse(..., feature_version=(3, 11))`. This checks syntax only, not the 3.11 runtime.
  - Start-up checks: with no secret, with the `.env.example` placeholder, and with a 19-character secret, `import main` exits 1 with a one-line message that names `INTERNAL_SERVICE_SECRET` and the rule, and never echoes the value.
  - Real `uvicorn main:app` run: `GET /health` returned 200 `{"status":"ok"}` with no header and with a bad `Authorization` header; `GET /mcp` returned 404. The captured server log did not contain the secret, the database passwords or the database user names; the startup line shows `postgresql://localhost:5432/datamind_business`.
  - Installed pins: fastapi 0.115.12, fastmcp 2.3.4 (not imported yet), pydantic 2.11.4, pydantic-settings 2.9.1, mypy 1.15.0, black 25.1.0, flake8 7.2.0, pytest 8.3.5.
- Files changed: new `server/app/**` (10 packages, settings, logging, redaction, health route, factory), `server/tests/{conftest,test_settings,test_redaction}.py`, `server/mypy.ini`, `server/README.md`; modified `server/main.py`, `server/.env.example`, `server/requirements.txt` (adds `pydantic-settings==2.9.1`), `server/requirements-dev.txt` (adds `mypy==1.15.0`), `server/tests/test_health.py`, `.github/workflows/ci.yml` (adds a mypy step), `docs/foundation.md`, `TASK_BREAKDOWN.md`, `IMPLEMENTATION_PLAN.md`, `PROGRESS_LOG.md`. No Host, contract, `prd.md` or `design-preference/` change. No MCP tool, resource or transport was added, and `predict_churn` is not advertised.
- Decisions: variable names follow CONTRACT_DECISIONS D9 (`BUSINESS_DB_URL`, `MONGODB_URI`, `MONGODB_DB`); both database URLs are optional until Phase 3 (P3-08) makes them required for database features; CORS is off by default because only the Host calls this service.
- Issues and blockers:
  - Python 3.11 is not installed locally, so the 3.11 runtime is unverified until CI runs.
  - Dependencies are pinned to the 2025 versions already in the repository (for example `fastmcp==2.3.4`). Newer releases exist; P2-05 verifies `fastmcp` against the official documentation before the transport is built.
  - The new CI mypy step has not run on GitHub yet.
- Next steps: open the PR and read the Python 3.11 CI result; if it passes, mark P2-04 Completed (+3 points) in a follow-up commit; then start P2-05 only after that.
- Progress after entry: complete project 15.4% (47/306 points).

### 2026-12-22: Documentation cleanup of outdated multi-person wording

- Branch/ref: `feat/python-mcp-server`, fast-forwarded to `origin/develop` `a4365c6` (PR #10 had already merged the earlier workflow commit `a6db7b6`). No force push.
- Tasks and new status: no task changed status. Progress stays 47/306 (15.4%).
- Evidence:
  - The requested removal of "lines 101 to 122" of `PROGRESS_LOG.md` did **not** match a stale block. At the time of the check, lines 101 to 122 held valid evidence, issues and next-step lines of the 2026-12-22 workflow entry and the start of the entry below it. Nothing was deleted from this file. The stale leftover block described in the cleanup was in `CONTRACT_DECISIONS.md` (old D2 table remnants) and was already removed in commit `a6db7b6`; a search for the old text finds no match.
  - Case-insensitive searches over all tracked Markdown, JSON, TypeScript, Python and YAML files for phrases that name a second developer, a two-sided approval, or the old per-person ownership labels. The remaining matches are listed in the cleanup report: one shared-secret description that was reworded, and two code comments that were left unchanged.
  - No tests or builds were run.
- Files changed: `README.md`, `CONTRACT_DECISIONS.md`, `TASK_BREAKDOWN.md`, `PROGRESS_LOG.md`, `docs/contracts/README.md`, `docs/DataMind_Agent_Handoff_Brief.md`, `docs/DataMind_Owner_Handoff_Brief.md`, `docs/design/R9_question_privacy.md`. No application source, dependency, `prd.md`, `design-preference/` or contract JSON change.
- Decisions: contract v1.1.0 remains proposed until the Project Owner records approval. Later changes need the Project Owner's approval and a version bump. Kiro never approves its own work. No names, dates or signatures were invented.
- Issues and blockers: two code comments still say "Python teammate" (`host/src/domain/interfaces/IMcpClient.ts` and `host/src/infrastructure/mcp/fixtures/demoDataset.ts`). Application source was out of scope for this documentation cleanup and was not changed.
- Next steps: the Project Owner reviews D1 to D10 and records approval (P2-02); then start P2-04.
- Progress after entry: complete project 15.4% (47/306 points).

### 2026-12-22: Single-developer workflow, `develop`-only branching and Python branch created

- Branch/ref: `feat/python-mcp-server`, created from `origin/develop` at `f9117363113962157d24f304da2f9e5b9593a617` and pushed. This entry is committed on that branch.
- Tasks and new status:
  - P2-01 Completed: PR #9 is merged (GitHub API: merged at 2026-12-22T18:36:26Z, merge commit `f911736`).
  - P2-03 Completed: branch created and pushed; remote head and upstream tracking verified.
  - P2-02 reworded for a single approver; still Not Started.
  - Added P2-09 (`design-preference/` into `develop`) and P8-10 (final production release PR). Totals moved from 86 tasks and 304 points to 88 tasks and 306 points.
  - Progress moved from 43/304 (14.1%) to 47/306 (15.4%).
- Evidence:
  - `git fetch origin --prune`; `git rev-parse origin/develop` printed `f9117363113962157d24f304da2f9e5b9593a617`.
  - `git merge-base --is-ancestor origin/docs/contract-decisions-and-roadmap origin/develop` exited 0.
  - `git status --short` was empty before the branch was created.
  - `git ls-remote --heads origin feat/python-mcp-server` printed `f9117363113962157d24f304da2f9e5b9593a617`; `git rev-parse --abbrev-ref @{upstream}` printed `origin/feat/python-mcp-server`.
  - `feat/fe-foundation`: 13 ahead and 5 behind `develop`; `git merge-tree --write-tree` produced a tree with no conflicts. Its tests were not run.
  - No tests or builds were run for this documentation change.
- Files changed: `CONTRACT_DECISIONS.md`, `IMPLEMENTATION_PLAN.md`, `TASK_BREAKDOWN.md`, `ARCHITECTURE.md`, `PROGRESS_LOG.md`. No application source, dependency, `prd.md`, `design-preference/`, contract JSON or `main` change.
- Decisions: W-02 to W-04 approved; W-05 proposed; D2 reworded for a single Project Owner.
- Issues and blockers:
  - P2-02 needs the Project Owner's recorded approval before conformance is claimed.
  - Python 3.11 (the CI version) is not installed locally; 3.12, 3.14 and 3.15 are.
  - `docker`, `psql`, `mongod` and the GitHub CLI are not on PATH.
  - The documentation PR for this update is not yet opened or merged.
- Next steps:
  1. Push this commit and open a PR from `feat/python-mcp-server` into `develop`, or keep adding Phase 2 commits first (one active branch).
  2. The Project Owner reviews D1 to D10 and records approval (P2-02).
  3. Start P2-04: package layout and validated settings.
- Progress after entry: complete project 15.4% (47/306 points).

### 2026-12-22: Contract decisions and documentation PR prepared

- Branch/ref: the five planning documents are committed on `docs/contract-decisions-and-roadmap`, based on `origin/develop` `3fc73f3`, for a PR into `develop`. Nothing was committed to `main` or `develop`.
- Tasks and new status:
  - P2-01 is In Progress: the PR is prepared and completes only when merged.
  - P2-02 is Blocked: names, roles and approvals are not confirmed.
  - P2-03 is Blocked: it waits for the P2-01 merge.
  - Added P3-01 (local database environment, M) and P6-04 (Python internal REST endpoints, L).
  - Raised P3-07 from S to M.
  - Totals moved from 84 tasks and 294 points to 86 tasks and 304 points. Completed points fell from 46 to 43, because P2-01 no longer counts until it is merged.
- Evidence:
  - `git fetch origin --prune`; ancestry checks with `git merge-base --is-ancestor` and `git rev-list --count` (section 2).
  - Read from `origin/develop`: the contract JSON and README, `docs/api/README.md`, `docs/api/sse-protocol.md`, both handoff briefs, `analytics.schemas.ts`, `agentEvents.ts`, `IMcpClient.ts`, `internal-token.service.ts`, `demoDataset.ts`, `verifyContract.ts`, `.gitignore`, `.gitattributes`.
  - Read from `origin/feat/fe-foundation`: `docs/frontend/DECISIONS.md`, `docs/frontend/ARCHITECTURE.md`, `client/package.json`, `client/src/app/router.tsx`.
  - Read locally: `prd.md`, `design-preference/` (read only).
  - Workstation tools: Python 3.15, 3.14 and 3.12 present; 3.11 (the CI version) is absent. Node 26. `docker`, `psql`, `mongod` and `gh` are not on PATH.
  - No tests or builds were run.
- Files changed: `CONTRACT_DECISIONS.md` (new), `IMPLEMENTATION_PLAN.md`, `TASK_BREAKDOWN.md`, `ARCHITECTURE.md`, `PROGRESS_LOG.md`. No application source, dependency, `prd.md` or `design-preference/` file changed.
- Decisions: D1 to D10 proposed. Proposals FC-01 to FC-05 recorded and not approved. Contract v1.1.0 unchanged.
- Issues and blockers:
  - The PR must be opened and merged on GitHub; the GitHub CLI is not installed locally.
  - Contract sign-off is pending.
  - `design-preference/` and the old planning documents exist only on `main`, so a future sync between `main` and `develop` hits add/add conflicts on the four planning files (keep the `develop` versions).
  - `feat/fe-foundation` is unmerged; its tokens differ from Stitch, and it renames the client CI job.
  - Python 3.11 and the databases are not installed locally.
- Next steps:
  1. Open the PR from `docs/contract-decisions-and-roadmap` to `develop` (done: PR #9, merged).
  2. Record contract approval and the freeze date (superseded by the single-developer update below).
  3. After the merge, create `feat/python-mcp-server` from the updated `develop` (P2-03, done).
  4. Install Python 3.11, then start P2-04.
- Progress after entry: complete project 14.1% (43/304).

### 2026-12-22: Unified roadmap into one complete product cycle (old IDs)

- Branch/ref: working tree on `main`; no branch created, switched or merged.
- Tasks and new status: removed the separate delivery-stage labels and calculations; task IDs, weights and statuses unchanged at that time (84 tasks, 294 points).
- Evidence: searched the four planning documents for stage labels; recalculated the total from task weights.
- Files changed: the four planning documents only.
- Decisions: one continuous project (now A-12).
- Issues and blockers: contract and data-model agreements outstanding.
- Next steps: superseded by the entry above.
- Progress after entry, as reported then: 46/294 (15.6%). Superseded: P2-01 is no longer counted until merged.

### 2026-12-22: Reconciled plan with integrated backend completion (old IDs)

- Branch/ref: working tree on `main`; remote refs fetched; no branch created or switched.
- Tasks and new status: E-01 to E-11 recorded as complete from integrated repository evidence; P1-01 completed; P1-03 blocked on the contract agreement. Removed planned work that would have duplicated the real Host client.
- Evidence: `origin/feat/backend-completion` (`6af8194`) is an ancestor of `origin/develop` (`3fc73f3`). Completion brief: 28 suites, 554 passed, 1 skipped, 4 database tests (not rerun).
- Files changed: the four planning documents only.
- Decisions: lanes and branch workflow from the task brief.
- Issues and blockers: `develop` lacked the planning and design files; contract not frozen; Python server untested against the Host.
- Next steps: superseded.

### 2026-12-22: Initial planning documents created (old IDs)

- Branch/ref: plan based on the Host state then visible on `main`; later committed to `main` as `1922ef6`.
- Tasks and new status: initial roadmap; its live-client tasks and baseline were superseded by the reconciliation.
- Evidence: PRD, README, older handoff, foundation docs, initial contract, source listings and the design export were inspected. No tests were run.
- Files changed: created the four planning documents. PRD and design export not modified.
- Decisions: initial proposals, superseded by `CONTRACT_DECISIONS.md`.
- Issues and blockers: the live MCP client was wrongly treated as future work because `develop` had not been checked.
