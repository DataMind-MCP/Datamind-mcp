# Phase 6 final report: remaining Host APIs and the eight Stitch screens

Date: 2026-12-26. Branch `feat/phase6-ui`, local only (W-08). HEAD at the time of writing is `bd52a53`; this report and the final records are in the next commit. Spec: `.kiro/specs/phase6-ui/`. Readiness report: `docs/phase6/PHASE6_READINESS_REPORT.md`.

## 1. Outcome

- Phase 6: 16 of 18 tasks Completed, 62 of 68 points (91.2%).
- Complete project: 245 of 306 points (80.1%). The 6 points of P6-01 and P6-02 are not earned, so the total is 245, not 251.
- Status counts (88 tasks, as computed from `TASK_BREAKDOWN.md`): 67 Completed, 0 In Progress, 1 Blocked, 20 Not Started. P6-02 starts with "Not Verified" and is counted with Not Started.
- All eight screens run on the real Host for ADMIN, DATA_ANALYST and VIEWER, and in labelled demo mode.
- The MCP contract is unchanged. GitHub was not touched, `main` is unchanged and no Phase 7 work was started.

## 2. Task matrix

| Task | Title | Points | Earned | Status | Commit |
|---|---|---:|---:|---|---|
| P6-01 | Hosted LLM smoke run and prompt/tool-description tuning | 3 | 0 | Blocked Pending Provider Configuration (OD-P6-5; xAI selected, no key present) | records in `bd52a53` and the finalization commit |
| P6-02 | Real-Python and resource conformance in CI | 3 | 0 | Not Verified, Blocked Pending GitHub Authorization (W-08) | `bd52a53` (job prepared) |
| P6-03 | Deterministic REST contract (D10) | 3 | 3 | Completed | `ee578fa` (draft), `a5f3ce4` (approved 1.0.0) |
| P6-04 | Python internal REST `/internal/v1/*` | 5 | 5 | Completed | `a5f3ce4` |
| P6-05 | Host overview, customer, churn and system-status APIs | 5 | 5 | Completed | `90d402c` |
| P6-06 | Session detail and stored observable trace | 3 | 3 | Completed | `472a2f5` |
| P6-07 | Admin user management API; separate refresh rate-limit bucket | 3 | 3 | Completed | `fcf867a` (Settings UI in `cba5a24`) |
| P6-08 | Frontend foundation adopted and re-verified | 3 | 3 | Completed | `cc83e26` |
| P6-09 | Stitch tokens, fonts, shell and routes | 3 | 3 | Completed | `ed89915` |
| P6-10 | API client, single-flight refresh, guards, Login | 5 | 5 | Completed | `c063c65` |
| P6-11 | Data table and chart components | 5 | 5 | Completed | `4ad27b6` |
| P6-12 | POST SSE client and AI Analytics Workspace | 5 | 5 | Completed | `5a59456` |
| P6-13 | Query History and Execution Traces | 5 | 5 | Completed | `e7b580e` |
| P6-14 | Overview Dashboard | 3 | 3 | Completed | `5f1cfad` |
| P6-15 | Customer Analytics | 3 | 3 | Completed | `516d318` |
| P6-16 | Churn Prediction | 3 | 3 | Completed | `26a0704` |
| P6-17 | Settings and user administration | 3 | 3 | Completed | `cba5a24` |
| P6-18 | Responsive and accessibility pass; frontend tests | 5 | 5 | Completed | `266f063` |
| | **Total** | **68** | **62** | | |

Other Phase 6 commits: `30aec31` readiness report and `944b9a1` spec (Stage 1); `c5192f6` Stage 2 checkpoint; `ce74551` Stage 3 checkpoint; `e4debd0` Stage 4 checkpoint. Every SHA above was read from `git log` on `feat/phase6-ui`.

## 3. Final gate results

### 3.1 Client

