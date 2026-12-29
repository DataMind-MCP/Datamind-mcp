# Phase 6 readiness report: remaining Host APIs and the eight Stitch screens

Assessment only. Date: 2026-12-25. Branch inspected: `feat/phase5-ml` at `0dfc80c` (clean working tree). No code, configuration, dependency, database, contract or task status was changed. No GitHub operation was run (W-08). This file is the only file created.

Labels used below: **[Confirmed]** = read in the repository or a local Git ref during this assessment; **[Inferred]** = a conclusion from confirmed facts; **[Recommendation]** = a proposal that needs Project Owner approval.

## 1. Sources read

- Planning: `prd.md` (sections 5, 6, 8, 9, 11, 12, 14, 15), `TASK_BREAKDOWN.md` (Phase 6 table and acceptance), `IMPLEMENTATION_PLAN.md` (sections 1.3 to 1.5, Phase 6, sections 6, 7.5, 7.6, 9), `ARCHITECTURE.md` (sections 2 to 6, 9 to 11), `PROGRESS_LOG.md` (decision register and the Phase 5 entries), `CONTRACT_DECISIONS.md` section 12 (D10) and 13 (FC-01 to FC-05).
- API: `docs/api/README.md`, `docs/api/sse-protocol.md`, `host/src/app.ts`, the Host route files, `host/src/presentation/controllers/auth.controller.ts`, `host/src/domain/analytics/analytics.schemas.ts`, `host/prisma/schema.prisma`, the session repository and info service, `host/.env.example` (names only).
- Frontend: `client/` on the working tree, `origin/develop` and `origin/main` (local refs); the unmerged `origin/feat/fe-foundation` (local ref, read with `git ls-tree` and `git show` only); `docs/frontend/*.md` on that branch; `design-preference/` (26 files: `DESIGN.md` and eight screens with `code.html` and `screen.png`).
- Python and ML: `server/app/api/` (health only), the Phase 5 model metadata `server/models/churn/churn-rf-ds-6f4f387c9517-v1.json`, `docs/ml/README.md`.
- CI: `.github/workflows/ci.yml`.
- Environment: Node `v26.13.1`, npm `11.20.0` locally; CI uses Node `24.x`.

Not done: no test, lint or build was run for the foundation branch; its results are the author's claims. Local `origin/*` refs are stale by design (W-08) and were not refreshed.

## 2. Phase 6 scope

### 2.1 Task matrix [Confirmed, `TASK_BREAKDOWN.md`]

Phase 6 has 18 tasks and 68 points. All are Not Started.

| ID | Task | Pts | Area | Depends on | Ready now? |
|---|---|---:|---|---|---|
| P6-01 | Hosted LLM smoke run and prompt/tool-description tuning with the real Python server | 3 | Integration | P4-09 (done) | **No**: needs a hosted provider and a real `LLM_API_KEY` (OD-P6-5) |
| P6-02 | Real-Python and resource conformance in CI | 3 | Integration | P4-08 (done) | **Partly**: the workflow can be written locally, but no CI run is possible before the GitHub boundary (W-08), and CI needs databases, data and a model (OD-P6-6) |
| P6-03 | Finalise the deterministic REST contract from D10 in `docs/api/` and `docs/contracts/` | 3 | Integration | P2-02 (done) | **Yes**; its acceptance needs a Project Owner review before P6-04 to P6-07 start |
| P6-04 | Python internal read-only REST endpoints (`/internal/v1/*`, D10) | 5 | Python | P6-03; P3-09, P3-10, P5-09 (done) | After P6-03 |
| P6-05 | Host overview, customer, churn and system-status APIs | 5 | Host | P6-03, P6-04 | After P6-03 and P6-04 |
| P6-06 | Session detail and persisted observable trace (Host migration) | 3 | Host | P6-03 | After P6-03; needs Host migration approval (OD-P6-7) |
| P6-07 | Admin user management (API and Settings section) | 3 | Host | P6-03 | After P6-03; **D10 defines no user-admin contract** (OD-P6-8) |
| P6-08 | Selectively reuse `origin/feat/fe-foundation` on a new branch; re-verify before adopting | 3 | Frontend | P2-09 (done), plan section 1.5 | After W-05 is confirmed and the branch base is decided (OD-P6-2) |
| P6-09 | Align tokens with the Stitch `DESIGN.md`; app shell and routes for the eight screens | 3 | Frontend | P6-08, `design-preference/` (present) | After P6-08; token decision (OD-P6-3) |
| P6-10 | API client, single-flight refresh, protected routes, Login screen | 5 | Frontend | P6-08, P1-03 (done) | After P6-08 |
| P6-11 | Reusable UI and chart components | 5 | Frontend | P6-09 | After P6-09; chart-library decision (OD-P6-4) |
| P6-12 | Fetch-based POST SSE client and AI Analytics Workspace screen | 5 | Frontend | P6-10, P1-05 (done) | After P6-10 |
| P6-13 | Query History and Execution Traces screens | 5 | Frontend | P6-06, P6-11 | After P6-06 and P6-11 |
| P6-14 | Overview Dashboard screen | 3 | Frontend | P6-05, P6-11 | After P6-05 and P6-11 |
| P6-15 | Customer Analytics screen | 3 | Frontend | P6-05, P6-11 | After P6-05 and P6-11 |
| P6-16 | Churn Prediction screen | 3 | Frontend | P5-09 (done), P6-05, P6-11 | After P6-05 and P6-11 |
| P6-17 | Settings screen | 3 | Frontend | P6-05, P6-07, P6-11 | After P6-05, P6-07 and P6-11 |
| P6-18 | Responsive and accessibility pass; frontend tests | 5 | Frontend | P6-10 to P6-17 | Last |

