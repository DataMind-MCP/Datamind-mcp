# DataMind MCP: Agent Orchestrator Handoff Brief

Last updated: 2026-12-20. Branch: `feat/backend-completion` (from `develop` at `97bcd8d`). Scope: the Node.js host (`host/`). The owner's brief with the full risk register is [DataMind_Owner_Handoff_Brief.md](DataMind_Owner_Handoff_Brief.md).

This brief records what is built, the risk register status, and the evidence behind it.

## 1. Current state

- The Host backend is complete in **both modes**:
  - **Demo** (`DEMO_FALLBACK_MODE=true`): built-in mock MCP data; every answer says `meta.demoFallbackMode: true`.
  - **Live** (`DEMO_FALLBACK_MODE=false`): the real MCP client (official SDK, Streamable HTTP, service token per request) talks to `FAST_MCP_SERVER_URL`. Proven against the in-repo fake MCP server; not yet against the Python server, which does not exist yet.
  - There is no silent fallback between modes and no `501` path. In live mode an unreachable server is a JSON `503 MCP_UNAVAILABLE` and readiness reports not ready.
- Frontend API: `GET /auth/me`, `GET /analytics/capabilities`, `GET /analytics/sessions`, SSE or JSON on `POST /analytics/query`. Documented in [api/README.md](api/README.md) and [api/sse-protocol.md](api/sse-protocol.md).
- Verification on 2026-12-20, from a fresh clone with Node 24.24.0 (CI's line): `npm ci`, `npm run typecheck`, `npm test` (28 suites, 554 passed, 1 skipped: the POSIX-only signal test) and `npm run build` all exit 0. The suite passed 3 times in a row with parallel workers and once with `--runInBand`. `npm run test:db` (4 tests) passed after `prisma migrate deploy` on an empty database.

## 2. Code map

| Area | File (under `host/`) | Role |
|---|---|---|
| Tool contract | `src/domain/analytics/analytics.schemas.ts` | Strict Zod schemas for tool arguments, results and the final response. |
| SSE events | `src/domain/analytics/agentEvents.ts` | `progress`, `tool`, `result`, `error` payload schemas. |
| Contract export | `src/domain/analytics/contractDocument.ts` | Builds `docs/contracts/mcp-tool-contract.json` (v1.1.0). |
| Tool-data envelope | `src/domain/analytics/toolDataEnvelope.ts` | Per-request random `<tool_data_*>` tag + delimiter neutralization. |
| Final response | `src/domain/analytics/composeResponse.ts`, `deterministicVisuals.ts`, `numberVerification.ts` | Host-built tables/charts; figure check incl. simple derived values. |
| Agent loop | `src/application/orchestrator/AnalyticsAgentOrchestrator.ts`, `systemPrompt.ts` | RBAC + guard per call, overall deadline, audit (strict or not), envelope, question placeholders. |
| Use cases | `src/application/services/analyticsQuery.service.ts`, `analyticsInfo.service.ts` | prepare/run with sessions and the concurrent-question limit; capabilities and session history. |
| Live MCP client | `src/infrastructure/mcp/StreamableHttpMcpClient.ts` | SDK client, token per request, result validation, retries, reconnect, close. |
| Mock MCP | `src/infrastructure/mcp/MockMcpClient.ts` | Deterministic sample data (also used by the fake server). |
| LLM adapters | `src/infrastructure/llm/*` | OpenAI-compatible adapter (5 providers), `local-rule`, baseline router. |
| Privacy | `src/infrastructure/security/security.utils.ts` | `maskUserQuestion` (storage), `pseudonymizeQuestion` (LLM), `hostPrivacyFilter`. |
| HTTP | `src/presentation/controllers/*`, `src/presentation/http/sseStream.ts`, `sse.ts` | JSON/SSE negotiation, stream registry, terminal error frame. |
| Persistence | `src/repository/querySession.repository.ts`, `mcpAudit.repository.ts` | Session statuses and keyset pagination; audit with status and session link. |
| Fake MCP server | `tools/fake-mcp-server/` | Test/dev only; real MCP over Streamable HTTP with failure switches. |
| Contract verifier | `tools/contract/verifyContract.ts`, `scripts/verify-mcp-contract.ts` | `npm run contract:verify -- --url <mcp-url>` for whoever builds the Python server. |
| DB tests | `tests-db/`, `jest.db.config.cjs` | `npm run test:db` against a migrated `*_test` database (CI job `node-host-db-ci`). |

## 3. Contract status (R2)

- Source: `analytics.schemas.ts` + `agentEvents.ts`, `MCP_CONTRACT_VERSION = 1.1.0`. No schema changed on this branch.
- Python-server guide: [contracts/README.md](contracts/README.md): transport, exact token header and claims, tool rules, error shape, and how to run `contract:verify`.
- **Status: approved and frozen.** The Project Owner approved contract v1.1.0 on 2026-12-23; freeze date 2026-12-23 (`CONTRACT_DECISIONS.md` D2 approval record; no names or signatures are recorded).
- `contract:verify` result against the in-repo fake server: 26 checks passed, 0 failed, 0 warnings. It has not been run against the Python server.

## 4. Risk register (R1-R19 from the owner's brief, plus new risks)

| ID | Risk | Status after this branch | Evidence / what is left |
|---|---|---|---|
| R1 | Churn dataset and label undecided | **Untouched (Python, data and ML area)** | The Host makes no claim about model quality; demo predictions are a fixed formula labelled as demo. |
| R2 | Python server empty, contracts not frozen | **Partly mitigated** | Real client built and proven against a fake server (`mcp.live.client.test.ts`, `analytics.live.test.ts`); `contract:verify` ready. Update 2026-12-23: contract v1.1.0 approved and frozen on 2026-12-23; the Python transport and auth exist (Phase 2); the tools follow in Phase 4. Building A6 before the contract was frozen deviates from the register's advice; the owner's prompt asked for it. |
| R3 | Indirect prompt injection via tool output | **Mitigated** | Envelope + per-call RBAC/guard; live test with injected text in real MCP data (`analytics.live.test.ts` "R3"), and a real-DB run: injected `predict_churn` audited `DENIED`. |
| R4 | `predict_churn` with LLM-supplied features | **Mitigated (Host side)** | Strict schema; `contract:verify` checks the server refuses `feature_payload`. Same feature code for training/inference belongs to the Python/ML area. |
| R5 | No vertical slice | **Mitigated** | Demo and live smoke runs 7/7 (`npm run smoke:dev`). React client not started. |
| R6 | Time budget | **Mitigated** | Overall deadline through the loop; MCP calls get `min(MCP_TIMEOUT_MS, time left)` in the live client too. |
| R7 | LLM-invented numbers | **Mitigated, with a known limit** | Host-built visuals; derived figures (W4.4). See R21. |
| R8 | SSE edge cases | **Mitigated (Host side)** | Error frames, disconnect, shutdown with the real MCP client (`security.hardening.test.ts`), cross-origin SSE test. Nginx config is Phase C. |
| R9 | PII to an external LLM | **Mitigated** | Cards/SSNs/credentials never leave the Host; emails/phones go to the LLM as placeholders, restored only on the controlled path ([design/R9_question_privacy.md](design/R9_question_privacy.md)). Python-side masking not verified. See R20. |
| R10 | Evaluation without baseline | **Untouched on this branch** | Baseline router exists; the evaluation harness is a later prompt. |
| R11 | Scope too large | **Noted** | This branch stayed within the Host; no Docker, React or evaluation work. |
| R12 | MCP transport disagreement | **Partly mitigated** | Host, `.env.example`, README and docs say Streamable HTTP at `/mcp`; Project Owner confirmation and the `fastmcp` version are open. |
| R13 | Data-access boundary | **Kept** | Node DB holds users, tokens, sessions and audit only; analytics data only through MCP. |
| R14 | Internal token and audit not wired | **Mitigated** | Token minted per MCP request (`mcp.live.client.test.ts` checks unique `jti`, user vs Host identity); audit wired, with `AUDIT_STRICT`. Python verification is open. |
| R15 | MongoDB justification thin | **Untouched** | Report topic. |
| R16 | Work dependency on the Python server | **Partly mitigated** | Fake server + `contract:verify` let the Host and the Python server be built and tested independently. |
| R17 | Hygiene gaps | **Partly mitigated** | Small named commits, `.gitattributes`, no push, secrets not committed. Branch protection still to be enabled by the owner. |
| R18 | Laptop environment gaps | **Respected** | No Docker or Redis needed: tests pass without them; DB tests run in CI's service container (and locally against Postgres). |
| R19 | CI Node 24 vs `@types/node` 20 | **Mitigated** | `@types/node` 24.19.5 in its own commit; `engines` stays `>=22.0.0` (CI does not test Node 22). |
| R20 (new) | No email/phone lookup in the contract | **Open** | Restored identifiers can only reach free-text fields; a real lookup needs a contract field approved by the Project Owner. |
| R21 (new) | Figure check matches values without context | **Open** | Measured on a scripted 10-sentence corpus: 2 invented figures passed because the same number exists elsewhere in the data (42 = a usage score, 9 = a ticket count). |
| R22 (new) | Prisma 7.10.1 pulls `effect` with a high ReDoS advisory | **Open** | `npm audit` offers only a downgrade to Prisma 6. Not applied; reachability from user input not analysed. |
| R23 (new) | Per-process limits | **Open** | The concurrent-question limit (and the rate limiter while Redis is down) count per process; N instances allow N x the limit. |

The new risks R20-R23 are also appended to the owner's register.

## 5. Decisions recorded

- Everything from the previous milestones still holds (LLM timeout codes, M2 migration, route budget, shutdown frames).
- **Mode selection:** demo = mock only, live = real only, no fallback; the mock and the live server are both critical for readiness in their mode (owner decision in the backend-completion prompt).
- **Service token:** `Authorization: Bearer`, fresh per HTTP request; tool calls carry the end user (`sub`, `role`), connection-level requests carry `sub=datamind-host`, `role=VIEWER`.
- **Live-client retries:** 1 retry for network errors, 5xx, 429 and lost sessions (404), only with at least 200 ms of budget left; never for auth rejections or tool errors. All tools are read-only.
- **Discovery:** the LLM sees the contract's schemas, not the server's; missing contract tools are hidden, extra tools ignored; cached 30 s per role.
- **Audit:** `AUDIT_STRICT` defaults to on in production (fail closed, 503 `AUDIT_UNAVAILABLE`, result withheld) and off elsewhere. This replaces the earlier best-effort rule.
- **R9:** two copies of the question (see the design note).
- **Concurrency:** `MAX_CONCURRENT_QUERIES_PER_USER` = 2 by default, checked before the stream opens.
- **Placeholder keys:** a template `LLM_API_KEY` with a hosted provider is a startup config error.
- **Session history:** every role, including ADMIN, sees only its own sessions.
- **`MCP_HEALTH_PATH`** is no longer read; readiness pings over MCP. Old `.env` files that set it still load.

## 6. Evidence index

| Workstream | Tests / runs |
|---|---|
| W1 live client | `mcp.live.client.test.ts` (14 client tests), `analytics.live.test.ts` (5) |
| W2 fake server, contract:verify | `mcp.live.client.test.ts` "contract:verify" (3); standalone run 26/26 |
| W3 frontend API | `frontend.api.test.ts` (15) |
| W4 decisions | `questionPrivacy.test.ts`, `audit.strict.test.ts`, `llm.fakeProvider.test.ts`, `numberVerification.derived.test.ts` |
| W5 hygiene | `.gitattributes` (no renormalization needed), `smoke:dev` 7/7 demo and live |
| W7 CI | `tests-db/repositories.db.test.ts`; job `node-host-db-ci` |
| W8 hardening | `security.hardening.test.ts` (8) |

## 7. Open items

- R2: Project Owner approval of contract v1.1.0, the Python server, and a `contract:verify` run against it.
- The real LLM providers have not been called; only a local fake chat-completions server was tested.
- Remaining `npm audit` findings (R22 and the dev-only Jest chain).
- The local `.env` has a placeholder `LLM_API_KEY`: with a hosted provider the Host now refuses to start; use `LLM_PROVIDER=local-rule` or set a real key.
- The activity chart counts only the returned events (at most 50).

## 8. Commands (from `host/`)

```bash
npm ci
npm run typecheck
npm test
npm run build
npm run db:migrate                     # applies prisma/migrations
npm run test:db                        # needs DATABASE_URL to a *_test database
npm run contract:export                # after any schema change; commit the JSON
npm run contract:verify -- --url http://localhost:8000/mcp
npm run mcp:fake                       # fake MCP server on 127.0.0.1:8000/mcp
SMOKE_PASSWORD=... npm run smoke:dev   # against a running host
```