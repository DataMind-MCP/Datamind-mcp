# Screens and their Stitch references (Phase 6)

Each screen follows the layout of its `design-preference/<folder>/code.html` reference (dark tokens, Inter and JetBrains Mono, the seven-item sidebar) and shows only data from validated Host responses. Stitch content that no API backs is omitted, never shown as real (OD-P6-12). Screenshots of the built screens against the real Host (1280 px, ADMIN) are written by `e2e/screens.spec.ts` to `client/test-results/screens/` for side-by-side review with each folder's `screen.png`.

| Stitch folder | Route | Task | Host endpoints | Built from the reference | Omitted (no API or data) |
|---|---|---|---|---|---|
| `login` | `/login` | P6-10 | `auth.login`, `auth.refresh` | Logo, title, tagline, card, work email, password with show/hide, "Sign in to Workspace" / "Authenticating…", grid background | "Forgot password?", "Remember this device", certification footer, radial gradient |
| `overview_dashboard` | `/` | P6-14 | `analytics.overview`, `churn.modelMetrics`, `analytics.sessions.list`, `system.status` (ADMIN) | KPI row (total, active, at risk, predicted churn rate), revenue area chart with current MRR, segmentation donut, activity trends, churn risk distribution with per-customer source, recent AI questions, model card, system status (ADMIN) | Greeting and title, "LAST SYNC", KPI deltas and progress bars, ARR and MRR/ARR toggle, "XGBOOST-CHURN-V4", "30-day cohort" (the model horizon is 90 days), "LIVE STREAM" activity, connectivity chips for other roles |
| `ai_analytics_workspace` | `/workspace` | P6-12 | `analytics.query` (SSE), `analytics.capabilities`, `analytics.sessions.list` | Composer, five suggested questions, "AI Analyst Response" card with status pill (real time and tool-call count), executive summary, chart and table from the answer, "MCP tool execution" panel with real tool calls | "3 Data Sources Indexed", fixed KPIs (142 accounts, $1.24M, 84.2 %, "XGBoost v3"), invented accounts, "Model Confidence 0.94 AUC", data-source pills with invented latencies |
| `query_history` | `/history` | P6-13 | `analytics.sessions.list` | Search, status filter (labelled: loaded page only), table of question, timestamp, status, duration, Previous/Next | "142 Total Queries", per-row tool count and data sources, date-range and source filters (no query parameters), "Reopen Result" (answers are not stored; "View trace" instead) |
| `execution_traces` | `/traces`, `/traces/:id` | P6-13 | `analytics.sessions.detail`, `analytics.sessions.trace` | Session selector, summary tiles (run time, tool calls, distinct tools, status), stage strip of the observed stages, timeline of stored events with tool status, duration and summary | `TR-` trace ids, fixed 10-stage pipeline, PARAMETERS and OUTPUT PREVIEW, context tokens, model name and version (never returned) |
| `customer_analytics` | `/customers` | P6-15 | `customers.list`, `customers.detail`, `customers.activity` | Search, segment/industry/region/status/risk filters and sort (Host-side), paginated table, risk with per-customer source, detail panel (spending, tickets, subscription, churn, recent activity), "Export CSV" (masked, current page) | "Run Churn Scan", "ML Churn Risk Breakdown" per-driver percentages, "Spending History", subscription filter, record-sync count, full emails |
| `churn_prediction` | `/churn` | P6-16 | `churn.overview`, `churn.modelMetrics`, `churn.predict` | KPI row (evaluated, high, medium, low), probability distribution (stored predictions), model performance (real holdout metrics, synthetic-data and calibration notices), ranked features (names and method), ranked at-risk customers with id filter and "Export CSV", on-demand scoring | "XGBoost Classifier · 30d Horizon", "Model v4.2.1", "Retrain Model", "HEALTHY", invented metrics, SHAP values, "Top Risk Driver", "Recommended Retention Action" |
| `settings` | `/settings` | P6-17 | `analytics.capabilities`, `system.status` (ADMIN), `admin.users.*` (ADMIN) | Account, analytics configuration, service connectivity (ADMIN), user administration in the same visual language (ADMIN) | Full name, "ENTERPRISE ADMIN", notification toggles, application preferences, export format, Vault/TLS/SOC2 claims, "Enterprise LLM Gateway", "Claude 3.5 Sonnet / GPT-4o", "Save Changes", audit history (logs only, no table) |

