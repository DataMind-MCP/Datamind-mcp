# Product reality audit (Phase 6 correction sprint, step 1)

Date: 2026-12-26. Branch `feat/phase6-ui` at `ad775c4`, local only (W-08). This audit reads the code and the running local stack (Python MCP 8010, Host 4000, Vite 5173, `DEMO_FALLBACK_MODE=false`). No code was changed for it. Secret values were not read; only variable names, lengths and prefixes were checked.

## 1. Summary of root causes

| # | Symptom | Root cause | Where |
|---|---|---|---|
| R1 | Answers read like templates; "What can you do?" fails | No language model is in use. The active provider is `local-rule`, a keyword router plus fixed sentence templates. It is shown as "Answered by local-rule" with no statement that it is not an LLM. | `host/src/infrastructure/llm/LocalRuleLLMAdapter.ts`, `BaselineKeywordRouter.ts`; `client/src/features/workspace/AnswerView.tsx:131-139` |
| R2 | "What can you do?" returns a random definition or "No data was returned for this question." | No capability intent exists. No keyword matches, so the router falls back to `retrieve_domain_context` with the whole question; the keyword matcher finds little, and the template ends in the fixed fallback sentence. The hosted-LLM system prompt has no capability description either. | `BaselineKeywordRouter.ts:28-42, 94-95`; `LocalRuleLLMAdapter.ts:213`; `host/src/application/orchestrator/systemPrompt.ts:13-25` |
| R3 | "No data was returned" with no reason | One fixed string for four different situations: no matching intent, a tool error, a tool that was not allowed, and a tool that returned zero rows. Failed tool payloads are dropped silently by `readProgress` (results that do not parse are "simply not used"). | `LocalRuleLLMAdapter.ts:107-109, 213` |
| R4 | Wrong numbers for "revenue last month" | The router maps "revenue" to `get_customer_metrics` with `limit: 10` and no date. The answer sums the current monthly price of the first 10 customers and calls it spend; "last month" is ignored. No MCP tool returns revenue by month; only the REST overview (`revenue.monthly`, completed transactions) has it. | `LocalRuleLLMAdapter.ts:139-142, 179-187`; `server/app/tools/get_customer_metrics.py` |
| R5 | "Compare Starter and Enterprise" is not a comparison | A filter is set only when exactly one value of a field appears, so naming two tiers sets no filter. Activity is fetched for one customer only (the first id). No comparison text exists. `search_activity_logs` is per customer by contract; there is no aggregate activity tool. | `BaselineKeywordRouter.ts:142-154`; `LocalRuleLLMAdapter.ts:151-154` |
| R6 | "Increasing support requests" cannot be answered | Only a single 90-day count (`support_tickets_90d`) exists in the tools; there is no previous period, so no trend can be computed. Support-ticket events exist in MongoDB but only per customer through `search_activity_logs`. | `server/app/models/contract.py` (customer metrics); `server/app/tools/search_activity_logs.py` |
| R7 | Hosted provider failed with 502 | `host/.env` (changed by the Project Owner at 22:30) sets `LLM_PROVIDER=groq` and the Groq base URL, but the `LLM_API_KEY` value has the `xai-` prefix (84 characters). The adapter sent an xAI key to `api.groq.com`, which rejected it. The client sees only the generic 502 `LLM_UPSTREAM_ERROR`; the upstream status is logged as `errorMeta` only. Two such requests were made during the previous verification. | `host/.env` (names only); `OpenAICompatibleLLMAdapter.ts:241-295` |
| R8 | xAI cannot be selected honestly | `xai` is not a provider value. The provider enum is frozen in the MCP contract v1.1.0 `finalResponse.meta.llmProvider` (`docs/contracts/mcp-tool-contract.json:986-1003` and `1255-1272`, `additionalProperties: false`) and in the REST contract `$defs.LlmProvider` (`docs/contracts/rest-api-contract.json:73`). Running xAI under an existing label (for example `openai` with `LLM_BASE_URL=https://api.x.ai/v1`) works technically but would misreport the provider. | contracts; `host/src/domain/analytics/llmProviders.ts:8`; `client/src/api/schemas/common.ts:48-55` |
| R9 | "LIVE DATA" on synthetic data | Python returns `dataMode: "live"` for every non-demo response; the badge renders "Live data" (upper-cased by CSS). The data is a seeded synthetic dataset. Only the model card says "Synthetic data". | `server/app/services/internal_api.py:445, 579, 617, 645`; `client/src/components/data/DataModeBadge.tsx:8-19` |
| R10 | KPIs that do not add up | Three different "at risk" definitions and different populations (section 4). | `server/app/repositories/dashboard.py`, `internal_api.py:402-486` |
| R11 | Raw error text on the public readiness probe | Host `/api/v1/health/ready` (unauthenticated) returns `error.message.slice(0, 200)` for a failed component; a driver message such as `connect ECONNREFUSED 127.0.0.1:5432` would expose an address. `/system/status` and the Python endpoints are sanitised. | `host/src/application/services/health.service.ts:57-64` |