Implicit dependencies that the table does not list [Inferred]: every data screen (P6-12 to P6-17) also needs the API client and protected routes of P6-10, and P6-12 needs the table and chart components of P6-11 to render `tableData` and `chartConfig`. The plan below respects them; the table is not changed.

### 2.2 Split by area

| Group | Tasks | Points |
|---|---|---:|
| Frontend (`client/**`, `docs/frontend/**`) | P6-08 to P6-18 | 43 |
| Host APIs (`host/**`, Host migration, `docs/api/**`) | P6-05, P6-06, P6-07 | 11 |
| Python internal REST (`server/app/api/internal/**`) | P6-04 | 5 |
| Integration (contracts, CI, hosted LLM) | P6-01, P6-02, P6-03 | 9 |
| **Total** | 18 tasks | **68** |

Phase 6 is more than the frontend: 25 of its 68 points are backend, contract, CI and LLM work. The screens P6-13 to P6-17 cannot show real data until P6-04 to P6-07 exist. Expected end state if all 18 complete: 251/306 points (82.0%).

### 2.3 Acceptance criteria [Confirmed, `TASK_BREAKDOWN.md` section 5]

- **P6-03:** the REST contract matches D10, and the Project Owner has reviewed it before implementation starts.
- **P6-04:** each `/internal/v1/*` endpoint requires a valid service token, applies the D10 field rules for the token role, reuses the MCP service layer (no duplicated SQL) and returns strict camelCase `data`.
- **P6-05 to P6-07:** the Host endpoints match D10, with authentication, RBAC, validation and the standard envelope. The trace migration stores only observable events. Users read only their own sessions.
- **P6-08:** `origin/feat/fe-foundation` is not merged and not edited. On a new branch, the reusable files of plan section 1.5 are copied; `npm ci`, format check, lint, typecheck, tests and build pass; CI job names are reconciled with `react-client-ci`.
- **P6-09 to P6-17:** each screen follows its `design-preference/<screen>/screen.png` layout and the `DESIGN.md` tokens, shows only API data, and has loading, empty, error, forbidden and demo states. No illustrative Stitch value (fixed tool counts, server names, full emails, provider names) is shown as real.
- **P6-18:** keyboard use, contrast and responsive layouts pass. Component and route tests pass.
- **P6-01, P6-02:** no separate acceptance text exists. Proposed wording is in section 9 (OD-P6-5, OD-P6-6).
- Phase acceptance (`IMPLEMENTATION_PLAN.md`): no hard-coded analytics; demo data labelled. Verification: Host and client CI, component tests, visual comparison with the Stitch PNGs, role-based manual walkthroughs.

### 2.4 Out of scope

Phase 7 (full stack and Compose, authorization matrix, injection and privacy tests, outage tests, tool-selection evaluation, browser end-to-end tests P7-07, performance) and Phase 8 (containers, Nginx, AWS, TLS, `main` release). The MCP contract v1.1.0 and FC-01 to FC-05 are not touched. `design-preference/**` is never modified.

## 3. Current frontend state

### 3.1 `client/` today [Confirmed]

On the working tree, `origin/develop` and `origin/main`, `client/` holds exactly three files: `package.json`, `package-lock.json`, `src/.gitkeep`. `package.json` has no dependencies and two placeholder scripts (`build` and `test` echo a message and exit 0). There is no Vite, TypeScript, lint or test configuration and no source. The CI job `react-client-ci` runs `npm ci`, `npm test` and `npm run build`, so it verifies nothing today.

### 3.2 `origin/feat/fe-foundation` (unmerged, not to be edited) [Confirmed]

- 13 commits (`988e86e` to `ef879e7`), merge-base `8aa3c8e` with both `origin/develop` and `feat/phase5-ml`. Its real delta from the merge-base is 55 files: 50 under `client/`, `.github/workflows/ci.yml`, and four `docs/frontend/*.md`. It changes no Host or server code. `design-preference/` is not on that branch.
- Stack (exact pins): React 19.3.1, react-dom 19.3.1, react-router 8.5.3 (`createBrowserRouter`, lazy routes), TanStack Query 5.108.6 (`retry: false`, `staleTime: 30 s`), Zod 4.6.7 (jitless), Vite 8.4.1, TypeScript 6.0.3 (strict, `noUncheckedIndexedAccess`), Tailwind 4.3.5; Vitest 5.1.2 with jsdom and Testing Library; Playwright 1.65.2 with axe-core; ESLint 10 (strict type-checked, jsx-a11y, react-hooks, security) and Prettier. `engines.node >= 22.22.0`.
- Built: app shell (skip link, header navigation, theme selector, `<main id="main">`), error boundaries, route error page, loading fallback, Zod-validated public env (only `VITE_API_BASE_URL`, default `/api/v1`; secret-looking names refused), strict production CSP (no `unsafe-inline` or `unsafe-eval`, `connect-src 'self'`, `frame-ancestors 'none'`, Trusted Types), ESLint bans on `localStorage`, `sessionStorage`, `indexedDB`, `document.cookie` and `dangerouslySetInnerHTML`. Seven Vitest files and one Playwright spec (not in CI).
- Not built: no API client, no auth context, no protected route, no Login page, no SSE reader, no tables, no charts, no domain screen. Routes are only `/` (Ask placeholder), `/history` (placeholder) and `*`.
- Decided in `docs/frontend/DECISIONS.md` but not built: same-origin `/api` proxy (D6), access token in memory and refresh only in the `dm_rt` cookie (D8), single-flight refresh with one retry then logout (D9), Zod parse of every response and SSE frame with a contract-drift test (D10), trace shows only real Host events (D11), MSW in tests only and demo data only when `meta.demoFallbackMode` (D12), UI hiding is not authorization (D15). Open issues O1 (refresh shares the login rate bucket) and O3 (renaming the CI job may break branch protection).
- Its CI change replaces `react-client-ci` with `client-ci` (format check, lint, typecheck, test, build, `npm audit --omit=dev --audit-level=high`).
- Conflicts: its `tokens.css` is a light and dark slate palette with system fonts, which does not match the dark-first Stitch `DESIGN.md` with Inter and JetBrains Mono. The theme preference is stored in `localStorage` (`dm-theme`), the only stored value.

