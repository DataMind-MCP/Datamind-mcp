# DataMind MCP: Agent Handoff Brief

You are taking over the remaining work on **DataMind MCP**, a final-year project. It was started by two members and is now developed by one Project Owner with the Kiro coding agent. This brief covers the current state, the decisions already made, the open decisions, and the work to build. Read it fully before touching anything.


> **Status note (2026-12-22):** this brief is historical. The project now has one Project Owner, and Kiro implements under that person's direction. Wording below that refers to another developer means the Python, data and ML area, which is now developed on `feat/python-mcp-server`. Contract approval belongs to the Project Owner alone.

## 0. Ground rules

1. **Start read-only.** Run `git status`, `git log`, and read the files named below before editing. Confirm the working tree is clean.
2. **Never print secret values** (`.env`, JWT secrets, seed credentials, API keys). Print key names and pass/fail only.
3. **Do not touch** `server/` (the Python FastAPI/FastMCP service). It belongs to the Python, data and ML area, together with all ML work. If you need something from it, write down the contract; do not implement it.
4. **Do not fabricate** metrics, test results, accuracy numbers or achievements anywhere (code, docs, README, report). If something was not measured, say so.
5. **Preserve existing formatting and style** when editing docs or READMEs.
6. **Git flow:** feature branch from `develop`, then PR to `develop`, then `develop` to `main`. Do not commit directly to `main`. Small, descriptive commits (no "testing-2" style messages).
7. Run `npm run typecheck`, `npm test` and `npm run build` in `host/` before every commit. Report real output.
8. **Read Section 2A (Risk Register) before building.** Its risks are constraints on your work.
9. The owner wants to understand and write much of this code himself. Explain design choices briefly in your summaries and keep code readable and well-commented.

## 1. What the project is

DataMind MCP is an AI analytics system. A user asks a business question in plain language (e.g. "Find enterprise customers whose activity has decreased and predict their churn risk"). The system:

1. React dashboard sends the question to the **Node.js Host**.
2. The Host authenticates, validates, and gives an **LLM** the schemas of approved **MCP tools**.
3. The LLM picks tools dynamically. The Host's **MCP Client** calls the **Python FastMCP Server**.
4. The Python server reads PostgreSQL (structured data) and MongoDB (events), and runs a churn model.
5. The Host returns a summary, table, chart and an execution trace to the dashboard.

The LLM never gets database credentials or free-form DB access. It can only call approved tools.

### MCP tools (contract, owned by the Python side)

| Tool | Purpose |
|---|---|
| `get_customer_metrics(filter_params, date_range, limit)` | Read-only parameterized PostgreSQL metrics |
| `search_activity_logs(user_id, event_types, timestamp_range)` | Bounded MongoDB event search |
| `predict_churn(...)` | Churn probability, risk level, model version |
| `retrieve_domain_context(query, topic)` | Approved business rules / schema explanations (optional for MVP) |

Resources (read-only): `datamind://schema/postgresql`, `datamind://schema/mongodb`, `datamind://models/churn/metadata`.

## 2. Current state (verified at last audit)

**Branches:** `main` is clean. `develop` was fast-forwarded to match `main`. The branch `chore/infra-ci-and-env-hardening` (commit `63a3636`) is pushed and its PR to `develop` may still be open; check before starting. The branch `feat/mcp-agent-orchestrator` does not exist yet. **Create it from `develop`** (after the hardening PR is merged, or branch from the hardening branch if it is not).

**Quality gate at last run:** typecheck passes, 15 Jest suites, 321 passed, 1 skipped (POSIX signal test, skipped on Windows by design). CI uses Node 24.x.

### Already built in `host/` (do not rebuild, reuse)