A successful database connection does not mean the assistant works: every tool call in the live run succeeded, yet the answers come from templates (R1 to R6).

## 2. LLM path as built

- **Provider selection.** `LLM_PROVIDER` picks `LocalRuleLLMAdapter` (`local-rule`) or the single `OpenAICompatibleLLMAdapter` for every hosted provider (`LLMProviderFactory.ts:29-44`). Presets hold base URL, default model and the output-cap field (`llmProviderPresets.ts:30-65`); `LLM_MODEL` and `LLM_BASE_URL` override them. One key variable, `LLM_API_KEY`, is used; there is no `XAI_API_KEY`.
- **Hosted adapter.** Non-streaming `POST {baseUrl}/chat/completions` with OpenAI `function` tools from the MCP input schemas, `tool_choice: auto`, output cap 1024 tokens, one time budget (`LLM_TIMEOUT_MS`, 15000) across up to 2 retries on 429/502/503, PII masking of tool output, key redaction in errors. Usage tokens are read but discarded by the orchestrator. The model id is not in the response `meta` (frozen to `demoFallbackMode`, `llmProvider`).
- **Streaming.** The SSE stream carries progress, tool and result frames. Answer text is not streamed token by token, for either adapter.
- **Orchestrator.** Discovers tools, filters them by role, runs up to `MAX_AGENT_STEPS` (4) rounds, re-checks RBAC and validates arguments per call, returns tool errors to the model, and composes the final answer with deterministic tables and charts and number verification (`[unverified]` markers). Only one user message is sent; there is no conversation memory.
- **local-rule.** Prefix keyword lists per tool; fallback `retrieve_domain_context`; fixed argument shapes (`limit: 10`, no dates, first id only); template summary from tool numbers. It reports zero token usage and the model name `baseline-keyword-router-v1` (only in `/system/status`).

## 3. MCP tools: what they can and cannot answer

| Tool | Inputs | Can answer | Cannot answer |
|---|---|---|---|
| `get_customer_metrics` | exact filters on industry, plan tier, region, status, churn risk; signup date range up to 365 days; limit 1-50 | Customer lists and the summary of the matching set (count, total and average monthly spend, average usage score, counts by status) | Revenue over time, grouping in one call, ranking by an arbitrary field, trends |
| `search_activity_logs` | one `user_id`, event types, time range, limit 1-50 | One customer's recent events and counts by type (ADMIN, DATA_ANALYST) | Activity across customers or segments |
| `predict_churn` | 1-50 customer ids | Model probability and band for those ids, computed on demand (ADMIN, DATA_ANALYST) | Drivers per customer; customers without ids |
| `retrieve_domain_context` | query, optional topic | Curated definitions (churn rule, schema, metrics, guardrails) by keyword match | Anything outside the curated entries |