### 3.3 Stitch designs (`design-preference/`) [Confirmed]

`DESIGN.md` defines a dark-first system: canvas `#0B0D12`, navy `#111520`, cards `#161B26`, hairline borders `#232A3B`, text `#F3F4F6` and `#94A3B8`, accents blue `#3B82F6` and violet `#8B5CF6`, data palette blue, violet, emerald, amber and rose; Inter for UI, JetBrains Mono for metrics and ids, tabular figures; 12/8/4-column grid at 1024 and 768 px breakpoints; tonal layers instead of shadows; product components "MCP Tool Call Pill" and "Predictive Metric Card".

Findings that affect implementation:

1. `DESIGN.md` has two palettes: its front matter (Material-style, surface `#111318`, primary `#adc6ff`) differs from its prose (`#0B0D12`, `#3B82F6`). The `code.html` files use the front-matter names. OD-P6-3 must pick one.
2. Every `code.html` loads the Tailwind CDN and Google Fonts, which the foundation's CSP forbids. Fonts must be self-hosted and Tailwind built locally (plan section 1.5).
3. Illustrative values that must not appear as real data, per screen:

| Screen | Stitch content without a backing API or in conflict with real data |
|---|---|
| Login | "remember device" checkbox (conflicts with memory-only tokens; the Host has no remember-me) |
| Overview | fixed KPIs (24,892 customers, 5.7% predicted churn), "MODEL: XGBOOST-CHURN-V4", "MCP ENGINE v2.4", named user and title, `pg-prod-us-east-1`, a "LIVE STREAM" panel (real-time streaming is outside the PRD MVP), ARR figures |
| AI Analytics Workspace | "3 Data Sources Indexed", "3 MCP Tools", "XGBoost v3", "0.94 AUC", invented accounts and ARR, a data-source panel with table and model names |
| Customer Analytics | **full customer emails in plaintext** (8 addresses), "12,480 records synced", "Connected" chips, "Run Churn Scan", "Export CSV", an "ML Churn Risk Breakdown" with per-driver percentages (no per-customer explanation exists) |
| Churn Prediction | "Model v4.2.1", "XGBoost Classifier · 30d Horizon" (the real model is a Random Forest with a 90-day horizon), Accuracy 94.2% / ROC-AUC 0.964 (real holdout: PR-AUC 0.379, ROC-AUC 0.906, synthetic data), "SHAP drivers" (the real method is permutation importance), "Retrain Model" (no API; training is an offline script), KPI counts that disagree with the overview screen |
| Execution Traces | a fixed 10-stage pipeline with invented tool ids (`mcp_ingress_gateway`, `llm_intent_parser`), PARAMETERS and OUTPUT PREVIEW blocks, context token counts and "Claude 3.5 Sonnet" |
| Query History | filters by status, time and data source; an MCP tools column; "Reopen Result" (final answers are never stored, D10 12.4) |
| Settings | full email `elena.vance@datamind.io`, "ENTERPRISE ADMIN", notification toggles, "Vault KMS", TLS and SOC2 claims, LLM gateway names, export formats, "Save Changes" (no preferences API) |
| All | static "PostgreSQL: Connected / MongoDB: Connected" chips and the same sidebar |

## 4. Host REST API as it exists [Confirmed]

### 4.1 Implemented routes (prefix `/api/v1`, envelope `{ success, data, meta{traceId, instanceId?, timestamp}, error }`, `Cache-Control: no-store`, `X-Correlation-ID` on every response)

| Route | Auth | Notes |
|---|---|---|
| `GET /health/live` | none | process up |
| `GET /health/ready` | none | components `postgres`, `redis`, `mcp_server`, latency, short error strings, `info.mcpMode`; 503 when not ready |
| `POST /auth/login` | none | ip limiter (5 per 15 min per IP); strict `{email, password}`; returns `{user, accessToken, tokenType, accessTokenExpiresAt}` and sets `dm_rt` |
| `POST /auth/refresh` | `dm_rt` cookie | same ip limiter as login; body must be empty; rotation with a 5 s grace window; reuse revokes the family (`TOKEN_REUSE_DETECTED`) |
| `POST /auth/logout` | cookie, optional | revokes and clears the cookie |
| `GET /auth/me` | Bearer | re-read from the database |
| `GET /analytics/capabilities` | Bearer | role, allowed tools, `mode`, `demoFallbackMode`, `llmProvider`, `contractVersion`, limits |
| `GET /analytics/sessions` | Bearer | own sessions only; `limit` 1-50, `cursor`; items `{id, question (masked, 255 chars), status, errorCode, createdAt, finishedAt}` |
| `POST /analytics/query` | Bearer + tool RBAC | JSON or SSE (`Accept: text/event-stream`); per-user rate limit (ADMIN 30, DATA_ANALYST 10, VIEWER 5 per minute) and at most 2 concurrent questions per user |