- `npm ci`: 338 packages. `npm audit --omit=dev --audit-level=high`: 0 vulnerabilities.
- Format check, lint (0 warnings) and typecheck: exit 0. Build: exit 0.
- Vitest: 28 files, 437 passed.
- Playwright without a Host: 17 passed, 11 skipped (the live-only specs).

### 3.2 Browser, live and demo

| Run | Setup | Result |
|---|---|---|
| `e2e/screens.spec.ts` live | Host 4010, Python MCP 8010 with the model | 3 passed (one per role) |
| `e2e/auth.spec.ts` live | same | 3 passed |
| `e2e/login.spec.ts` live | same | 7 passed |
| `e2e/acceptance.spec.ts` live | same | 3 passed, 2 skipped (the opt-in fault cases) |
| `E2E_OUTAGE=1` (during P6-18) | Python stopped mid-run | 1 passed: 503 `MCP_UNAVAILABLE`, safe message, "Try again" |
| `E2E_TOOL_TIMEOUT=1` (during P6-18) | Host `MCP_TIMEOUT_MS=100`, warm Python server | 1 passed: real `get_customer_metrics` timeout on the card and in the stored trace |
| `e2e/screens.spec.ts` demo | Host 4011 with `DEMO_FALLBACK_MODE=true`, Python stopped | 3 passed, demo notice on every screen |

- Widths: 375, 768, 1024 and 1280 px on every screen, with no horizontal overflow. Below 1024 px the sidebar is a drawer.
- axe (WCAG 2.2 AA): 0 violations at all four widths on every screen, for the three roles, live and demo, and on Login. The Overview and Churn charts each have a "Show data table" alternative.
- Keyboard: skip link to the main region; sidebar reachable in order; focus moves to the main region after navigation; focus is trapped in the 768 px drawer and in the admin dialogs and returns to the trigger; text inputs show a visible focus ring.
- Screenshots: full-page 1280 px screenshots are written to `client/test-results/screens/` for comparison with each Stitch `screen.png`. The folder is git-ignored and not committed. Playwright clears it at every run; at the time of writing it holds the five demo-mode screenshots of the last run.

### 3.3 Three-role results (live)

- DATA_ANALYST and ADMIN: 10 stored trace frames with the tools `get_customer_metrics`, `search_activity_logs` and `predict_churn` in that order.
- VIEWER: 7 frames with `get_customer_metrics` only.
- Customer Analytics: 2,000 customers in total; the high-risk page has 25 rows, and its CSV equals the visible masked rows.
- Admin: own-account changes return 422 `SELF_*` for ADMIN and 403 for DATA_ANALYST and VIEWER. The ADMIN screens run changes the VIEWER seed account's role and active flag and restores both.
- Cancel and the two interrupted-stream cases end in a final state and can be retried; Query History shows the cancelled state.

### 3.4 Host

- Typecheck: exit 0. `npm test`: 32 suites, 672 passed, 1 skipped. `npm run test:db`: 9 passed.

### 3.5 Python

- black: 188 files unchanged. flake8: 0. mypy: 0 issues in 188 files.
- pytest: 1185 passed, 311 skipped, run twice after the test isolation fix (section 3.6).
- Integration tests on the `_test` stores: 297 passed, 1 skipped (the final-gate case is opt-in through `DATAMIND_FINAL_GATE`).
- `verify_dataset --profile dev`: 5 PASS. `check_consistency --profile dev`: 7 checks at 0.
- Model `churn-rf-ds-6f4f387c9517-v1` loaded; `/health/ready` 200 with postgres and mongodb up.
- `contract:verify`: 26 passed, 0 failed, CONFORMS.

### 3.6 Test isolation fix

`server/tests/test_prediction_service.py`: `test_build_tool_services_with_and_without_a_model` now takes the existing `clean_env` fixture. A `CHURN_MODEL_VERSION` exported in the shell for a server run made the test's "no model" case load the local model. The assertions are unchanged, and no application code changed.

## 4. P6-01 and P6-02

