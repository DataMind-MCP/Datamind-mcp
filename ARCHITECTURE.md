# DataMind MCP: Architecture

Last updated: 2026-12-25 (Phase 6 Stage 2 backend: internal REST, dashboard APIs, stored trace, user administration)
Ownership: one Project Owner (the sole developer) directs the work; the Coding Agent (Kiro) implements and verifies it. The "Area" column names a part of the repository, not a person.
Status: the Host architecture exists on `develop`. The Python, data, ML and frontend blocks follow `CONTRACT_DECISIONS.md` (D1 to D10) and are planned.

## 1. Components

| Component | State | Area | Responsibility | Must not |
|---|---|---|---|---|
| Node.js Host (`host/`) | **Implemented on `develop`** | Host | REST API, login, JWT, refresh rotation, RBAC, rate limits, validation, LLM orchestration, SSE/JSON, sessions, audit | Read business databases (D9) |
| `StreamableHttpMcpClient` | **Implemented** | Host | MCP session, per-request service token, discovery, call/read/ping, result validation, bounded retry | Fall back silently to mock data in live mode |
| Host PostgreSQL | **Implemented** | Host | `users`, `refresh_tokens`, `query_sessions`, `mcp_tool_audit_logs`, `query_session_events` (P6-06, additive migration `20261225120000_p6_query_session_events`) | Hold business data |
| React client (`client/`) | `develop` has a placeholder; a foundation exists on the unmerged `feat/fe-foundation` and is reused selectively (P6-08) | Frontend | The eight Stitch screens, auth state, POST SSE consumer | Call MCP, the LLM or databases; show unlabelled sample data |
| Python service (`server/`) | **Implemented locally (W-08) through Phase 5** on `feat/phase5-ml`: transport, service-token guard, RBAC (Phase 2); repositories and services (Phase 3); MCP tools and three resources (Phase 4); `predict_churn` when a verified model is active (Phase 5) | Python | FastAPI + FastMCP at `/mcp`; internal REST at `/internal/v1/*` (D10, implemented in P6-04) | Accept a request without a valid service token (except `/health`) |
| Business PostgreSQL `datamind_business` | **Implemented locally** (Phase 3, loaded `ds-6f4f387c9517`) | Data | Accounts, subscriptions, transactions, materialised metrics, predictions, dataset metadata | Be written by the runtime server (read-only role) |
| MongoDB `datamind_activity` | **Implemented locally** (Phase 3) | Data | Validated `activity_events` | Accept writes from the runtime server |
| ML pipeline (`server/ml/` training, `server/app/ml/` runtime) | **Implemented locally (W-08), Phase 5**: model `churn-rf-ds-6f4f387c9517-v1` | ML | Training, evaluation, artifact, serving features, `predict_churn`, batch scoring (`scripts/score_batch.py`) | Accept caller-supplied features (D3); import pandas or matplotlib at runtime |

## 2. Runtime view

```mermaid
flowchart LR
    U[User] --> C[React client]
    C -- "REST + POST SSE, access JWT" --> H

    subgraph Host[Node Host - existing]
        H[Express API: auth, RBAC, validation, rate limits]
        O[Agent orchestrator: LLM loop, deadline, trace]
        MC[StreamableHttpMcpClient]
        RC[Internal REST client - P6-05]
        HP[(Host PostgreSQL: users, tokens, sessions, audit, trace events)]
        H --> O --> MC
        H --> RC
        H --> HP
        O --> HP
    end

    O -- "masked question + canonical tool schemas" --> L[(LLM provider)]
    MC -- "MCP Streamable HTTP /mcp, Bearer service JWT per request" --> PY
    RC -- "GET/POST /internal/v1/*, same service JWT" --> PY

    subgraph Python[Python service]
        PY[FastAPI + FastMCP]
        A[Token verification + Python RBAC]
        T[MCP tools and resources v1.1.0]
        I[Internal read-only REST]
        S[Shared service layer]
        R[Repositories: allowlists, parameters, limits]
        ML[Feature builder + model]
        PY --> A
        A --> T --> S
        A --> I --> S
        S --> R
        S --> ML
    end

    R -- "datamind_analytics_ro" --> BP[(PostgreSQL datamind_business)]
    R -- "activity_reader" --> MG[(MongoDB datamind_activity)]
```

Trust boundaries:
1. Browser to Host: user JWT, Host RBAC.
2. Host to LLM: model output is untrusted; every call is validated and authorised again.
3. Host to Python: service JWT checked per request, then Python RBAC.
4. Python to databases: read-only credentials at runtime.

The LLM never receives credentials, SQL or MongoDB operators.

## 3. Natural-language question flow (existing Host, real Python)