Unknown routes return 404 `RESOURCE_NOT_FOUND`. `requireRole` exists but no route uses it.

### 4.2 Authentication details for the client

- Access JWT, 15 minutes by default, sent as `Authorization: Bearer`.
- Refresh token only in the httpOnly cookie `dm_rt`, path `/api/v1/auth`, `SameSite=Lax` and not `Secure` in development, `Strict` and `Secure` in production. The cookie never reaches non-auth routes.
- A refresh inside the 5 s grace window returns a new access token without `Set-Cookie`; an older reused cookie logs every tab out.
- CORS: exact allow-list from `CORS_ORIGIN` (example `http://localhost:5173`), credentials allowed, methods GET, POST, OPTIONS only, `Accept` allowed for SSE, rate-limit headers and `Retry-After` exposed.

### 4.3 Analytics result and SSE

- Result: `summary` (1-4000 chars; unverified figures marked ` [unverified]`), `tableData` (≤ 20 columns, ≤ 100 rows) or null, `chartConfig` (`bar|line|pie|area|scatter`, keys must be table columns) or null, `executionTrace[]` (`step, tool, status: success|error|timeout|denied|invalid, durationMs, summary` ≤ 200 chars, never raw arguments), `meta {demoFallbackMode, llmProvider}`.
- SSE events: `progress` (`started`, `tools_discovered`, `thinking` with step, `answering`), `tool` (a trace step), `result`, `error` (`{status, error, meta}`); one terminal frame; `: ping` every 15 s. Errors before the first byte are normal JSON with the real status, so the client must check `response.ok` and `Content-Type` before reading the stream. Aborting the request ends the run (`aborted`, `CLIENT_DISCONNECTED`).

### 4.4 Host database [Confirmed, `schema.prisma`]

Tables `users` (id, email, password_hash, role, is_active, timestamps; no display name), `refresh_tokens`, `query_sessions` (masked title, status, error_code, finished_at), `mcp_tool_audit_logs` (tool, masked parameters, duration, status, trace_id, nullable session_id). Two migrations. There is no `query_session_events` table; traces exist only live.

## 5. Backend integration: can the frontend consume what it needs?

| Need (PRD, D10) | Available today | Gap |
|---|---|---|
| Login, logout, current user | Yes (`/auth/*`) | none |
| Natural-language questions, streamed trace | Yes (`POST /analytics/query`, SSE) | none |
| Allowed tools, demo mode, provider label | Yes (`/analytics/capabilities`) | none |
| Own session history (list) | Yes (`/analytics/sessions`) | no filters, no tools per session (Stitch Query History shows both) |
| Domain context | Only through the agent (`retrieve_domain_context` as an LLM tool) | no deterministic endpoint; D10 defines none. Not required by any screen [Inferred] |
| Customer metrics (search, filter, sort, pagination, detail) | **No** (the MCP tool caps at 50 rows, no sort or search) | D10 `GET /customers`, `/customers/:id` (P6-04, P6-05) |
| Activity per customer | **No** deterministic endpoint (agent only, 50 events) | D10 `GET /customers/:id/activity` (P6-04, P6-05) |
| Churn prediction on demand | **No** deterministic endpoint (agent only) | D10 `POST /churn/predict` (P6-04, P6-05) |
| Churn overview, distribution, top at risk | **No** | D10 `GET /churn/overview` |
| Model metrics and version | **No** REST endpoint; the MCP resource `datamind://models/churn/metadata` holds it | D10 `GET /churn/model-metrics` |
| Overview KPIs, revenue, segments, activity trends | **No** | D10 `GET /analytics/overview` |
| Session detail and stored trace | **No** | D10 `GET /analytics/sessions/:id` and `/trace`, plus the `query_session_events` migration (P6-06) |
| System status (ADMIN) | Partly (`/health/ready`, unauthenticated, Host components only) | D10 `GET /system/status` (business stores, dataset, model, LLM) |
| User management (ADMIN) | **No** | **No contract in D10** (P6-07) |
| Python internal REST | **No** (`server/app/api/` has only `health.py`) | P6-04 |

### 5.1 Contract mismatches to resolve in P6-03 (no contract was modified)

1. **Mixed churn sources.** D10 `CustomerListData.churnRiskSource` and `ChurnOverviewData.source` are single values, but the live system mixes sources per customer: the model band where `churn_predictions` has a row for the active version, Rule_V1 otherwise (D7, Phase 5). On the development store only 50 of 1,671 scorable customers have stored predictions, and the 329 churned customers never do. A per-item source, or a defined rule for the list, is needed; full batch scoring (OD-P6-9) reduces but does not remove the mix.
2. **Model metrics fields.** D10 `ModelMetricsData` asks for `split.validation` (the model used 5-fold CV on the training split, no separate validation split), `candidates[].validation` (available as CV means in the metadata) and `featureImportance[].importance` values (the metadata holds only the top-5 names; values are in `docs/ml/feature_importance.md`). `thresholds.highFrom` equals the decision threshold. `algorithm`, `trainedAt`, `datasetVersion`, `syntheticData`, test metrics and confusion matrix are in the metadata. OD-P6-10 decides the source of the missing values.
3. **Session list.** D10 keeps the list as is; the Stitch history screen needs status, time and tool filters and a tools column. Options: client-side filtering of loaded pages, or a list extension.
4. **System status keys.** `/health/ready` uses `postgres`, `redis`, `mcp_server`; D10 `SystemStatusData` uses `hostDatabase`, `redis`, `mcpServer`, `businessPostgres`, `mongodb`. Readiness has no dataset, model or LLM fields.
5. **Dashboard status for non-admins.** PRD FR-02 puts "database connectivity status" and "ML model status" on the dashboard for every user; D10 `/system/status` is ADMIN only. `/churn/model-metrics` (all roles) covers model status; connectivity for non-admins has no source.
6. **Session detail duration.** `durationMs` is not stored; it is `finishedAt - createdAt`. `toolCalls` needs a new audit read by `session_id`.
7. **Error codes.** `MODEL_UNAVAILABLE` (503) and `INVALID_UPSTREAM_RESPONSE` (502) are proposed in D10 and absent from the Host. `docs/api/README.md` lists 404 only as "unknown route"; D10 also uses it for an unknown entity.
8. **User admin.** Not in D10 (OD-P6-8). If it needs PATCH or DELETE, the Host CORS method list (GET, POST, OPTIONS) must change.
9. **Rate limits.** The per-user limiter covers only `POST /analytics/query`; new GET endpoints would face only the global limit (1000 per minute) unless wired.
10. **Demo mode.** D10 requires `dataMode: 'live' | 'demo'` and Host demo fixtures for every business endpoint; none exist yet (P6-05).