- **P6-01, Blocked Pending Provider Configuration (3 points, 0 earned).** The Project Owner selected xAI (base URL `https://api.x.ai/v1`, model to be confirmed, initially `grok-4.7`). At the finalization re-check `host/.env` had no `XAI_API_KEY` (names checked only, no value read). xAI is not yet a Host provider: the hosted providers share one OpenAI-compatible Chat Completions adapter with per-provider presets in `host/src/infrastructure/llm/`, and the provider name is also an enum in the REST and stream schemas, so adding `xai` touches those schemas. That work was not started without a key to verify it against. During the re-check `host/.env` was changed to `LLM_PROVIDER=groq`; two bounded live test questions returned 502 `LLM_UPSTREAM_ERROR` and no further Groq calls were made. The Hosts then ran with a process-level `LLM_PROVIDER=local-rule`, and `host/.env` was not edited. To unblock: put the rotated xAI key in the git-ignored `host/.env`, confirm the model id, authorise the bounded test calls, then add the xAI preset with tests for success, invalid credentials, rate limit, timeout, malformed response, streaming failure and tool-call continuation, and pass one real Host smoke question that calls an MCP tool. P7-04 and P7-05 depend on P6-01.
- **P6-02, Not Verified, Blocked Pending GitHub Authorization (3 points, 0 earned).** The job `python-conformance-ci` is in `.github/workflows/ci.yml`. The YAML parses locally with 5 jobs (the existing 4 unchanged). The equivalent steps ran locally on Python 3.12: dataset checksum `6f4f387c…bbae5` equal to the committed metadata, training metrics equal, `ci_compare_model` 10 fields with 0 failures (the artifact SHA-256 also matched on 3.12), `contract:verify` 26 passed, integration tests 297 passed. Not verified until a GitHub run: the YAML on GitHub, service start-up, `provision.py` on Linux, the Python 3.11 reproduction (the artifact SHA-256 may differ and is informational), `localhost` resolution for Node 24 on the runner, and the 45-minute limit. Python 3.11 is not installed on the development machine (`py -0p` lists 3.12, 3.14 and 3.15), so no local 3.11 run was possible and 3.11 compatibility is not claimed. To unblock (W-08, OD-P6-14): the Project Owner authorises the push and a GitHub Actions run, and the run passes.

### 4.1 Finalization re-check and local showcase (2026-12-26, on `1aa9501`)

- Re-run gates, all on unchanged application code: client `npm ci` and audit 0 vulnerabilities, format, lint, typecheck, build exit 0, vitest 28 files `437 passed`, Playwright without a Host `17 passed, 11 skipped`; Host typecheck 0, `672 passed, 1 skipped`, `test:db` 9 passed; Python black 188 unchanged, flake8 0, mypy 0, pytest `1185 passed, 311 skipped`, integration `297 passed, 1 skipped`, `contract:verify` 26 passed; live on `local-rule` `screens` 3, `auth` 3, `acceptance` 3 passed and 2 skipped.
- Showcase stack left running: Python MCP `http://127.0.0.1:8010` (model `churn-rf-ds-6f4f387c9517-v1` loaded), Host `http://localhost:4000/api/v1` (`DEMO_FALLBACK_MODE=false`, `local-rule`), React `http://localhost:5173`. All three roles sign in through the Vite proxy with live data. One AI question streamed 10 frames with `get_customer_metrics`, `search_activity_logs` and `predict_churn`, all successful, and the result reported `llmProvider: local-rule`.
- Unchanged: Host users, the 50 stored predictions, the development stores (no reset, no scoring batch), migrations and the MCP contract checksum.

## 5. Limitations and observations

