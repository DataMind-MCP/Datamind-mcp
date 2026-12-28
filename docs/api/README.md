# DataMind Host API (for the React dashboard)

Everything a frontend needs to talk to the Node.js Host. The streaming protocol for analytics answers is in [sse-protocol.md](sse-protocol.md). Response examples below come from a real run of `npm run smoke:dev` in demo mode (2026-12-20, VIEWER account); the full redacted capture is in [samples.demo.json](samples.demo.json). Tokens, ids and machine names are replaced by `<redacted>`, `<uuid>` and `<instance-id>`.

## 1. Basics

- **Base URL:** `http://localhost:4000/api/v1` in development (`PORT` and `API_PREFIX` in `host/.env`).
- **Format:** JSON in and out (`Content-Type: application/json`), bodies up to 15 kB.
- **CORS:** only origins listed in `CORS_ORIGIN` (comma-separated, exact match; the Vite default is `http://localhost:5173`). Credentials are allowed, so the refresh cookie works cross-origin. Allowed request headers: `Authorization`, `Content-Type`, `Accept`, `X-Correlation-ID`.
- **Tracing:** every response has `X-Correlation-ID`. You may send your own (8-128 characters of `A-Z a-z 0-9 . _ : -`); anything else is replaced by a UUID. Quote it in bug reports.

### Envelope

Every JSON response, success or error, has the same shape:

```json
{
  "success": true,
  "data": { "...": "..." },
  "meta": { "traceId": "<uuid>", "instanceId": "<instance-id>", "timestamp": "2026-12-20T13:13:07.124Z" },
  "error": null
}
```

On failure `success` is `false`, `data` is `null` and `error` is `{ "code": "...", "message": "...", "details"?: ... }`. Use `code` for logic and `message` for display; `details` is safe to show or log. No stack traces, SQL or internal URLs ever appear.

## 2. Authentication

1. `POST /auth/login` with email and password. The response contains a 15-minute **access token**, and sets the **refresh token** as an `httpOnly` cookie `dm_rt` (path `/api/v1/auth`, `SameSite=Lax` in development, `Strict` + `Secure` in production). JavaScript cannot read the cookie; that is intended.
2. Send `Authorization: Bearer <accessToken>` on every other request. Keep the access token in memory, not in `localStorage`.
3. When a request returns `401`, call `POST /auth/refresh` **with credentials** (`fetch(..., { credentials: 'include' })`). The cookie is rotated and a new access token returned. If refresh also returns 401, send the user to login.
4. `POST /auth/logout` (with credentials) revokes the refresh token and clears the cookie.

Refresh tokens rotate on every use. Reusing an old one revokes the whole session family (`TOKEN_REUSE_DETECTED`); several tabs refreshing at the same moment are tolerated for 5 seconds.

### `POST /auth/login`

Request: `{ "email": "viewer@datamind.com", "password": "..." }` (password 8-128 characters). Rate limited per IP (default 5 attempts per 15 minutes).

Response `200` (real, redacted):

```json
{
  "success": true,
  "data": {
    "user": { "id": "<uuid>", "email": "viewer@datamind.com", "role": "VIEWER" },
    "accessToken": "<redacted>",
    "tokenType": "Bearer",
    "accessTokenExpiresAt": "2026-12-20T13:28:07.000Z"
  },
  "meta": { "...": "..." },
  "error": null
}
```

Errors: `401 UNAUTHORIZED` (wrong email or password, same message for both), `400 SYNTACTIC_VALIDATION_FAILED`, `429 RATE_LIMIT_EXCEEDED`.

### `POST /auth/refresh`, `POST /auth/logout`

No body (or `{}`); the cookie carries the token. Refresh returns the same `data` as login. Logout returns `{ "loggedOut": true }`.

### `GET /auth/me`

Response `200`: `{ "user": { "id": "<uuid>", "email": "viewer@datamind.com", "role": "VIEWER" } }`. Read from the database, so a deactivated account gets `401` immediately.

## 3. Roles and tools

| Role | Tools the agent may use |
|---|---|
| `VIEWER` | `get_customer_metrics`, `retrieve_domain_context`, `describe_data_source`, `analyze_metric` |
| `DATA_ANALYST` | all 6: also `search_activity_logs`, `predict_churn` |
| `ADMIN` | all 6 |

A run on an external source uses `describe_data_source`, `analyze_metric` and `retrieve_domain_context` only (MCP 1.3.0).