## 6. Frontend architecture assessment

### 6.1 Recommended structure [Recommendation, consistent with the foundation decisions]

```
client/src/
  app/            router, shell, providers, route guards
  api/            http client (fetch), envelope and error types, Zod schemas per endpoint,
                  auth store (memory), refresh coordinator, SSE reader
  features/       auth, workspace, history, traces, overview, customers, churn, settings
  components/     layout, tables, charts, KPI card, tool-call pill, status chips,
                  state views (loading, empty, error, forbidden, demo banner)
  styles/         Stitch tokens (CSS variables), self-hosted fonts
  test/           MSW handlers and fixtures (tests only)
```

### 6.2 How the client talks to the Host

- **Only the Host.** All calls go to the same-origin path `/api/v1` (Vite dev and preview proxy to `http://localhost:4000`; the production proxy in Phase 8). The production CSP `connect-src 'self'` enforces it. The client never calls PostgreSQL, MongoDB, the MCP server (`/mcp`), the Python internal REST or an LLM.
- **HTTP client.** One `fetch` wrapper adds `Authorization: Bearer <access token from memory>` and `Accept: application/json`, uses `credentials: 'include'` only for `/auth/*`, parses the envelope with Zod, and maps `error.code` to typed errors. The correlation id (`meta.traceId`) is shown as a reference id on generic errors.
- **Refresh.** On a 401 `UNAUTHORIZED`, one shared in-flight refresh promise per tab; the original request is retried once; refresh failure or `TOKEN_REUSE_DETECTED` clears memory and the query cache and routes to Login. On page load, session restore costs exactly one `/auth/refresh`. Cross-tab coordination uses `BroadcastChannel` (no storage).
- **SSE.** `fetch` with `Accept: text/event-stream` and a `ReadableStream` parser (EventSource cannot send a Bearer header); check `response.ok` and `Content-Type` first; Zod-parse each frame; an `AbortController` cancels on unmount, navigation or a Stop button; no automatic retry of a question (prevents duplicate execution, PRD 12).
- **Server state.** TanStack Query (if approved, OD-P6-4) for GET endpoints with `retry: false` and explicit retry buttons; mutations only for `POST /churn/predict` and auth.

### 6.3 Screen by screen

| Screen | Data source | RBAC behaviour | Notes |
|---|---|---|---|
| Login | `POST /auth/login` | public | generic "wrong email or password" message (Host uses one message); show `Retry-After` on 429; no remember-device |
| Overview Dashboard | `GET /analytics/overview`, `/churn/overview`, `/churn/model-metrics`, `/analytics/sessions?limit=5` | all; VIEWER gets no probabilities and no top-at-risk | KPIs, revenue line, segment chart, activity trend, churn distribution, recent queries; connectivity chip only from a real source (finding 5.1.5) |
| AI Analytics Workspace | `POST /analytics/query` (SSE), `/analytics/capabilities`, `/analytics/sessions` | tool choices from `allowedTools`; 403 handled | streamed trace with tool pills; summary with visible ` [unverified]` markers; Host-built table and chart; demo banner from `meta.demoFallbackMode`; provider label (`local-rule` labelled as offline baseline); suggested questions as static copy |
| Customer Analytics | `GET /customers`, `/customers/:id`, `/customers/:id/activity` | VIEWER: no probability column, no activity panel, no probability sort | masked emails only; server-side search, filters, sort and pagination; detail panel without invented per-driver explanations |
| Churn Prediction | `GET /churn/overview`, `/churn/model-metrics`, `POST /churn/predict` | predict and top-at-risk: ADMIN and DATA_ANALYST | real model version, algorithm, 90-day horizon, holdout metrics with the synthetic-data statement; bands as operational categories; permutation importance; `MODEL_UNAVAILABLE` state; "not a guarantee" wording (FR-07) |
| Execution Traces | `GET /analytics/sessions/:id/trace`, live SSE | owner only | only observable events mapped to the FR-08 stages (D10 12.4); `available: false` for older sessions; no parameters, model text or chain of thought |
| Query History | `GET /analytics/sessions`, `/analytics/sessions/:id` | own sessions for every role | masked question text; status, time, tools, duration; no "reopen result" (answers are not stored) |
| Settings | `GET /auth/me`, `/system/status` (ADMIN), user admin (P6-07, ADMIN) | non-admin: profile only | email and role only (no name in the Host); no secrets, URLs, driver messages or instance ids; theme choice only if OD-P6-3 keeps a light theme |

### 6.4 States and visualisation