- The SSE stream has no session id. The workspace links an answer to its Host session by exact or masked title; two identical questions within 5 minutes are told apart by creation time and the set of sessions already linked. The masked-title path is covered by unit tests only.
- Admin audit is structured Host log events only. There is no audit table and no audit history on screen; persistence is an open decision.
- Answers are not stored, so a past answer cannot be reopened; traces show the observable steps only.
- Feature-importance values are not in the model metadata; only names and ranking are shown.
- The model is trained on synthetic data and is not calibrated; the screens say so.
- The Host logs a request abandoned by the browser (client disconnected on `/api/v1/analytics/overview`) as an error-level 500 `INTERNAL_SERVER_ERROR`. This is pre-existing and cosmetic and was not changed, because the Host was not changed in this cycle. A follow-up is recommended.
- Redis was not running locally, so the Host used its in-memory rate-limit fallback and logged warnings.
- The `E2E_TOOL_TIMEOUT` run needs a warm Python server; on a cold start, tool discovery took about 1.2 s and the run failed before any tool call.
- Note (2026-12-28, External Data Sources Extension final acceptance, `2740f37`): the live specs were brought up to date with later changes. `screens.spec.ts` now checks the Data sources page as built in P9-01 and P9-06 and the current Settings audit wording; `acceptance.spec.ts` uses a multi-tool question without a trend word, because since `dc32068` local-rule explains trend questions without calling tools. Three screen fixes came out of it: long dialogs scroll, long external-source labels truncate at 375 px, and the automatic `/traces` redirect keeps the keyboard focus. With these, the three role runs and the outage run pass. The `E2E_TOOL_TIMEOUT` run could no longer be executed: warm, the real call finishes inside the 100 ms minimum budget; cold, discovery times out first. The live suites are run with one Playwright worker, because four simultaneous argon2id sign-ins exceeded the client's request timeout on this machine.

## 6. Security

- Staged-diff secret scan: 0 hits.
- The production bundle calls the same origin only. Two React Router internals are noted: an `http://localhost` base used only to parse URLs, and sessionStorage state for view transitions. Neither is a request to another origin or app data storage.
- No `.env` file is tracked.
- Run logs: 34 logs scanned, 0 secret hits.

## 7. Preservation

- MCP contract `docs/contracts/mcp-tool-contract.json` SHA-256 `df6b40b03e8e38a5a1219d6620bf8b7ea0c310bd96fc209a77935f6c1fe4fdf0`, unchanged.
- Refs unchanged: `main` `1922ef6`, `feat/phase3-data` `577cc8d`, `feat/phase4-mcp-tools` `9486ccb`, `feat/phase5-ml` `0dfc80c`, `feat/python-mcp-server` `d981059`, `docs/contract-decisions-and-roadmap` `385d385`, `origin/feat/fe-foundation` `ef879e7`.
- No change since `e4debd0` under `host/prisma`, `server/migrations`, `server/models`, `docs/ml` or `docs/contracts`.
- Host users: 3, with their roles and active flags unchanged. Stored predictions: 50 (high 7, medium 11, low 32), unchanged.

## 8. Remaining authorisations

- Hosted LLM provider and paid usage (OD-P6-5), for P6-01.
- GitHub: the first fetch and push, the pull requests (one per phase or one for the lineage, `IMPLEMENTATION_PLAN.md` section 7.6) and a GitHub Actions run, for P6-02 (W-08, OD-P6-14). Any CI failure reopens the affected tasks.
- Academic supervisor approval (OD-P6-15), still pending.
- Admin audit persistence: whether to add an audit table and history view, or keep log events only.

## 9. Statements

- No GitHub operation took place in Phase 6: no fetch, pull, push, pull request, merge or Actions run.
- `main` is unchanged at `1922ef6`. The final gate ran on `feat/phase6-ui`.
- No Phase 7 work was started.

## 10. Closeout addendum (2026-12-29, local, W-08)

Phase 6 now has 17 of 18 tasks Completed, 65 of 68 points (95.6%). The complete project is at 338 of 396 points (85.4%), with 94 Completed, 0 In Progress, 0 Blocked and 20 Not Started. Sections 1 to 9 above record the state of 2026-12-26 and are kept as written.