```mermaid
sequenceDiagram
    autonumber
    actor U as User
    participant C as Client
    participant H as Host
    participant L as LLM
    participant M as Python /mcp
    participant P as PostgreSQL
    participant G as MongoDB

    U->>C: Business question
    C->>H: POST /api/v1/analytics/query (Accept: text/event-stream)
    H->>H: JWT, rate limit, validation, firewall, RBAC, masking
    H->>H: query_sessions row RUNNING
    H-->>C: progress started
    H->>M: tools/list (fresh service JWT, user sub/role)
    M-->>H: advertised tools
    H-->>C: progress tools_discovered
    H->>L: masked question + allowed canonical schemas
    H-->>C: progress thinking(step)
    L-->>H: tool call
    H->>H: strict argument check + RBAC
    H->>M: tools/call
    alt get_customer_metrics
        M->>P: parameterised read-only SQL
    else search_activity_logs
        M->>G: validated filter + projection
    else predict_churn
        M->>P: load features at the as-of date
        M->>M: model inference
    end
    M-->>H: structuredContent or {code, message}
    H->>H: validate, mask, audit row
    H-->>C: tool event
    H->>L: random-tagged untrusted tool data
    L-->>H: final narrative
    H->>H: host-built table/chart, figure check
    H-->>C: progress answering, then result
    H->>H: session COMPLETED / FAILED / ABORTED
```

Errors before the stream opens are JSON. After the stream opens, exactly one `error` frame is sent. Implemented (P6-06): every `progress` and `tool` payload, plus a terminal `completed` or `error` marker (status and code only), is appended to `query_session_events` (at most 100 per session) for the Execution Traces screen, in both response modes. A trace write failure never fails the question.

## 4. Deterministic screen-data flow (D10, implemented in P6-04 and P6-05)

```mermaid
sequenceDiagram
    participant C as Client
    participant H as Host
    participant I as Python /internal/v1
    participant S as Shared services
    participant D as Business stores

    C->>H: GET /api/v1/customers?status=at_risk&sort=monthlySpend&page=1
    H->>H: JWT, RBAC, strict query validation
    H->>I: GET /internal/v1/customers (service JWT with user role)
    I->>I: verify token, apply role field rules
    I->>S: list_customers(...)
    S->>D: allowlisted parameterised read
    D-->>S: rows + total
    S-->>I: masked page
    I-->>H: camelCase data
    H->>H: strict Zod validation
    H-->>C: { success, data, meta, error }
```

MCP v1.1.0 is unchanged. The LLM never sees these endpoints. The internal endpoints reuse the Phase 3 repositories, the Phase 5 Prediction_Service and the read-only logins; search, sort, paging and aggregates live in one Dashboard_Repository (allowlisted, parameterised SQL from the shared fragments).

As built: the Host chooses one data source at start-up. Live (`DEMO_FALLBACK_MODE=false`): `InternalRestClient` calls `/internal/v1` at the origin of `FAST_MCP_SERVER_URL`, a fresh service token per attempt, `MCP_TIMEOUT_MS`, one retry on a network error or transient 5xx, strict Zod validation of every answer (`502 INVALID_UPSTREAM_RESPONSE` otherwise). Demo (`DEMO_FALLBACK_MODE=true`): deterministic fixtures from the demo dataset, `dataMode: 'demo'`, no network and no writes. There is no fallback between the two. Roles and the VIEWER field rules are enforced by the Host route, the Host service and Python. `GET /system/status` (ADMIN) combines the Host health checks with `/internal/v1/status`; `/health/ready` is unchanged.

User administration (P6-07): ADMIN-only `/api/v1/admin/users` routes; no delete; self-change and last-active-ADMIN protections in one locked transaction; deactivation revokes refresh tokens; structured audit log events. `POST /auth/refresh` has its own rate-limit bucket (`RATE_LIMIT_REFRESH_*`).

## 5. Service authentication

| Item | Value |
|---|---|
| Header | `Authorization: Bearer <JWT>`, fresh for every HTTP request |
| Algorithm and key | HS256 only, `INTERNAL_SERVICE_SECRET` (at least 32 characters, the same value on the Host and the Python server) |
| Claims | `sub`, `role`, `iat`, `exp` (at most 60 s after `iat`), `iss = datamind-host`, `aud = datamind-mcp`, `jti` |
| Leeway | 5 s |
| Connection requests | `sub = datamind-host`, `role = VIEWER` |
| Failure | HTTP 401 before MCP or REST handling |
| Python RBAC | `VIEWER`: `get_customer_metrics`, `retrieve_domain_context`. `DATA_ANALYST`, `ADMIN`: all four. REST field rules per D10. |

Identity is per request, never per MCP session.

## 6. MCP surface (contract v1.1.0, D1)

