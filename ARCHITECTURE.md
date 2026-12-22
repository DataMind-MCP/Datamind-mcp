# DataMind MCP: Architecture

Last updated: 2026-12-22. Status: **proposed**. Items marked *(exists)* are in the repository today. Items marked *(planned)* are not built. Items tied to an open decision (D-xx) are listed in `IMPLEMENTATION_PLAN.md` section 4.

## 1. Components and responsibilities

| Component | Location | Responsibility | Must not |
|---|---|---|---|
| React client *(scaffold planned)* | `client/` | Screens, auth state, SSE consumption, charts and tables from API data | Hold secrets, call the LLM, call MCP, or contain hard-coded business numbers |
| Node host | `host/` *(exists)* | REST API, authentication, RBAC, validation, rate limits, LLM orchestration, MCP client, audit, sessions, response composition, demo fallback | Connect to the business databases, expose raw tool output to the LLM unmasked |
| LLM provider | external | Understand the question, choose tools and parameters, write the summary from tool results | Receive credentials, run SQL, bypass RBAC |
| MCP client | `host/src/infrastructure/mcp/` *(mock exists, live planned)* | Discover tools, call tools and read resources over MCP, sign the internal token, enforce timeouts, validate results | Retry without bound, return mock data in live mode |
| Python service | `server/` *(skeleton exists)* | FastAPI app that serves `/health`, the MCP endpoint, and (D-03) internal REST routes | Accept calls without a valid internal token |
| FastMCP tools and resources | `server/app/tools`, `server/app/resources` *(planned)* | Typed, validated, read-only operations and read-only context | Execute free-form SQL or raw MongoDB operators |
| Services and repositories | `server/app/services`, `server/app/repositories` *(planned)* | Business logic, parameterized queries, allowlists, limits, masking | Be bypassed by tools or REST routes (one implementation, two entry points) |
| ML pipeline | `ml/` and `server/app/models` *(planned)* | Train and evaluate offline; load the artifact and predict online | Retrain in production (out of PRD scope) |
| PostgreSQL | Compose / AWS *(planned)* | Database `datamind` (host: users, tokens, sessions, audit) and database `datamind_business` (D-02: business data) | Be reachable from the internet |
| MongoDB | Compose / Atlas *(planned)* | `activity_events` | Accept writes from analytics tools |
| Redis (optional) | Compose *(host code exists)* | Shared rate-limit store when running more than one host instance | Be required for the MVP |

## 2. System context

```mermaid
flowchart LR
    U[User: manager or analyst] --> C[React client<br/>Vite, Tailwind, Recharts]
    C -- "HTTPS REST + SSE<br/>JWT access token" --> H

    subgraph Host[Node.js host - Express, TypeScript]
        H[API layer<br/>auth, RBAC, validation,<br/>rate limits]
        O[Agent orchestrator<br/>tool loop, deadline,<br/>masking, audit]
        M[MCP client]
        H --> O --> M
    end

    O -- "chat completions<br/>masked question, tool schemas,<br/>masked tool data" --> L[(LLM provider)]
    M -- "MCP over HTTP<br/>60 s HS256 internal token" --> S

    subgraph Py[Python service - FastAPI]
        S[FastMCP server<br/>4 tools, 4 resources]
        R[Internal REST routes<br/>dashboard reads - D-03]
        SV[Services and repositories<br/>allowlists, limits, masking]
        ML[Churn model<br/>joblib pipeline]
        S --> SV
        R --> SV
        SV --> ML
    end

    H -. "internal token" .-> R
    SV -- "read-only role" --> PG[(PostgreSQL<br/>datamind_business)]
    SV -- "read-only user" --> MG[(MongoDB<br/>activity_events)]
    H -- "Prisma" --> HPG[(PostgreSQL<br/>datamind: users, sessions, audit)]
```

Trust boundaries: browser to host (untrusted client, JWT), host to LLM (untrusted model output, every tool call re-validated and re-authorized), host to Python (service-to-service token), Python to databases (read-only credentials). The LLM never receives credentials and never reaches a database.

## 3. Request-response flow for a natural-language question