- **P6-01 Completed (3 points).** The Project Owner configured two admin-managed providers in Settings: Groq `openai/gpt-oss-120b` and Anthropic `claude-sonnet-5-5` through the FableAI gateway (`https://api.fableaiapi.com`, Bearer). The bounded runs of `docs/architecture/LLM_PROVIDER_DESIGN.md` section 5 went through the real browser, Host and Python server. Results are in `docs/architecture/AI_PROVIDER_MANAGEMENT.md` section 12. Tuning found by these runs:
  - the inference test now offers a tool, so `allam-2-7b`, which has no tool calling, fails it;
  - provider-rejected tool arguments (Groq `tool_use_failed`) are retried once with a fixed note;
  - identifiers with Unicode hyphens are no longer flagged as unverified figures;
  - the gateway has an outbound SSRF policy: exact host allowlist, DNS and peer checks on every request, no redirects.
- **Groq limit.** On this Groq account, the multi-step questions reach the limit of 8,000 tokens per minute: the tools run, then the final step gets 429 and the rate-limit message. Single-tool questions answer. FableAI answered the multi-tool runs.
- **P6-02 still Not Verified (0 points), Blocked Pending GitHub Authorization.** Python 3.11 is not installed locally; the launcher lists 3.12, 3.14 and 3.15. On 3.12:
  - unit tests 1566 passed, 18 skipped;
  - integration tests 355 passed, 1 skipped;
  - mypy is clean after a typing-only fix in `tests/test_legacy_profile.py`; three errors had been there since `54ce28f`, and CI would have failed on them;
  - flake8 and black are clean;
  - `contract:verify` 40 passed.

  These are local results, not a CI run.
- **Acceptance on the real stack.** Host jest 1350 passed, 1 skipped; Host DB tests 35 passed; client vitest 523 passed; client lint, typecheck, Prettier and build are clean. Playwright: live `auth`, `screens` and `acceptance` 9 passed and 2 skipped (the fault runs need their own environments); offline 17 passed, 15 skipped (live specs).
  - `external.spec.ts` was not re-run, because every run registers two more E2E sources.
  - The external stores were checked instead by the integration suite and by read-only API calls: discovery, masked preview (ADMIN only, 403 for the other roles), answers with provenance on both showcase sources, and Legacy_Profile without `predict_churn`.
- **Security.**
  - The rotated MongoDB reader works and is read-only (insert, update and delete refused with code 13); a wrong password is refused.
  - Five sources are on connection version 2, with the version-1 secrets purged and settings identical; no audit row names a secret.
  - The revoked old value is still in the live Kiro session transcript; it was not edited while the session is in use.
  - The secret scan found no real secret in any tracked file.
- **Not done.** No GitHub operation, no Phase 7 or Phase 8 work, no source deleted. `main` is unchanged.

## 11. Completion addendum (2026-12-29, GitHub)

Phase 6 is complete: 18 of 18 tasks, 68 of 68 points. The complete project is at 341 of 396 points (86.1%), with 95 Completed, 0 In Progress, 0 Blocked and 19 Not Started.

- **P6-02 Completed (3 points).** The `python-conformance-ci` job passed on GitHub Actions with CPython 3.11.18 and `postgres:16` and `mongo:8.0` service containers.
  - First pass on PR #17 (run 52483768283, commit `44338dc`): the model retrained on 3.11 matched the committed metadata (10 fields, 0 failures), `contract:verify` 26 passed, and integration 297 passed with 1 skipped.
  - It was re-confirmed on PRs #18 to #20 and on every `develop` push. The latest push, run 52493620575 at `be9a41c`, passed `contract:verify` 40 (MCP 1.3.0) and integration 319, with 37 skipped (external-store tests need live external databases).
- **Fixes the first CI run required:**
  - A checksum pinned from a stale CRLF working copy, so the test passed only on that Windows checkout.
  - A missing empty development schema in the throwaway CI database.
  - Three mypy errors in a test file.

  No test was weakened.
- **Published to `develop`:** PRs #14 to #20, one per workstream, each with green CI. `main` is unchanged.