- **Rate limiting:** Redis sliding window with in-memory fallback; tiers: global, per-IP on `/auth`, per-user by role.
- **Prompt firewall** (`semantic.validator.ts`) and **injection guard** (`injection-guard.ts`). `validateToolArguments()` does per-tool Zod checks on LLM-generated arguments. It exists but **nothing calls it yet**.
- **PII masking** (`security.utils.ts`).
- **Auth:** Argon2id, JWT access tokens, refresh rotation with reuse detection, timing defenses.
- **RBAC (dual gate):** Gate 1 is `requireToolAccess` middleware; Gate 2 is `AnalyticsQueryService.resolveTools`. Both deny by default. VIEWER: `get_customer_metrics`, `retrieve_domain_context`. ANALYST and ADMIN: all 4 tools.
- **Internal service token** (`internal-token.service.ts`): HS256, 60 s TTL, `aud=datamind-mcp`, has `jti`. Constructed in `server.ts` but unused (`void internalTokens`).
- **Audit repository** (`mcpAudit.repository.ts`): masks PII, truncates fields, caps parameters at 16 KB. Implemented, **not wired**.
- **Prisma 7** schema: `User`, `RefreshToken`, `QuerySession`, `McpToolAuditLog`, `Role`. `QuerySession` is a table only; nothing writes to it yet.
- **Config:** Zod env schema, deep-frozen config, `AGENT_STREAM_TIMEOUT_MS` (default 90000) and `MAX_AGENT_STEPS` (4), `LLM_TIMEOUT_MS` (15 s), `REQUEST_TIMEOUT_MS` (15 s), `DEMO_FALLBACK_MODE`.
- **Errors:** `AppError` hierarchy including `AgentMaxStepsExceededError` (422, code `AGENT_MAX_STEPS_EXCEEDED`). Leak-proof error handler.
- **Utilities ready but unused:** `withTimeout`, `withRetry`.
- **Lifecycle:** graceful shutdown, in-flight tracker, per-request `AbortSignal`.
- **Contracts that exist as interfaces only:** `IMcpClient` (types and tool whitelists), `ILLMService`, the `AnalyticsAgent` port. `AgentRunResult` is `{answer, toolCalls, steps}`.
- **Route:** `POST /api/v1/analytics/query` has the chain authenticate, per-user limiter, Zod, RBAC gate 1, controller, gate 2. It currently returns **501 NOT_IMPLEMENTED** because `server.ts` passes `undefined` as the agent.
- `infrastructure/mcp/` contains only a health check. The `@modelcontextprotocol/sdk` package is installed but never imported. No LLM SDK dependency exists.
- Empty placeholder dirs: `application/orchestrator`, `infrastructure/llm`.

### Not started

