# Design: Phase 6, remaining Host APIs and the eight Stitch screens

## 1. Overview

```
Browser (client/, same origin)
  └─ /api/v1 ──▶ Host (Express)  ── existing: auth, RBAC, rate limits, envelope, sessions, audit, SSE agent
                   ├─ new D10 routes (P6-05, P6-06, P6-07)
                   ├─ Internal REST client (timeout, 1 retry, strict validation)
                   │     └─ /internal/v1/* ──▶ Python FastAPI (P6-04) ──▶ shared services ──▶ PostgreSQL, MongoDB, model
                   ├─ MCP client (unchanged) ──▶ /mcp
                   └─ Host PostgreSQL (+ query_session_events, P6-06)
```

The browser never reaches Python, MCP, an LLM or a database. The MCP contract v1.1.0 is unchanged; the LLM never sees the REST endpoints.

## 2. Screen-to-task mapping

Resolved from `TASK_BREAKDOWN.md` and the eight Stitch `code.html` files (text extracted with a read-only parser in Stage 1).

| Stitch folder | Screen | Task | Data sources (REST_Contract ids) | Stitch elements without an API (handled under OD-P6-12) |
|---|---|---|---|---|
| `login` | Login | P6-10 | `auth.login`, `auth.refresh`, `auth.me` | "Remember this device", "Forgot password?", "SOC 2 Type II Certified • End-to-End Encrypted MCP" |
| `ai_analytics_workspace` | AI Analytics Workspace | P6-12 | `analytics.query` (SSE), `analytics.capabilities`, `analytics.sessions.list` | "3 Data Sources Indexed", "Completed in 1.42s • 3 MCP Tools", fixed KPIs (142 accounts, $1.24M ARR, 84.2%, "XGBoost v3"), "Model Confidence: 0.94 AUC", the four invented accounts, the data-source panel with `churn_xgboost_v3`. The five suggested questions are static copy and may stay |
| `query_history` | Query History | P6-13 | `analytics.sessions.list`, `analytics.sessions.detail` | "142 Total Queries", "Reopen Result" (answers are not stored), server-side search and filters (OD-P6-11) |
| `execution_traces` | Execution Traces | P6-13 | `analytics.sessions.trace`, `analytics.sessions.detail`, live SSE | trace ids `TR-8942`, the fixed 10-stage pipeline with invented tool ids, PARAMETERS and OUTPUT PREVIEW blocks, "Context Tokens 2,480", "Claude 3.5 Sonnet", "v2.4.1" |
| `overview_dashboard` | Overview Dashboard | P6-14 | `analytics.overview`, `churn.overview`, `churn.modelMetrics`, `analytics.sessions.list` | named user and title, "LAST SYNC: 14s AGO", every KPI and delta, ARR, "MODEL: XGBOOST-CHURN-V4", "Predicted 30-day cohort risk", "LIVE STREAM" system activity, connectivity chips for non-admins (OD-P6-11) |
| `customer_analytics` | Customer Analytics | P6-15 | `customers.list`, `customers.detail`, `customers.activity` | "12,480 customer records synced", full emails, "Export CSV" (OD-P6-12), "Run Churn Scan", "ML Churn Risk Breakdown" per-driver percentages, "Spending History" (no monthly per-customer source in D10) |
| `churn_prediction` | Churn Prediction | P6-16 | `churn.overview`, `churn.modelMetrics`, `churn.predict` | "Model v4.2.1", "XGBoost Classifier · 30d Horizon", "Retrain Model", "Export CSV", the invented metrics (94.2% accuracy, 0.964 ROC-AUC), "SHAP Drivers" values, "Top Risk Driver" and "Recommended Retention Action" columns |
| `settings` | Settings | P6-17 (and the admin section of P6-07) | `auth.me`, `system.status` (ADMIN), `admin.users.*` (ADMIN) | full name (not stored), "ENTERPRISE ADMIN", notification toggles, "Vault KMS", TLS and SOC2 claims, "Enterprise LLM Gateway", "Claude 3.5 Sonnet / GPT-4o", application preferences, export format, "Save Changes". The Stitch file has **no user-administration section**; P6-07 adds one in the same visual language |

Shared across all screens: the seven-item sidebar (Overview, AI Analytics, Customer Analytics, Churn Prediction, Execution Traces, Query History, Settings) is kept; "MCP ENGINE v2.4", "PostgreSQL: Connected / MongoDB: Connected" chips and the static user card are Illustrative_Values.

The real model facts that replace Stitch values come from the committed metadata `server/models/churn/churn-rf-ds-6f4f387c9517-v1.json`: Random Forest, 90-day horizon, threshold 0.1808, medium from 0.0904, holdout PR-AUC 0.379 and ROC-AUC 0.906 on synthetic data, permutation importance.

## 3. REST contract design (P6-03)