Ask `GET /analytics/capabilities` instead of hard-coding this table.

## 4. Analytics

### `GET /analytics/capabilities`

What this user may do and how this instance runs. Call it after login; use `mode`/`demoFallbackMode` to show the **demo badge**.

Response `200` (real):

```json
{
  "role": "VIEWER",
  "allowedTools": ["get_customer_metrics", "retrieve_domain_context"],
  "mode": "demo",
  "demoFallbackMode": true,
  "llmProvider": "local-rule",
  "contractVersion": "1.2.0",
  "limits": { "maxQuestionChars": 8000, "maxQuestionTokens": 1000, "maxAgentSteps": 4, "streamTimeoutMs": 90000, "maxRows": 50, "maxDateRangeDays": 365 }
}
```

- `mode`: `demo` = built-in sample data, `live` = the real MCP server. Every answer also carries `meta.demoFallbackMode`; trust that per-answer flag.
- `llmProvider`: `openai`, `groq`, `openrouter`, `ollama`, `gemini`, `xai`, `anthropic`, or `local-rule` (an offline keyword engine, no model; label it as such). `xai` and `anthropic` are configured by an ADMIN in Settings → AI Providers, not through `LLM_PROVIDER` (REST contract 1.1.0).
- `llmModel` (optional, string or null, REST contract 1.1.0): the active model. Not returned yet; treat a missing field as unknown.
- Answers (MCP contract 1.2.0) may carry `meta.modelId`, the model that answered.

### `POST /analytics/query`

Ask one question. Request body:

| Field | Type | Rules |
|---|---|---|
| `prompt` | string | required, 1-8000 characters, within the token budget (~1000 tokens) |
| `dateRange` | `{ "startDate": "YYYY-MM-DD", "endDate": "YYYY-MM-DD" }` | optional; at most 365 days; start not after end; start not in the future |
| `limit` | integer | optional, 1-50 |
| `tools` | string[] | optional; restrict the agent to these tools; each must be allowed for the role |

Two response modes, chosen by the `Accept` header:

- `Accept: text/event-stream`: a stream of progress events and a final `result` event. **Use this in the dashboard.** See [sse-protocol.md](sse-protocol.md).
- anything else: one JSON envelope whose `data` is the final result (same shape as the `result` event).

Errors before any answer starts are normal JSON in both modes (status codes in section 6).

#### The result object

```json
{
  "summary": "Found 5 customers (enterprise) with total monthly spend of 36,900 (average 7,380).",
  "tableData": {
    "columns": [{ "key": "customer_id", "label": "Customer" }, { "key": "monthly_spend", "label": "Monthly spend" }],
    "rows": [{ "customer_id": "CUST-0001", "monthly_spend": 8400 }]
  },
  "chartConfig": { "type": "bar", "title": "Monthly spend by customer", "xKey": "company_name", "yKeys": ["monthly_spend"] },
  "executionTrace": [{ "step": 1, "tool": "get_customer_metrics", "status": "success", "durationMs": 51, "summary": "5 customers returned" }],
  "meta": { "demoFallbackMode": true, "llmProvider": "local-rule" }
}
```

(Shortened to 2 of 9 columns and 1 of 5 rows; `samples.demo.json` has the full result.)

- `summary`: the model's text. Figures it could not tie to tool data are marked ` [unverified]`; show that marker, do not hide it.
- `tableData` / `chartConfig`: built by the Host from tool results, never by the model. Either may be `null`. `chartConfig.xKey` and `yKeys` always name columns of `tableData`. `type` is `bar`, `line`, `pie`, `area` or `scatter`.
- `executionTrace`: one entry per tool call the model asked for. `status` is `success`, `error`, `timeout`, `denied` (role not allowed) or `invalid` (unknown tool or bad arguments). Show it as the "what the system did" panel; it never contains raw arguments.
- `meta.demoFallbackMode: true` means sample data: always show the demo label.

### `GET /analytics/sessions`

The caller's own past questions, newest first. Every role sees only its own sessions. Query: `limit` (1-50, default 20), `cursor` (the `nextCursor` of the previous page).

Response `200` (real):

```json
{
  "items": [
    {
      "id": "<uuid>",
      "question": "Total monthly spend for enterprise customers",
      "status": "completed",
      "errorCode": null,
      "createdAt": "2026-12-20T13:13:07.135Z",
      "finishedAt": "2026-12-20T13:13:07.307Z"
    }
  ],
  "nextCursor": null
}
```

