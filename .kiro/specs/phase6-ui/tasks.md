# Implementation Plan

## Overview

Phase 6 runs in five stages on the local branch `feat/phase6-ui` (from `0dfc80c`). Each stage ends with local commits, a report and a stop for Project Owner review. W-08 applies throughout: no fetch, pull, push, sync, publish, pull request or merge; `main` and the Phase 3, 4 and 5 branches are never modified. P6-01 is deferred until a hosted provider and key are separately authorised.

Working rules: every code task runs its gates (Python: black, flake8, mypy, pytest; Host: typecheck, tests, DB tests where touched; client: format, lint, typecheck, tests, build). Figures in documents come from commands run in this cycle. One commit per task, staged by name, after the secret scan and the MCP contract checksum check.

## Tasks

- [ ] 1. Stage 1: baseline, spec and REST contract
  - [x] 1.1 Branch `feat/phase6-ui` from `0dfc80c`; clean tree. Baseline: Python black 180 files unchanged, flake8 0, mypy 0 (180 files), pytest `1028 passed, 298 skipped`; Host typecheck exit 0, Jest `28 suites, 554 passed, 1 skipped`; MCP contract SHA-256 `df6b40b0...4fdf0`, diff against `d981059` exit 0.
  - [x] 1.2 Commit the readiness report (`30aec31`).
  - [x] 1.3 Read the Phase 6 tasks, PRD, architecture and the eight Stitch `code.html` files; record the screen-to-task mapping (design section 2).
  - [x] 1.4 Write this spec (requirements, design, tasks) and the stage dependency map (design section 6).
  - [x] 1.5 P6-03: `docs/contracts/rest-api-contract.json` (22 Host endpoints: 7 existing, 15 new; 8 internal endpoints), `docs/api/rest-contract.md`, `server/tests/test_rest_contract.py` (14 tests, `14 passed`); Python gate black 181 files unchanged, flake8 0, mypy 0 (181 files), pytest `1042 passed, 298 skipped`; Host unchanged; MCP contract checksum unchanged.
  - [x] 1.6 Stage 1 report; P6-03 reviewed. The Project Owner approved the contract in the Stage 2 prompt with OD-P6-11 (per-customer churn source), OD-P6-12 and OD-P6-13; contract 1.0.0 updated in P6-04 (per-item `churnRiskSource`, `sourceCounts`, list-level source removed).
  - _Requirements: 1, 2_

