# DataMind REST contract (P6-03): Host `/api/v1` and Python `/internal/v1`

**Status: draft 1.0.0 for Project Owner review. Not implemented.** The machine-readable version is [`docs/contracts/rest-api-contract.json`](../contracts/rest-api-contract.json) (JSON Schema 2020-12). Where this page and the JSON differ, the JSON wins. `server/tests/test_rest_contract.py` checks the JSON. `docs/api/README.md` describes only what is implemented today; the routes below move there when Stage 2 implements them (D10 12.4).

Basis: `CONTRACT_DECISIONS.md` D10 (approved 2026-12-23), refined only where the Project Owner decided in the Phase 6 Stage 1 prompt. The MCP contract v1.1.0 is unchanged and the LLM never sees these routes.

## 1. Conventions

- **Who calls what.** The browser calls only the Host at same-origin `/api/v1`. Only the Host calls `/internal/v1/*`, with the per-request service token (HS256, `iss` `datamind-host`, `aud` `datamind-mcp`, the user's `sub` and `role`, at most 60 s), exactly as for `/mcp`.
- **Envelope.** Host responses use `{ success, data, meta: { traceId, instanceId?, timestamp }, error }`. The schemas describe `data`. Internal responses are the bare `data` object; internal errors are `{ code, message }`.
- **Strict and camelCase.** Every object refuses unknown keys, in requests and responses. Every `data` field is camelCase.
- **Queries.** The Host parses query strings into the types shown. A list value (for example `eventTypes`) is comma-separated.
- **`dataMode`.** Every business response carries `dataMode: 'live' | 'demo'`. `demo` appears only when the Host runs with `DEMO_FALLBACK_MODE=true`; the UI must label it. The demo fixture content is open (OD-P6-13).
- **Timeouts.** Host to Python uses `MCP_TIMEOUT_MS` (default 5 s) with one retry on a network error or a 5xx. An internal response that fails strict validation becomes `INVALID_UPSTREAM_RESPONSE` (502).
- **Privacy.** Customer emails are masked (`a***@example.com`). No response contains a password or hash, refresh token, secret, URL, connection string, file path, artifact checksum, library version, stack trace, driver message, raw health error, instance id or raw tool argument. Staff account emails appear only in the ADMIN user-administration routes and the caller's own `/auth/me`.

## 2. Endpoints

`new` = added in Stage 2; `existing` = implemented today and listed so the client has one source of shapes.

| Id | Method and path | Roles | Rate tier | Status | `data` |
|---|---|---|---|---|---|
| `auth.login` | `POST /auth/login` | public | login | existing | `AuthSessionData`; sets `dm_rt` |
| `auth.refresh` | `POST /auth/refresh` | refresh cookie | **refresh** | existing, tier changes | `AuthSessionData` |
| `auth.logout` | `POST /auth/logout` | refresh cookie | global | existing | `{ loggedOut: true }` |
| `auth.me` | `GET /auth/me` | all | global | existing | `{ user }` |
| `analytics.capabilities` | `GET /analytics/capabilities` | all | global | existing | `CapabilitiesData` |
| `analytics.query` | `POST /analytics/query` | all, per-tool RBAC | user, concurrent | existing | MCP contract `finalResponse`; SSE frames in `sse-protocol.md` |
| `analytics.sessions.list` | `GET /analytics/sessions` | all, own sessions | global | existing | `SessionListData` |
| `analytics.overview` | `GET /analytics/overview` | all | global | new | `OverviewData` |
| `customers.list` | `GET /customers` | all, field rules | global | new | `CustomerListData` |
| `customers.detail` | `GET /customers/{customerId}` | all, field rules | global | new | `CustomerDetailData` |
| `customers.activity` | `GET /customers/{customerId}/activity` | ADMIN, DATA_ANALYST | global | new | `CustomerActivityData` |
| `churn.predict` | `POST /churn/predict` | ADMIN, DATA_ANALYST | global | new | `ChurnPredictData` |
| `churn.overview` | `GET /churn/overview` | all, field rules | global | new | `ChurnOverviewData` |
| `churn.modelMetrics` | `GET /churn/model-metrics` | all | global | new | `ModelMetricsData` |
| `analytics.sessions.detail` | `GET /analytics/sessions/{sessionId}` | owner only | global | new | `SessionDetailData` |
| `analytics.sessions.trace` | `GET /analytics/sessions/{sessionId}/trace` | owner only | global | new | `SessionTraceData` |
| `system.status` | `GET /system/status` | ADMIN | global | new | `SystemStatusData` |
| `admin.users.list` | `GET /admin/users` | ADMIN | global | new | `AdminUserListData` |
| `admin.users.create` | `POST /admin/users` (201) | ADMIN | global | new | `{ user: AdminUser }` |
| `admin.users.setRole` | `POST /admin/users/{userId}/role` | ADMIN | global | new | `{ user: AdminUser }` |
| `admin.users.deactivate` | `POST /admin/users/{userId}/deactivate` | ADMIN | global | new | `{ user: AdminUser }` |
| `admin.users.reactivate` | `POST /admin/users/{userId}/reactivate` | ADMIN | global | new | `{ user: AdminUser }` |

All new routes use GET or POST, so the Host CORS method list (GET, POST, OPTIONS) stays as it is.

### 2.1 Query and body rules (summary)

- `analytics.overview`: `months` 1-24 (default 12), `activityDays` 7-90 (default 30).
- `customers.list`: `search` 1-100 characters (customer id prefix or company name, case-insensitive); filters `planTier`, `industry`, `region`, `status`, `churnRisk`; `sort` one of `customerId`, `companyName`, `monthlySpend`, `totalSpending`, `lastLoginDays`, `churnProbability`, `signupDate`; `order` `asc|desc`; `page` ≥ 1; `pageSize` 1-100 (default 25).
- `customers.activity`: `eventTypes` (1-9 of the nine contract types), `from`, `to` (ISO timestamps), `limit` 1-100 (default 50), opaque `cursor`.
- `churn.predict`: body `{ customerIds }`, 1-50 unique ids. Unknown and already-churned ids are returned in `notFound` (D3). Nothing is stored.
- `churn.overview`: `top` 1-50 (default 10).
- `admin.users.list`: `status` `active|inactive|all` (default all), `role`, `limit` 1-100 (default 50), `cursor`.
- `admin.users.create`: `{ email, password (8-128), role }`. `admin.users.setRole`: `{ role }`. Deactivate and reactivate: empty body.

### 2.2 Field rules (D10)

| Endpoint | VIEWER rule |
|---|---|
| `customers.list` | `items[].churnProbability` is `null`; `sort=churnProbability` is 403 `FORBIDDEN_ROLE` |
| `customers.detail` | `customer.churnProbability`, `churn.probability`, `churn.willChurn` are `null` |
| `customers.activity`, `churn.predict` | 403 `FORBIDDEN_ROLE` |
| `churn.overview` | `topAtRisk` is `null` |

VIEWER still sees the per-customer `churnRisk` band, as through `get_customer_metrics`.

### 2.3 Behaviour notes

- **Churn source with partial scoring.** The development store keeps its 50 stored predictions (Stage 1 decision). With a verified model active, `churnRiskSource` (list) and `source` (overview) are `model`; a customer without a stored prediction for that version, for example an already churned one, carries its Rule_V1 band and `churnProbability: null`. `probabilityHistogram` and `topAtRisk` cover stored predictions only. A per-item source is proposed under OD-P6-11 and not adopted.
- **Model metrics.** Every value is copied from the committed model metadata (`server/models/churn/<version>.json`); nothing is typed by hand. Without a model, `status` is `not_trained` and the other fields are `null` or empty (200, not an error). Approved refinements of D10: `split` is `{ train, test, cvFolds }` (no invented validation split); each candidate carries its cross-validation metrics (`prAucMean`, `prAucStd`, `rocAucMean`, `rocAucStd`, `threshold`, `accuracy`, `precision`, `recall`, `f1`); `featureImportance` lists the ranked feature names and the method only. No importance value is returned, because the metadata holds the ranked names only; adding measured values needs a machine-readable source (OD-P6-10 remainder).
- **Sessions.** Detail and trace are owner only; another user's or an unknown id is 404. `durationMs` is `finishedAt - createdAt`. `toolCalls` come from the session's audit rows, never with parameters. The trace holds the observable `progress` and `tool` payloads already sent over SSE plus one `completed` or `error` marker, at most 100 events (`truncated`), and `available: false` for sessions recorded before the migration. Final answers are never stored, so history cannot reopen a result.
- **System status (ADMIN).** Component states and latencies for `hostDatabase`, `redis`, `mcpServer`, `businessPostgres`, `mongodb`; dataset `asOfDate` and `datasetVersion`; model status and version; LLM provider (`local-rule` today), model name and whether it is configured. No error strings, URLs, keys, paths, instance ids or library versions. When Python is unreachable, the business components and model are `unknown` and the call still returns 200.
- **User administration (ADMIN only).** Users are deactivated and reactivated, never deleted. Deactivation sets `isActive: false` and revokes every refresh token of the user; `/auth/me` and refresh fail at once, other routes when the current access token expires (15 min by default). 422 `SEMANTIC_VALIDATION_ERROR` for changing one's own role, deactivating oneself, or demoting or deactivating the last active ADMIN. A duplicate email is 409 `RESOURCE_ALREADY_EXISTS`. Passwords are hashed with the Host's existing hasher and never returned or logged.

## 3. Rate limits

| Tier | Key | Default | Settings | Applies to |
|---|---|---|---|---|
| global | process or Redis | 1000 per 60 s | `RATE_LIMIT_GLOBAL_*` | every API request except health |
| login | client IP | 5 per 15 min | `RATE_LIMIT_AUTH_MAX`, `RATE_LIMIT_AUTH_WINDOW_MS` | `POST /auth/login` |
| **refresh (new)** | client IP | **30 per 15 min (proposed, for review)** | `RATE_LIMIT_REFRESH_MAX`, `RATE_LIMIT_REFRESH_WINDOW_MS` | `POST /auth/refresh` |
| user | user id | per minute: ADMIN 30, DATA_ANALYST 10, VIEWER 5 | `RATE_LIMIT_USER_*` | `POST /analytics/query` |
| concurrent | user id | 2 running questions | `MAX_CONCURRENT_QUERIES_PER_USER` | `POST /analytics/query` |

Today refresh shares the login bucket, so a refresh loop can lock a user out of logging in. The new bucket separates them; login keeps its settings.

## 4. Errors

The full table, with statuses, is `errors` in the JSON. New codes (D10): `MODEL_UNAVAILABLE` (503, a model-dependent call with no verified model) and `INVALID_UPSTREAM_RESPONSE` (502). `RESOURCE_NOT_FOUND` (404) now also means an unknown entity or another user's session; the client tells this apart from an unknown route by the route it called.

Internal errors and their Host mapping:

| Internal `code` | HTTP | Host `code` |
|---|---|---|
| `UNAUTHORIZED` | 401 | `MCP_UNAVAILABLE` (503) |
| `FORBIDDEN_ROLE` | 403 | `FORBIDDEN_ROLE` |
| `NOT_FOUND` | 404 | `RESOURCE_NOT_FOUND` |
| `INVALID_ARGUMENTS` | 400 | `INTERNAL_SERVER_ERROR` (the Host validated first, so this is a Host bug) |
| `MODEL_UNAVAILABLE` | 503 | `MODEL_UNAVAILABLE` |
| `UNAVAILABLE` | 503 | `MCP_UNAVAILABLE` |
| `TIMEOUT` | 504 | `MCP_UPSTREAM_TIMEOUT` |
| `INTERNAL_ERROR` | 500 | `MCP_UNAVAILABLE` |

## 5. Internal API (`/internal/v1`, Python, Host only)

| Id | Method and path | Roles (from the token) | `data` shared with |
|---|---|---|---|
| `internal.overview` | `GET /internal/v1/overview` | all | `analytics.overview` |
| `internal.customers.list` | `GET /internal/v1/customers` | all, field rules | `customers.list` |
| `internal.customers.detail` | `GET /internal/v1/customers/{customerId}` | all, field rules | `customers.detail` |
| `internal.customers.activity` | `GET /internal/v1/customers/{customerId}/activity` | ADMIN, DATA_ANALYST | `customers.activity` |
| `internal.churn.predict` | `POST /internal/v1/churn/predict` | ADMIN, DATA_ANALYST | `churn.predict` |
| `internal.churn.overview` | `GET /internal/v1/churn/overview` | all, field rules | `churn.overview` |
| `internal.models.churnMetrics` | `GET /internal/v1/models/churn/metrics` | all | `churn.modelMetrics` |
| `internal.status` | `GET /internal/v1/status` | ADMIN | part of `system.status` (`InternalStatusData`) |

Python applies the field rules itself from the token role, so a Host bug cannot widen access. It reuses the service layer of the MCP tools (one implementation per query) and the read-only runtime logins.

## 6. Client rules that follow from this contract

- Parse every envelope and `data` object with a schema derived from the JSON; reject anything else.
- Send the access token from memory; use `credentials: 'include'` only for `/auth/*`; on 401 run one shared refresh per tab and retry once.
- Show `dataMode = 'demo'` and `meta.demoFallbackMode = true` with a demo label.
- Show error messages mapped from `error.code`, plus `meta.traceId` as a reference id; never show `error.details` raw.
- Hide what the role cannot use, and still handle every 403.

## 7. Open items (not adopted; Project Owner decisions)

| Id | Effect on this contract if approved |
|---|---|
| OD-P6-10 (remainder) | `featureImportance[].importance` values from a machine-readable output of the existing training command |
| OD-P6-11 | Per-item `churnRiskSource` (customers, `topAtRisk`); client-side history filters (no list change); `churn.modelMetrics` as the dashboard model status for every role, connectivity for ADMIN only. (The entity-level 404 is already documented here, as D10 behaviour.) |
| OD-P6-12 | None on the contract; CSV export, if approved, is client-side over displayed (masked) rows |
| OD-P6-13 | The demo fixture content behind `dataMode: 'demo'` |
| OD-P6-8 details | Admin-set initial password; the last-active-ADMIN rule; a per-user rate tier for the new GETs and admin routes (currently global) |