- `question` is stored masked (emails as `j***@acme.com`, cards as `[CARD ****1111]`, SSNs, phones and keys removed), cut to 255 characters.
- `status`: `running`, `completed`, `failed` (with `errorCode`, e.g. `AGENT_DEADLINE_EXCEEDED`) or `aborted` (`CLIENT_DISCONNECTED`, `SERVICE_UNAVAILABLE` on shutdown).

### `GET /analytics/sessions/{sessionId}` (P6-06)

The caller's own session: the summary fields above plus `durationMs` (`finishedAt - createdAt`, `null` while running) and `toolCalls` (`tool`, `status`, `durationMs`, `at`, oldest first, at most 50, from the audit log; never the arguments). Owner only, for every role including ADMIN: another user's or an unknown id is `404 RESOURCE_NOT_FOUND`; a malformed id or any query key is `400`.

### `GET /analytics/sessions/{sessionId}/trace` (P6-06)

The stored observable trace: `{ sessionId, status, available, truncated, events }`. `events` are the `progress` and `tool` payloads the SSE stream sent (each with `seq` and `at`), then one `completed` or `error` marker (`status` and `code` only). At most 100 events; `truncated: true` when later ones were dropped. Sessions recorded before the trace existed return `available: false` and no events. Never stored: the question, the answer, model text, tool arguments or error messages. Same owner-only rule as the detail. Schemas: `SessionDetailData` and `SessionTraceData` in [rest-api-contract.json](../contracts/rest-api-contract.json).

### Dashboard data (P6-05)

| Route | Roles | `data` |
|---|---|---|
| `GET /analytics/overview?months&activityDays` | all | `OverviewData` |
| `GET /customers?search&planTier&industry&region&status&churnRisk&sort&order&page&pageSize` | all (VIEWER: no probability, no `sort=churnProbability`) | `CustomerListData` |
| `GET /customers/{customerId}` | all (VIEWER: no probability, no `willChurn`) | `CustomerDetailData` |
| `GET /customers/{customerId}/activity?eventTypes&from&to&limit&cursor` | ADMIN, DATA_ANALYST | `CustomerActivityData` |
| `POST /churn/predict` `{ customerIds }` | ADMIN, DATA_ANALYST | `ChurnPredictData` |
| `GET /churn/overview?top` | all (VIEWER: `topAtRisk` null) | `ChurnOverviewData` |
| `GET /churn/model-metrics` | all | `ModelMetricsData` |
| `GET /system/status` | ADMIN | `SystemStatusData` |

Shapes and limits: [rest-contract.md](rest-contract.md) and [rest-api-contract.json](../contracts/rest-api-contract.json).

- **Sources.** Live mode (`DEMO_FALLBACK_MODE=false`): the Host calls Python `/internal/v1` at the origin of `FAST_MCP_SERVER_URL`, with a fresh service token per attempt carrying the user's role; `MCP_TIMEOUT_MS` per attempt, one retry on a network error or a transient 5xx; every answer is checked strictly against the contract (otherwise `502 INVALID_UPSTREAM_RESPONSE`). Demo mode (`DEMO_FALLBACK_MODE=true`): deterministic fixtures from the 12 demo customers (as-of 2026-11-30), `dataMode: 'demo'`; Python is not called and nothing is stored. The two are never mixed.
- **Demo churn.** Demo bands and probabilities come from the fixed demo formula `demo-logistic-v1`, which is not a trained model, so demo `model-metrics` reports `not_trained` and demo `system/status` shows the business stores as `unknown`.
- **Churn source.** Each customer row carries `churnRiskSource`: `model` (stored prediction of the active model) or `rule` (Rule_V1 band, `churnProbability: null`).
- **Errors.** `MODEL_UNAVAILABLE` (503) when predicting without an active model; `RESOURCE_NOT_FOUND` for an unknown customer; `MCP_UNAVAILABLE` (503) or `MCP_UPSTREAM_TIMEOUT` (504) when the data service is down or slow; `SEMANTIC_VALIDATION_ERROR` (422) for activity `from` after `to`; a cursor not issued by the server is `400`. A repeated query key keeps its last value (existing `hpp` protection). No upstream text is ever forwarded.
- **System status (ADMIN).** Component state and latency for `hostDatabase`, `redis`, `mcpServer` (Host health checks) and `businessPostgres`, `mongodb` (Python); dataset and model; LLM provider and model. When Python is unreachable the business components and model are `unknown` and the call still returns 200. `/health/ready` is unchanged and stays the orchestration probe; the UI uses `/system/status`.