| Tool | Data | Key rules |
|---|---|---|
| `get_customer_metrics` | PostgreSQL | Whitelisted filters, signup window ≤ 365 days, 1 to 50 rows, summary over the full match, masked email |
| `search_activity_logs` | MongoDB | `user_id` = customer id (D5), contract event types (D6), `event_counts` over the full match, `returned == len(events)` |
| `predict_churn` | Model + both stores | Ids only (D3); unknown and already-churned ids in `not_found`; advertised only when a trained model exists |
| `retrieve_domain_context` | Curated files | At most 5 matches; business rules (D4) |

| Resource | MIME type | Source |
|---|---|---|
| `datamind://schema/postgresql` | `text/markdown` | Generated from migrations and `dataset_metadata` |
| `datamind://schema/mongodb` | `text/markdown` | Generated from the validator and D6 |
| `datamind://models/churn/metadata` | `application/json` | Model metadata JSON, or `{"status":"not_trained"}` |

`datamind://business/rules` is deferred to proposal FC-02.

Phase 4 implementation (2026-12-24, local):
- **Tools.** `server/app/tools/` holds one module per tool. Each validates its arguments with the strict models of `server/app/models/contract.py` (also the source of the advertised `outputSchema`). It then calls `ToolServices` (`server/app/services/runtime.py`), which runs the synchronous Phase 3 services in a worker thread with a time budget.
- **Errors and access.** `ContractMiddleware` re-checks the role on every call and turns every refusal or failure into `{code, message}`. It also allows resource reads for the three roles.
- **Domain context.** Without a model, the `churn` topic describes `churn_risk` as the Rule_V1 operational business rule and states that no trained churn model is available.

Phase 5 implementation (2026-12-25, local):
- **Model gating.** `CHURN_MODEL_VERSION` names the one model to load; the Model_Loader (`server/app/ml/artifact.py`) verifies the committed metadata, the artifact SHA-256, the feature schema and the library versions before opening it. Only then is `predict_churn` registered, the metadata resource returns the public model metadata, the schema resource and the `churn` domain context (`churn_model.json` variants) describe the model, and `get_customer_metrics` reads model bands from `churn_predictions` for that version. Any failure leaves the no-model state; there is no fallback.
- **Verification.** `contract:verify` exits 0 with the model active (26 passed, P4-08).

## 7. Data architecture (D7 to D9)

```mermaid
erDiagram
    customers ||--o{ subscriptions : has
    customers ||--o{ transactions : makes
    subscriptions ||--o{ transactions : bills
    customers ||--|| customer_metrics : summarised_by
    customers ||--o{ churn_predictions : scored_as

    customers {
        text id PK "CUST-0001"
        text name "company_name"
        text contact_name
        text email "masked on output"
        text segment "plan_tier"
        text industry
        text region
        int seats
        text status "active, at_risk, churned"
        timestamptz created_at "signup_date"
        timestamptz churned_at "label only"
    }
    subscriptions {
        text id PK
        text customer_id FK
        text subscription_type "monthly, annual, multi_year"
        smallint term_months "contract_months"
        numeric monthly_price "monthly_spend"
        date start_date
        date end_date
        text status
        timestamptz cancelled_at
    }
    transactions {
        text id PK
        text customer_id FK
        text subscription_id FK
        numeric amount
        timestamptz transaction_date
        text transaction_status
    }
    customer_metrics {
        text id PK
        text customer_id FK
        date as_of_date
        int purchase_count
        numeric total_spending
        date last_activity_date
        date last_login_date
        numeric login_frequency
        int support_requests "support_tickets_90d"
        numeric usage_score
        text rule_churn_risk "rule-v1"
    }
    churn_predictions {
        text customer_id PK
        text model_version PK
        numeric churn_probability
        text churn_risk
        boolean will_churn
        timestamptz scored_at
    }
```

`dataset_metadata` records the dataset version, generator version, seed, as-of date, snapshot date, row counts and checksum. Every derived "days" or "months" field is computed against that as-of date.

MongoDB `activity_events` document:

```json
{
  "event_id": "EVT-00012345",
  "customer_id": "CUST-0001",
  "event_type": "billing_update",
  "timestamp": "2026-11-03T08:15:00Z",
  "metadata": { "billing_action": "purchase", "transaction_id": "TXN-000981", "amount": 1450 }
}
```

`event_id` is internal and never output. Output events contain `user_id`, `event_type`, `timestamp` and `metadata`.

| Store | Who connects | Runtime credential |
|---|---|---|
| Host PostgreSQL | Host only | `DATABASE_URL` |
| `datamind_business` | Python only | `datamind_analytics_ro` (loader and scoring roles used by scripts only) |
| `datamind_activity` | Python only | `activity_reader` (loader used by scripts only) |

## 8. ML architecture (D8)

