# DataMind MCP: Agent Orchestrator Handoff Brief

Last updated: 2026-12-14. Branch: `feat/mcp-agent-orchestrator`. Scope: the Node.js host (`host/`).

This brief is for whoever continues the agent orchestrator. It records what is built, the risk register status, and the evidence for each Milestone 2 item.

## 1. Current state

- Phase A Part 1 (A1-A3) and Milestone 2 (M2-1 to M2-7) are on the branch.
- `POST /api/v1/analytics/query` works end to end **in demo mode** (`DEMO_FALLBACK_MODE=true`): agent loop + mock MCP data, labelled `meta.demoFallbackMode: true`. With `DEMO_FALLBACK_MODE=false` it still answers `501`, because the live FastMCP client is not built yet.
- Content negotiation: `Accept: text/event-stream` streams SSE; any other `Accept` gets one JSON envelope.
- Verification on 2026-12-14: `npm run typecheck` clean; `npm test` 20/20 suites, 481 passed, 1 skipped (POSIX-only signal test, runs in CI); `npm run build` clean. Local smoke run against Postgres: login, SSE stream, session `COMPLETED`, 2 audit rows linked to the session, stored question masked.

## 2. Code map

| Area | File (under `host/src/`) | Role |
|---|---|---|
| Tool contract | `domain/analytics/analytics.schemas.ts` | Strict Zod schemas for tool arguments, results and the final response. |
| SSE events | `domain/analytics/agentEvents.ts` | `progress`, `tool`, `result`, `error` payload schemas. |
| Contract export | `domain/analytics/contractDocument.ts` | Builds `docs/contracts/mcp-tool-contract.json` (v1.1.0). |
| Tool-data envelope | `domain/analytics/toolDataEnvelope.ts` | Per-request random `<tool_data_*>` tag + delimiter neutralization. |
| Final response | `domain/analytics/composeResponse.ts`, `deterministicVisuals.ts`, `numberVerification.ts` | Canonical response; host-built tables/charts; figure check. |
| Agent loop | `application/orchestrator/AnalyticsAgentOrchestrator.ts`, `systemPrompt.ts` | RBAC + guard per call, overall deadline, audit, envelope. |
| Use case | `application/services/analyticsQuery.service.ts` | `prepare()` (validation, RBAC, session) then `run()` (deadline, session outcome). |
| HTTP | `presentation/controllers/analyticsQuery.controller.ts`, `presentation/http/sseStream.ts`, `sse.ts` | JSON/SSE negotiation, stream registry, terminal error frame. |
| Persistence | `repository/querySession.repository.ts`, `repository/mcpAudit.repository.ts` | Session statuses; audit with status and session link. |
| Migration | `prisma/migrations/20261214093513_m2_audit_status_query_session/` | `QuerySessionStatus`, `McpCallStatus`, new columns, backfill. |
| Mock MCP | `infrastructure/mcp/MockMcpClient.ts` | Deterministic sample data. |
| LLM adapters | `infrastructure/llm/*` | OpenAI-compatible adapter (5 providers), `local-rule`, baseline router. |
| Not wired yet | `infrastructure/security/internal-token.service.ts` | Host-to-FastMCP HMAC token, for the live client. |

## 3. Contract status (R2)

- Source: `analytics.schemas.ts` + `agentEvents.ts`, `MCP_CONTRACT_VERSION = 1.1.0` (1.1.0 added `sseEvents`).
- Export: `npm run contract:export` writes `docs/contracts/mcp-tool-contract.json`; a test fails when it is stale.
- **Status: exported only, not frozen.** Freezing needs the Python teammate's approval, recorded here with name and date; after that every schema change is a version bump agreed by both sides.
- Points to confirm with the teammate:
  - `predict_churn` takes `customer_ids` only (1-50); the server loads features itself.
  - `contact_email` arrives masked as `x***@domain`; results with unknown keys are rejected.
  - `search_activity_logs`: `returned` equals `events.length`; `event_counts` covers every matching event.
  - Timestamps without an offset are UTC; `date_range` at most 365 days with start <= end.
  - Transport: the Host implements Streamable HTTP at `/mcp` only (`FAST_MCP_SERVER_URL=http://localhost:8000/mcp`); the teammate still has to confirm it and the `fastmcp` version (R12).
  - How the server verifies the 60-second HS256 internal token signed with `INTERNAL_SERVICE_SECRET`.

## 4. Risk register

Only R2-R10 are mapped here. The owner's full register (R1-R19) has not been added to the repo yet; R1 and R11-R19 still need mapping.

| ID | Risk | Status | Handled by |
|---|---|---|---|
| R2 | Tool contracts frozen jointly | **Open** | Exported (section 3); needs teammate approval. |
| R3 | Indirect prompt injection via tool output | **Done (M2-1, M2-2)** | Random-tag envelope with neutralized data; RBAC and the argument guard re-checked on every model call; denials/rejections audited. |
| R4 | `predict_churn` accepts `customer_ids` only | **Done** | Strict schema; rejected in the loop as `invalid` (M2-2 test). |
| R5 | End-to-end vertical slice | **Done (demo mode)** | M2-7. Live FastMCP client still to build. |
| R6 | Timeout budget | **Done (M2-3)** | One overall deadline (`AGENT_STREAM_TIMEOUT_MS`) through the loop; per-call budgets capped by it; agent route exempt from `REQUEST_TIMEOUT_MS`. |
| R7 | LLM-invented numbers | **Done** | Host-built tables/charts; `verifySummaryNumbersAgainstData`. |
| R8 | SSE edge cases | **Done (M2-4, M2-5)** | JSON before the stream, one `event: error` after; disconnect aborts; shutdown ends streams with `event: error`. |
| R9 | PII sent to an external LLM | **Done** | Question masked (cards, SSNs, emails, phones, credentials) before the LLM; tool output masked in the loop and again in the adapter; only the masked question is stored. |
| R10 | Baseline router for evaluation | **Done** | `BaselineKeywordRouter`, `LocalRuleLLMAdapter`. |