- Every data view has loading (skeleton), empty ("no matching customers"), error (code-specific copy from `docs/api/README.md` section 6 plus reference id), forbidden (403, with the role named), demo (banner when `dataMode = 'demo'` or `meta.demoFallbackMode = true`) and model-unavailable states. Timeouts (`AGENT_DEADLINE_EXCEEDED`, `MCP_UPSTREAM_TIMEOUT`) suggest a narrower question; 429 shows the wait time.
- Charts needed (FR-09): bar, line, pie, area, and a histogram for churn probability. Each chart renders only returned data and has an accessible table alternative. The workspace renders exactly the Host's `chartConfig`.

### 6.5 RBAC-aware UI

Roles come from `/auth/me` and `/analytics/capabilities`. Navigation and controls follow the D10 field rules (VIEWER: no activity, no probabilities, no predict; ADMIN-only system status and user admin). Hiding is convenience only: every 403 is still handled, and the server enforces all rules.

## 7. Security and UX assessment

| Topic | Finding | Requirement for Phase 6 |
|---|---|---|
| JWT handling | Access token in the response body, refresh in an httpOnly cookie [Confirmed] | Access token in memory only; no web storage, no URL, no logging; ESLint bans from the foundation kept |
| Token refresh | Rotation, 5 s grace, family revocation on reuse; refresh shares the login ip bucket (5 per 15 min) [Confirmed] | Single-flight per tab, cross-tab coordination, one retry; risk of lock-out from refresh loops (OD-P6-7 option: separate bucket) |
| Protected routes | No client code yet | Route guard waits for session restore; return-to path from a same-origin allow-list |
| Role-aware UI | D10 field rules; Host RBAC per tool [Confirmed] | As section 6.5 |
| Error presentation | Host messages are safe; non-production 500s include `details.debugMessage`; readiness passes short driver strings; some details name the provider, tool or firewall rule ids [Confirmed] | Show mapped copy, never raw `details`; never render readiness error strings; show the trace id only |
| PII minimisation | Emails masked by the Python service, contact names shortened, questions masked in storage, LLM copy pseudonymised (R9) [Confirmed]. Stitch shows full emails [Confirmed] | Render masked values only; the final summary may contain the user's own email (restored by the Host for that user) and is never stored; CSV export, if approved, uses only displayed masked values and escapes formula prefixes |
| Session isolation | Sessions filtered by `userId`; a foreign cursor is ignored [Confirmed] | Session detail and trace 404 for another user's id (D10); query cache cleared on logout and on user change |
| Request and response validation | Host validates input strictly; responses are typed by Zod in the Host [Confirmed] | Client Zod schemas for every envelope and SSE frame; contract-drift tests against `docs/contracts/mcp-tool-contract.json`, `docs/api/samples.demo.json` and the P6-03 REST contract |
| Loading and retry | Host limits: 2 concurrent questions, per-user rate, 90 s stream deadline [Confirmed] | Disable submit while running; no automatic retry of POSTs; bounded manual retry for GETs; honour `Retry-After` |
| Diagnostics exposure | Instance id `hostname:pid` exposed by default (`EXPOSE_INSTANCE_ID=true`) [Confirmed] | Not shown in the UI; production setting belongs to Phase 8 |
| Model artifacts | Artifact path and SHA-256 are in the committed metadata; the MCP resource view has no path [Confirmed] | The UI shows version, algorithm, metrics and dates only; never paths, checksums, library versions or database names |

## 8. Recommended plan

### 8.1 Dependency graph

```mermaid
flowchart TD
    D[Decisions OD-P6-1..15] --> S[Spec + Checkpoint A]
    S --> P603[P6-03 REST contract]
    P603 --> R{PO review of contract}
    R --> P604[P6-04 Python /internal/v1]
    R --> P606[P6-06 session detail + trace migration]
    R --> P607[P6-07 user admin API]
    P604 --> P605[P6-05 Host data and status APIs]
    S --> P608[P6-08 foundation reuse]
    P608 --> P609[P6-09 tokens, shell, routes]
    P608 --> P610[P6-10 API client, refresh, Login]
    P609 --> P611[P6-11 UI and chart components]
    P610 --> P612[P6-12 SSE + Workspace]
    P611 --> P612
    P606 --> P613[P6-13 History + Traces]
    P611 --> P613
    P605 --> P614[P6-14 Overview]
    P605 --> P615[P6-15 Customers]
    P605 --> P616[P6-16 Churn]
    P611 --> P614
    P611 --> P615
    P611 --> P616
    P605 --> P617[P6-17 Settings]
    P607 --> P617
    P611 --> P617
    P612 --> P618[P6-18 a11y, responsive, tests]
    P613 --> P618
    P614 --> P618
    P615 --> P618
    P616 --> P618
    P617 --> P618
    P601[P6-01 hosted LLM] -.-> P612
    P602[P6-02 CI conformance] -.-> F[Final gate]
    P618 --> F
```

### 8.2 Order and checkpoints