- [ ] 2. Stage 2: backend APIs (after Stage 1 approval)
  - [x] 2.1 P6-04 Python `/internal/v1/*`: 8 endpoints (`app/api/internal.py`, `app/services/internal_api.py`, `app/repositories/dashboard.py`, Activity_Repository `page`/`last_activity`/`daily_counts`); same service token and replay guard as `/mcp`; endpoint roles and VIEWER field rules in Python; strict query parsing; fixed `{code, message}` errors; correlation id echoed. Tests: `tests/test_internal_api.py` (134 passed, 5 skipped by design), `tests/integration/test_it_internal_api.py` (8 passed on the `_test` stores), live check of 24 role and endpoint pairs on the development stores (schemas valid, 50 model and 1621 rule customers counted, no rule customer with a probability). Python gate black 186 unchanged, flake8 0, mypy 0 (186), pytest `1176 passed, 311 skipped`.
  - [x] 2.2 Refresh rate-limit bucket: limiter `refresh` on `POST /auth/refresh` (`RATE_LIMIT_REFRESH_MAX` 30, `RATE_LIMIT_REFRESH_WINDOW_MS` 900000), login keeps `RATE_LIMIT_AUTH_*`; refresh re-checks the account after saving the rotated token, so a refresh racing a deactivation keeps no usable token. Tests: separate buckets, defaults, six concurrent refreshes with one cookie (one rotation, no reuse alarm), refresh racing deactivation.
  - [x] 2.3 P6-06 additive migration `20261225120000_p6_query_session_events` (one new table; CHECKs on seq 1-100, type, status and numbers; FK to `query_sessions` ON DELETE CASCADE); `SessionTraceRecorder` hooked into `AnalyticsQueryService.run` (both response modes, queued writes, terminal marker, cap 100 with `truncated`, store failures logged and never fatal); owner-only `GET /analytics/sessions/:sessionId` and `/:sessionId/trace` (404 for another user's or an unknown session, any role). Applied with `prisma migrate deploy` to `datamind_host` (backup taken first; rows unchanged: users 3, refresh_tokens 7, query_sessions 7, audit 12) and to a new local `datamind_host_test`. Tests: `tests/sessions.trace.test.ts` and `tests/restContract.schemas.test.ts` (23 passed), Host Jest `30 suites, 577 passed, 1 skipped`, `npm run test:db` 7 passed, typecheck exit 0.
  - [x] 2.4 P6-07 ADMIN-only `/admin/users` list, create (201, Argon2id hash, 409 on duplicate), role, deactivate (revokes refresh tokens), reactivate; no delete; 422 for self role change, self deactivation and the last active ADMIN (one locked transaction); 404 unknown; 403 DATA_ANALYST and VIEWER (route and service); one structured audit event per mutation without email or password. Tests: `tests/admin.users.test.ts` and the contract mirrors (35 passed), DB tests incl. concurrent demotion of two admins (9 passed); Host typecheck exit 0, `npm test` 31 suites `602 passed, 1 skipped`.
  - [x] 2.5 P6-05 `InternalRestClient` (fresh token per attempt, timeout, one retry, strict Zod, internal error mapping) and `DemoDashboardData` (deterministic labelled fixtures, `DEMO_FALLBACK_MODE=true`, never mixed); 8 data and status routes with role gates and VIEWER rules in route, service and Python; Zod mirrors for every business `data` schema. Tests: `tests/dashboard.test.ts` and the mirrors; Host `npm test` 32 suites `672 passed, 1 skipped`; live check on the dev stores and demo check with Python stopped, 24 role and endpoint pairs each.
  - [ ] 2.6 Stage 2 report. Checkpoint C passed at `90d402c` (Python 1176 unit and 298 destructive tests, Host 672 tests and 9 DB tests, `contract:verify` 26 passed, MCP checksum unchanged, Host DB rows preserved, readiness 200 on both services, `client/` untouched). Awaiting Project Owner review. **Stop.**
  - _Requirements: 3, 4, 5, 6_

- [ ] 3. Stage 3: frontend foundation
  - [x] 3.1 P6-08 copy and re-verify the foundation; reconcile the client CI job. Foundation `ef879e7` re-verified untouched (npm ci 0 vulnerabilities, 91 tests, build); 45 files copied byte-identical; dark-only Stitch tokens (50 contrast checks), same-origin-only env, network calls restricted to `src/api` by lint; responsive shell, route tree, error boundaries, primitives, state views, toasts; `react-client-ci` keeps its name with the full gate. Client: lint 0, typecheck 0, `108 passed`, build exit 0, audit 0; Playwright `3 passed` (CSP, dark only, no third-party request, axe 0).
  - [x] 3.2 P6-09 dark-only tokens, self-hosted fonts, shell and routes for the eight screens. Inter and JetBrains Mono via `@fontsource-variable` (12 same-origin woff2), seven sidebar entries with roles, eight routes (seven in the shell, `/login` outside) as labelled placeholders without figures; shared visual components (formatters, `MetricCard`, status badges, `ToolCallPill`, chart theme, `ChartFrame`, tooltip, legend). Recharts 3.11.3 added. Client `153 passed`, lint 0, build exit 0; Playwright `4 passed`.
  - [x] 3.3 P6-10 API client, auth store, refresh coordinator, guards, Login screen. Same-origin `ApiClient` with strict Zod envelopes, `ApiError`, timeout and cancellation; in-memory `SessionManager` with single-flight refresh, one retry, end reasons and cache clearing; typed endpoints and TanStack Query hooks; SSE fetch reader (library; screen in P6-12); `RequireAuth`, `RequireRole`, `PublicOnly`; Login per Stitch against the real Host. MSW 3.0.10 (tests only). Client `315 passed`; Playwright `9 passed`; real Host `e2e/auth.spec.ts` `3 passed` (three roles, HttpOnly cookie, schemas on real responses, restore, concurrent tabs, sign-out, failed refresh, reuse).
  - [x] 3.4 P6-11 components and Recharts wrappers with table alternatives. `DataTable` (aria-sort, server or client sort and pages, skeleton, empty, safe error, responsive), `maskEmail`, `ApiErrorState`; `TimeSeriesChart`, `BarSeriesChart`, `DonutChart` with summary, legend and data table, fed by adapters from validated API data. MSW contract-example tests (`341 passed` in total); real-browser harness under the production CSP `6 passed` (found and fixed a focusable aria-hidden SVG).
  - [ ] 3.5 Stage 3 report. Checkpoint passed at `4ad27b6`: client `npm ci` and audit 0, format, lint 0, typecheck, `341 passed`, build; Playwright `15 passed` plus real Host `3 passed` (three roles, token in memory, `dm_rt` HttpOnly, real responses valid, restore, three tabs, sign-out, failed refresh, reuse); bundle same-origin only; Python `1176 passed, 311 skipped`, black, flake8, mypy 0; Host typecheck, `672 passed, 1 skipped`, DB tests 9; MCP checksum unchanged; `host/`, `server/`, contracts untouched; P6-12..P6-18 Not Started. Admin audit: structured log events only, not persisted (open item). Awaiting Project Owner review. **Stop.**
  - _Requirements: 7_

- [ ] 4. Stage 4: screens
  - [x] 4.1 P6-12 SSE reader and AI Analytics Workspace. Composer, suggestions, streamed answer cards with live tool trace (real `tool` frames: step, status, duration, summary; current step running), cancel, retry, copy, answer chart and table, `[unverified]` markers kept, demo label, recent sessions, role tools; turn linked to its Host session by exact title (the stream has no session id). `workspace.test.tsx` 18; client `359 passed`; real Host e2e for three roles (axe 0, no overflow at 375/768/1280 px).
  - [ ] 4.2 P6-13 Query History and Execution Traces.
  - [ ] 4.3 P6-14 Overview Dashboard.
  - [ ] 4.4 P6-15 Customer Analytics.
  - [ ] 4.5 P6-16 Churn Prediction.
  - [ ] 4.6 P6-17 Settings (with the P6-07 admin section).
  - [ ] 4.7 Stage 4 report. **Stop.**
  - _Requirements: 8_

- [ ] 5. Stage 5: accessibility, conformance, final gate
  - [ ] 5.1 P6-18 accessibility, responsive pass, component and route tests.
  - [ ] 5.2 P6-02 per OD-P6-6.
  - [ ] 5.3 Final gate, records, documentation, Phase 6 report. **Stop** before any GitHub operation.
  - _Requirements: 9, 10_
