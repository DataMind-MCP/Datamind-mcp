# LLM provider design: xAI as the hosted model

Status: design for Project Owner review, 2026-12-26, branch `feat/phase6-ui` (local, W-08). No xAI adapter is implemented and no xAI or other provider request was made for this design. **The application does not use a language model today**: every answer comes from `local-rule`, the offline keyword router, and the screens say so.

## 1. Current state (verified)

| Item | State |
|---|---|
| Active provider | `local-rule` (`host/.env` and the running Host) |
| `XAI_API_KEY` | Not present in `host/.env` or the process environment (names checked only) |
| `LLM_API_KEY` | Holds an 84-character value with the `xai-` prefix. This key was shared earlier and was sent to `api.groq.com` twice on 2026-12-26 because `LLM_PROVIDER=groq` (both requests were rejected with 502). **Treat it as exposed: revoke it in the xAI console.** It is not used by `local-rule` and will not be used by the agent |
| Mismatch fix (this change) | `host/.env`: `LLM_PROVIDER=groq` → `LLM_PROVIDER=local-rule`; the Groq `LLM_MODEL` and `LLM_BASE_URL` lines commented out with a dated note. No key line was read, changed or printed. The file parses (`envSchema` ok, provider `local-rule`) |
| Provider abstraction | `ILLMService.nextStep()` returns `tool_calls` or `final`; `LocalRuleLLMAdapter` and one `OpenAICompatibleLLMAdapter` for every hosted provider; presets in `host/src/infrastructure/llm/llmProviderPresets.ts`; factory `LLMProviderFactory.ts` |
| Hosted adapter | Non-streaming `POST {base}/chat/completions`, OpenAI function tools from the MCP input schemas, `tool_choice: auto`, output cap 1024 tokens, one time budget (`LLM_TIMEOUT_MS`) over at most 2 retries on 429/502/503 with `Retry-After`, PII masking and truncation of tool output, key redaction in errors, usage read but discarded |
| Orchestrator | Role-filtered tools, up to `MAX_AGENT_STEPS` (4) rounds, at most 4 calls per step, argument guard and RBAC per call, tool errors returned to the model, deterministic tables and charts, number verification (`[unverified]`), no conversation memory |
| Provider identity | `meta.llmProvider` in every answer (enum frozen in MCP contract v1.1.0 and REST 1.0.0: `openai`, `groq`, `openrouter`, `ollama`, `gemini`, `local-rule`). No model id in `meta` |

## 2. Why xAI cannot simply be configured today

- `xai` is not a provider value. Running xAI under another label (for example `LLM_PROVIDER=openai` with `LLM_BASE_URL=https://api.x.ai/v1`) would work technically, but every answer would claim to come from OpenAI. That breaks the rule that the provider is reported honestly (`host/src/domain/analytics/llmProviders.ts`) and is not proposed.
- The provider enum appears in the frozen `mcp-tool-contract.json` (`finalResponse.meta.llmProvider`, two places), the REST contract `$defs.LlmProvider`, the Host Zod schemas and the client schema (`client/src/api/schemas/common.ts`). Adding `xai` is a contract change (LLM-1).

## 3. Interface choice