Example questions:

| Question | Intended tools | Data available | Gap |
|---|---|---|---|
| What can you do? | none (capability answer from the allowed tools and role) | yes (tool list, role) | no capability intent (R2) |
| Which customers have reduced their activity? | `get_customer_metrics` (last login, usage score), optionally `search_activity_logs` per customer | partly: last-login days and usage score are a snapshot | no period-over-period activity change |
| Compare activity between Starter and Enterprise | two filtered `get_customer_metrics` calls (usage score, last login) | partly: snapshot averages per tier | no aggregate event counts per tier (R5) |
| What was our revenue last month? | none of the MCP tools; REST overview has monthly revenue | yes in the REST overview (completed transactions per month) | no MCP revenue tool; the last month in the window is partial (to 2026-12-23) (R4) |
| Which customers have high churn probability? | `get_customer_metrics` (churn_risk filter) then `predict_churn` | yes for the ids returned; 50 stored predictions, others Rule_V1 | on-demand scoring covers at most 50 ids per call |
| Explain how churn risk is calculated | `retrieve_domain_context` (topic churn) | yes | local-rule returns the first entry verbatim |
| Show customers with increasing support requests | none suitable | no (single 90-day count) | no trend data in any tool (R6) |

## 4. Data presentation

### 4.1 Connection state

- `/system/status` (ADMIN) already reports five components separately: `hostDatabase` (Host PostgreSQL `datamind_host`: users, sessions, traces), `redis`, `mcpServer`, `businessPostgres` and `mongodb`, each with `status` and `latencyMs`, plus `dataset {asOfDate, datasetVersion}`, `model` and `llm {provider, model, configured}`. It returns no error text, URL or host.
- Missing: the time of the check, the difference between "not configured" and "unknown" (Python maps `not_configured` to `unknown`), and the dataset seed, generator version, customer count and generation time (they are in `dataset_metadata` and `DatasetInfo` but not returned).

### 4.2 Synthetic dataset (read from `dataset_metadata`)

| Field | Value |
|---|---|
| Dataset version | `ds-6f4f387c9517` |
| Generator | `datamind-gen-1.0.0+hist24+rng-mt19937-gb-sha256sub-v1` |
| Seed | 20261223 |
| As-of date | 2026-12-23 (snapshot 2026-09-24) |
| Generated at | 2026-12-24 12:10 UTC |
| Customers | 2,000 (active 1,569, at risk 102, churned 329; starter 1,094, growth 676, enterprise 230) |

### 4.3 Dashboard metrics (`GET /analytics/overview` → `/internal/v1/overview` → `DashboardRepository.overview`)

All customer figures come from one repeatable-read transaction on `customers` joined with `customer_metrics` at the as-of date and the latest subscription.

| Metric | Field | Source and calculation | Issue |
|---|---|---|---|
| Total customers | `customers.total` | count of `customers` by `status`, all statuses | includes 329 churned; other panels exclude them |
| Active customers | `customers.active` | `status = 'active'` | lifecycle status, not activity; "inactive" (no login for 30 days) is a separate count shown beside it |
| At-risk customers | `customers.atRisk` | `status = 'at_risk'` (failed payment or downgrade in 30 days) | differs from the Rule_V1 high band (363) and the model band |
| Predicted churn rate | `churn.predictedChurnRate` | `will_churn` count ÷ customers with a stored model prediction (50) | a rate over 50 scored customers, not the base |
| Current MRR | `revenue.currentMrr` | sum of `monthly_price` of the subscription active on the as-of date, non-churned | differs in basis from transaction revenue |
| Monthly revenue | `revenue.monthly[]` | sum of completed `transactions.amount` per UTC month | December 2026 covers 1-23 December only, not marked |
| Customer segmentation | `segments[]` | non-churned customers and MRR per plan tier | excludes churned, unlike Total |
| Churn risk distribution | `churn.distribution`, `sourceCounts` | stored model band when present, else Rule_V1 band, non-churned | `churn.source` is `model` whenever a model is loaded, even though 1,621 of 1,671 bands are Rule_V1 |