## 5. Decisions recorded

- LLM timeouts use `LlmTimeoutError` (504 `LLM_UPSTREAM_TIMEOUT`); `McpTimeoutError` is MCP only. An LLM call cut short by the overall deadline is reported as `AGENT_DEADLINE_EXCEEDED` (504).
- DB migrations allowed for audit status and session statuses (owner decision, 2026-12-14).
- R9: mask high-risk patterns in the question before the LLM; the database stores the masked question only.
- The analytics route is exempt from the 15 s `REQUEST_TIMEOUT_MS`; it uses `AGENT_STREAM_TIMEOUT_MS` plus a 5 s backstop.
- Streams still open at shutdown end with `event: error` (503 `SERVICE_UNAVAILABLE`); their sessions end `aborted`.
- Audit writes are best effort: a failed write is logged at error level and does not fail the user's question.

## 6. Milestone 2: delivered, with evidence

| Item | What was built | Proving tests |
|---|---|---|
| M2-1 Tool-data delimiting | Per-request `tool_data_<16 hex>` tag from Web Crypto; strings NFKC-normalized, invisible characters removed, `<`, `>` and look-alikes written as JSON `\uXXXX` escapes. One `wrapToolData`/`unwrapToolData` pair used by the loop and by `LocalRuleLLMAdapter`. | `toolDataEnvelope.test.ts`: 9 closer variants cannot end the block; round trip; full-width quote cannot break JSON; 200 unique tags; guessed tag still escaped. |
| M2-2 Injection with an obedient fake LLM | `ObedientLlm` follows text planted in `company_name`. | `agent.orchestrator.test.ts` "M2-2": VIEWER's injected calls are `denied`, MCP runs only the legitimate call, both denials audited `FORBIDDEN_ROLE`; ANALYST's fabricated `feature_payload` is `invalid` and never sent; hallucinated tool and extra calls are `invalid`. |
| M2-3 Overall deadline | `prepare()` fixes `deadlineAt`; `run()` aborts at it; loop checks it before every call; LLM gets `deadlineAt`, MCP gets `min(MCP_TIMEOUT_MS, time left)`; adapter retries fit inside it. Agent route exempt from `REQUEST_TIMEOUT_MS`. | `agent.orchestrator.test.ts` "M2-3"; `llm.adapters.test.ts` "caps its budget at the overall deadline" and "does not attempt a retry that would cross the overall deadline"; `analytics.stream.test.ts` "M2-3" (1.3 s run passes with 1 s `REQUEST_TIMEOUT_MS`, JSON and SSE; 504 `AGENT_DEADLINE_EXCEEDED` frame). |
| M2-4 Pre-stream errors are JSON | `prepare()` runs before `streams.open()`. | `analytics.stream.test.ts` "M2-4": 401, 403, 422, 400 (firewall), 429 return `application/json`; a failure after the first event yields exactly one `event: error` and no `result`. |
| M2-5 Client disconnect | `res 'close'` before the end aborts `res.locals.signal`; the controller stops writing; session `aborted`. | `analytics.stream.test.ts` "M2-5": real TCP client destroys the request after the first event; agent signal aborted; no MCP call after the abort; session `aborted` `CLIENT_DISCONNECTED`. |
| M2-6 Audit and QuerySession | Migration adds `McpCallStatus` (`SUCCESS/ERROR/TIMEOUT/DENIED/INVALID`), `session_id`, `QuerySessionStatus` (`RUNNING/COMPLETED/FAILED/ABORTED`), `finished_at`, `error_code`. Every executed, denied or rejected call audited. Masked question stored, 255 characters max. | `maintenance.test.ts` (repository mapping, masking before cutting); `agent.orchestrator.test.ts` "M2-6" (completed, failed x3, aborted x2, R9 masking in DB title and model prompt); M2-2 tests for audit rows. |
| M2-7 Vertical slice | `AnalyticsAgentOrchestrator` wired in `server.ts` (demo mode) with `LLMProviderFactory`, `MockMcpClient`, Prisma audit and sessions, SSE registry; events added to the contract. | `analytics.stream.test.ts` "M2-7": event order, each frame valid against `SSE_EVENT_SCHEMAS`, schema-valid `result`, session `completed`; JSON mode for the same agent; shutdown test. |

## 7. Open items

- Live FastMCP client (transport, `fastmcp` version, internal token verification) and R2 sign-off.
- R1 and R11-R19 mapping once the owner's register is in `docs/`.
- `@types/node` is still 20.x while CI runs Node 24.
- The local `.env` has a placeholder `LLM_API_KEY`; set a real key, or use `LLM_PROVIDER=local-rule`, before a demo.
- The activity chart counts only the returned events (at most 50).

## 8. Commands (from `host/`)

```bash
npm ci
npm run typecheck
npm test
npm run build
npm run db:migrate        # applies prisma/migrations (includes the M2 migration)
npm run contract:export   # after any schema change; commit the JSON
```