1. The user types a question in the AI Analytics workspace.
2. The client sends `POST /api/v1/analytics/query` with `Authorization: Bearer <access token>` and `Accept: text/event-stream`.
3. The host checks rate limits, the JWT, request shape (Zod), RBAC for any requested tools, the injection guard, and semantic limits (date range at most 365 days, result limit at most 50). Errors at this stage are plain JSON, before the stream opens.
4. The host masks sensitive patterns in the question (card numbers, emails, phones, credentials) and creates a `query_sessions` row (`RUNNING`) holding only the masked text.
5. The host asks the MCP server which tools exist (`discoverTools`), keeps only the known whitelist, and intersects them with the tools the user's role may call.
6. The host sends the masked question, the system prompt and the tool definitions to the LLM.
7. The LLM answers with zero or more tool calls. For each call, the host (a) checks the tool name against RBAC, (b) validates arguments against the strict schema, (c) rejects anything outside the contract, (d) calls the MCP server with a fresh internal token and a time budget, (e) validates the result schema, (f) writes an audit row (`SUCCESS`, `ERROR`, `TIMEOUT`, `DENIED` or `INVALID`), and (g) emits `progress` and `tool` events to the client.
8. Tool output goes back to the LLM wrapped in a random per-request tag, with markup characters escaped, so text stored in data cannot pose as instructions.
9. The loop repeats until the LLM stops asking for tools, the step limit (`MAX_AGENT_STEPS`) is hit, or the overall deadline (`AGENT_STREAM_TIMEOUT_MS`) passes.
10. The host builds the final response: the LLM writes the summary, while tables and charts are built by the host from tool data. Numbers in the summary are checked against the tool data.
11. The host emits one `result` event (summary, `tableData`, `chartConfig`, `executionTrace`, `meta`), closes the session (`COMPLETED`, `FAILED` or `ABORTED`), and in the planned design stores the masked trace (D-06).
12. The client renders the summary, table, chart and trace. If `meta.demoFallbackMode` is true, a banner states that the data is sample data.

```mermaid
sequenceDiagram
    autonumber
    actor U as User
    participant C as React client
    participant H as Node host
    participant L as LLM provider
    participant M as FastMCP server
    participant P as PostgreSQL
    participant G as MongoDB

    U->>C: Ask a question
    C->>H: POST /analytics/query (JWT, Accept: text/event-stream)
    H->>H: Rate limit, JWT, validation, RBAC, injection guard
    H->>H: Mask question, create session RUNNING
    H->>M: discoverTools (internal token)
    M-->>H: Tool descriptors
    H-->>C: event progress (tools discovered)
    H->>L: Masked question + allowed tool schemas
    L-->>H: Tool call get_customer_metrics(args)
    H->>H: RBAC and schema check, audit row
    H->>M: call_tool (internal token, time budget)
    M->>P: Parameterized read-only query
    P-->>M: Rows
    M-->>H: Masked, schema-valid result
    H-->>C: event tool (name, status, duration)
    H->>L: Wrapped tool data
    L-->>H: Tool call predict_churn(customer_ids)
    H->>M: call_tool
    M->>M: Load features, run model
    M-->>H: Probabilities, risk, model_version
    H-->>C: event tool
    H->>L: Wrapped tool data
    L-->>H: Final text
    H->>H: Build tables and charts, verify numbers, close session
    H-->>C: event result (summary, table, chart, trace, meta)
    C-->>U: Render answer and trace
```

Failure behaviour: an LLM error, MCP error, timeout, invalid arguments or exceeded step limit yields a structured error (JSON before the stream, a single `event: error` after it). Demo mode only runs when explicitly enabled and is labelled in `meta`. Live mode never falls back silently to mock data.

## 4. Dashboard and customer data flow (planned, D-03)

Dashboard, customer list and churn pages do not need an LLM. The host calls the Python internal routes with the same signed token and returns the data in the REST contract (`docs/contracts/rest-api.md`, P4-10).

```mermaid
sequenceDiagram
    participant C as React client
    participant H as Node host
    participant R as Python internal REST
    participant S as Services and repositories
    participant D as PostgreSQL / MongoDB

    C->>H: GET /customers?search=&segment=&sort=&page= (JWT)
    H->>H: Authenticate, RBAC, validate query
    H->>R: GET /internal/customers (internal token)
    R->>S: list_customers(filters, sort, page)
    S->>D: Allowlisted, parameterized read-only query
    D-->>S: Rows + total
    S-->>R: Masked page
    R-->>H: JSON
    H-->>C: Standard envelope (data, meta, pagination)
```

## 5. Data model

### 5.1 PostgreSQL business database `datamind_business` (planned, D-01, D-02, D-08)

PRD section 10.1 tables, extended with the contract fields. Final column types are set in P2-02.