### 4.4 Churn coverage (read from the development store)

- `churn_predictions`: 50 rows for `churn-rf-ds-6f4f387c9517-v1`, all scored at 2026-12-24 20:07:56 UTC.
- Non-churned customers: 1,671, so 50 carry a model prediction and 1,621 a Rule_V1 band.
- No endpoint reports the number of scorable (eligible) customers. The training eligibility rule (`server/ml/dataset.py:6-7`: signed up at least 30 days before the snapshot, subscription active on it) is not exposed.
- The client already shows `sourceCounts` and the scored time on Overview and Churn; the Churn page calls all 1,671 "evaluated", which reads as model-evaluated.

### 4.5 AI Workspace

The answer shows the provider enum value only; no model id, data source, as-of date, synthetic flag or "no rows matched" state unless a table is returned (`AnswerView.tsx`, `TurnCard.tsx`). Tool arguments are not shown. Errors show a safe title, code and retry.

## 5. Constraints that decide the fix

1. **Frozen MCP contract v1.1.0** enumerates `llmProvider` and forbids extra `meta` keys. An honest `xai` provider label and a model id in the answer `meta` both need a contract change, which this sprint forbids without approval.
2. **REST contract 1.0.0 (D10, approved)** strictly defines `/system/status`, `/analytics/capabilities`, `/analytics/overview` and `/churn/overview`. New fields (check time, seed, customer count, scorable count, model id in capabilities) are additive changes that also need approval.
3. **Credential.** The key in `host/.env` is under `LLM_API_KEY`, not `XAI_API_KEY`, and has already been sent to a third-party endpoint (Groq) twice. It should be rotated before any xAI request.
4. **Missing data capabilities** (revenue over time, aggregate activity, ticket trends) need new MCP tools (a contract change) or a REST-backed answer path; no prompt can fix them.

## 6. Corrections possible without a contract change

- A capability answer for "What can you do?" built from the caller's allowed tools (local-rule and the hosted system prompt), with no tool call.
- Diagnosed outcomes instead of "No data was returned": unsupported intent, a disallowed tool, a tool error, invalid arguments and zero matching rows, each with its own sentence.
- local-rule labelled in the UI as an offline rule engine that is not a language model, and the hosted provider's model shown from `/system/status` for ADMIN.
- "Live database connection" plus "Synthetic dataset" labels; dataset version and as-of date (already returned) on Overview, Customers, Churn and answers; seed and generator for ADMIN only if approved (decision D-3).
- KPI labels that state their populations (total includes churned; at risk by lifecycle status; churn rate over 50 scored customers; December partial).
- Churn coverage panel: model 50, Rule_V1 1,621, model version, dataset version, scored time; "evaluated" renamed.
- Sanitised `/health/ready` error text (fixed messages per component, no driver text).

## 7. Decisions needed from the Project Owner

- **D-1 Credential.** Rotate the xAI key (it was sent to `api.groq.com` twice) and store the new one as `XAI_API_KEY` in `host/.env`. Until then no xAI request is made.
- **D-2 Provider label.** Either approve an MCP contract change (v1.2.0: `xai` added to `llmProvider`, optionally a `model` field in `meta`) or keep v1.1.0 frozen, in which case xAI cannot be reported honestly and stays unimplemented.
- **D-3 REST contract additions.** Approve additive fields: status check time and `not_configured` state; dataset seed, generator, customer count and generation time (ADMIN); model id in capabilities; scorable-customer count on the churn overview.
- **D-4 Data gaps.** Whether to add MCP tools for revenue by month, activity per segment and support-ticket trends (contract change), or to answer such questions with a precise "not available" explanation.
- **D-5 Workflow.** Whether to run this sprint as a spec (`.kiro/specs/`) or as direct corrections.