### User administration, ADMIN only (P6-07)

| Route | Body | Result |
|---|---|---|
| `GET /admin/users` | query `status` (`active`, `inactive`, `all`; default all), `role`, `limit` 1-100 (default 50), `cursor` | `{ items: AdminUser[], nextCursor }`, oldest first |
| `POST /admin/users` | `{ email, password (8-128), role }` | `201 { user }`; email trimmed and lowercased; password hashed with the Host hasher (Argon2id), never returned or logged; duplicate email `409 RESOURCE_ALREADY_EXISTS` |
| `POST /admin/users/{userId}/role` | `{ role }` | `{ user }`; applies from the user's next access token (every refresh re-reads the role) |
| `POST /admin/users/{userId}/deactivate` | `{}` or none | `{ user }`; revokes every refresh token: refresh and `/auth/me` fail at once, login is refused; an access token already issued works on other routes until it expires (`JWT_ACCESS_EXPIRES_IN`, 15 min by default). Idempotent |
| `POST /admin/users/{userId}/reactivate` | `{}` or none | `{ user }`; the user logs in again with their password. Idempotent |

`AdminUser` is `{ id, email, role, isActive, createdAt, updatedAt }`; never a password hash. There is no delete. `422 SEMANTIC_VALIDATION_ERROR` (`details.issues[0].code`): `SELF_ROLE_CHANGE`, `SELF_DEACTIVATION`, `LAST_ACTIVE_ADMIN` (the check and the write are one locked transaction, so two admins demoting each other cannot both succeed). Unknown user `404`; DATA_ANALYST and VIEWER `403`. Every change writes one structured audit log event (`event: admin_user_created | admin_user_role_changed | admin_user_deactivated | admin_user_reactivated`, with actor id, target id, change and trace id; no email or password).

### External data sources (REST 1.2.0, MCP 1.3.0)

The exact schemas are in `docs/contracts/rest-api-contract.json` (`admin.dataSources.*`, `analytics.dataSources`); the guides are in `docs/guides/`.

- `GET /analytics/data-sources` (every role): `{ items: SelectableSource[] }`, the internal dataset first, then the active external sources the caller is granted (ADMIN: all active). Each item has `id` (`internal` or a UUID), `label`, `kind`, `capabilities`, `aiProcessing`. No settings or health details.
- `POST /analytics/query` accepts an optional `dataSourceId` (`internal` or a source UUID). Before any LLM or tool call the Host checks the grant (`403 FORBIDDEN_SOURCE`, also for unknown ids), the status (`403 SOURCE_DISABLED`, `503 SOURCE_UNAVAILABLE`), the guard triggers (`503 SOURCE_STORAGE_UNAVAILABLE`) and loads the current versions into Python. The run then uses `describe_data_source`, `analyze_metric` and `retrieve_domain_context` only.
- The final answer's `meta.dataSource` (optional) is `{ kind: 'external', id, label, mappingVersion, asOf }` for an external run; absent for the internal dataset.
- `GET /analytics/sessions` and the session detail carry `dataSource`: `null` for internal sessions, otherwise `{ id, label, kind, connectionVersion, mappingVersion, asOf }` recorded at run start (a removed source is labelled "Removed data source").
- ADMIN: `GET/POST /admin/data-sources`, `GET/DELETE /admin/data-sources/{id}`, `POST …/connection-versions`, `…/test`, `…/disable`, `…/enable`, `…/discover`, `GET …/discoveries/{discoveryId}`, `POST …/preview` (`Cache-Control: no-store`), `…/mapping-versions`, `…/mapping-versions/{version}/validate`, `…/mapping-versions/{version}/test`, `…/activate`, `PUT …/grants`, `PUT …/ai-processing`. Passwords are accepted only in create and connection-version bodies and never returned.

## 5. Health

| Endpoint | Auth | Meaning |
|---|---|---|
| `GET /health/live` | none | the process is up (`200 { "status": "alive", "uptimeSeconds": n }`) |
| `GET /health/ready` | none | dependencies; `200` when ready, `503 SERVICE_UNAVAILABLE` with the same report in `error.details` when not |