```mermaid
erDiagram
    customers ||--o{ subscriptions : has
    customers ||--o{ transactions : makes
    customers ||--|| customer_metrics : summarized_by
    customers ||--o| churn_predictions : scored_as

    customers {
        text id PK "matches ^[A-Za-z0-9_-]{1,64}$"
        text name
        text email
        text segment "starter, growth, enterprise"
        text status "active, at_risk, churned"
        text industry "optional, contract field"
        text region "optional, contract field"
        int seats "optional, contract field"
        timestamptz created_at
    }
    subscriptions {
        text id PK
        text customer_id FK
        text subscription_type
        date start_date
        date end_date
        text status
    }
    transactions {
        text id PK
        text customer_id FK
        numeric amount
        timestamptz transaction_date
        text transaction_status
    }
    customer_metrics {
        text id PK
        text customer_id FK
        int purchase_count
        numeric total_spending
        date last_activity_date
        numeric login_frequency
        int support_requests
        numeric usage_score "contract field"
    }
    churn_predictions {
        text customer_id PK
        numeric churn_probability
        text risk_level "low, medium, high"
        text model_version
        timestamptz scored_at
    }
```

Rules: foreign keys and `CHECK` constraints on enumerations; indexes on filter and sort columns; the analytics role is `SELECT`-only with `default_transaction_read_only`; only the batch scoring job and the data loaders use the writer role.

### 5.2 PostgreSQL host database `datamind` *(exists)*

```mermaid
erDiagram
    users ||--o{ refresh_tokens : owns
    users ||--o{ query_sessions : starts
    users ||--o{ mcp_tool_audit_logs : triggers
    query_sessions ||--o{ mcp_tool_audit_logs : contains

    users {
        uuid id PK
        text email UK
        text password_hash "Argon2id"
        enum role "ADMIN, DATA_ANALYST, VIEWER"
        bool is_active
    }
    refresh_tokens {
        uuid id PK
        text token_hash UK "SHA-256"
        uuid user_id FK
        uuid family_id
        bool is_revoked
        timestamptz expires_at
    }
    query_sessions {
        uuid id PK
        uuid user_id FK
        text title "masked question"
        enum status "RUNNING, COMPLETED, FAILED, ABORTED"
        text error_code
        json trace "planned, D-06"
    }
    mcp_tool_audit_logs {
        uuid id PK
        uuid user_id FK
        uuid session_id FK
        text tool_name
        json parameters "validated, masked"
        int execution_duration_ms
        enum status "SUCCESS, ERROR, TIMEOUT, DENIED, INVALID"
        text trace_id
    }
```

### 5.3 MongoDB `activity_events` (planned)

```json
{
  "event_id": "evt_000123",
  "customer_id": "C101",
  "event_type": "login",
  "timestamp": "2026-11-03T08:15:00Z",
  "metadata": { "source": "web", "session_length_s": 420 }
}
```

`event_type` values (contract constant): `login`, `logout`, `page_view`, `report_export`, `dashboard_view`, `api_call`, `support_ticket`, `billing_update`, `feature_usage`. Indexes: `(customer_id, timestamp)` and `event_type`. A JSON Schema validator rejects malformed documents. `customer_id` must exist in PostgreSQL (checked by P2-06).

## 6. MCP surface

| Tool | Input (strict) | Output | Roles allowed (current host policy) | Source |
|---|---|---|---|---|
| `get_customer_metrics` | `filter_params`, `date_range`, `limit` (max 50); 1.2.0 adds pagination, sort, search | `summary`, `customers[]` | ADMIN, DATA_ANALYST, VIEWER | PostgreSQL |
| `search_activity_logs` | `user_id`, `event_types`, `timestamp_range`, `limit` | `returned`, `event_counts`, `events[]` | ADMIN, DATA_ANALYST | MongoDB |
| `predict_churn` | `customer_ids` (1 to 50) only | `model_version`, `predictions[]`, `not_found[]` | ADMIN, DATA_ANALYST | Model + both databases |
| `retrieve_domain_context` | `query`, `topic` | `matches[]` (max 5) | all roles | Curated documents |

| Resource URI | Content |
|---|---|
| `datamind://schema/postgresql` | Tables, columns, allowed filter values |
| `datamind://schema/mongodb` | Collection fields, event types |
| `datamind://models/churn/metadata` | Model version, metrics, thresholds, feature list, or `not_trained` |
| `datamind://business/rules` | Definitions of active, at risk, churned, risk bands (D-05) |

Contract source: `host/src/domain/analytics/analytics.schemas.ts`, exported to `docs/contracts/mcp-tool-contract.json` (`npm run contract:export`). Python mirrors it in Pydantic models and a test validates every result against the exported JSON.

## 7. Authentication and authorization