## States on every screen

Loading (skeletons or loading state), empty (accurate message, never zeros), safe error (mapped message and reference id, retry for transient errors), permission denied (403 or a role field rule), demo (shell notice from capabilities plus the response's `dataMode` badge) and, where model data appears, model unavailable.

## Contract gaps recorded in Stage 4

- The SSE stream carries no session id. A workspace answer is linked to its session by matching the stored (masked) title in the refreshed session list; with no match the card links to Query History.
- Answers are not stored, so past answers cannot be reopened; traces show the observable steps only.
- The session list has no tool count, data source or filter parameters (OD-P6-11).
- The customer list has no subscription filter; there is no per-customer spending history or per-driver churn explanation.
- Feature-importance values are not in the model metadata (OD-P6-10).
- Admin changes are audit events in the Host logs only; there is no audit table to list.

## P6-18 acceptance (responsive, accessibility, three roles)

Recorded on 2026-12-26 against the real Host (4010) with the Python MCP server (8010), and against a demo Host (4011, `DEMO_FALLBACK_MODE=true`, Python stopped).

- Widths: 375, 768, 1024 and 1280 px on every screen, with no horizontal overflow. Below 1024 px the sidebar is a drawer.
- axe (WCAG 2.2 AA): 0 violations at all four widths on every screen for every role, live and demo, and on Login. The Overview and Churn charts each have a working "Show data table" alternative.
- Keyboard: the skip link moves focus to the main region; the sidebar is reachable in order; focus moves to the main region after navigation; focus is trapped in the 768 px drawer and in the admin dialogs and returns to the trigger. Text inputs show a visible focus ring (`focus:outline-none` had cancelled `focus-visible` under Tailwind 4; `src/styles/focus.test.ts` guards the sources).
- Roles (`e2e/acceptance.spec.ts`, `e2e/screens.spec.ts`): DATA_ANALYST and ADMIN get 10 stored trace frames with `get_customer_metrics` > `search_activity_logs` > `predict_churn`; VIEWER gets 7 frames with `get_customer_metrics` only. Customers shows 2,000 in total; the high-risk page has 25 rows and its CSV equals the visible masked rows. Own-account admin changes return 422 `SELF_*` for ADMIN and 403 for DATA_ANALYST and VIEWER. Cancel and both interruption cases end in a final state and can be retried; Query History shows the cancelled state (it polls every 2 s while a session is running).
- Demo: `e2e/screens.spec.ts` with `E2E_HOST_MODE=demo` passes for the three roles, with the demo notice on every screen.
- Fault runs (skipped unless enabled): `E2E_OUTAGE=1` checks 503 `MCP_UNAVAILABLE`, the safe message and "Try again". `E2E_TOOL_TIMEOUT=1` runs with the Host's `MCP_TIMEOUT_MS=100` and checks a real `get_customer_metrics` timeout on the card and in the stored trace. Precondition: run it against a warm Python server; on a cold start, tool discovery took about 1.2 s and the first try failed before any tool call.
- Session linkage limitation: the SSE stream carries no session id. The workspace links an answer to its Host session by the exact or masked title; two identical questions within 5 minutes are told apart only by creation time and the set of sessions already linked. The masked-title path is covered by unit tests only.
- Audit limitation: admin changes are structured Host log events only, not persisted; no audit history is shown.

## Phase 6 final gate (2026-12-26)

The suites were run again at the final gate on `bd52a53`: live (Host 4010, Python 8010) `screens` 3 passed, `auth` 3 passed, `login` 7 passed, `acceptance` 3 passed and 2 skipped (the opt-in fault cases); demo (Host 4011, Python stopped) `screens` 3 passed; offline Playwright 17 passed and 11 skipped; axe 0 violations as above. The full record is in `docs/phase6/PHASE6_FINAL_REPORT.md`.