```mermaid
flowchart LR
    G[Seeded generator: seed + as-of date] --> DB[(Both business stores)]
    DB --> F[Feature builder: data at or before T]
    F --> SP[Customer-level stratified split]
    SP --> PP[Preprocessing fitted on train only]
    PP --> CM[Prior and Rule_V1 baselines, Logistic Regression, Random Forest]
    CM --> TH[Imbalance handling, threshold on validation]
    TH --> EV[One test evaluation, script output]
    EV --> AR[Versioned artifact + metadata JSON]
    AR --> SV[Serving features at the as-of date, same code]
    SV --> PC[predict_churn]
    SV --> BS[Batch scoring into churn_predictions]
    AR --> RS[Model metadata resource and /churn/model-metrics]
```

- Label: churned within 90 days after T, where T = as-of − 90 days. Eligible customers were active at T with at least 30 days of history.
- Excluded from features: `status`, `churned_at`, `rule_churn_risk`, existing predictions, cancellation events, and anything after T.
- Artifacts (`*.joblib`) are git-ignored and rebuilt by a documented command. Metadata and reports are committed.
- All reports state that the data is synthetic.
- Phase 5 as built: one Facts_Reader (`server/app/repositories/features.py`) and one Feature_Builder (`server/app/ml/features.py`, schema `fs-1`, 22 features) serve training at `T`, batch scoring and `predict_churn` at `A`. The preprocessing is inside the persisted scikit-learn `Pipeline`. XGBoost is deferred (OD-P5-4). Runbook and model card: `docs/ml/README.md`.

## 9. Frontend architecture

As built in Phase 6 (`client/` on `feat/phase6-ui`, local, W-08; details in `docs/frontend/ARCHITECTURE.md`):
- Foundation: the reviewable parts of `origin/feat/fe-foundation` were copied and re-verified in P6-08 (the branch itself was never edited or merged). React 19, strict TypeScript, Vite, React Router, TanStack Query, Zod, Tailwind 4 with dark-only Stitch tokens, self-hosted Inter and JetBrains Mono, and a strict production CSP.
- API access: same-origin `/api/v1` only; strict Zod envelopes for every response and SSE frame; access token in memory, refresh through the Host's HttpOnly `dm_rt` cookie with a single-flight refresh; a fetch-based reader for the POST SSE stream.
- Screens: all eight Stitch screens (Login, Overview Dashboard, AI Analytics Workspace, Customer Analytics, Churn Prediction, Execution Traces, Query History, Settings) on the D10 endpoints, with role-aware UI and labelled demo mode. Mapping and omissions: `docs/frontend/SCREENS.md`.
- Tests: Vitest with MSW (test-only), Playwright with axe-core against the real Host for three roles and against a demo Host. Final results: `docs/phase6/PHASE6_FINAL_REPORT.md`.

Illustrative Stitch values must be replaced by API data. Examples: "14 tools", three separate MCP servers, other tool names, full email addresses, fixed provider names, invented runtime versions, and the "LIVE STREAM" panel (real-time streaming is outside the PRD MVP).

## 10. Branch flow

`develop` is the primary development and integration branch. `main` is the production branch and is not touched until the whole project is complete.

```mermaid
flowchart LR
    BC[feat/backend-completion - merged] --> D[develop]
    DOC[PR 9 docs - merged] --> D
    D -->|created from origin/develop| PYB[feat/python-mcp-server - active]
    PYB -->|PR, merge after verification| D
    D -->|new branch per feature| FEAT[feat/* and docs/* branches]
    FEAT -->|PR, merge after verification| D
    FE[feat/fe-foundation - old branch, never edited or merged] -.->|files copied selectively in P6-08| FEAT
    M[main - frozen] -.->|read only: design-preference copied in P2-09| FEAT
    D ==>|final release PR, P8-10, after all phases| M
```

Rules:
- Every feature branch starts from the latest `origin/develop` and returns to `develop` through a pull request. Nothing is committed to `develop` or `main` directly.
- No branch is created from `main`. `main` is read only until the final release PR.
- One feature branch is active at a time unless a real technical reason requires a split.
- The older branches (`feat/fe-foundation` and the others) are kept as they are: not edited, not deleted, not merged automatically.
- The final PR from `develop` into `main` follows a review of every commit that exists on `main` and not on `develop`.
## 11. Deployment boundary (Phase 8)

- Local HTTP between Host and Python is acceptable only on loopback or a private network. Production uses HTTPS or a private network.
- TLS terminates at Nginx or a managed endpoint.
- Nginx does not buffer the analytics route, and its read timeout exceeds `AGENT_STREAM_TIMEOUT_MS`.
- Secrets come from GitHub and AWS secret stores, never from images or git.
- Only ports 80 and 443 are public. Databases are reachable from the application containers only.