Mock MCP client, real FastMCP client, LLM provider adapter, agent loop, SSE streaming, audit wiring, internal-token usage, React client (`client/` is a placeholder), Docker and deployment (`infra/` is empty, Docker is not installed on the owner's laptop), tool-selection evaluation harness.

### Local environment notes

- PostgreSQL 16 runs locally; database `datamind_host` is migrated and seeded (admin/analyst/viewer accounts; credentials are in a git-ignored local file).
- Redis is **not running** (host runs in degraded in-memory mode). FastMCP server is **not running**.
- `.env` has `FAST_MCP_SERVER_URL=http://localhost:8000/mcp`, a distinct `INTERNAL_SERVICE_SECRET`, and a **placeholder** `LLM_API_KEY`. Which LLM provider will be used is **not decided**; ask the owner before writing a provider adapter. Build behind `ILLMService` so the provider stays swappable.

## 2A. RISK REGISTER (read before building; treat these as constraints)

Severity: 🔴 CRITICAL (can sink the project or make results meaningless), 🟠 HIGH (likely to cause rework or a failed demo), 🟡 MEDIUM (fix as you go).

### 🔴 Critical

| ID | Risk | Why it matters | What you must do |
|---|---|---|---|
| R1 | **Churn dataset and label are undecided.** | If the label is derived from the same features the model uses (e.g. "30 days inactive = churn" while `days_since_last_activity` is a feature), the model only learns the rule. Accuracy looks great but is meaningless (label leakage). Time-window leakage is also possible. Also, no public churn dataset naturally has the Postgres + MongoDB split, and customer IDs must map across both stores. | Do not make any claim about model quality. Do not generate or assume data/labels yourself. Flag this to the owner. It belongs to the Python/ML area, but Host design must not depend on model quality. |
| R2 | **The Python server was basically empty** (only `GET /health`) **and tool contracts are not frozen.** | The Host's real MCP client cannot be built or tested without it. `IMcpClient.ts` references Python files that never existed, so the interface may drift from reality. Integration is the most likely place for late failures. | Build against the mock client first. Do not write the real client (A6) until JSON schemas for all 4 tools are approved by the Project Owner. Record any assumption you make about a schema. Status 2026-12-23: contract v1.1.0 approved and frozen on 2026-12-23 (`CONTRACT_DECISIONS.md` D2). |
| R3 | **Indirect prompt injection through tool output.** | The existing prompt firewall only scans user input. MongoDB free text (support tickets, event payloads) goes straight into the LLM context and can contain instructions that hijack the agent. | Implement the sanitization and data-block wrapping in Section 3 (item 3), and add a test with an injected payload inside a tool result. |
| R4 | **`predict_churn` could accept LLM-supplied feature data.** | The LLM could fabricate features and the system would return a valid-looking prediction built on invented input. | Schema accepts `customer_ids` only. Training and inference must use the same feature code (Python/ML side). |

### 🟠 High

| ID | Risk | Why it matters | What you must do |
|---|---|---|---|
| R5 | **No vertical slice exists yet.** The endpoint returns 501, `client/` is a placeholder, the server has only `/health`. | The Phase 1 goal ("one simple question works end to end") has not been reached. Almost all security work is done before the core feature exists. | Get one question (`get_customer_metrics`) working end to end with the mock first, then swap in the real client as soon as the Python tool exists. Do not polish more security before this works. |
| R6 | **Time budget makes multi-step runs fail or feel dead.** The global request middleware aborts at 15 s; worst case for an agent run is about 80 s (4 steps, 15 s LLM + 5 s MCP each). | Without a route-specific budget, multi-tool questions return 503. A very long run is also bad in a live demo. | Route-specific budget for the streaming route. Prefer tighter per-step timeouts plus visible progress events over just raising the total. Test the worst case. |
| R7 | **LLM can state wrong numbers in the final answer.** | The summary may paraphrase or invent figures not in tool results. | Build `tableData` and `chartConfig` deterministically from tool output; the LLM writes narrative only and must not add figures. |
| R8 | **SSE edge cases.** The error handler destroys the socket on mid-response errors; `EventSource` cannot POST; Nginx buffers responses by default; the 10 s shutdown drain cuts long streams. | Streams can break silently or arrive all at once in production while working locally. | Send `event: error` frames, use `fetch` + `ReadableStream` in the client, disable Nginx buffering for this route, handle shutdown during streams. |
| R9 | **PII and sensitive data go to an external LLM provider.** | The LLM API is a third party. "PII masking where required" is vague. | Mask in the Host before any tool result enters the LLM context (and ideally on the Python side too). Log what was masked, never the raw values. |
| R10 | **Evaluation can be meaningless without a baseline and enough runs.** | A bare "tool-selection accuracy X%" has nothing to compare against. LLMs are nondeterministic. With only about 4 tools, "dynamic routing" can look like plain function calling. | Add a baseline (rule/keyword router), multiple runs per query, and include ambiguous and multi-step cases. Report only measured numbers and state the test-set size and LLM used. |
| R11 | **Scope is large for two people.** Five phases including Docker, EC2, CI/CD, RBAC, SMOTE, SHAP, drift, evaluation. | Everything ends up shallow, or the end phases (deployment, evaluation) get squeezed. | Keep to the build order in Section 4. Treat `retrieve_domain_context`, drift/retraining, SHAP and Nginx/HTTPS as optional. If time is short, cut optional items first and say so. |

### 🟡 Medium

| ID | Risk | What you must do |
|---|---|---|
| R12 | **MCP transport disagreement:** `/sse` (older) vs `/mcp` (Streamable HTTP) vs root URL in `.env.example`; `fastmcp==2.3.4` pin may be outdated. | Confirm one with the Project Owner; update `.env.example` and README together. |
| R13 | **Unclear data-access boundary.** Node's Repository layer is described as accessing Postgres/Mongo, but analytics data should come only through MCP. | Keep the Node DB for users, tokens, sessions and audit only. Analytics data via MCP only. |
| R14 | **Internal token and audit repository are built but not wired.** | Wire them (A7). Until then, service-to-service trust between Host and Python server does not exist. |
| R15 | **MongoDB justification is thin.** An examiner may ask why not Postgres JSONB. | Not a code task, but do not make the data model look artificial; note it for the report. |
| R16 | **Work dependency.** Host Phase 2 depends on the Python server. | Freeze schemas first (R2) so the Host and the Python server can be built independently. |
| R17 | **Hygiene gaps:** commits made directly to `main` (several named "testing"), no branch protection, seed credentials stored in a local file, an old unpushed local commit that deletes `host/` and `server/` (must never be pushed), several stale merged branches. | Never push `feature/project-foundation`. Use PRs. Suggest branch protection to the owner. Do not commit the seed credentials file or `.env`. |
| R18 | **Environment gaps on the owner's laptop:** Docker not installed, Redis not running, `psql` not on PATH. | Do not assume Docker or Redis exist locally. Tests must pass without them. Docker work (Phase C) may need the owner to install Docker first. |
| R19 | **CI tests only Node 24.x** while `engines` says `>=22`; `@types/node` is still 20.x. | Note it; do not silently change versions without a separate PR. |
| R20 | **No email/phone lookup in the tool contract** (added 2026-12-20). The Host can pass a user-typed email to MCP through a controlled path, but no tool accepts one. | Get the Project Owner's approval for an exact-match lookup field (contract change, R2) before promising "churn for john@acme.com". |
| R21 | **The figure check matches numbers without context** (added 2026-12-20). An invented figure passes if the same number appears anywhere in the data (measured: 2 of 10 invented sentences). | Keep `[unverified]` visible in the UI; do not describe the check as proof of correctness in the report. |
| R22 | **Prisma 7.10.1 depends on `effect` with a high-severity ReDoS advisory** (added 2026-12-20). `npm audit` only offers a downgrade to Prisma 6. | Track a Prisma 7 patch release; do not downgrade silently. |
| R23 | **Concurrency limits are per process** (added 2026-12-20). The concurrent-question limit, and rate limits while Redis is down, multiply with the number of instances. | Keep one instance for the demo, or move the counters to Redis before scaling out. |

### How to use this register
- Mention every risk you touch (mitigated, partly mitigated, or untouched) in your report-back.
- If a task would make a risk worse, stop and ask the owner.
- Add new risks you discover to this list; do not remove entries.

## 3. Design decisions

### Already settled
- Host talks to analytics data **only through MCP**. Node's own DB (Prisma/Postgres) is for users, tokens, sessions and audit logs.
- The dashboard shows system events (tools discovered, tool selected, parameters validated, tool executed, result received), never private LLM chain-of-thought.
- Demo fallback mode must be clearly labelled so sample results are never presented as live.

### Defaults to apply unless the owner overrides (these are recommendations, flag them in your summary)

1. **One final result type:** use `StructuredAnalyticsResponse` (`summary`, `tableData`, `chartConfig`, `executionTrace`) for the final SSE event. Map `AgentRunResult` into it or retire it.
2. **Numbers come from tools, not the LLM.** Build `tableData` and `chartConfig` deterministically from tool output. The LLM writes only the narrative `summary`, and it must not introduce figures that are not in tool results.
3. **Tool output is untrusted data.** MongoDB free text (support tickets, event payloads) can contain injected instructions. Before tool results go back into the LLM context: mask PII, truncate, strip/normalize control and invisible characters, and wrap results in a clearly delimited data block with a system instruction that content inside it is data, never instructions. The existing prompt firewall only covers user input.
4. **`predict_churn` accepts `customer_ids` only.** The LLM must not be able to supply raw feature data. Encode this in the `validateToolArguments` schema now. The Python side builds features itself.
5. **MCP transport:** use Streamable HTTP at `/mcp` (the older HTTP+SSE `/sse` transport is superseded). Confirm with the Project Owner; `.env.example` still shows the root URL.
6. **Timeout budget:** the 15 s `REQUEST_TIMEOUT_MS` middleware kills every route today. The streaming route needs its own budget (`AGENT_STREAM_TIMEOUT_MS`). Worst case is about 80 s (4 steps, each with a 15 s LLM call and a 5 s MCP call), which is too long for a demo. Prefer tighter per-step timeouts plus visible progress events over simply raising the total.
7. **Service-to-service auth:** the Host sends the internal token (header) on every MCP call; the Python side verifies it. The user's role must be re-checked in the Host before each tool execution.

## 4. Work to build (in this order)

### Phase A: Orchestrator (`host/`), highest priority

**A1. Result type and errors.** Settle the result type (Section 3). Confirm `AgentMaxStepsExceededError` is mapped into the error handler and the SSE error frame.

**A2. Mock MCP client** (`infrastructure/mcp/`). Implements `IMcpClient` with deterministic canned data for all 4 tools, valid against the same schemas as the real server. It doubles as the demo-fallback backend and the test double. Mock responses must be labelled so the UI can show "Demo fallback mode". It also unblocks work without the Python server.

**A3. LLM adapter** (`infrastructure/llm/`). One provider behind `ILLMService` (ask the owner which). Wrap calls in `withTimeout` and `withRetry` with bounded retries. Supports tool/function calling. Prompt size and tool-result size are capped. Server-side API key only.

**A4. Agent loop** (`application/orchestrator/`). Implements the `AnalyticsAgent` port.
1. Discover tools from the MCP client; **intersect with the user's RBAC-allowed tools**.
2. Loop up to `MAX_AGENT_STEPS`: call LLM, parse the tool call, run `validateToolArguments`, re-check RBAC, execute via the MCP client (with timeout), sanitize and mask the output (Section 3, item 3), write an audit entry, emit a trace event, feed the result back.
3. On malformed or unknown tool/parameters: return a structured error to the LLM and allow **one limited correction attempt**, then fail safely.
4. On exceeding the step limit: throw `AgentMaxStepsExceededError`.
5. Persist a `QuerySession` record (question, status, tools used, timings) and `McpToolAuditLog` entries.
6. Respect the request `AbortSignal` (client disconnect cancels the run).

**A5. SSE streaming** on `POST /api/v1/analytics/query`. Typed events (for example: `tools_discovered`, `tool_selected`, `parameters_validated`, `tool_executed`, `result_received`, `final`, `error`), plus heartbeats. Requirements:
- Route-specific time budget instead of the global 15 s cutoff.
- The error handler currently destroys the socket on a mid-response error; for streaming routes send an `event: error` frame and end the stream cleanly.
- Abort the agent on disconnect.
- Note for the client: `EventSource` is GET-only, so the React client reads this POST stream via `fetch` + `ReadableStream`.
- Note for deployment: disable Nginx response buffering for this route.
- The shutdown drain (10 s) will cut long streams during deploys; consider sending a final event on shutdown.

**A6. Real FastMCP client** using `@modelcontextprotocol/sdk` over Streamable HTTP, sending the internal token. Build this only when the Python server exposes the tools; until then use the mock. Add health-aware selection in `server.ts`: mock when `DEMO_FALLBACK_MODE` is on or MCP is unhealthy, otherwise real. Make the active mode visible in the response.

**A7. Wire everything in `server.ts`:** agent, audit repository, internal token, client selection. Remove the `void internalTokens` placeholder.

**Tests for Phase A:** unit tests for the agent loop (happy path, unknown tool, malformed args, step limit, RBAC denial, timeout, abort), sanitizer tests (including an injection payload inside tool output), SSE route tests, and mock client schema conformance.

### Phase B: React dashboard (`client/`)
- Login, prompt input, result status.
- Consume the SSE stream via `fetch` + `ReadableStream`; render the execution trace live.
- Render `tableData` and `chartConfig` from the final event; show the `summary`.
- Clearly show "Demo fallback mode" when active.
- Handle error frames and 401/403/429/503 states.
- Keep it simple and clean; no fake data presented as live.

### Phase C: Infra (`infra/`)
- Dockerfiles for client, host, and server; Docker Compose for local and EC2.
- Nginx reverse proxy with HTTPS and SSE-safe settings.
- CI/CD extension: build images, deploy to AWS EC2, post-deploy health check.
- Remaining small items: `@types/node` still on 20.x (separate PR), `.env.example` transport URL alignment, branch protection on `main`.

### Phase D: Evaluation harness (host-side AI contribution)
- Test set with expected tool or tool sequence per query: Postgres-only, Mongo-only, multi-database, churn, ambiguous, invalid, unsupported.
- Measure tool-selection accuracy, hallucination rate (non-existent tools, invalid params, unsupported claims), fallback behaviour, completion rate and timeouts.
- Include a **baseline** (for example a simple keyword/rule router) so the LLM's number has something to compare against.
- Run each query several times (LLMs are nondeterministic) and report the actual set size and LLM used.
- Report only measured results. Do not invent numbers.

## 5. Out of scope for you (Python, data and ML area)

Python FastAPI/FastMCP server, PostgreSQL/MongoDB drivers on the Python side, dataset selection, churn label definition, feature engineering, model training and evaluation. Open risks there, so the Host design stays safe regardless:
- The churn label and dataset are **not yet decided**. If the label is derived from the same inactivity features the model uses, the model result is meaningless (label leakage). Do not make claims about model quality.
- Tool contracts (JSON schemas for inputs and outputs of all 4 tools) should be **frozen jointly** before the real client is written. `IMcpClient.ts` refers to Python files (`server/tools/*.py`, `server/guardrails/query_validator.py`, `server/ml/inference.py`) that do not exist yet. Treat the TypeScript interface as a proposal, not an agreed contract. (Status 2026-12-23: the four tool schemas were approved and frozen as contract v1.1.0 on 2026-12-23.)

## 6. Definition of done for Phase A

- `POST /api/v1/analytics/query` streams a full run end to end using the mock client (no 501).
- An ANALYST question that needs two tools completes within a sensible budget and shows the trace; a VIEWER asking for a restricted tool is denied by RBAC.
- Injected text inside a mock tool result does not alter agent behaviour (test proves it).
- Audit rows and a `QuerySession` row are written per run, with PII masked.
- Typecheck, tests and build pass; the summary reports real counts and lists every deviation from this brief.

## 7. How to report back

For each step: what changed (files), what was verified (commands and real results), what was deliberately not done, and any question for the owner. Flag every place where you applied a default from Section 3 so the owner can confirm or overrule it.