```mermaid
sequenceDiagram
    participant C as Client
    participant H as Host
    participant DB as Host database

    C->>H: POST /auth/login (email, password)
    H->>DB: Find user, verify Argon2id hash
    H-->>C: Access JWT (15 min) + refresh cookie (httpOnly, path /api/v1/auth)
    C->>H: API call with Authorization: Bearer
    H->>H: Verify JWT, load role, check route and tool RBAC
    C->>H: POST /auth/refresh (cookie)
    H->>DB: Rotate refresh token, revoke old, detect reuse
    H-->>C: New access JWT + new cookie
    C->>H: POST /auth/logout
    H->>DB: Revoke token family
```

Service-to-service: the host signs a 60-second HS256 token with `INTERNAL_SERVICE_SECRET` for each MCP or internal REST call. The Python service rejects missing, expired or wrongly signed tokens. The secret is separate from both JWT secrets.

## 8. ML pipeline

```mermaid
flowchart LR
    A[Generator or dataset<br/>fixed seed] --> B[(PostgreSQL + MongoDB)]
    B --> C[Feature builder<br/>values as of snapshot date T]
    C --> D[Stratified split<br/>train / validation / test]
    D --> E[Pipeline: impute, scale, encode]
    E --> F[Candidates: baseline,<br/>Logistic Regression,<br/>Random Forest, XGBoost optional]
    F --> G[Imbalance handling and<br/>threshold chosen on validation]
    G --> H[One final test evaluation]
    H --> I[Artifact: joblib pipeline +<br/>metadata JSON]
    I --> J[Serving: feature builder<br/>same code as training]
    J --> K[predict_churn tool]
    J --> L[Batch scoring job<br/>writes churn_predictions]
    I --> M[Resource: models/churn/metadata]
```

Rules: the label uses only information after T and features only information before T. The test set is used once for the reported numbers. The metadata file carries version, training date, library versions, data hash, features, thresholds and metrics. The UI and the resource show those values and nothing else. Risk bands (`low`, `medium`, `high`) come from configurable thresholds chosen on validation data and documented with the reason. Predictions are probabilities, not guaranteed outcomes, and the interface says so.

## 9. Frontend structure (planned)

```
client/src/
  app/          router, providers, layouts, protected routes
  components/   shared UI (Button, Card, Table, MetricCard, ToolCallPill, charts)
  features/     auth, analytics (workspace, history, traces), customers, churn, dashboard, settings
  lib/          api client, SSE parser, formatters
  styles/       Tailwind theme from DESIGN.md tokens
```

Screens map to the exports in `design-preference/`: `login`, `overview_dashboard`, `ai_analytics_workspace`, `customer_analytics`, `churn_prediction`, `execution_traces`, `query_history`, `settings`. Tokens: charcoal canvas, navy panels, 1 px borders, Inter and JetBrains Mono, blue for interaction and violet for AI and MCP elements. The access token lives in memory. The refresh token stays in the httpOnly cookie. SSE uses `fetch` and a stream reader because `EventSource` cannot send an `Authorization` header or a POST body.

## 10. Deployment (later phase)

```mermaid
flowchart TB
    DEV[Developer] -->|push, PR| GH[GitHub]
    GH --> CI[GitHub Actions CI<br/>typecheck, tests, lint,<br/>build, docker build, audit]
    CI -->|main, approved| CD[GitHub Actions CD<br/>build, push images, deploy]
    CD -->|SSH or SSM| EC2

    subgraph EC2[AWS EC2 - Docker Compose]
        NG[Nginx<br/>TLS, static client, proxy /api<br/>SSE: no buffering]
        HO[host container]
        PY[server container]
        PGC[(PostgreSQL<br/>volume)]
    end

    NG --> HO --> PY
    HO --> PGC
    PY --> PGC
    PY --> ATL[(MongoDB Atlas)]
    HO --> LLM[(LLM provider)]
    SEC[GitHub secrets + AWS SSM<br/>Parameter Store] -.-> CD
    SEC -.-> EC2
    EC2 --> LOG[CloudWatch logs and alarms]
```

Only ports 80 and 443 are public. Databases accept connections from the containers only. Each service has a health check and a restart policy. A failed post-deploy smoke test returns to the previous image tag.

## 11. Cross-cutting rules

- **Security:** parameterized SQL; allowlisted filters and sort columns; MongoDB filters built from validated fields, never raw operators; limits on rows, date ranges, prompt size and agent steps; PII masking in tool results and in stored text; rate limits; safe error messages; no secrets in logs, images or the repository.
- **Reliability:** timeouts at every hop, bounded retries, one overall agent deadline, graceful shutdown, health checks (`/health/live`, `/health/ready`, planned `/system/status`).
- **Observability:** correlation id on every request, audit row per tool call, observable trace events only (never model reasoning).
- **Honesty:** demo mode is labelled; synthetic data is labelled; metrics come only from scripts; no fake predictions when no model exists.