1. **Checkpoint A:** branch (OD-P6-2), baseline, commit this report, spec `.kiro/specs/phase6-ui/` (requirements, design, tasks) with the decisions recorded.
2. **P6-03** REST contract (D10 refined by the findings of section 5.1), internal REST contract, error codes, user-admin contract. **Checkpoint B: Project Owner review** (required by the P6-03 acceptance).
3. Backend: **P6-04** (Python, shared services, service-token auth, field rules), **P6-06** (migration, trace writer, session detail), **P6-07** (user admin), then **P6-05** (Host internal REST client with timeout, one retry, strict Zod; endpoints; demo fixtures; error codes). **Checkpoint C:** Python gate, destructive suite, Host unit and DB tests, `contract:verify` unchanged (26 passed), MCP contract checksum unchanged, Host structure change limited to the approved migration.
4. Frontend foundation: **P6-08** (copy, re-verify), **P6-09** (tokens, fonts, shell, routes), **P6-10** (client, refresh, guards, Login), **P6-11** (components, charts). **Checkpoint D:** client lint, typecheck, unit tests, build; login, refresh and logout against the live Host for the three roles.
5. Screens: **P6-12**, **P6-13**, **P6-14**, **P6-15**, **P6-16**, **P6-17**. **Checkpoint E:** each screen against its PNG, every state shown, no illustrative value, role walkthroughs.
6. **P6-18**, then **P6-01** and **P6-02** if their decisions allow. **Final gate** (section 8.3), records and documentation, report, stop. GitHub integration follows only with a separate authorisation (W-08 boundary).

### 8.3 Testing strategy

- **Python (P6-04):** unit tests per endpoint (token required, field rules per role, validation, camelCase shape, no duplicated SQL via import-boundary rules), destructive integration tests on the test stores, the existing Quality_Gate.
- **Host (P6-05 to P6-07):** Jest and supertest for every route (auth, RBAC, validation, envelope, error codes, demo mode, own-session isolation), DB tests for the migration and trace repository, internal REST client tests with a fake Python (timeout, retry, invalid upstream response).
- **Client:** Vitest and Testing Library for components, guards, the refresh coordinator (concurrent 401s give one refresh), the SSE parser (partial frames, ping, error frame, abort), the error mapper and each screen's states; MSW in tests only; Zod contract-drift tests; axe checks in component tests; Playwright and axe for keyboard and contrast run locally (full browser end-to-end tests stay in P7-07).
- **Cross-system:** `contract:verify` (unchanged), a live walkthrough per role on the development stores with consoles captured and scanned for secrets, a scan of the built bundle and rendered pages for full emails and illustrative Stitch values.

### 8.4 Definition of done

- All 18 tasks meet their acceptance text, with evidence in `PROGRESS_LOG.md`, one local commit per task (W-08).
- The client calls only `/api/v1`; no token in storage; Zod on every response and frame.
- Every screen: PNG layout and tokens, real API data only, all states, no illustrative value, masked PII.
- Host: new routes match the reviewed contract; the only schema change is the approved migration; existing Host tests pass.
- Python: the full Quality_Gate and destructive suite pass; the MCP contract SHA-256 stays `df6b40b0...4fdf0`; `contract:verify` 26 passed.
- No GitHub operation; `main`, `feat/phase3-data`, `feat/phase4-mcp-tools` and `feat/phase5-ml` unchanged.
- Expected progress: 251/306 (82.0%) if P6-01 and P6-02 also complete; 245/306 (80.1%) without them.

### 8.5 First implementation task

After authorisation: Checkpoint A (branch, baseline, spec), then **P6-03**. It is ready now (P2-02 is done), it fixes every data shape the backend and six screens depend on, and its acceptance requires the Project Owner's review before any backend work. P6-08 can start in parallel once W-05 is confirmed, because it touches only `client/**`.

## 9. Risks, blockers and decisions

### 9.1 Risks

| ID | Risk | Status | Effect | Handling |
|---|---|---|---|---|
| R6-1 | Phase 6 is 68 points, a third of it backend | Confirmed | Long cycle, many checkpoints | Order of section 8.2; screens wait for data APIs |
| R6-2 | "The Host is reused as is" versus new routes, an internal REST client, a migration and error codes | Confirmed | Host change surface | D10 already approves these; each change explained in the spec and limited to D10 |
| R6-3 | Refresh shares the 5-per-15-min login bucket | Confirmed | Users locked out by refresh loops or many tabs | Single-flight and cross-tab coordination; optional Host change (OD-P6-7) |
| R6-4 | Stitch HTML conflicts with the strict CSP (Tailwind CDN, Google Fonts) | Confirmed | Rework | Self-hosted fonts, local Tailwind build |
| R6-5 | Stitch content is illustrative and internally inconsistent; it shows full emails and wrong model facts | Confirmed | Fabricated data on screen | Replace with API data; omit controls without an API (OD-P6-12) |
| R6-6 | Partial development scoring (50 of 1,671) | Confirmed | Churn overview and histogram misleading | Full batch scoring (OD-P6-9) and per-item source (finding 5.1.1) |
| R6-7 | Model-metrics fields missing from the metadata | Confirmed | P6-04 cannot fill D10 exactly | OD-P6-10 |
| R6-8 | No CI run until after Phase 6 (W-08); the client CI job runs placeholders today | Confirmed | Late CI failures | Run every CI command locally; reconcile the job in P6-08 |
| R6-9 | Node versions: local 26.13.1, CI 24.x, foundation `>= 22.22.0`, current client `>= 20` | Confirmed | Build differences | Pin one engines range in P6-08; test with Node 24 if available |
| R6-10 | New dependencies under the 14-day rule (charts, fonts, MSW) | Inferred | Install delays or stale pins | Checked at P6-08 and P6-11 with recorded versions |
| R6-11 | Hosted LLM provider and key not available | Confirmed | P6-01 blocked; workspace runs on `local-rule` | OD-P6-5 |
| R6-12 | Real-Python CI needs PostgreSQL, MongoDB, the dataset and a model artifact built on Python 3.11 | Inferred | P6-02 heavy | OD-P6-6 |
| R6-13 | Python 3.11 not installed locally; IDE `git.autofetch` true; supervisor confirmation (R-12) pending | Confirmed (carried over) | As in Phase 5 | Unchanged unless the Project Owner decides |

