# DataMind MCP

**Ask business questions in plain English. DataMind answers them from your PostgreSQL and MongoDB data through controlled, read-only Model Context Protocol (MCP) tools, can add churn predictions, and shows every tool call it made.**

DataMind MCP is an AI-assisted business-intelligence platform built as a Final Year Project. A React web app talks to a Node.js Host. The Host signs users in, runs the conversation with a language model of the administrator's choice, and calls a Python MCP server. The Python server owns all data access: customer, subscription and transaction data in PostgreSQL, activity events in MongoDB, a trained churn model, and optionally external databases that an administrator registers and maps to DataMind's business concepts.

> **Project status (2026-12-29, `develop`):** 370 of 396 planned points complete (93.4%). Phases 1 to 7 and the External Data Sources Extension are complete and merged into `develop` with green GitHub Actions CI, including Python 3.11 conformance with PostgreSQL 16 and MongoDB 8.0. Phase 7 evidence (security matrix, injection and privacy, fault tests, AI evaluation, browser scenarios, performance review) is in `docs/phase7/PHASE7_FINAL_REPORT.md`. Phase 8 (containers and AWS) has not started. See [Current project status](#19-current-project-status).

> [!WARNING]
> Never commit `.env` files, credentials, private keys, database passwords, API keys, database dumps or real customer data. Never expose internal credentials through frontend responses, logs or diagnostic reports. The bundled dataset is synthetic.

---

## Table of contents

1. [Overview](#1-overview)
2. [Problem and solution](#2-problem-and-solution)
3. [Key features](#3-key-features)
4. [System architecture](#4-system-architecture)
5. [Request flows](#5-request-flows)
6. [Technology stack](#6-technology-stack)
7. [AI providers and BYOK](#7-ai-providers-and-byok)
8. [MCP implementation](#8-mcp-implementation)
9. [Database architecture and data model](#9-database-architecture-and-data-model)
10. [External data sources](#10-external-data-sources)
11. [Machine learning and churn prediction](#11-machine-learning-and-churn-prediction)
12. [Host REST API](#12-host-rest-api)
13. [Authentication and security](#13-authentication-and-security)
14. [Project structure](#14-project-structure)
15. [Local installation on Windows](#15-local-installation-on-windows)
16. [Configuration reference](#16-configuration-reference)
17. [Using DataMind](#17-using-datamind)
18. [Testing and quality assurance](#18-testing-and-quality-assurance)
19. [Current project status](#19-current-project-status)
20. [Known limitations](#20-known-limitations)
21. [Deployment and production considerations](#21-deployment-and-production-considerations)
22. [Roadmap](#22-roadmap)
23. [Contributing](#23-contributing)
24. [License, acknowledgements and contact](#24-license-acknowledgements-and-contact)
25. [Further documentation](#25-further-documentation)

Status labels used throughout: **Implemented and verified** (tested, and run live locally), **Implemented, not live-verified** (unit or integration tested only), **Partial**, **Planned**, **Not verified**.

---

## 1. Overview

### Elevator pitch

DataMind lets a manager or analyst type *"Which enterprise customers have the highest churn risk? Show their monthly spend."* and get a short answer, a table, a chart and an execution trace. The language model never sees a database credential, never writes SQL or MongoDB queries, and can only call six reviewed, schema-checked, read-only tools.

### What it is

DataMind MCP was specified in [`prd.md`](prd.md) as "an AI-powered business analytics platform that enables users to interact with business data using natural language". Its vision is "a secure and intelligent analytics platform that connects natural-language AI, multiple data sources, and machine-learning capabilities into one unified business intelligence experience."

The implementation delivers that vision with three services:

| Service | Folder | Role |
|---|---|---|
| React client | [`client/`](client/) | Eight screens from the Google Stitch design (Login, Overview, AI Analytics Workspace, Customer Analytics, Churn Prediction, Execution Traces, Query History, Settings) plus an ADMIN-only Data sources area. It talks only to the Host. |
| Node.js Host | [`host/`](host/) | The only public API. Authentication, roles, rate limits, the language-model conversation, MCP tool orchestration, session and trace storage, admin-managed AI providers, the external source registry, audit. |
| Python MCP server | [`server/`](server/) | FastAPI plus FastMCP. MCP tools and resources at `/mcp`, read-only internal REST at `/internal/v1/*`, database access, the semantic layer for external sources, the churn model. |

### What makes it different

- **Not a chatbot over a database.** The model chooses from six fixed tools with strict input schemas. The Host checks every call (role, source, arguments, injection patterns) before it reaches Python, and Python checks it again.
- **Not a fixed dashboard.** The dashboard screens use deterministic REST data, and the AI workspace answers open questions by combining tools, for example customer metrics followed by churn prediction.
- **Verifiable answers.** Every figure in a model-written summary is checked against the numbers the tools returned; unsupported figures are flagged `[unverified]`. Each answer names its data source, provider and model, and links to a stored execution trace.
- **Bring your own key and your own data.** An administrator chooses the AI provider in the UI and can connect external PostgreSQL or MongoDB databases with read-only logins, mapped to DataMind's semantic concepts, without changing code.

### Who it is for

From the PRD: business managers, business analysts, data analysts and system administrators. In the app these map to three roles: `ADMIN`, `DATA_ANALYST` and `VIEWER`.

---

## 2. Problem and solution

| Problem | How DataMind addresses it | Status |
|---|---|---|
| Business information is spread across a relational store (customers, subscriptions, transactions) and a document store (activity events). | MCP tools that read PostgreSQL (`get_customer_metrics`) and MongoDB (`search_activity_logs`) behind one conversation. | Implemented and verified |
| Insights need SQL or MongoDB skills. | The model picks tools and arguments; users ask in English. | Implemented and verified |
| Different databases use different schemas and field names. | External sources are mapped field by field to semantic concepts (`customer`, `subscription`, `transaction`, `payment`, `activity_event`); `analyze_metric` and `describe_data_source` work on any mapped source. | Implemented and verified (PostgreSQL, MongoDB) |
| AI access to data must be safe and controlled. | Read-only database logins, fixed query templates, no model-written queries, per-role tool access, per-source grants, AI-processing opt-in per source, masked PII, audit. | Implemented and verified |
| Descriptive analytics alone does not show who is likely to leave. | A Random Forest churn model behind `predict_churn` (internal data only). | Implemented and verified on synthetic data |
| Users need to trust the answer. | Number verification, source provenance, provider and model labels, stored execution traces. | Implemented and verified |

**Retrieval for domain context.** `retrieve_domain_context` returns curated business definitions (churn bands, schema fields, metric definitions, guardrails) from four fixed topic files with keyword matching. It is not an embedding or vector RAG system.

---

## 3. Key features

| # | Feature | What it does | Where | Status |
|---|---|---|---|---|
| 1 | AI Analytics Workspace | Ask questions; live progress, tool calls, answer, table, chart, cancel, retry, copy, source selector, link to the trace. | `client/src/features/workspace/` | Implemented and verified |
| 2 | Natural-language queries | The Host runs a bounded model loop (default 4 steps, at most 4 executed tool calls per step) and streams progress over SSE. | `host/src/application/orchestrator/AnalyticsAgentOrchestrator.ts` | Implemented and verified |
| 3 | MCP server and orchestration | Six tools and three resources over Streamable HTTP at `/mcp`; Host discovers, filters and validates them. | `server/app/mcp/`, `server/app/tools/`, `host/src/infrastructure/mcp/` | Implemented and verified (`contract:verify` 40 passed) |
| 4 | Customer and subscription metrics | Filtered customer lists and aggregates with masked contact data. | `get_customer_metrics` | Implemented and verified |
| 5 | Activity-log search | Events for one account, by type and time range. | `search_activity_logs` | Implemented and verified |
| 6 | Domain-context retrieval | Business definitions and guardrails (keyword match over fixed topics). | `retrieve_domain_context` | Implemented and verified |
| 7 | Churn prediction | Probability and risk band for up to 50 customers; Churn Prediction screen; batch scoring script. | `predict_churn`, `server/app/ml/`, `server/scripts/score_batch.py` | Implemented and verified (synthetic data) |
| 8 | Internal source monitoring | Health and latency of `datamind_host`, `datamind_business`, `datamind_activity`, the MCP server and Redis; dataset and model metadata. | `GET /api/v1/system/status`, `GET /api/v1/admin/data-sources` | Implemented and verified |
| 9 | External data-source management | Register, test, enable, disable, delete (soft), rotate credentials, grants, AI-processing permission. | `host/src/application/services/dataSourceAdmin.service.ts`, `client/src/features/datasources/` | Implemented and verified |
| 10 | Schema discovery | Metadata-only catalogue of tables or collections and fields. | `server/app/datasources/discovery.py` | Implemented and verified |
| 11 | Semantic field mapping | Map physical fields to concepts, with value maps, scales, time zones and derivations; validate and test. | `server/app/semantic/`, mapping wizard UI | Implemented and verified |
| 12 | Masked preview | At most 10 rows, PII masked, never stored. | `POST …/preview` | Implemented and verified |
| 13 | PostgreSQL and MongoDB connectors | Read-only connections with egress checks, TLS options, query timeouts and a per-login connection bound. | `server/app/datasources/` | Implemented and verified against local external test databases |
| 14 | Supabase presets | Direct, session, transaction and dedicated pooler presets for Supabase PostgreSQL. | `server/app/datasources/` (`config.py`, `connection.py`) | Implemented, **not live-verified** (no Supabase project was available) |
| 15 | Source selection and isolation | Each question is bound to one source (internal or one external version); a bound request never reads the internal stores. | signed `dms` claim, `server/app/security/service_token.py` | Implemented and verified |
| 16 | Query sessions and traces | Every question is a stored session with an observable event trace (no prompts, results or model text stored). | Query History and Execution Traces screens | Implemented and verified |
| 17 | Source provenance | Answers carry `meta.dataSource` and show "External source: <name>" or the internal dataset. | `host/src/application/` | Implemented and verified |
| 18 | User administration | ADMIN creates users, changes roles, deactivates and reactivates; self and last-admin protections. | Settings screen, `/api/v1/admin/users` | Implemented and verified |
| 19 | AI provider management (BYOK) | ADMIN saves provider keys (encrypted), lists models, runs an inference test, activates. | Settings → AI providers, `/api/v1/admin/ai-providers` | Implemented and verified (Groq, Anthropic via FableAI) |
| 20 | Provider switching | Activation is atomic; running questions keep their provider, new questions use the new one. | `host/src/application/services/activeLlmResolver.ts` | Implemented and verified |
| 21 | Authentication and authorization | Argon2id passwords, short-lived access JWT held in memory, rotating HttpOnly refresh cookie with reuse detection, RBAC in Host and Python. | `host/src/presentation/`, `host/src/infrastructure/security/` | Implemented and verified |
| 22 | Audit logging | Per-tool-call audit rows and an append-only admin audit table. | `mcp_tool_audit_logs`, `admin_audit_events` | Implemented and verified (audit hash chain deferred) |
| 23 | Legacy_Profile compatibility | External sources whose mapping and data satisfy the original tool results also get `get_customer_metrics` and `search_activity_logs`. | `server/app/semantic/legacy.py` | Implemented and verified |
| 24 | Offline rule engine | `local-rule`: a deterministic keyword router that needs no model or key, labelled as not a language model. | `host/src/infrastructure/llm/BaselineKeywordRouter.ts` | Implemented and verified |
| 25 | Demo mode | `DEMO_FALLBACK_MODE=true` serves labelled mock data when no Python server is available. | `host/` | Implemented and verified |
| 26 | Accessibility and responsive layout | WCAG 2.2 AA checks with axe at 375, 768, 1024 and 1280 px. | `client/e2e/` | Implemented and verified (Phase 6 record) |

---

## 4. System architecture

The browser talks only to the Host. Only the Python server holds business-database credentials, and the Host never reads business data directly (decision D9).

```mermaid
flowchart LR
    U([User]) --> C["React client<br/>Vite, React 19"]
    C -- "REST + POST SSE<br/>access JWT in memory,<br/>HttpOnly refresh cookie" --> H

    subgraph HOST["Node.js Host (Express)"]
        H["API: auth, RBAC,<br/>validation, rate limits"]
        O["Agent orchestrator<br/>model loop, deadline, trace"]
        P["Provider resolver<br/>BYOK adapters"]
        MC["MCP client<br/>Streamable HTTP"]
        RC["Internal REST client"]
        H --> O --> P
        O --> MC
        H --> RC
    end

    H --> HDB[("PostgreSQL<br/>datamind_host")]
    P -- "masked question,<br/>tool schemas, tool results" --> LLM["AI provider<br/>Groq, Anthropic or gateway,<br/>OpenAI, Gemini, xAI,<br/>or local-rule (no network)"]

    MC -- "/mcp, per-request<br/>service JWT" --> PY
    RC -- "/internal/v1/*,<br/>same service JWT" --> PY

    subgraph PYS["Python MCP server (FastAPI + FastMCP)"]
        PY["Token check + RBAC"]
        T["MCP tools and resources"]
        S["Services and semantic layer"]
        M["Churn model"]
        PY --> T --> S
        S --> M
    end

    S -- "datamind_analytics_ro<br/>(read-only)" --> BDB[("PostgreSQL<br/>datamind_business")]
    S -- "activity_reader<br/>(read-only)" --> ADB[("MongoDB<br/>datamind_activity")]
    S -- "per-source read-only login,<br/>egress checked" --> EXT[("External PostgreSQL,<br/>Supabase or MongoDB")]
```

### Responsibilities

**React client (`client/`).** Login, the eight screens and the ADMIN Data sources area. Server state uses TanStack Query and every response is validated with Zod. The access token lives in memory only; refresh is single-flight with one retry. Answers stream through a `fetch` stream reader (EventSource cannot POST or send an Authorization header). The client never calls MCP, a model or a database. Same-origin only: `VITE_API_BASE_URL` must be a path, and the dev and preview servers proxy `/api` to the Host. Details: [`docs/frontend/ARCHITECTURE.md`](docs/frontend/ARCHITECTURE.md).

**Node.js Host (`host/`).** Layered TypeScript (`domain`, `application`, `infrastructure`, `presentation`, `repository`). It:
- authenticates users, rotates refresh tokens, and applies RBAC, rate limits and per-user concurrency limits;
- validates every request with Zod, refuses unknown keys, and runs a prompt firewall on questions;
- runs the model loop, enforces deadlines and step and tool-call caps, validates tool arguments and results, masks PII and verifies figures;
- keeps one MCP session to Python, with a fresh service JWT per HTTP request;
- stores sessions, trace events, tool audit rows, admin audit events, provider configurations (keys encrypted) and the external source registry in `datamind_host` through Prisma;
- binds each question to a source snapshot and sends the binding to Python in a signed claim.

**Python MCP server (`server/`).** FastAPI with FastMCP (`fastmcp` 4.2.7, `mcp` 2.3.0). It:
- verifies the Host's service token, rejects replays, and applies its own RBAC;
- exposes six MCP tools and three resources at `/mcp`, and read-only REST at `/internal/v1/*` for the dashboard screens and the external-source lifecycle;
- reads `datamind_business` and `datamind_activity` with read-only logins, using parameterised and allowlisted queries;
- seals external-source credentials (AES-256-GCM, Python-only keyring), checks egress and TLS, discovers schemas, validates mappings, and compiles semantic queries from fixed templates;
- loads the churn model artifact and builds serving features itself (callers cannot send features).

**Databases.**

| Store | Engine | Contents | Accessed by |
|---|---|---|---|
| `datamind_host` | PostgreSQL 16 | Users, refresh tokens, sessions, trace events, tool audit, admin audit, AI provider configurations, external source registry | Host only |
| `datamind_business` | PostgreSQL 16 | Customers, subscriptions, transactions, materialised metrics, churn predictions, dataset metadata | Python only (read-only at runtime) |
| `datamind_activity` | MongoDB 8.0 | `activity_events` (schema-validated) | Python only (read-only at runtime) |
| External sources | PostgreSQL, Supabase PostgreSQL, MongoDB | The customer's own data | Python only, one read-only login per source |

Trust boundaries:
1. Browser → Host: user JWT, Host RBAC.
2. Host → model: model output is untrusted; every tool call is validated and authorised again.
3. Host → Python: service JWT checked per request, then Python RBAC.
4. Python → databases: read-only credentials at runtime.

---

## 5. Request flows

### 5.1 Question lifecycle

```mermaid
sequenceDiagram
    autonumber
    actor User
    participant C as React client
    participant H as Host
    participant DB as datamind_host
    participant PY as Python MCP server
    User->>C: types a question, picks a data source
    C->>H: POST /api/v1/analytics/query (Accept: text/event-stream)
    H->>H: auth, rate limit, validation, prompt firewall, RBAC, source grant
    H->>DB: create query session (source snapshot)
    H->>PY: MCP health and tool discovery
    H-->>C: event: progress (started, tools_discovered)
    Note over H: model loop, see 5.2
    H-->>C: event: tool (per call)
    H->>DB: trace events, tool audit rows
    H-->>C: event: result (summary, table, chart, trace, meta)
    H->>DB: session completed
    Note over C,H: Cancel = client aborts the fetch, session stored as aborted
```

### 5.2 Tool-calling loop

```mermaid
sequenceDiagram
    autonumber
    participant H as Host orchestrator
    participant L as AI provider
    participant G as Host guard
    participant PY as Python MCP server
    loop at most MAX_AGENT_STEPS (default 4)
        H->>L: masked question, allowed tool schemas, prior results
        alt final answer
            L-->>H: summary text
        else tool calls (up to 4 executed per step)
            L-->>H: tool name and arguments (untrusted)
            H->>G: known tool? role allowed? source allowed?
            G->>G: injection scan, strict schema parse
            G->>PY: tools/call with service JWT (and dms claim for external)
            PY-->>G: structuredContent or isError {code, message}
            G->>G: validate result against contract, mask PII, audit
            G-->>H: result wrapped in a tool-data envelope
        end
    end
    H->>H: verify every figure against tool output, compose result
```

A provider that rejects the model's tool arguments itself (Groq answers 400 `tool_use_failed`) is asked once more with a fixed correction note; the provider's error text is never fed back. Details: [`docs/architecture/AI_PROVIDER_MANAGEMENT.md`](docs/architecture/AI_PROVIDER_MANAGEMENT.md) section 11.

### 5.3 Authentication

```mermaid
sequenceDiagram
    autonumber
    actor User
    participant C as React client
    participant H as Host
    participant DB as datamind_host
    User->>C: email and password
    C->>H: POST /api/v1/auth/login
    H->>DB: user lookup, Argon2id verify
    H-->>C: access JWT (body) + dm_rt refresh cookie (HttpOnly, path /api/v1/auth)
    C->>H: API calls with Authorization: Bearer (access JWT)
    H->>H: verify JWT, requireRole
    Note over C: access token expires (default 15 min)
    C->>H: POST /api/v1/auth/refresh (cookie only)
    H->>DB: rotate token in its family
    H-->>C: new access JWT + new cookie
    Note over H,DB: replaying a rotated cookie revokes the family (TOKEN_REUSE_DETECTED)
    C->>H: POST /api/v1/auth/logout
    H->>DB: revoke, clear cookie
```

### 5.4 External source onboarding

```mermaid
flowchart TD
    A["ADMIN: Add source<br/>name, engine, settings, password"] --> B["Host relays the password once<br/>to Python /internal/v1/sources/seal"]
    B --> C{"Python: egress, TLS,<br/>read-only inspection"}
    C -- refused --> X["Fixed error code<br/>(no host or secret shown)"]
    C -- ok --> D["Sealed credential stored<br/>as connection version 1"]
    D --> E["Discover schema<br/>(metadata only)"]
    E --> F["Masked preview<br/>(at most 10 rows, not stored)"]
    F --> G["Create mapping version:<br/>fields to semantic concepts"]
    G --> H2["Validate and test<br/>(bounded data checks, capabilities,<br/>Legacy_Profile)"]
    H2 --> I["Activate connection + mapping pair"]
    I --> J["Grant roles or users,<br/>optionally allow AI processing"]
    J --> K["Users pick the source<br/>in AI Analytics"]
    K --> L["Answers labelled<br/>External source: name"]
```

---

## 6. Technology stack

Versions are the pinned versions in the manifests. "Required" is the supported runtime; "used locally" is what the development machine ran.

| Area | Technology | Role | Version and evidence |
|---|---|---|---|
| Frontend | React, React Router | UI and routing | React 19.3.1, react-router 8.5.3 (`client/package.json`) |
| Frontend | TypeScript, Vite | Language, dev server and build | TypeScript 6.0.3, Vite 8.4.1 |
| Frontend | TanStack Query, Zod | Server state, response validation | 5.108.6, 4.6.7 |
| Frontend | Recharts, Tailwind CSS | Charts, styling (dark-only Stitch tokens) | Recharts 3.11.3, Tailwind 4.3.5 |
| Host runtime | Node.js | Host and client tooling | Required `>=22.0.0` (Host), `>=22.22.0` (client); CI uses 24.x; used locally v26.13.1 |
| Host | Express, Helmet, hpp, cors, cookie-parser | HTTP API and headers | Express 4.22.3, Helmet 8.3.0 |
| Host | Prisma (with `@prisma/adapter-pg`, `pg`) | Host database access and migrations | 7.10.1 |
| Host | `@modelcontextprotocol/sdk` | MCP client (Streamable HTTP) | 1.32.1 |
| Host | jsonwebtoken, argon2 | JWT, password hashing (Argon2id) | 9.0.3, 0.45.1 |
| Host | ioredis | Shared rate-limit store (optional at runtime) | 6.0.0 |
| Host | pino, pino-http | Structured logs with redaction | 10.4.0 |
| Host | Zod | Env, request, contract and tool-schema validation | 4.6.7 |
| Python runtime | Python | MCP server, scripts, ML | **Required 3.11** (`server/mypy.ini`, CI); verified in GitHub Actions on 3.11.18; development machine used 3.12.10 |
| Python | FastAPI, FastMCP, `mcp` | Internal REST and MCP server | fastapi 0.165.2, fastmcp 4.2.7, mcp 2.3.0 |
| Python | Pydantic, pydantic-settings | Models and settings | pydantic 2.14.4 |
| Python | psycopg, pymongo | PostgreSQL and MongoDB drivers | psycopg 3.3.10, pymongo 4.20.2 |
| ML | scikit-learn, NumPy, SciPy, joblib | Model training and serving | scikit-learn 1.9.1, NumPy 2.4.6 (exact versions needed to load the artifact) |
| ML (dev only) | pandas, matplotlib | EDA and evaluation figures | pandas 3.1.2, matplotlib 3.11.2 (not imported at runtime) |
| Databases | PostgreSQL | Host and business stores | 16 (locally 16.16 portable; CI `postgres:16`) |
| Databases | MongoDB | Activity store | 8.0 (locally 8.0.40 portable; CI `mongo:8.0`) |
| Streaming | Server-Sent Events over POST | Live progress and results | `host/src/presentation/http/sse.ts` |
| Encryption | AES-256-GCM (Node `crypto`, Python `cryptography`) | Provider keys (Host keyring), external-source credentials (Python keyring) | `host/src/infrastructure/security/credentialCipher.ts`, `server/app/datasources/` |
| Testing | Jest 30, Vitest 5.1.2, Playwright 1.65.2, pytest 8.3.5, axe | Unit, integration, DB, browser, accessibility | manifests |
| Quality | ESLint, Prettier (client); `tsc` (Host lint = typecheck); flake8, black, mypy (Python) | Lint, format, types | `client/package.json`, `server/requirements-dev.txt` |
| CI | GitHub Actions (`.github/workflows/ci.yml`) | Five jobs on every pull request and push to `develop` and `main` | Green on PRs #14 to #20 and on `develop` |
| Deployment | none yet | Docker, Compose, Nginx and AWS are planned for Phase 8 | `infra/` holds only `.gitkeep` |

---

## 7. AI providers and BYOK

### 7.1 Provider adapters

| Provider id | Adapter | API | Configured through | Live-verified |
|---|---|---|---|---|
| `groq` | `GroqProvider` (OpenAI-compatible) | `https://api.groq.com/openai/v1`, Bearer | Admin UI or `LLM_PROVIDER` | Yes: `openai/gpt-oss-120b` |
| `anthropic` | `AnthropicProvider` | Messages API at `https://api.anthropic.com/v1` (`x-api-key`), or an Anthropic-compatible gateway | Admin UI only | Yes, through the FableAI gateway: `claude-sonnet-5-5` |
| `openai` | `OpenAIProvider` | Chat Completions | Admin UI or `LLM_PROVIDER` | No (mock-tested) |
| `gemini` | `GeminiProvider` | Gemini API (`x-goog-api-key`) | Admin UI or `LLM_PROVIDER` | No (mock-tested) |
| `xai` | `XAIProvider` (OpenAI-compatible) | `https://api.x.ai/v1` | Admin UI only | No (mock-tested) |
| `local-rule` | `LocalRuleProvider` | none (deterministic keyword router) | Admin UI or `LLM_PROVIDER` | Yes |
| `openrouter`, `ollama` | environment path only (`OpenAICompatibleLLMAdapter` presets) | OpenAI-compatible | `LLM_PROVIDER` | No |

**FableAI is a gateway, not a model family.** It is configured as provider `anthropic` with the endpoint `https://api.fableaiapi.com` and Bearer authentication. Model ids are used exactly as the gateway's `GET /v1/models` lists them.

Which provider is active depends on the installation. At checkpoint `cad7b85` the local installation had Anthropic `claude-sonnet-5-5` via FableAI active, with Groq and local-rule configured and inactive.

### 7.2 How it works

- **Storage.** Keys are encrypted with AES-256-GCM using the Host-only keyring `LLM_CREDENTIALS_KEYS`. The additional authenticated data is `datamind-llm-key:v1|<configId>|<provider>`; for a gateway configuration it is extended with `|<baseUrl>|<authScheme>`, so a stored key cannot be redirected to another endpoint without re-entering it. Keys are never returned by any API, never logged and never sent to Python. Without the keyring the screen shows `storage: not_configured` and refuses to save keyed providers. Rotate with `npm run llm:rekey`.
- **Credential check versus inference test.** *Check key* calls only the provider's model list. **A model that appears in the list may still be unable to answer questions**: DataMind always offers tools. The separate *inference test* (one prompt, at most 16 output tokens, may be billed, requires `confirmUsage: true`) therefore sends one tool definition. A model without tool calling fails it with `model_unavailable` (for example Groq `allam-2-7b`).
- **Activation.** Activation re-checks the key and the model, then switches atomically. Running questions keep the provider they started with. Other Host instances follow on their next request (revision check).
- **Errors.** Users see fixed messages by reason (`auth`, `model`, `rate_limited`, `unavailable`, `timeout`), never the provider's text.
- **AI processing for external sources.** If an external source does not allow AI processing, questions on it are answered by `local-rule` even when a hosted provider is active.

### 7.3 Secure gateway policy

The gateway base URL is the only outbound URL an ADMIN can choose, so it has its own egress policy (`host/src/infrastructure/llm/gatewayEgress.ts`), modelled on the external-source egress rules and stricter:

- exact host allowlist: `api.anthropic.com`, `api.fableaiapi.com`, plus operator entries in `LLM_GATEWAY_ALLOWED_HOSTS` (the UI cannot add hosts);
- `https` on port 443, DNS names only (no IP literals), no credentials, path, query or fragment;
- the name is resolved on every request and every address must be public unicast (loopback, private, link-local, cloud metadata, reserved, multicast, NAT64 and mapped forms are refused);
- the socket is pinned to a checked address and the peer is checked again before any byte (and so the key) is sent;
- redirects are refused; connect and idle timeouts and a response size cap apply.

### 7.4 Adding a provider in the UI

1. Sign in as ADMIN and open **Settings → AI providers**.
2. **Add provider**, choose the provider and paste the API key into the password field. For a gateway, choose Anthropic, tick the gateway option and enter the base URL (an origin such as `https://api.fableaiapi.com`, without `/v1`) and the authentication header.
3. **Check key**, then pick a model from the returned list.
4. Run the **inference test** (it may cost one short request).
5. **Activate**. The workspace then shows "Answered by <provider> · <model>".

For the environment path (no database configuration active), the Host uses `LLM_PROVIDER`, `LLM_API_KEY` and optional `LLM_MODEL`, `LLM_BASE_URL`, for example in a git-ignored `host/.env`:

```dotenv
# Offline, no key needed:
LLM_PROVIDER=local-rule

# Or a hosted provider (placeholder value, never commit a real key):
# LLM_PROVIDER=groq
# LLM_API_KEY=<your-provider-api-key>
```

### 7.5 Provider quotas

Hosted providers enforce their own limits. On the Groq account used for verification (8,000 tokens per minute), single-tool questions answer, but a three-step question needs about 13,000 tokens and the final step receives 429; the user sees the rate-limit message.

---

## 8. MCP implementation

- **Contract:** MCP tool contract **1.3.0** ([`docs/contracts/mcp-tool-contract.json`](docs/contracts/mcp-tool-contract.json), frozen; SHA-256 recorded in [`docs/contracts/README.md`](docs/contracts/README.md)). Generated from `host/src/domain/analytics/analytics.schemas.ts` by `npm run contract:export`. Earlier versions are archived in `docs/contracts/archive/`.
- **Transport:** Streamable HTTP at exactly `/mcp` (stateful session). The older HTTP+SSE `/sse` transport is not supported.
- **Authentication:** every HTTP request carries a fresh HS256 service JWT (`iss=datamind-host`, `aud=datamind-mcp`, role, 60 s lifetime, unique `jti` with replay rejection), signed with `INTERNAL_SERVICE_SECRET`. For an external source the token also carries `dms = {id, cv, mv}` (source id, connection version, mapping version). Python never takes the source from tool arguments.
- **Read-only:** every tool has `readOnlyHint: true`; strict input validation rejects unknown keys.

### 8.1 Tools and resources

| Tool / resource | Purpose | Inputs | Output | Sources | Roles | Limitations |
|---|---|---|---|---|---|---|
| `get_customer_metrics` | Customer accounts and aggregates | `filter_params` (`industry`, `plan_tier`, `region`, `status`, `churn_risk` enums), `date_range` (signup window, ≤ 365 days), `limit` 1–50 (default 20) | `filters, date_range, limit, summary, customers` (emails masked) | Internal; external Legacy_Profile | all | At most 50 customers |
| `search_activity_logs` | Events for one account | `user_id` (required), `event_types` (9 types), `timestamp_range`, `limit` 1–50 (default 50) | `user_id, returned, event_counts, events` | Internal; external Legacy_Profile | ADMIN, DATA_ANALYST | One account per call |
| `predict_churn` | Churn probability and band | `customer_ids` (1–50) only; features are loaded by the server | `model_version, predictions[], not_found[]` | **Internal only** | ADMIN, DATA_ANALYST | Offered only when a verified model is active |
| `retrieve_domain_context` | Business definitions and guardrails | `query` (1–500 chars), optional `topic` (`churn`, `schema`, `metrics`, `guardrails`) | `query, topic, matches` (≤ 5) | All | all | Keyword match, not vector search |
| `describe_data_source` | What the bound source can answer | none | `source` (kind, label, as-of, history, mapping version), `capabilities`, `concepts`, `data_quality` | All | all | Never returns ids, hosts or physical names |
| `analyze_metric` | One aggregate metric | `metric` (10 metrics), `group_by` (`period`, `plan_tier`, `region`, `industry`, `status`, `event_type`), `period`, `date_range`, `filters`, `limit` (default 24, max 50) | `rows{key,value,count}, total, coverage, available, unavailable_reason, as_of, …` | All | all | `available:false` with a reason when the mapping lacks fields or the range is outside history |
| `datamind://schema/postgresql` | Business fields, filters, derived-field rules, as-of date | none | Markdown | Internal | all | — |
| `datamind://schema/mongodb` | Activity event fields, types, metadata keys | none | Markdown | Internal | all | — |
| `datamind://models/churn/metadata` | Public metadata of the active model | none | JSON (`{"status":"not_trained"}` without a model) | Internal | all | — |

Metrics for `analyze_metric`: `customer_count`, `active_customers`, `churned_customers`, `revenue`, `transaction_count`, `transaction_amount`, `mrr`, `event_count`, `active_accounts`, `support_tickets`.

### 8.2 Errors

Tool errors are `isError: true` results whose text is `{"code": "...", "message": "..."}`. Codes: `INVALID_TOOL_ARGUMENTS`, `FORBIDDEN_ROLE`, `UNKNOWN_TOOL`, `TOOL_FAILED` (with fixed messages such as "The data store did not answer in time"). Messages never repeat input values, SQL, URLs, secrets or stack traces. The Host adds its own codes for the model (`TOO_MANY_TOOL_CALLS`, `INJECTION_DETECTED`, `INVALID_TOOL_RESULT`). If Python reports "The data source is not loaded", the Host loads the source version and retries once.

### 8.3 Orchestration rules (Host)

- Tools are discovered with `tools/list` and cached for 30 s per role and source binding.
- The model sees only tools allowed for the user's role and the selected source. For external sources: `describe_data_source`, `analyze_metric`, `retrieve_domain_context`, plus the two Legacy_Profile tools when the source qualifies.
- `MAX_AGENT_STEPS` (default 4, 1–6). At most 4 tool calls are executed per step; extra calls get `TOO_MANY_TOOL_CALLS`. One deadline bounds the run; each MCP call gets `min(MCP_TIMEOUT_MS, time left)`.
- Every figure in the final summary is matched against numbers in the tool outputs; unmatched figures are marked `[unverified]`.

### 8.4 Legacy_Profile

An external source is **Legacy_Profile** when its mapping supplies every input of the original `get_customer_metrics` and `search_activity_logs` results and a bounded sample (5,000 rows per concept) converts without errors. The check runs at validation and on every load; it fails closed. `churn_risk` then comes from a mapped band or the Rule_V1 derivation, never from a model score. `predict_churn` is never available for external sources because the model was trained on the internal feature schema only.

Verify the contract against a running server (from `host/`):

```powershell
npm run contract:verify -- --url http://localhost:8000/mcp
```

It reads `INTERNAL_SERVICE_SECRET` from the environment or `host/.env` and never prints it. The last recorded run (contract 1.3.0, trained model active) passed 40 checks with 0 failures.

---

## 9. Database architecture and data model

### 9.1 Separation

- **`datamind_host`** (Host, Prisma) holds application metadata: users, tokens, sessions, traces, audit, provider configurations, the external source registry. It never holds business data.
- **`datamind_business`** (Python, read-only at runtime) holds the synthetic business dataset.
- **`datamind_activity`** (Python, read-only at runtime) holds activity events.
- **`datamind_business_test`** and **`datamind_activity_test`** are used only by destructive integration tests, with separate test logins.
- **External sources** are reached by Python with one read-only login per source. Local verification used two external test databases, `datamind_ext_crm_test` (PostgreSQL) and `datamind_ext_shop_test` (MongoDB).

### 9.2 Host database (`datamind_host`)

Migrations (`host/prisma/migrations/`): `20261020000000_init`, `20261214093513_m2_audit_status_query_session`, `20261225120000_p6_query_session_events`, `20261227100000_p6_llm_provider_configs`, `20261228100000_eds_external_data_sources`, `20261229100000_llm_provider_endpoint`.

| Table | Purpose |
|---|---|
| `users` | Accounts; Argon2id hash; role `ADMIN`, `DATA_ANALYST` or `VIEWER` |
| `refresh_tokens` | SHA-256 of the opaque token, rotation family, revocation chain |
| `query_sessions` | One question: PII-masked title, status, error code, and for external runs the source id, connection version, mapping version and as-of instant (immutable) |
| `query_session_events` | Observable trace (at most 100 events; no question text, results or model text) |
| `mcp_tool_audit_logs` | One row per tool call with masked arguments and status |
| `llm_provider_configs` | One per provider: model, encrypted key (ciphertext, nonce, tag, key version), optional gateway `base_url` and `auth_scheme` |
| `llm_provider_state` | Single row naming the active configuration and a revision counter |
| `admin_audit_events` | Append-only admin audit trail (ids, fixed action, outcome, code) |
| `data_sources` | External source registry (engine, status, current versions, AI-processing flag) |
| `data_source_connection_versions` | Append-only connection settings plus the Python-sealed credential |
| `data_source_discoveries` | Schema discovery snapshots (metadata only) |
| `data_source_mapping_versions` | Append-only mappings with validation results, capabilities and the Legacy_Profile flag |
| `data_source_grants` | Which roles or users may select a source |

```mermaid
erDiagram
    users ||--o{ refresh_tokens : owns
    users ||--o{ query_sessions : asks
    users ||--o{ mcp_tool_audit_logs : "acts in"
    users |o--o{ admin_audit_events : "acts in"
    query_sessions ||--o{ query_session_events : records
    query_sessions |o--o{ mcp_tool_audit_logs : "groups"
    llm_provider_configs |o--o| llm_provider_state : "is active in"
    data_sources ||--o{ data_source_connection_versions : versions
    data_sources ||--o{ data_source_mapping_versions : versions
    data_sources ||--o{ data_source_grants : grants
    data_source_connection_versions ||--o{ data_source_discoveries : discovers
    data_source_connection_versions ||--o{ data_source_mapping_versions : "is mapped by"
    data_source_discoveries ||--o{ data_source_mapping_versions : "is basis of"
    data_source_connection_versions |o--o{ query_sessions : "used by"
    data_source_mapping_versions |o--o{ query_sessions : "used by"
    users |o--o{ data_source_grants : "granted to"
```

**Guard triggers.** The external-sources migration adds 11 triggers: the admin audit table is append-only, connection, mapping and discovery versions are append-only (only purge, reseal and validation updates are allowed), sources cannot be hard-deleted, session provenance cannot change, and TRUNCATE is refused outside `_test` databases. The Host readiness check verifies that each trigger exists and is enabled.

### 9.3 Business database (`datamind_business`)

| Table | Contents |
|---|---|
| `customers` | `CUST-nnnn`, company and contact, `segment` (starter, growth, enterprise), industry, region, seats, status (active, at_risk, churned), dates |
| `subscriptions` | Type (monthly, annual, multi_year), term, monthly price, dates, status |
| `transactions` | Amount, timestamp, status (completed, refunded, failed) |
| `customer_metrics` | One row per customer: purchases, spending, last activity and login, login frequency, support requests, usage score, Rule_V1 band |
| `churn_predictions` | Per customer and model version: probability, band, flag, scored time |
| `dataset_metadata` | Single row: dataset version, generator version, seed, as-of date, counts, checksum |

Foreign keys: subscriptions, transactions, metrics and predictions reference `customers`; transactions reference `subscriptions`. MongoDB `activity_events.customer_id` links to `customers.id` by value only.

Database roles: `datamind_owner` (migrations), `datamind_loader` (loaders; no DELETE or TRUNCATE), `datamind_scoring` (writes `churn_predictions` only), `datamind_analytics_ro` (the only runtime login: SELECT, `default_transaction_read_only = on`, 5 s statement timeout). MongoDB: `activity_owner`, `activity_loader`, `activity_reader` (runtime). Details: [`docs/data/data-dictionary.md`](docs/data/data-dictionary.md).

### 9.4 Activity database (`datamind_activity`)

One collection, `activity_events`, with a strict JSON-schema validator (`event_id`, `customer_id`, `event_type`, `timestamp`, `metadata`), nine event types (`login`, `logout`, `page_view`, `report_export`, `dashboard_view`, `api_call`, `support_ticket`, `billing_update`, `feature_usage`) with per-type metadata rules, and indexes on `(customer_id, timestamp)`, `(event_type, timestamp)` and unique `event_id`.

### 9.5 Semantic concepts for external sources

| Concept | Mappable fields |
|---|---|
| `customer` (required) | company_name, contact_name, contact_email, plan_tier, industry, region, status, signup_at, seats, churned_at, last_login_at, usage_score, support_tickets_90d, churn_risk |
| `subscription` | start_at, end_at, monthly_price, term_months, status, subscription_type |
| `transaction` | amount, occurred_at, status, subscription_id |
| `payment` | amount, paid_at, status, method |
| `activity_event` | event_type, occurred_at |

The mapped fields determine the source's capabilities: `customer.list`, `customer.segment_compare`, `revenue.by_period`, `transaction.analysis`, `subscription.mrr`, `activity.trend`, `support.trend`, `churn.rule_bands`, `data_quality`. `churn.prediction` is never available for an external source.

---

## 10. External data sources

Status: **Implemented and verified** for PostgreSQL and MongoDB against local external test databases (External Data Sources Extension, P9-01 to P9-26, 90 of 90 points). Supabase presets are **implemented, not live-verified**. User guide: [`docs/guides/external-data-sources.md`](docs/guides/external-data-sources.md).

### 10.1 Workflow (ADMIN, Data sources area)

1. **Register** a source: name, engine (`postgresql`, `supabase` or `mongodb`), structured settings (host, port, database, login, TLS mode, optional CA bundle) and the password. Settings are never a URL.
2. **Credential relay:** the Host holds the password in memory for that request only and relays it once to Python (`/internal/v1/sources/seal`). Python checks egress and TLS, inspects the login, and seals the credential with AES-256-GCM (AAD `datamind-source:v1|sourceId|connectionVersion|engine`) using `DATA_SOURCE_MASTER_KEYS`, which only Python holds. The Host stores ciphertext it cannot decrypt.
3. **Read-only check:** a login with write privileges is refused (`not_read_only`); built-in Supabase roles are refused.
4. **Discover** the schema (metadata only, no row values).
5. **Preview** at most 10 rows, PII masked, never stored, ADMIN only.
6. **Map** fields to concepts with value maps, scales (cents), time zones and derivations (`status_rules`, `rule_v1_churn_risk`, `tenure_months`, `last_login_days`, `support_tickets_90d`, `usage_score`).
7. **Validate and test** the mapping: bounded data checks, capability probes, data-quality notes and the Legacy_Profile check.
8. **Activate** a connection version together with a mapping version.
9. **Grant** roles or users, and optionally **allow AI processing** (default off: results then go only to the offline rule engine).
10. Users **select** the source in AI Analytics; each session records the source, versions and as-of instant.
11. Questions run through MCP with the signed `dms` claim; no internal data is read.
12. Answers show **"External source: <name>"** and the mapping version.

### 10.2 Rules

- **Versions.** Connection versions (credential rotation) and mapping versions are append-only. Rotating a credential creates a new connection version and purges the old ciphertext (the row stays as history).
- **As-of.** `request_time` (default, fixed once per run) or `mapped_field`; history bounds come from the mapping, and ranges outside history return `outside_history`.
- **Egress (Python).** Public addresses are allowed; private ranges only inside `DATA_SOURCE_ALLOWED_CIDRS`; loopback only with `DATA_SOURCE_ALLOW_LOOPBACK_FOR_TESTS` in test or development; link-local, metadata, multicast and reserved addresses are always refused; every resolved address is checked. MongoDB host names and replica sets require `DATA_SOURCE_MONGODB_EGRESS_ENFORCED=true` (an OS-level egress firewall), otherwise one IP literal.
- **Queries.** Fixed templates compiled from the mapping: PostgreSQL through `psycopg.sql` with bound values in read-only transactions with a statement timeout; MongoDB through allowlisted pipeline stages (`$match`, `$lookup`, `$unwind`, `$group`, `$project`, `$sort`, `$limit`).
- **Connections.** Per-call connections bounded to `poolMaxSize` per source login; at most `DATA_SOURCE_MAX_LOADED` (default 8) loaded source versions.
- **Errors.** Fixed codes (for example `SOURCE_CHECK_FAILED`, `SOURCE_UNAVAILABLE`, `MAPPING_INVALID`, `FORBIDDEN_SOURCE`) without host names, addresses or secrets. Troubleshooting: [`docs/guides/external-source-troubleshooting.md`](docs/guides/external-source-troubleshooting.md).

---

## 11. Machine learning and churn prediction

**Goal.** Rank active customers by the likelihood that they churn within 90 days, so analysts can act early.

**Data (synthetic, decision D8).** Deterministic generator `datamind-gen-1.0.0+hist24+rng-mt19937-gb-sha256sub-v1`, seed `20261223`, as-of `2026-12-23`, dataset `ds-6f4f387c9517`: 2,000 customers, 6,870 subscriptions, 15,260 transactions, 395,311 activity events, 24 months of history. Label: churned in (T, T + 90 days] with T = as-of − 90 days; 94 positives among 1,198 eligible customers (7.85%).

**Training.** `python -m ml.train --profile dev` compares logistic regression and random forest (each with and without class balancing) against a prior baseline and Rule_V1, by mean 5-fold cross-validated PR-AUC on the training split. Features (22, schema `fs-1`): segment, industry, region, seats, history and tenure, contract length, price and days to renewal, purchases and spending, failed payments, downgrades, support tickets, logins, last login, usage score, feature usage, days since last activity. The feature builder filters on the as-of date; preprocessing is fitted on the training split only.

**Model `churn-rf-ds-6f4f387c9517-v1`.** `RandomForestClassifier` (300 trees, `min_samples_leaf=5`) in a scikit-learn pipeline. Metadata: [`server/models/churn/churn-rf-ds-6f4f387c9517-v1.json`](server/models/churn/churn-rf-ds-6f4f387c9517-v1.json); the `.joblib` artifact is git-ignored and rebuilt by training. Activated at runtime with `CHURN_MODEL_VERSION`.

| Metric (synthetic development data) | Value |
|---|---|
| Mean CV PR-AUC (training split, 5 folds) | 0.415 (std 0.155) |
| Holdout PR-AUC | 0.379 (95% CI 0.227 to 0.577) |
| Holdout ROC-AUC | 0.906 |
| F1 at threshold 0.1808 | 0.500 |
| Recall | 0.789 (15 of 19) |
| Precision | 0.366 (15 of 41) |
| Baselines (holdout PR-AUC) | prior 0.079, Rule_V1 0.076 |

Threshold and bands: high when p ≥ 0.1808 (the out-of-fold F1 maximum), medium from 0.0904, low below.

> [!IMPORTANT]
> These are results on synthetic data from one generator and one snapshot, with only 19 positives in the holdout, so every interval is wide. They do not estimate real-world performance. Probabilities are not calibrated; bands are operational categories. `days_to_renewal` dominates feature importance because the generator cancels subscriptions only at renewal points. The artifact loads only with the exact library versions it was trained with.

Rule_V1 (`server/app/domain/status_rules.py`) is the interim rule shown until a model prediction exists: high if last login > 30 days or ≥ 8 support tickets in 90 days; medium if last login > 14 days, ≥ 4 tickets or usage score < 40; otherwise low. It is labelled as a rule, never as a prediction.

Reports: [`docs/ml/README.md`](docs/ml/README.md), [`docs/ml/evaluation.md`](docs/ml/evaluation.md), [`docs/ml/features.md`](docs/ml/features.md), [`docs/ml/feature_importance.md`](docs/ml/feature_importance.md).

---

## 12. Host REST API

Contract: REST **1.2.0** ([`docs/contracts/rest-api-contract.json`](docs/contracts/rest-api-contract.json)); prose: [`docs/api/README.md`](docs/api/README.md), [`docs/api/sse-protocol.md`](docs/api/sse-protocol.md). Prefix `/api/v1` (`API_PREFIX`). "any" means any signed-in role.

Every JSON response uses one envelope and `Cache-Control: no-store`:

```json
{
  "success": true,
  "data": {},
  "meta": { "traceId": "<uuid>", "timestamp": "<ISO-8601>" },
  "error": null
}
```

Errors set `success: false`, `data: null` and `error: { "code", "message", "details"? }`; validation errors list `details.issues[]` with `path`, `code`, `message`. Unknown request keys are refused.

### Health and authentication

| Method | Path | Role | Purpose |
|---|---|---|---|
| GET | `/api/v1/health/live` | public | Process is up |
| GET | `/api/v1/health/ready` | public | Host database and MCP ready (Redis non-critical); 503 otherwise |
| POST | `/api/v1/auth/login` | public (5 per 15 min per IP) | `email`, `password` → access token, sets `dm_rt` cookie |
| POST | `/api/v1/auth/refresh` | refresh cookie | Rotate; `TOKEN_REUSE_DETECTED` on replay |
| POST | `/api/v1/auth/logout` | refresh cookie | Revoke and clear |
| GET | `/api/v1/auth/me` | any | Current user |

```http
POST /api/v1/auth/login
Content-Type: application/json

{ "email": "viewer@datamind.com", "password": "<password>" }
```

```json
{ "success": true,
  "data": { "user": { "id": "<uuid>", "email": "viewer@datamind.com", "role": "VIEWER" },
            "accessToken": "<access-token>", "tokenType": "Bearer",
            "accessTokenExpiresAt": "<ISO-8601>" },
  "meta": { "traceId": "<uuid>", "timestamp": "<ISO-8601>" }, "error": null }
```

### Dashboard, customers, churn and status

| Method | Path | Role | Purpose |
|---|---|---|---|
| GET | `/api/v1/analytics/overview` | any | KPIs, revenue, segmentation, activity, churn summary |
| GET | `/api/v1/customers` | any | Search, filter, sort, pages (VIEWER: no probabilities) |
| GET | `/api/v1/customers/{customerId}` | any | Customer detail |
| GET | `/api/v1/customers/{customerId}/activity` | ADMIN, DATA_ANALYST | Activity log |
| POST | `/api/v1/churn/predict` | ADMIN, DATA_ANALYST | Score `customerIds` on demand |
| GET | `/api/v1/churn/overview` | any | Risk bands, histogram, top at risk (VIEWER: hidden) |
| GET | `/api/v1/churn/model-metrics` | any | Model card metrics |
| GET | `/api/v1/system/status` | ADMIN | Components, dataset, model, active LLM |

### AI analytics, sessions and traces

| Method | Path | Role | Purpose |
|---|---|---|---|
| GET | `/api/v1/analytics/capabilities` | any | Allowed tools, mode, limits, contract version |
| POST | `/api/v1/analytics/query` | any (per-tool RBAC, per-user limits) | Ask a question; JSON or SSE |
| GET | `/api/v1/analytics/data-sources` | any | Selectable sources (internal plus granted active external) |
| GET | `/api/v1/analytics/sessions` | any | Own sessions (cursor pages) |
| GET | `/api/v1/analytics/sessions/{sessionId}` | owner | Session detail (404 for others, also ADMIN) |
| GET | `/api/v1/analytics/sessions/{sessionId}/trace` | owner | Stored progress and tool events |

Request body: `prompt` (required, 1–8,000 characters), optional `dateRange {startDate, endDate}`, `limit` (1–50), `tools[]`, `dataSourceId` (`internal` or a source UUID).

**Streaming.** With `Accept: text/event-stream` the Host streams `event: <name>` frames: `progress` (`started`, `tools_discovered`, `thinking`, `answering`), `tool` (step, tool, status, duration, summary), then exactly one `result` (summary, `tableData`, `chartConfig`, `executionTrace`, `meta` with `llmProvider`, `modelId`, `dataSource`) or one `error`. A `: ping` comment is sent every 15 s. Checks that fail before the stream starts return a normal JSON error. To cancel, the client aborts the request; the session is stored as `aborted` with `CLIENT_DISCONNECTED`. At most 2 questions run per user at a time (`429 CONCURRENT_QUERY_LIMIT`). Without that header the same result is returned as one JSON envelope.

Common errors: `PROMPT_INJECTION_DETECTED`, `FORBIDDEN_ROLE`, `FORBIDDEN_SOURCE`, `AGENT_MAX_STEPS_EXCEEDED`, `RATE_LIMIT_EXCEEDED`, `LLM_UPSTREAM_ERROR`, `LLM_NOT_AVAILABLE`, `MCP_UNAVAILABLE`, `AGENT_DEADLINE_EXCEEDED`, `LLM_UPSTREAM_TIMEOUT`.

### Administration (all ADMIN)

| Method | Path | Purpose |
|---|---|---|
| GET, POST | `/api/v1/admin/users` | List; create (`email`, `password`, `role`) |
| POST | `/api/v1/admin/users/{userId}/role` | Change role (not own role, not the last admin) |
| POST | `/api/v1/admin/users/{userId}/deactivate`, `/reactivate` | Deactivate (revokes refresh tokens) or reactivate |
| GET | `/api/v1/admin/ai-providers` | Storage state, active provider, registry, configurations (no keys) |
| POST | `/api/v1/admin/ai-providers/test` | Check a candidate key (`provider`, `apiKey`, optional `endpoint`); nothing stored |
| POST | `/api/v1/admin/ai-providers/configs` | Create (`provider`, `modelId`, `apiKey`, optional `endpoint`) |
| PATCH, DELETE | `/api/v1/admin/ai-providers/configs/{configId}` | Update model, key or endpoint; remove |
| POST | `/api/v1/admin/ai-providers/configs/{configId}/models` | Refresh the model list |
| POST | `/api/v1/admin/ai-providers/configs/{configId}/inference-test` | One test prompt (`confirmUsage: true`) |
| POST | `/api/v1/admin/ai-providers/configs/{configId}/activate`, `/enable`, `/disable` | Lifecycle |
| GET, POST | `/api/v1/admin/data-sources` | List internal databases and external sources; register (`name`, `settings`, `password`) |
| GET, DELETE | `/api/v1/admin/data-sources/{sourceId}` | Detail; soft delete |
| POST | `/api/v1/admin/data-sources/{sourceId}/connection-versions` | Rotate the credential or settings |
| POST | `/api/v1/admin/data-sources/{sourceId}/test`, `/enable`, `/disable` | Lifecycle |
| PUT | `/api/v1/admin/data-sources/{sourceId}/grants` | `{ roles[], userIds[] }` |
| PUT | `/api/v1/admin/data-sources/{sourceId}/ai-processing` | `{ allow }` |
| POST | `/api/v1/admin/data-sources/{sourceId}/discover` | Start discovery |
| GET | `/api/v1/admin/data-sources/{sourceId}/discoveries/{discoveryId}` | Discovery snapshot |
| POST | `/api/v1/admin/data-sources/{sourceId}/preview` | Masked preview (`discoveryId`, `relation`, `limit` ≤ 10) |
| POST | `/api/v1/admin/data-sources/{sourceId}/mapping-versions` | Create a mapping (`discoveryId`, `mapping`) |
| POST | `/api/v1/admin/data-sources/{sourceId}/mapping-versions/{version}/validate`, `/test` | Validate, test |
| POST | `/api/v1/admin/data-sources/{sourceId}/activate` | Activate `connectionVersion` + `mappingVersion` |

The health routes exist in code and in `docs/api/README.md` but are not listed in the REST contract JSON.

### Python internal REST (Host-internal only)

Not public and never called by the browser. Every request needs the Host's service token; the server binds to `127.0.0.1` by default.

| Path | Purpose |
|---|---|
| `GET /health`, `GET /health/ready` | Liveness and readiness (public) |
| `/mcp` | MCP Streamable HTTP |
| `/internal/v1/overview`, `/customers`, `/customers/{id}`, `/customers/{id}/activity`, `/churn/predict`, `/churn/overview`, `/models/churn/metrics`, `/status` | Data behind the dashboard screens |
| `/internal/v1/sources/seal`, `/inspect`, `/reseal`, `/retire`, `/discover`, `/preview`, `/validate`, `/probe`, `/load`, `/health` | External source lifecycle (ADMIN tokens only) |

---

## 13. Authentication and security

| Control | Implementation |
|---|---|
| Passwords | Argon2id with a dummy hash for unknown emails (no account enumeration by timing) |
| Access token | JWT (default 15 min), returned in the body, kept in memory by the client, never in storage |
| Refresh token | Opaque, SHA-256 stored, rotated on every use within a family; reuse revokes the family. Cookie `dm_rt`: HttpOnly, path `/api/v1/auth`, SameSite `strict` in production (`lax` in development) |
| RBAC | `requireRole` on routes, per-tool policy in the Host, the same matrix again in Python |
| Rate limits | Global, login, refresh and per-user tiers (Redis store, per-instance fallback when Redis is down) and per-user concurrency |
| Input validation | Zod with unknown keys refused, body size limits, a prompt firewall, an injection scan on tool arguments |
| Data access | Read-only logins, fixed query templates, no model-written SQL or MongoDB operators, row and range limits |
| PII | Masked in questions sent to the model, in tool results and in stored titles; emails masked in tool output |
| Provider keys | AES-256-GCM, Host-only keyring, endpoint-bound AAD, never returned or logged, `llm:rekey` rotation |
| External credentials | One-time relay; sealed by Python with a Python-only keyring; old ciphertext purged on rotation |
| Egress | Python resolver checks every address for external sources; gateway allowlist, per-request DNS and peer checks and no redirects for the AI gateway |
| Secrets in logs | pino redaction of keys and auth headers; provider error text redacted and PII-masked |
| Audit | Tool-call audit rows; append-only admin audit; guard triggers on the registry tables |
| Source isolation | Signed `dms` claim per request; immutable session provenance; grants; AI-processing opt-in |
| Headers | Helmet on the Host; production CSP served by `vite preview` (see [`docs/frontend/SECURITY_HEADERS.md`](docs/frontend/SECURITY_HEADERS.md)) |

**Known security limitations**
- The Host database role owns its tables, so it could disable the guard triggers. This is detected (readiness check and fail-closed data-source writes), not prevented. Splitting the owner and application roles is a Phase 8 proposal.
- An audit hash chain over audit rows is deferred (not approved).
- A compromise of the Python host exposes its source keyring and loaded credentials; external logins are read-only, so the exposure is read access to the mapped relations.
- Local development runs Host to Python over HTTP on loopback; production needs HTTPS or a private network.

Further reading: [`docs/phase4/SECURITY_CLOSEOUT.md`](docs/phase4/SECURITY_CLOSEOUT.md), [`docs/guides/external-source-credentials.md`](docs/guides/external-source-credentials.md), [`docs/architecture/EXTERNAL_DATA_SOURCES_DECISIONS.md`](docs/architecture/EXTERNAL_DATA_SOURCES_DECISIONS.md).

---

## 14. Project structure

```text
Datamind-mcp/
├── client/                    React client (Vite)
│   ├── src/api/               API client, Zod schemas, SSE reader, errors
│   ├── src/app/               Router, guards, providers
│   ├── src/features/          overview, workspace, customers, churn, traces, history, settings, datasources
│   ├── src/components/        Shared UI, tables, charts
│   ├── e2e/                   Playwright specs (offline and live)
│   └── config/                Security headers for preview and build
├── host/                      Node.js Host (Express, TypeScript)
│   ├── src/domain/            Entities, policies, schemas, errors, interfaces
│   ├── src/application/       Orchestrator, services, provider resolver, ports
│   ├── src/infrastructure/    MCP client, LLM adapters, security, config, logging
│   ├── src/presentation/      Routes, controllers, middlewares, SSE
│   ├── src/repository/        Prisma repositories
│   ├── prisma/                schema.prisma, migrations, seed, rollback scripts
│   ├── scripts/               contract export and verify, llm-rekey, smoke
│   ├── tools/                 Contract verifier, fake MCP server
│   ├── tests/                 Jest unit and integration tests
│   └── tests-db/              Jest tests against PostgreSQL
├── server/                    Python MCP server (FastAPI + FastMCP)
│   ├── app/api/               /health, /internal/v1 routes
│   ├── app/mcp/               FastMCP server, middleware, errors
│   ├── app/tools/             The six MCP tools
│   ├── app/resources/         The three MCP resources
│   ├── app/services/          Shared service layer
│   ├── app/repositories/      PostgreSQL and MongoDB repositories
│   ├── app/semantic/          Semantic layer, capabilities, Legacy_Profile
│   ├── app/datasources/       External connectors, egress, sealing, discovery
│   ├── app/security/          Service token, RBAC
│   ├── app/ml/                Runtime model loading and features
│   ├── ml/                    Training, evaluation, EDA
│   ├── scripts/               migrate, mongo_setup, dataset generation and reset, scoring
│   ├── migrations/            PostgreSQL SQL migrations, MongoDB validator and indexes
│   ├── models/churn/          Committed model metadata (artifacts are git-ignored)
│   └── tests/                 pytest unit tests; tests/integration (destructive, test stores)
├── scripts/dev-db/            Windows provisioning of local PostgreSQL and MongoDB
├── docs/                      API, contracts, architecture, guides, data, ML, phase reports
├── design-preference/         Google Stitch screen designs (reference)
├── .kiro/specs/               Phase specifications (requirements, design, tasks)
├── .github/workflows/ci.yml   CI definition (five jobs)
├── infra/                     Placeholder for Phase 8 deployment files
├── prd.md                     Product requirements
├── ARCHITECTURE.md            Architecture (partly outdated; see section 25)
├── CONTRACT_DECISIONS.md      Decisions D1 to D10
├── IMPLEMENTATION_PLAN.md     Roadmap and workflow
├── TASK_BREAKDOWN.md          Authoritative task matrix and points
└── PROGRESS_LOG.md            Dated progress records
```

---

## 15. Local installation on Windows

The project is developed on Windows with PowerShell. No Docker and no WSL are required: PostgreSQL and MongoDB run as portable processes bound to loopback. Full details: [`docs/data/local-setup.md`](docs/data/local-setup.md).

### 15.1 Prerequisites

| Tool | Version |
|---|---|
| Node.js | 22 or newer (CI uses 24.x) |
| Python | 3.11 (verified in CI); 3.12 also works for development |
| PostgreSQL | 16 (portable binaries zip) |
| MongoDB | 8.0 (portable zip; may need the Visual C++ redistributable) |
| Git | any recent version |
| Redis | optional (the Host runs with a per-instance rate-limit fallback) |

### 15.2 Ports and startup order

| Service | Default port | Note |
|---|---|---|
| PostgreSQL | 5432 | loopback |
| MongoDB | 27017 | loopback |
| Python MCP server | 8000 | `PORT` in `server/.env` |
| Node Host | 4000 | `PORT` in `host/.env` |
| Vite dev server | 5173 | proxies `/api` to `HOST_PROXY_TARGET` (default `http://localhost:4000`) |
| Vite preview | 4173 | production build with production headers |

Start in this order: databases → Python server → Host → client. If Python runs on a port other than 8000, set `FAST_MCP_SERVER_URL` in `host/.env` to match.

### 15.3 Steps

Clone the repository and open PowerShell at its root:

```powershell
git clone <repository-url> Datamind-mcp
Set-Location Datamind-mcp
```

**1. Database binaries.** Download PostgreSQL 16 and MongoDB 8.0 portable zips into a `.devtools` folder *next to* the repository (never inside it) and extract them so that `.devtools\pgsql\bin\postgres.exe` and `.devtools\mongodb\bin\mongod.exe` exist. `docs/data/local-setup.md` lists the exact files and SHA-256 values.

**2. Environment files.** Copy the examples; the files you create are git-ignored:

```powershell
Copy-Item host\.env.example host\.env
Copy-Item server\.env.example server\.env
Copy-Item client\.env.example client\.env.local
```

Edit `host\.env` and `server\.env` and set the non-database values, for example strong random `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET` and an `INTERNAL_SERVICE_SECRET` that is identical in both files. Never paste real secrets into tracked files.

**3. Python environment** (from `server\`):

```powershell
Set-Location server
python -m venv .venv
.venv\Scripts\python.exe -m pip install -r requirements-dev.txt
Set-Location ..
```

**4. Provision databases** (repository root). This creates the clusters, logins, empty databases and role settings, starts both servers and writes the generated connection URLs into `host\.env`, `server\.env` and `server\.env.scripts`. Passwords are kept in `.devtools\secrets`. It is safe to re-run.

```powershell
powershell -ExecutionPolicy Bypass -File scripts\dev-db\init.ps1
```

After a reboot use `scripts\dev-db\start.ps1`; `status.ps1` (add `-Verify` for the security checks) and `stop.ps1` are also available.

**5. Business schema, dataset and model** (from `server\`, default `--profile dev`):

```powershell
Set-Location server
.venv\Scripts\python.exe -m scripts.migrate
.venv\Scripts\python.exe -m scripts.mongo_setup
.venv\Scripts\python.exe -m scripts.reset_dataset --profile dev --confirm-business-db datamind_business --confirm-activity-db datamind_activity --seed 20261223 --as-of 2026-12-23
.venv\Scripts\python.exe -m scripts.verify_dataset
.venv\Scripts\python.exe -m scripts.check_consistency
.venv\Scripts\python.exe -m ml.train --profile dev
```

`reset_dataset` empties and reloads both development stores, so it needs the explicit confirmation flags. Training writes `models\churn\<version>.json` and the git-ignored artifact; then set `CHURN_MODEL_VERSION=<version>` in `server\.env` (for this dataset: `churn-rf-ds-6f4f387c9517-v1`). Optional batch scoring: `.venv\Scripts\python.exe -m scripts.score_batch --profile dev --model-version <version> --confirm-business-db datamind_business --limit 50`.

**6. Start the Python server** (from `server\`):

```powershell
.venv\Scripts\python.exe main.py
```

**7. Host** (new terminal, from `host\`). Set `LLM_PROVIDER=local-rule` in `host\.env` to run without any AI key.

```powershell
Set-Location host
npm ci
npm run db:migrate:deploy
npm run db:seed
npm run dev
```

`db:seed` creates `admin@datamind.com`, `analyst@datamind.com` and `viewer@datamind.com`. Set `SEED_ADMIN_PASSWORD`, `SEED_ANALYST_PASSWORD` and `SEED_VIEWER_PASSWORD` (12+ characters) in the environment first, otherwise random passwords are generated and printed once.

**8. Client** (new terminal, from `client\`):

```powershell
Set-Location client
npm ci
npm run dev
```

Open `http://localhost:5173` and sign in. The Host's `CORS_ORIGIN` must contain exactly `http://localhost:5173`.

### 15.4 Start and stop the whole application

After the one-time setup above, start everything from the repository root in one command. It starts PostgreSQL and MongoDB (`scripts\dev-db\start.ps1`), then the Python server, the Host and the Vite client, and waits until each answers its readiness check before starting the next:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\dev\start.ps1
powershell -ExecutionPolicy Bypass -File scripts\dev\status.ps1    # ports, owning processes, readiness
powershell -ExecutionPolicy Bypass -File scripts\dev\stop.ps1      # client, Host, Python (add -IncludeDatabases to stop the databases too)
```

- The services run as independent background processes: closing the PowerShell or IDE terminal does not stop them. Logs: `.devtools\logs\app\{python,host,client}.log`; process records: `.devtools\run\`.
- Ports come from `server\.env` (`PORT`) and `host\.env` (`PORT`, `API_PREFIX`); Vite uses 5173. The script refuses to start when `FAST_MCP_SERVER_URL` or `HOST_PROXY_TARGET` points at a different port, and leaves an already-ready service running instead of starting a duplicate.
- Set `CHURN_MODEL_VERSION` in `server\.env` (the script warns when it is missing); otherwise churn prediction is not offered.
- `-AcceptanceLimits` raises the login, refresh and per-user limits for that Host process only, for automated multi-role browser runs from one IP; `host\.env` is not changed.

### 15.5 Health checks

```powershell
Invoke-RestMethod http://localhost:8000/health          # Python liveness
Invoke-RestMethod http://localhost:8000/health/ready    # Python stores
Invoke-RestMethod http://localhost:4000/api/v1/health/ready   # Host database and MCP
```

As ADMIN, **Settings** and **Data sources** show component health; `GET /api/v1/system/status` returns it as JSON.

### 15.6 Troubleshooting

| Symptom | Likely cause and fix |
|---|---|
| Every page shows "This could not be loaded — DataMind MCP cannot be reached" | The local servers are not running (for example, they were started from a terminal that has since closed). Run `scripts\dev\status.ps1`, then `scripts\dev\start.ps1`, and reload the page |
| "Failed to fetch dynamically imported module: http://localhost:5173/src/…" | The Vite dev server stopped while the tab was open (the browser gets connection refused for the route's module). Start it with `scripts\dev\start.ps1` and use **Reload page** |
| Host exits at start with a configuration report | A required variable is missing or invalid (`CORS_ORIGIN`, `DATABASE_URL`, `REDIS_URL`, JWT secrets), or `LLM_PROVIDER` needs `LLM_API_KEY`; use `local-rule` offline |
| Workspace shows "The analytics service is unavailable" | Python is not running, or `FAST_MCP_SERVER_URL` points at the wrong port |
| 401 between Host and Python | `INTERNAL_SERVICE_SECRET` differs between `host\.env` and `server\.env` |
| Port 5432 or 27017 in use | `Get-NetTCPConnection -LocalPort 5432` shows the owning process |
| `predict_churn` not offered | `CHURN_MODEL_VERSION` is unset or the artifact was not trained on this machine |
| Saving an AI provider fails with storage not configured | Set `LLM_CREDENTIALS_KEYS` in `host\.env` and restart |
| "The language model is unavailable" | Check the provider in Settings; run the inference test; the model may not support tool calling |

---

## 16. Configuration reference

Values below are defaults or placeholders. The authoritative definitions are `host/src/infrastructure/config/env.schema.ts`, `server/app/config/settings.py` and the `.env.example` files.

### Host (`host/.env`)

| Variable | Purpose | Required | Default or example |
|---|---|---|---|
| `NODE_ENV` | `development`, `test`, `production` | no | `development` |
| `PORT`, `API_PREFIX` | Listen port, API prefix | no | `4000`, `/api/v1` |
| `CORS_ORIGIN` | Exact allowed origins (comma-separated; `*` refused in production) | **yes** | `http://localhost:5173` |
| `TRUST_PROXY` | Reverse-proxy hop count | no | `1` |
| `REQUEST_TIMEOUT_MS`, `AGENT_STREAM_TIMEOUT_MS`, `SHUTDOWN_DRAIN_TIMEOUT_MS` | Timeouts | no | `15000`, `90000`, `10000` |
| `DATABASE_URL` | `datamind_host` connection | **yes** | `postgresql://<user>:<password>@localhost:5432/datamind_host` |
| `REDIS_URL` | Rate-limit store (Redis may be down) | **yes** (format) | `redis://localhost:6379` |
| `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET` | Token secrets (32+ characters, different) | **yes** | `<random-32-plus-characters>` |
| `JWT_ACCESS_EXPIRES_IN`, `JWT_REFRESH_EXPIRES_IN`, `JWT_ISSUER`, `JWT_AUDIENCE` | Token settings | no | `15m`, `7d`, `datamind-host`, `datamind-api` |
| `INTERNAL_SERVICE_SECRET` | Host ↔ Python service-token key (same value in `server/.env`) | yes in production | `<random-32-plus-characters>` |
| `RATE_LIMIT_*` | Global 1000/min, login 5/15 min, refresh 30/15 min, per user ADMIN 30, analyst 10, viewer 5 per minute | no | see schema |
| `AUDIT_STRICT` | Fail runs when audit writes fail | no | `true` in production |
| `TOKEN_RETENTION_DAYS`, `TOKEN_CLEANUP_INTERVAL_MS` | Refresh-token cleanup | no | `30`, `21600000` |
| `FAST_MCP_SERVER_URL` | Python MCP endpoint | no | `http://localhost:8000/mcp` |
| `MCP_TIMEOUT_MS` | Per MCP call | no | `5000` |
| `DEMO_FALLBACK_MODE` | Serve labelled mock data instead of Python | no | `false` |
| `LLM_PROVIDER` | Environment provider when no admin configuration is active: `openai`, `groq`, `openrouter`, `ollama`, `gemini`, `local-rule` | no | `openai` |
| `LLM_API_KEY`, `LLM_MODEL`, `LLM_BASE_URL` | Environment provider key and overrides | key required for hosted providers | `<your-provider-api-key>` |
| `LLM_TIMEOUT_MS`, `MAX_AGENT_STEPS`, `MAX_PROMPT_TOKENS`, `MAX_CONCURRENT_QUERIES_PER_USER` | Model and agent limits | no | `15000`, `4`, `1000`, `2` |
| `LLM_CREDENTIALS_KEYS` | Keyring for admin-saved provider keys: `v1:<base64 of 32 bytes>[,v2:…]` | no (needed to save keys) | `v1:<base64-32-random-bytes>` |
| `LLM_GATEWAY_ALLOWED_HOSTS` | Extra Anthropic-format gateway host names (exact, ≤ 20) | no | `gateway.example.com` |
| `SEED_ADMIN_PASSWORD`, `SEED_ANALYST_PASSWORD`, `SEED_VIEWER_PASSWORD` | Seed account passwords (read by `db:seed`) | yes in production | set in the shell |

### Python server (`server/.env`, read from the `server/` directory)

| Variable | Purpose | Required | Default |
|---|---|---|---|
| `APP_ENV` | `development`, `test`, `production` (production hides API docs) | no | `development` |
| `HOST`, `PORT`, `LOG_LEVEL` | Bind address, port, log level | no | `127.0.0.1`, `8000`, `INFO` |
| `INTERNAL_SERVICE_SECRET` | Same value as the Host | **yes** | — |
| `BUSINESS_DB_URL` | Read-only `datamind_analytics_ro` URL | no (readiness reports `not_configured`) | — |
| `MONGODB_URI`, `MONGODB_DB` | Read-only `activity_reader` URI, database | no | —, `datamind_activity` |
| `DB_CONNECT_TIMEOUT_MS`, `DB_QUERY_TIMEOUT_MS`, `DB_POOL_*`, `MONGODB_SERVER_SELECTION_TIMEOUT_MS` | Connection limits | no | `5000` and pool 1 to 5 |
| `CORS_ORIGINS` | Normally empty (only the Host calls Python) | no | empty |
| `CHURN_MODEL_VERSION`, `CHURN_MODEL_DIR`, `CHURN_ARTIFACT_DIR` | Model activation and locations | no | unset, `models/churn`, `.artifacts/churn` |
| `DATA_SOURCE_MASTER_KEYS` | Keyring sealing external-source credentials (Python only) | no (needed for external sources) | `v1:<base64-32-random-bytes>` |
| `DATA_SOURCE_ALLOWED_CIDRS` | Private networks allowed for external sources | no | empty |
| `DATA_SOURCE_ALLOW_LOOPBACK_FOR_TESTS` | Allow loopback sources (test and development only) | no | `false` |
| `DATA_SOURCE_MONGODB_EGRESS_ENFORCED` | Allow MongoDB host names (requires an OS egress firewall) | no | `false` |
| `DATA_SOURCE_CA_BUNDLE_DIR`, `DATA_SOURCE_MAX_LOADED` | CA bundles, loaded-source limit | no | unset, `8` |

Script-only URLs for owner, loader and scoring roles live in the git-ignored `server/.env.scripts` (see `server/.env.scripts.example`); the running server never reads it.

### Client (`client/.env.local`)

| Variable | Purpose | Default |
|---|---|---|
| `VITE_API_BASE_URL` | Same-origin API path (absolute URLs refused) | `/api/v1` |
| `HOST_PROXY_TARGET` | Dev and preview proxy target (not exposed to the browser) | `http://localhost:4000` |

Any other `VITE_*` variable, or one that looks like a secret, fails the build.

### Testing

| Variable | Used by |
|---|---|
| `DATAMIND_DESTRUCTIVE_TEST_*` (business owner, loader, scoring, analytics URLs; MongoDB owner, loader, reader URIs; `DATAMIND_DESTRUCTIVE_TEST_TARGETS=datamind_business_test,datamind_activity_test`) | `pytest tests/integration` (test stores only) |
| `DATAMIND_EXT_TEST_PG_OWNER_URL`, `DATAMIND_EXT_TEST_PG_READER_URL`, `DATAMIND_EXT_TEST_MONGO_WRITER_URI`, `DATAMIND_EXT_TEST_MONGO_READER_URI` | External-source integration tests |
| `E2E_LIVE_HOST=1`, `E2E_ADMIN_PASSWORD`, `E2E_ANALYST_PASSWORD`, `E2E_VIEWER_PASSWORD`, `E2E_HOST_MODE`, `E2E_OUTAGE`, `E2E_TOOL_TIMEOUT`, `E2E_EXT_PG_URL`, `E2E_EXT_MONGO_URI` | Playwright live specs |
| `DM_DEVTOOLS` | Path of the `.devtools` folder for `provision.py` |

---

## 17. Using DataMind

| Screen | Who | What |
|---|---|---|
| Login | everyone | Sign in; the session survives a reload through the refresh cookie |
| Overview | all roles | KPIs, revenue, segments, activity, churn risk, model card, recent questions; ADMIN also sees system status |
| AI Analytics | all roles | Ask questions, pick a data source, watch tool calls, cancel, retry, copy, open the trace |
| Customer Analytics | all roles | Search, filter, sort, detail, masked CSV export; activity for ADMIN and analysts only |
| Churn Prediction | all roles | Bands, distribution, model metrics; ranked list and on-demand scoring for ADMIN and analysts |
| Execution Traces, Query History | all roles | Own questions and their stored traces |
| Data sources | ADMIN | Internal database health and dataset; external sources: add, discover, preview, map, validate, activate, grants, AI processing, rotate |
| Settings | all roles; admin sections for ADMIN | Account and capabilities; user administration; AI providers |

**Role summary.** `VIEWER` can ask questions with `get_customer_metrics`, `retrieve_domain_context`, `describe_data_source` and `analyze_metric`, sees no churn probabilities and no activity logs. `DATA_ANALYST` also gets activity search and churn prediction. `ADMIN` additionally manages users, AI providers and data sources.

**Example questions (internal dataset)**
- "Which enterprise customers have the highest churn risk? Show their monthly spend." (`get_customer_metrics`)
- "Compare Starter and Enterprise customers." (`analyze_metric`, several calls)
- "Which high-risk customers are most likely to churn?" (`get_customer_metrics`, then `predict_churn`; ADMIN and analysts)
- "Show recent support tickets for CUST-0042." (`search_activity_logs`; ADMIN and analysts)
- "How is churn risk defined?" (`retrieve_domain_context`)
- "What revenue did we have per month this year?" (`analyze_metric` with `group_by: period`)

**Example questions (external source).** Select the source first: "How many active customers do we have?", "Compare customer segments by revenue", "What can this data source answer?" (`describe_data_source`).

---

## 18. Testing and quality assurance

Run the checks for every part you change before you commit.

| Area | Command (working directory) | Needs |
|---|---|---|
| Host unit and integration | `npm test` (`host/`) | nothing external |
| Host typecheck (= lint) | `npm run typecheck` (`host/`) | — |
| Host build | `npm run build` (`host/`) | — |
| Host database tests | `npm run test:db` (`host/`) | `DATABASE_URL` pointing at a migrated **test** database (for example `datamind_host_test`), never `datamind_host` |
| MCP contract | `npm run contract:verify -- --url http://localhost:8000/mcp` (`host/`) | running Python server |
| Python unit | `.venv\Scripts\python.exe -m pytest` (`server/`) | nothing external |
| Python lint, format, types | `-m flake8 .`, `-m black --check .`, `-m mypy` (`server/`) | — |
| Python integration (destructive, test stores) | `.venv\Scripts\python.exe -m pytest tests/integration` (`server/`) | `DATAMIND_DESTRUCTIVE_TEST_*` and `DATAMIND_EXT_TEST_*` variables |
| Client unit | `npm test` (`client/`) | — |
| Client lint, types, format, build | `npm run lint`, `npm run typecheck`, `npm run format:check`, `npm run build` (`client/`) | — |
| Playwright offline | `npm run e2e` (`client/`; first `npm run e2e:install`) | Host **not** running |
| Playwright live | `$env:E2E_LIVE_HOST='1'` plus the `E2E_*_PASSWORD` variables, then `npx playwright test --workers=1` (`client/`) | full stack running |
| Phase 7 evaluations | `npm run eval:rbac`, `npm run eval:security` (`EVAL_ALLOW_PAID=1` for the two bounded model questions), `npm run eval:tools -- --runner local` (offline baseline) or `--runner host` (active provider; paid), `npm run eval:perf` (`host/`); `evaluation\perf_explain.py` and `evaluation\perf_index_trial.py` (`server/`, with the server folder on the Python path) | running stack; seed passwords in the git-ignored devtools folder |
| Full local stack smoke (P7-01) | `powershell -ExecutionPolicy Bypass -File scripts\smoke\full-stack.ps1 [-PythonUrl http://localhost:8000] [-Output docs\evaluation\<file>.md]` (repository root) | full stack running; seed password in `.devtools\secrets` or `SMOKE_PASSWORD` |

**Local results at checkpoint `cad7b85` (2026-12-29, Windows, Python 3.12.10):** Host jest 1,350 passed, 1 skipped; Host DB tests 35 passed; client vitest 523 passed with lint, typecheck, format and build clean; Python 3.12.10 unit 1,566 passed, 18 skipped; Python integration 355 passed, 1 skipped; flake8, black and mypy clean; `contract:verify` 40 passed; Playwright live 9 passed, 2 skipped (fault runs need their own environment); Playwright offline 17 passed, 15 skipped (live-only specs).

**Local results after Phase 7 (2026-12-29):** Host jest 1,498 passed, 1 skipped (57 suites; the 146 new cases are the injection matrix, the fault matrix and the scoring tests); Host typecheck clean; client vitest 523 passed with lint, typecheck and format clean; Python unit 1,566 passed, 18 skipped; Playwright live `rbac` 3 and `scenarios` 10 passed.

**CI.** `.github/workflows/ci.yml` runs five jobs on every pull request and push to `develop` and `main`. Latest `develop` run (2026-12-29, [run 52493620575](https://github.com/DataMind-MCP/Datamind-mcp/actions/runs/52493620575)):

| Job | Runtime | Result |
|---|---|---|
| Python Server CI | Python 3.11.18 | flake8, black, mypy clean; pytest 1,570 passed, 370 skipped (destructive tests run in the conformance job) |
| Node Host CI | Node 24.x | typecheck, build; Jest 1,351 passed |
| Node Host DB tests | Node 24.x, `postgres:16` | 35 passed |
| React Client CI | Node 24.x | format, lint, typecheck, build, audit; Vitest 523 passed |
| Python 3.11 conformance | Python 3.11.18, `postgres:16`, `mongo:8.0` | provisioning, dataset build and checks, model retrained and matched (10 fields, 0 failures), `contract:verify` 40 passed, integration 319 passed and 37 skipped |

CI uses only mocked provider responses (no AI keys) and throwaway database containers. Integration tests against live external databases and the Playwright browser suites run locally, not in CI.

---

## 19. Current project status

Source of truth: [`TASK_BREAKDOWN.md`](TASK_BREAKDOWN.md) (points: S = 1, M = 3, L = 5; partial or unverified work counts as 0) and [`PROGRESS_LOG.md`](PROGRESS_LOG.md).

| Phase | Tasks | Points | Completed | Progress |
|---|---:|---:|---:|---:|
| 1 Existing Host baseline | 11 | 43 | 43 | 100.0% |
| 2 Contract, branch, transport and auth | 9 | 27 | 27 | 100.0% |
| 3 Business data | 12 | 42 | 42 | 100.0% |
| 4 MCP tools and integration | 9 | 35 | 35 | 100.0% |
| 5 Churn ML | 10 | 36 | 36 | 100.0% |
| 6 Host APIs and eight screens | 18 | 68 | 68 | 100.0% |
| 7 Integration and evaluation | 9 | 29 | 29 | 100.0% |
| 8 Deployment and release | 10 | 26 | 0 | 0.0% |
| External Data Sources Extension (P9 ids) | 26 | 90 | 90 | 100.0% |
| **Complete project** | **114** | **396** | **370** | **93.4%** |

Status counts: 104 Completed, 0 In Progress, 0 Blocked, 10 Not Started.

- **P6-01** (hosted LLM smoke run and tuning): **Completed** 2026-12-29, verified live with Groq and with Anthropic through FableAI.
- **P6-02** (real-Python conformance in CI): **Completed** 2026-12-29 on GitHub Actions with Python 3.11.18, PostgreSQL 16 and MongoDB 8.0 (first pass on PR #17, [run 52483768283](https://github.com/DataMind-MCP/Datamind-mcp/actions/runs/52483768283)).
- **P7-01** (full local stack and smoke run): **Completed** 2026-12-29 — 18 of 18 steps across databases, Python, Host and client; saved in [`docs/evaluation/p7-01-full-stack-smoke-2026-12-29.md`](docs/evaluation/p7-01-full-stack-smoke-2026-12-29.md).
- **P7-02 to P7-09**: **Completed** 2026-12-29. Auth and RBAC matrix 229 of 229 live checks; injection and privacy 104 of 104 live checks plus a 104-case jest matrix; 25 deterministic fault cases; a 56-question tool-selection set (hosted Anthropic 88.7 percent over 168 executions, local-rule baseline 55.4 percent); 10 of 10 live browser scenarios; a read-only performance review with one recommended MongoDB index; final report, PRD section 15 matrix and user guide. Reports: [`docs/phase7/PHASE7_FINAL_REPORT.md`](docs/phase7/PHASE7_FINAL_REPORT.md), [`docs/evaluation/`](docs/evaluation/), [`docs/guides/user-guide.md`](docs/guides/user-guide.md).
- **Phase 8**: Not Started.
- **Branches:** each workstream was merged into `develop` through its own pull request with green CI: #14 Phase 3, #15 Phase 4, #16 Phase 5, #17 Phase 6 stages 1 to 5, #18 Phase 6 BYOK providers, #19 External Data Sources Extension, #20 Phase 6 closeout. `main` is frozen until the final release PR (P8-10).

---

## 20. Known limitations

**Limitations (by design or environment)**
- Integration tests against live external databases (37 tests) and the Playwright browser suites run only locally; CI has no external test databases and no browser job.
- The dataset is synthetic; ML metrics are not production estimates (section 11).
- Hosted provider quotas apply: on the free Groq tier used for testing, questions with three or more steps exceed 8,000 tokens per minute.
- Models must support tool calling; a model that is listed but cannot call tools fails the inference test and cannot answer.
- Supabase presets are unit-tested only; no Supabase project was tested live.
- The external-source tool-timeout fault run could not be executed: with the minimum `MCP_TIMEOUT_MS` of 100 ms the real call finished in time.
- Model tokens are not streamed: the Host streams progress and the final answer after figures are verified.
- `retrieve_domain_context` is keyword retrieval over fixed topics, not vector search.
- `predict_churn` is never available for external sources.
- No deployment configuration exists yet (`infra/` is a placeholder).
- Redis is optional; without it, rate limits are per Host instance.

**Technical debt and deferred items**
- Database-owner privileges allow disabling guard triggers (detected, not prevented; role split planned for Phase 8).
- The audit hash chain is deferred.
- In the AI Analytics trace, an ungrouped `analyze_metric` result is summarised as "0 groups".
- Several older documents are out of date (section 25).

---

## 21. Deployment and production considerations

Production deployment is **planned (Phase 8), not implemented**. No Dockerfile, Compose file, Nginx configuration or cloud template exists. The approved direction ([`ARCHITECTURE.md`](ARCHITECTURE.md) section 11, [`IMPLEMENTATION_PLAN.md`](IMPLEMENTATION_PLAN.md)) and the constraints already built into the code:

- **Secrets:** from a secret store (GitHub and AWS secrets are planned), never images or Git. Production requires `INTERNAL_SERVICE_SECRET` and seed passwords; `AUDIT_STRICT` defaults to on.
- **TLS and network:** TLS at a reverse proxy; Host to Python only over HTTPS or a private network; only ports 80 and 443 public; databases reachable only from the application.
- **Streaming:** the proxy must not buffer the analytics route and its read timeout must exceed `AGENT_STREAM_TIMEOUT_MS`.
- **Scaling:** provider activation propagates to other Host instances by a revision check; rate limits need Redis to be shared; per-user concurrency is per process; external-source connections are bounded per login.
- **Backups and migrations:** `prisma migrate deploy` and the forward-only Python migrations; take a backup first.
- **Observability:** pino JSON logs with trace and correlation ids; health and readiness endpoints; system status for ADMIN.
- **Credentials:** rotate provider keys with `npm run llm:rekey`, external-source credentials with a new connection version, and keep the source keyring only on the Python host.
- **Costs and availability:** hosted models are billed per token and rate-limited; keep `local-rule` available as an explicit fallback that an ADMIN can activate.
- **Egress:** keep the gateway allowlist minimal and configure `DATA_SOURCE_ALLOWED_CIDRS` only for networks you trust.

---

## 22. Roadmap

Only tasks in the approved [`TASK_BREAKDOWN.md`](TASK_BREAKDOWN.md) are planned; except where marked Completed, none below are implemented.

**Phases 1 to 7 and the External Data Sources Extension are complete.**

**Phase 7: full-system integration, security and evaluation (29 points)**

| ID | Task | Pts | Depends on |
|---|---|---:|---|
| P7-01 | Full local stack and smoke run (**Completed** 2026-12-29) | 3 | P4-09, P6-12 |
| P7-02 | Cross-system authentication and RBAC matrix (**Completed** 2026-12-29) | 3 | P5-09, P6-05 |
| P7-03 | SQL/NoSQL injection, prompt injection through data, privacy tests (**Completed** 2026-12-29) | 3 | P4-08 |
| P7-04 | LLM, MCP, database and model timeout and failure tests (**Completed** 2026-12-29) | 3 | P5-09, P6-01 |
| P7-05 | Tool-selection evaluation set, baseline router comparison and harness (**Completed** 2026-12-29) | 5 | P6-01 |
| P7-06 | Run the tool-selection and ML evaluations; report results (**Completed** 2026-12-29) | 3 | P5-05, P7-05 |
| P7-07 | End-to-end browser tests (**Completed** 2026-12-29) | 5 | P6-18, P7-01 |
| P7-08 | Performance and index sanity check (**Completed** 2026-12-29) | 1 | P7-01 |
| P7-09 | Final technical, user and evaluation documentation (**Completed** 2026-12-29) | 3 | P7-06 |

**Phase 8: containers, AWS deployment and production operation (26 points)**: production Dockerfiles (P8-01), Compose and Nginx with unbuffered SSE (P8-02), CI Docker build and audit (P8-03), AWS EC2 provisioning (P8-04), database hosting and backups (P8-05), secrets management (P8-06), continuous deployment with rollback (P8-07), logging and monitoring (P8-08), production URL and TLS (P8-09), and the final release PR from `develop` into `main` (P8-10).

**Supervisor demo deployment (prepared, not deployed; no Phase 8 points awarded):** Dockerfiles, a production Compose stack, Nginx with HTTPS for a bare IP address (Let's Encrypt short-lived certificate), database bootstrap, plan-only AWS launch and teardown scripts and IAM policy drafts are on the branch eat/phase8-supervisor-demo. See [docs/deployment/SUPERVISOR_DEMO_GUIDE.md](docs/deployment/SUPERVISOR_DEMO_GUIDE.md), [ARCHITECTURE_AND_SECURITY.md](docs/deployment/ARCHITECTURE_AND_SECURITY.md) and [COST_AND_TEARDOWN.md](docs/deployment/COST_AND_TEARDOWN.md).

---

## 23. Contributing

The project is directed by one Project Owner; implementation is AI-assisted (Kiro). Contributions follow the rules in [`IMPLEMENTATION_PLAN.md`](IMPLEMENTATION_PLAN.md) section 7 and [`ARCHITECTURE.md`](ARCHITECTURE.md) section 10:

- **Branches.** `develop` is the integration branch; `main` is frozen until the final release PR. Each feature branch starts from the latest `origin/develop` and returns through a pull request; nothing is committed to `develop` or `main` directly. Pull requests are merged with a merge commit after all CI jobs pass.
- **Quality.** Run the checks in [section 18](#18-testing-and-quality-assurance) for every area you change. Do not weaken assertions or skip tests to make them pass.
- **Contracts.** MCP and REST contracts are frozen. A change needs a new contract version approved by the Project Owner, `npm run contract:export`, updated checksums and passing contract tests.
- **Migrations.** Additive and reviewed; take a database backup first; apply with `migrate deploy`; never edit an applied migration.
- **Security.** No secrets, real data, dumps or `.env` files in commits; scan the staged diff; keep database access read-only; validate all input at trust boundaries.
- **Records.** Update `TASK_BREAKDOWN.md` and `PROGRESS_LOG.md` only with verified results; points change only through the approved task matrix.
- **Pull requests.** One purpose per PR, a description of what was verified (commands and results), and green CI once CI runs are authorised.

---

## 24. License, acknowledgements and contact

**License.** The repository contains no license file, and the package manifests declare none. Do not assume an open-source license; ask the Project Owner before reusing the code.

**Acknowledgements.** Screen designs were produced with Google Stitch ([`design-preference/`](design-preference/)). Implementation and verification were carried out with the Kiro coding agent under the direction of the Project Owner. Built with the open-source projects listed in [section 6](#6-technology-stack).

**Contact.** No public contact address is published in the repository. Use the repository's issue tracker once the project is published.

---

## 25. Further documentation

| Topic | Document |
|---|---|
| Product requirements | [`prd.md`](prd.md) |
| Contract decisions D1 to D10 | [`CONTRACT_DECISIONS.md`](CONTRACT_DECISIONS.md) |
| Roadmap, workflow, progress formula | [`IMPLEMENTATION_PLAN.md`](IMPLEMENTATION_PLAN.md) |
| Task matrix (authoritative) | [`TASK_BREAKDOWN.md`](TASK_BREAKDOWN.md) |
| Progress records | [`PROGRESS_LOG.md`](PROGRESS_LOG.md) |
| AI provider management, gateway policy, live verification | [`docs/architecture/AI_PROVIDER_MANAGEMENT.md`](docs/architecture/AI_PROVIDER_MANAGEMENT.md) |
| External data sources design and decisions | [`docs/architecture/EXTERNAL_DATA_SOURCES_DECISIONS.md`](docs/architecture/EXTERNAL_DATA_SOURCES_DECISIONS.md) |
| External data sources guides | [`docs/guides/external-data-sources.md`](docs/guides/external-data-sources.md), [`docs/guides/external-source-mapping.md`](docs/guides/external-source-mapping.md), [`docs/guides/external-source-credentials.md`](docs/guides/external-source-credentials.md), [`docs/guides/external-source-troubleshooting.md`](docs/guides/external-source-troubleshooting.md) |
| REST API and SSE | [`docs/api/README.md`](docs/api/README.md), [`docs/api/sse-protocol.md`](docs/api/sse-protocol.md), [`docs/contracts/rest-api-contract.json`](docs/contracts/rest-api-contract.json) |
| MCP contract | [`docs/contracts/README.md`](docs/contracts/README.md), [`docs/contracts/mcp-tool-contract.json`](docs/contracts/mcp-tool-contract.json) |
| Data dictionary, dataset, local setup, reset | [`docs/data/data-dictionary.md`](docs/data/data-dictionary.md), [`docs/data/dataset.md`](docs/data/dataset.md), [`docs/data/local-setup.md`](docs/data/local-setup.md), [`docs/data/reset-runbook.md`](docs/data/reset-runbook.md) |
| Machine learning | [`docs/ml/README.md`](docs/ml/README.md) |
| Frontend | [`docs/frontend/ARCHITECTURE.md`](docs/frontend/ARCHITECTURE.md), [`docs/frontend/SCREENS.md`](docs/frontend/SCREENS.md), [`docs/frontend/SECURITY_HEADERS.md`](docs/frontend/SECURITY_HEADERS.md) |
| Python server | [`server/README.md`](server/README.md) |
| Phase reports | [`docs/phase4/PHASE4_READINESS_REPORT.md`](docs/phase4/PHASE4_READINESS_REPORT.md), [`docs/phase5/PHASE5_READINESS_REPORT.md`](docs/phase5/PHASE5_READINESS_REPORT.md), [`docs/phase6/PHASE6_FINAL_REPORT.md`](docs/phase6/PHASE6_FINAL_REPORT.md) |

**Documents known to be partly outdated:** [`ARCHITECTURE.md`](ARCHITECTURE.md) was last updated 2026-12-25 and still describes MCP contract 1.1.0 and the Python and frontend blocks as planned; the status line of `docs/contracts/drafts/mcp-tool-contract-1.3.0.draft.md` predates the approval of 1.3.0; `docs/api/README.md` says the model id is not returned in answers, but `meta.modelId` is. Where they differ, this README, the contracts and the code are current.