- **Files.** `docs/contracts/rest-api-contract.json` (version `1.0.0-draft`, JSON Schema 2020-12 for every query, body and `data`, shared `$defs`, examples) and `docs/api/rest-contract.md` (prose). `docs/api/README.md` is updated only when the routes are implemented (D10 12.4).
- **Two layers.** `endpoints` (Host, browser-facing, in the envelope) and `internal` (Python, Host-only, bare `data`). Each internal endpoint names the Host endpoint whose `data` schema it shares, so there is one schema per shape.
- **Field rules.** Expressed per endpoint as `fieldRules` (role, field path, rule: `null` or `forbidden`), and checked in examples for VIEWER.
- **Errors.** One table of codes with HTTP status. New codes: `MODEL_UNAVAILABLE` 503 and `INVALID_UPSTREAM_RESPONSE` 502 (D10). Internal errors use a smaller `{code, message}` set mapped by the Host.
- **Rate limits.** Tiers `global`, `login` (existing ip bucket), `refresh` (new ip bucket), `user` (existing per-role bucket; also applied to the new data GETs), `concurrent`.
- **Approved refinements of D10.** `ModelMetricsData.split` = `{train, test, cvFolds}` (no validation split); `candidates[].crossValidation` replaces `candidates[].validation`; `featureImportance` carries ranked feature names and the method, with no values (the metadata holds names only; values need a separate decision). `SystemStatusData.llm.provider` reports the configured provider (`local-rule` today). User administration is added (ADMIN-only, POST actions, deactivation instead of deletion).
- **Kept as D10 pending decisions.** List-level `churnRiskSource` (OD-P6-11 proposes per item); session list without filters (OD-P6-11); `system.status` ADMIN-only, so no connectivity source for other roles (OD-P6-11); CSV export (OD-P6-12, client-side only, no contract effect); demo fixtures (OD-P6-13, `dataMode` already in every business response).
- **Tests.** `server/tests/test_rest_contract.py` (jsonschema is already a test dependency): schema validity, examples, strictness, camelCase, forbidden fields, error references, endpoint set, internal/Host schema sharing, MCP contract checksum.

## 4. Backend design (Stage 2, summary)

- **Python (P6-04).** `server/app/api/internal/` FastAPI router mounted at `/internal/v1`; a dependency verifies the service token with the existing `ServiceTokenVerifier`; handlers call new functions in the existing services (customer list with search, sort and pagination; overview aggregates; activity page; churn overview; model metrics from the loaded metadata). Import rules keep SQL in repositories.
- **Host (P6-05, P6-06, P6-07).** New route modules and controllers; an internal REST client next to the MCP client using `InternalTokenService`; Zod schemas generated from or checked against the REST_Contract; the `query_session_events` Prisma migration and a writer hooked into the existing SSE emitter; audit reads by `session_id`; repository additions `listUsers`, `updateRole`; a `refresh` rate-limit bucket (`RATE_LIMIT_REFRESH_MAX`, `RATE_LIMIT_REFRESH_WINDOW_MS`).

## 5. Frontend design (Stages 3 and 4, summary)

```
client/src/
  app/         router (lazy routes), shell (sidebar, header), guards, providers
  api/         fetch client, envelope and error types, schemas per endpoint, auth store (memory),
               refresh coordinator (single flight, BroadcastChannel), SSE reader (fetch + ReadableStream)
  features/    auth, workspace, history, traces, overview, customers, churn, settings, admin
  components/  tables, Recharts wrappers with table alternatives, KPI card, tool-call pill, chips,
               state views (loading, empty, error, forbidden, demo, model unavailable)
  styles/      tokens from DESIGN.md (dark only), self-hosted fonts
  test/        MSW handlers (tests only)
```

Tokens: the `DESIGN.md` prose palette (`#0B0D12`, `#111520`, `#161B26`, `#232A3B`, `#F3F4F6`, `#94A3B8`, `#3B82F6`, `#8B5CF6`, data palette) mapped onto the names the `code.html` files use. Fonts self-hosted; Tailwind built locally; the foundation's strict CSP kept.

## 6. Stage dependency map

```mermaid
flowchart LR
    S1[Stage 1: baseline, spec, P6-03 contract] --> R1{PO review}
    R1 --> S2[Stage 2: P6-04 Python internal REST, P6-05 Host data and status APIs, P6-06 session detail and trace, P6-07 user admin, refresh bucket]
    R1 --> S3[Stage 3: P6-08 foundation, P6-09 tokens and shell, P6-10 API client and Login, P6-11 components]
    S2 --> S4[Stage 4: P6-12 to P6-17 screens]
    S3 --> S4
    S4 --> S5[Stage 5: P6-18 accessibility and tests, P6-02 CI conformance (OD-P6-6), final gate]
    P601[P6-01 hosted LLM: deferred] -.-> S5
```

| Stage | Tasks | Needs | Unblocks |
|---|---|---|---|
| 1 | P6-03 | baseline | Stages 2 and 3 (contract review) |
| 2 | P6-04, P6-05, P6-06, P6-07, refresh bucket | Stage 1 review | Stage 4 data screens |
| 3 | P6-08, P6-09, P6-10, P6-11 | Stage 1 review; independent of Stage 2 | Stage 4 |
| 4 | P6-12, P6-13, P6-14, P6-15, P6-16, P6-17 | Stages 2 and 3 (P6-12 needs only Stage 3 and the existing query API) | Stage 5 |
| 5 | P6-18, P6-02, final gate | Stage 4 | GitHub boundary (separate authorisation) |

Stages 2 and 3 touch disjoint files (`server/`, `host/` versus `client/`); on the single branch they run one after the other, in the order the Project Owner chooses.

## 7. Open decisions carried into later stages

OD-P6-6 (P6-02 in CI), OD-P6-8 details (initial password handling, last-admin rule), OD-P6-10 remainder (a machine-readable source for feature-importance values), OD-P6-11, OD-P6-12, OD-P6-13, OD-P6-14, OD-P6-15. Exact wording is in `docs/phase6/PHASE6_READINESS_REPORT.md` section 9.2 and the Stage 1 report.