### 9.2 Decisions needing Project Owner approval

| ID | Decision | Recommendation |
|---|---|---|
| OD-P6-1 | Phase 6 cycle scope | All 18 tasks in one cycle with the checkpoints of section 8.2; P6-01 and P6-02 may be marked Blocked if OD-P6-5 or OD-P6-6 cannot be met |
| OD-P6-2 | Branch base and W-05 | Confirm W-05. Under W-08, create local `feat/phase6-ui` from `feat/phase5-ml` (`0dfc80c`) instead of "a new branch from `develop`"; copy foundation files with `git show origin/feat/fe-foundation:<path>` from the local ref (no fetch); never edit or merge the foundation branch |
| OD-P6-3 | Design tokens and themes | Dark-only, using the `DESIGN.md` prose palette (`#0B0D12`, `#111520`, `#161B26`, `#232A3B`, `#3B82F6`, `#8B5CF6`) mapped onto the front-matter names used by `code.html`; Inter and JetBrains Mono self-hosted; drop the light theme (and its `localStorage` key) unless the Project Owner wants it |
| OD-P6-4 | Frontend dependencies | Keep the foundation stack after re-verification; keep TanStack Query; add Recharts (PRD stack), `@fontsource` packages for the two fonts and MSW (dev only); React Hook Form and Radix only if a screen needs them; all exact-pinned under the 14-day rule |
| OD-P6-5 | P6-01 hosted LLM | Project Owner chooses one supported provider (OpenAI, Groq, OpenRouter, Ollama, Gemini) and puts a real key in `host/.env`; otherwise P6-01 stays Blocked and the workspace uses `local-rule`, labelled as an offline baseline |
| OD-P6-6 | P6-02 CI conformance | A CI job that starts PostgreSQL and MongoDB services, builds the deterministic dataset, trains the model on Python 3.11 and runs `contract:verify`; counted Completed locally when the same commands pass locally, re-confirmed by CI after the GitHub boundary. Alternative: defer P6-02 |
| OD-P6-7 | Host changes | Approve: the `query_session_events` migration, the D10 routes, the internal REST client, `MODEL_UNAVAILABLE` and `INVALID_UPSTREAM_RESPONSE`, demo fixtures, per-user limits on the new GETs. Decide separately: a separate rate bucket for `/auth/refresh` (frontend O1) |
| OD-P6-8 | User administration contract (P6-07) | Define in P6-03: list users, create user with an admin-set initial password, change role, deactivate and reactivate (revoking refresh tokens); POST-only routes to keep the CORS method list; ADMIN only; an admin cannot demote or deactivate themselves |
| OD-P6-9 | Development scoring | Authorise one full development batch (all scorable customers) with the existing idempotent Batch_Scorer before P6-14 and P6-16 |
| OD-P6-10 | Model metrics source | P6-04 reads the committed metadata; `split.validation` becomes `null` with `cvFolds: 5`; feature-importance values come from a new machine-readable importance file written by the existing training command, or the field carries names only. No retraining and no artifact change |
| OD-P6-11 | REST contract refinements | Per-item `churnRiskSource`; client-side history filters over loaded pages; `/churn/model-metrics` as the dashboard model status for all roles, connectivity only for ADMIN; entity 404 documented |
| OD-P6-12 | Stitch elements without an API | Omit: remember device, Run Churn Scan, Retrain Model, notifications, export formats, Save Changes, live stream panel, ARR. Decide: client-side CSV export of displayed (masked) rows, yes or no |
| OD-P6-13 | Demo mode for business screens | Host demo fixtures per D10 so every screen works with `DEMO_FALLBACK_MODE=true`, always labelled |
| OD-P6-14 | GitHub boundary | After the Phase 6 final report, a separate authorisation for the first fetch, push and pull requests (one per phase or one for the lineage, plan 7.6) |
| OD-P6-15 | Academic supervisor (R-12) | Remains pending; nothing in Phase 6 claims it |

## 10. Preservation

- Only `docs/phase6/PHASE6_READINESS_REPORT.md` was created. No other file changed; nothing was committed.
- No GitHub operation (no fetch, pull, push, sync, publish, pull request or merge). `origin/feat/fe-foundation` was read through the existing local ref only.
- `main`, `feat/phase3-data`, `feat/phase4-mcp-tools` and `feat/phase5-ml` are unchanged. The MCP contract is unchanged.
- No database, configuration or dependency was touched; no server was started.

## 11. Final outcome (added at the Phase 6 final gate, 2026-12-26)

- 16 of the 18 tasks are Completed locally under W-08 (62 of 68 points, 91.2%); the project stands at 245 of 306 points (80.1%).
- P6-01 is Blocked Pending Provider Configuration (OD-P6-5): xAI was selected, but no rotated `XAI_API_KEY` is in `host/.env`, so `local-rule` stays active.
- P6-02 is Not Verified, Blocked Pending GitHub Authorization (OD-P6-6, OD-P6-14): the `python-conformance-ci` job is prepared and its steps pass locally on Python 3.12; it earns its points only after a GitHub Actions run passes.
- The REST contract 1.0.0 was approved in Stage 2 (P6-03). Still open at the final gate: OD-P6-5 (provider), OD-P6-14 (GitHub boundary), OD-P6-15 (academic supervisor) and the admin audit persistence decision.
- The MCP contract is unchanged (SHA-256 `df6b40b03e8e38a5a1219d6620bf8b7ea0c310bd96fc209a77935f6c1fe4fdf0`). No GitHub operation took place.
- Results, commits and limitations: `docs/phase6/PHASE6_FINAL_REPORT.md`.