Readiness report (real, demo mode, Redis not running locally):

```json
{
  "status": "ready",
  "components": {
    "postgres": { "status": "up", "critical": true, "latencyMs": 258 },
    "redis": { "status": "down", "critical": false, "latencyMs": 0, "error": "status=reconnecting" },
    "mcp_server": { "status": "up", "critical": true, "latencyMs": 0 }
  },
  "info": { "mcpMode": "demo" }
}
```

Redis is not critical: without it rate limits are per process. In live mode `mcp_server` pings the real MCP server.

## 6. Errors

| HTTP | `code` | When | What the UI should do |
|---|---|---|---|
| 400 | `SYNTACTIC_VALIDATION_FAILED` | wrong body/query shape; `details.issues[]` has `path`, `code`, `message` | show field errors |
| 400 | `MALFORMED_REQUEST` | body is not valid JSON | bug in the client |
| 400 | `PROMPT_INJECTION_DETECTED` | the question matched the prompt firewall; `details.rules` lists rule ids | ask the user to rephrase |
| 400 | `INJECTION_DETECTED` | SQL/NoSQL syntax in a field | ask the user to rephrase |
| 401 | `UNAUTHORIZED` | no/expired/invalid access token, or inactive account | refresh once, then login |
| 401 | `TOKEN_REUSE_DETECTED` | an old refresh token was replayed | force login |
| 403 | `FORBIDDEN_ROLE` | a requested tool is not allowed for the role | hide that option |
| 404 | `RESOURCE_NOT_FOUND` | unknown route | bug in the client |
| 413 | `PAYLOAD_TOO_LARGE` | body over 15 kB | shorten the question |
| 422 | `SEMANTIC_VALIDATION_ERROR` | business rules: date range, limit, token budget; `details.issues[]` | show the issue |
| 422 | `AGENT_MAX_STEPS_EXCEEDED` | no answer within `maxAgentSteps`; `details.maxSteps` | suggest a narrower question |
| 429 | `RATE_LIMIT_EXCEEDED` | too many requests; `details.scope` is `global`, `ip` or `user` | wait `Retry-After` seconds |
| 429 | `CONCURRENT_QUERY_LIMIT` | the user already has 2 questions running (`details.limit`) | wait for one to finish |
| 500 | `INTERNAL_SERVER_ERROR` | bug; message is generic | show a generic error with the trace id |
| 502 | `LLM_UPSTREAM_ERROR` | the LLM provider failed; `details.provider` | retry later |
| 502 | `MCP_TOOL_EXECUTION_FAILED`, `INVALID_TOOL_RESULT` | appear in `executionTrace`, rarely as the request status | none (the answer continues without that data) |
| 503 | `MCP_UNAVAILABLE` | live mode and the MCP server is down; `Retry-After: 5` | "analytics engine unavailable" |
| 503 | `DATABASE_UNAVAILABLE` | database down; `Retry-After: 5` | retry later |
| 503 | `AUDIT_UNAVAILABLE` | audit log could not be written (strict mode) | retry later |
| 503 | `SERVICE_UNAVAILABLE` | instance shutting down or request timed out | retry |
| 504 | `AGENT_DEADLINE_EXCEEDED` | the whole question passed `streamTimeoutMs` | suggest a narrower question |
| 504 | `LLM_UPSTREAM_TIMEOUT`, `MCP_UPSTREAM_TIMEOUT` | an upstream call timed out | retry later |

## 7. Rate limits

| Tier | Applies to | Default |
|---|---|---|
| global | every API request except health | 1000 per minute (shared through Redis; per process while Redis is down); headers only on 429 |
| login (ip) | `POST /auth/login` | 5 per 15 minutes per IP (`RATE_LIMIT_AUTH_*`) |
| refresh (ip) | `POST /auth/refresh` | 30 per 15 minutes per IP, a separate bucket (`RATE_LIMIT_REFRESH_*`, P6-07) |
| user | `POST /analytics/query` | per minute: VIEWER 5, DATA_ANALYST 10, ADMIN 30 |
| concurrent | `POST /analytics/query` | 2 running questions per user |

`ip` and `user` responses carry `X-RateLimit-Limit`, `X-RateLimit-Remaining` and `X-RateLimit-Reset` (seconds until reset). A `429` carries `Retry-After` (seconds). All values are configurable in `host/.env`.