xAI documents an OpenAI-compatible Chat Completions endpoint at `POST https://api.x.ai/v1/chat/completions` with client-side function calling and streaming, and a newer Responses API that its guides recommend for agentic use ([Chat Completions guide](https://ai-x.chat/docs/chat-completions/), [Responses API guide](https://ai-x.chat/docs/responses-api/), [function calling guide](https://ai-x.chat/docs/function-calling/)). Content was rephrased for compliance with licensing restrictions. These are third-party summaries; the official documentation at `docs.x.ai` must be checked when the key is configured.

| Option | For | Against |
|---|---|---|
| **Chat Completions (recommended)** | Reuses `OpenAICompatibleLLMAdapter`, its tests, retry, masking and redaction; the Host orchestrator already owns state, tool execution and RBAC; client-side functions only | Legacy interface in xAI's own wording; reasoning items not exposed |
| Responses API | xAI's primary agentic interface; typed output items | New adapter and parser; server-side state and server-side tools must be disabled explicitly (`store: false`, no built-in tools), because the Host must stay the only component that executes tools |

Recommendation: an `xai` preset on the existing adapter now (Chat Completions), behind the same `ILLMService` interface, so a Responses adapter can replace it later without changing the orchestrator. xAI built-in tools (web search, X search, code execution, remote MCP) are never enabled: they would bypass the Host's RBAC, audit and data boundary.

## 4. Design

### 4.1 Configuration

| Variable | Rule |
|---|---|
| `LLM_PROVIDER=xai` | New enum value (LLM-1) |
| `XAI_API_KEY` | Required when the provider is `xai`; used only for `xai`; placeholder check as today. `LLM_API_KEY` is ignored for `xai` |
| `XAI_MODEL` (or `LLM_MODEL`) | **Required**, no default in code: model ids change, and the Owner chooses one (`grok-4.7` is to be checked). Validated by pattern only |
| `LLM_BASE_URL` | Optional override; default `https://api.x.ai/v1`; https only |
| `LLM_TIMEOUT_MS`, `LLM_MAX_OUTPUT_TOKENS` | Defaults 15000 ms and 1024 tokens (new variable, 64-4096) |
| Misconfiguration guard (new) | Start-up fails with a named error when a key with a known prefix does not match the provider (an `xai-` key with any provider other than `xai`, a `gsk_` key with any provider other than `groq`). The error names the variable, never the value. This is the failure that sent the xAI key to Groq |

### 4.2 Text generation and final answer synthesis

- System prompt (extended, still under the token budget):
  - the existing safety rules (untrusted tool data, numbers only from tool results);
  - a capability section built from the caller's allowed tools (the same source as the local-rule capability answer);
  - a short data dictionary (fields and their meaning);
  - the dataset as-of date and the synthetic-data disclosure;
  - the unsupported topics (revenue per month, trends, cross-customer activity), so the model says what is missing instead of guessing;
  - an instruction to state when no rows matched and which filters were used.
- "What can you do?" is answered by the model from that section without a tool call. A unit test asserts no tool call for that prompt with a scripted provider.
- The final answer still passes number verification. Tables and charts stay deterministic from tool results.

### 4.3 MCP tool calling and continuation

- Tools are the caller's role-filtered MCP descriptors (unchanged), sent as functions with `tool_choice: "auto"`.
- `tool_calls` from the model → the Host guard validates arguments against the v1.1.0 schemas → RBAC → MCP call → the result (or `{error: {code, message}}`) goes back as a `tool` message inside the tool-data envelope → next step. At most 4 calls per step and `MAX_AGENT_STEPS` rounds.
- Argument parsing keeps today's rule: invalid JSON is passed on as a string, so the guard rejects it visibly instead of turning it into `{}`.
- Parallel tool calls in one step are executed in order and each is traced.

### 4.4 Streaming

- Today the SSE stream carries `progress`, `tool`, `result` and `error` frames; the answer text arrives in `result`. This is streaming of the run, not of tokens.
- Token streaming would need a new SSE event (contract change) and conflicts with number verification: figures would reach the screen before they are checked.
- Recommendation (LLM-3): keep token streaming off in the first version and call the provider with `stream: false`. Reconsider later with a `answer_delta` event whose text is replaced by the verified `result`.

### 4.5 Timeouts, errors and retries

| Upstream outcome | Host behaviour | Code to the client | `details.reason` |
|---|---|---|---|
| 401 / 403 | No retry; logged with status only | 502 `LLM_UPSTREAM_ERROR` | `auth` |
| 404 / 400 for the model | No retry | 502 `LLM_UPSTREAM_ERROR` | `model` |
| 429 | One retry if `Retry-After` fits the budget | 502 `LLM_UPSTREAM_ERROR` | `rate_limited` |
| 5xx, network | One retry (reduced from 2 for cost) | 502 `LLM_UPSTREAM_ERROR` | `unavailable` |
| Budget exceeded | Abort | 504 `LLM_UPSTREAM_TIMEOUT` | `timeout` |
| Malformed or empty completion | No retry | 502 `LLM_UPSTREAM_ERROR` | `bad_response` |
| User cancels | Abort signal reaches `fetch` | Session `aborted` | none |

`details.reason` uses the existing optional `details` of the error payload (no contract change). Upstream text stays in server logs only, redacted and PII-masked as today.

### 4.6 Usage limits

- Per call: `max_tokens` from `LLM_MAX_OUTPUT_TOKENS`; request size cap 64,000 characters (existing); question cap `MAX_PROMPT_TOKENS` (existing).
- Per run: `MAX_AGENT_STEPS` (4) and 4 calls per step, so at most 5 provider calls per question.
- Per user: existing rate limits and `MAX_CONCURRENT_QUERIES_PER_USER`; new optional `LLM_DAILY_TOKEN_BUDGET_PER_USER` counted in Redis or the in-memory fallback, refusing with 429 `RATE_LIMIT_EXCEEDED` when spent.
- Usage (`prompt_tokens`, `completion_tokens`) is logged per run with the trace id and kept on the trace summary, never sent to the browser unless LLM-2 adds it.

### 4.7 Explicit provider identity and fallback

- Every answer: `meta.llmProvider = "xai"` and, with LLM-2, `meta.llmModel` (the model id the API returned, not the configured one). The workspace shows "Answered by xAI · <model>"; local-rule answers show "Offline rule engine (not a language model)".
- `/analytics/capabilities` and `/system/status` report the provider, the model and `configured`.
- No silent fallback. If xAI fails, the turn shows the error and a separate, labelled button "Answer with the offline rule engine" that sends a new request with `provider: "local-rule"` (LLM-4). A local-rule answer can never carry `xai` as its provider, and the reverse.

### 4.8 Data leaving the system

Only masked tool output, the masked question and tool descriptors are sent to xAI. Emails and phone numbers are replaced with placeholders, and cards and credentials are removed (existing privacy step). The data is synthetic (D8). The Settings screen states that questions and masked tool results are sent to the configured provider.

## 5. Verification plan (bounded, after the key is in place)

Run only after the Owner has put a **new** key in `host/.env` as `XAI_API_KEY`, revoked the old one, chosen the model and authorised the calls.

| # | Call | Purpose | Inference? |
|---|---|---|---|
| 1 | `GET /v1/models` | Key works; the chosen model id exists | No |
| 2 | "What can you do?" | Text generation, no tool call, provider identity | 1 call |
| 3 | "Compare Starter and Enterprise customers" | Multi-tool: two filtered `get_customer_metrics` calls, continuation, synthesis, number verification | ≤ 3 calls |
| 4 | "Which high-risk customers are most likely to churn?" | `get_customer_metrics` then `predict_churn` | ≤ 3 calls |
| 5 | Same as 2 with `LLM_TIMEOUT_MS=1000` | Timeout path | 1 call |
| 6 | Cancel during run 3 | Cancellation reaches `fetch` | ≤ 1 call |

At most about 9 inference calls with `max_tokens` 512, no retries beyond one, no loops. Results recorded with the model id and usage returned by the API. An invalid-key test uses a mocked fetch only.

## 6. Tests (mocked fetch, no network)

Success with text; success with tool calls and continuation; invalid credentials (401); rate limit (429 with and without `Retry-After`); timeout; 5xx then success; malformed JSON; unexpected shape; empty completion; invalid tool-argument JSON reaches the guard; unknown tool name rejected; provider identity in `meta`; misconfiguration guard (`xai-` key with `groq`); `XAI_API_KEY` required for `xai` and never logged; no tool call for "What can you do?" with a scripted model; local-rule unchanged.

## 7. Implementation sequence (after approval)

1. Contract 1.2.0 (if LLM-1 and LLM-2 are approved): `xai` in the provider enum, optional `meta.llmModel`; export with `npm run contract:export`; update the frozen checksum in the same approved commit; REST contract and client schema.
2. Host: preset, `XAI_API_KEY` and `XAI_MODEL` in the env schema, misconfiguration guard, retry count, output-token variable, `details.reason`, usage logging; extended system prompt.
3. Client: provider and model labels; explicit offline-retry button.
4. Unit tests (section 6); full gates.
5. Bounded live verification (section 5); records. Only then may P6-01 be marked Completed.

## 8. Decisions requested from the Project Owner

| Id | Decision | Recommendation |
|---|---|---|
| LLM-1 | Add `xai` to the provider enum (MCP contract 1.2.0, REST 1.1.0) | Approve; there is no honest alternative |
| LLM-2 | Add optional `meta.llmModel` to answers | Approve, in the same 1.2.0 |
| LLM-3 | Token streaming | Not in the first version (section 4.4) |
| LLM-4 | Fallback | Explicit, user-initiated offline retry only; no automatic fallback |
| LLM-5 | Chat Completions now, Responses API later | Approve |
| LLM-6 | Credentials | The Owner revokes the exposed key, creates a new one, stores it as `XAI_API_KEY`, chooses the model and authorises the about 9 verification calls |
