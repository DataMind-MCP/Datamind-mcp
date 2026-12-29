# DataMind MCP contract (Host <-> FastMCP server)

`mcp-tool-contract.json` in this folder is the machine-readable contract (JSON Schema, version 1.3.0, SHA-256 `cd9e0fcc7ff4f90dd20868aaf9599f954f58410253c3a1e567371dab8e74df91`). It is generated from `host/src/domain/analytics/analytics.schemas.ts` with `npm run contract:export` (run in `host/`); a Host test fails if the file is out of date. Earlier versions are in `archive/`.

**Status: approved and frozen (risk R2 resolved).** The Project Owner approved contract v1.1.0 on 2026-12-23 (frozen from 2026-12-23) and v1.2.0 on 2026-12-26 (frozen from 2026-12-26) (`CONTRACT_DECISIONS.md` D2). v1.3.0 implements the External Data Sources Extension delta approved in direction at Stage 0 (2026-12-27, `drafts/mcp-tool-contract-1.3.0.delta.schema.json`).

Changes in 1.3.0 (External Data Sources Extension):
- two tools for every role: `describe_data_source` (no arguments) and `analyze_metric` (`metric`, `group_by`, `period`, `date_range`, `filters`, `limit`), aggregates only, compiled into fixed query templates; a combination the source cannot support is `available: false` with an `unavailable_reason` and the missing fields, never an estimate;
- the optional `dms` claim of the service token (section 2);
- optional `meta.dataSource` (`kind`, `id`, `label`, `mappingVersion`, `asOf`) on the final answer, set by the Host after the run;
- the four 1.2.0 tools, the 1.2.0 constants and rules are byte-identical (tests in Python and the Host compare them with the archived 1.2.0 file).

Changes in 1.2.0 (`docs/architecture/AI_PROVIDER_MANAGEMENT.md` section 3.1), all in the Host's answer metadata (`finalResponse.meta` and the `result` SSE frame):
- `meta.llmProvider` adds the provider identities `xai` and `anthropic` (existing values kept, `local-rule` last);
- optional `meta.modelId` (1-200 characters, `^[\w.:/@+-]+$`): the model that answered.

The four tools (names, descriptions, arguments, results), `constants` and `rules` are identical to 1.1.0 (a Host test compares them with a frozen copy), and the tool error codes of section 4 are unchanged, so the Python server needs no change. The Project Owner is the single approver. Kiro, the coding agent, implements and proposes changes but does not approve its own work. The approval date is recorded in `CONTRACT_DECISIONS.md` (D2) and in `docs/DataMind_Agent_Handoff_Brief.md`, section 3; no names or signatures are recorded. After approval, every change needs the Project Owner's approval and a version bump, and is made in the Host first and then in the Python server.

## 1. Transport

- MCP over **Streamable HTTP** at `/mcp` (Host setting `FAST_MCP_SERVER_URL`, default `http://localhost:8000/mcp`). The older HTTP+SSE transport (`/sse`) is not supported by the Host.
- The Host uses the official MCP TypeScript SDK (`@modelcontextprotocol/sdk` 1.32.1) and keeps one session open, reconnecting when the server forgets it (HTTP 404 for an unknown `mcp-session-id`).

## 2. Service token (every HTTP request)

Header: `Authorization: Bearer <token>`. A fresh token is minted for **every** HTTP request the Host sends (initialize, tools/list, tools/call, ping, session delete). The Host also sends `X-Correlation-ID: <traceId>` on requests that belong to a user question.

The token is a compact JWS (JWT) made by `host/src/infrastructure/security/internal-token.service.ts`:

| Part | Value |
|---|---|
| Header | `{"alg":"HS256","typ":"JWT"}` |
| Key | `INTERNAL_SERVICE_SECRET` (UTF-8 bytes), the same value on the Host and on the Python server; at least 32 characters |
| `sub` | the end user's id for tool calls and discovery; `datamind-host` for connection-level requests |
| `role` | `ADMIN`, `DATA_ANALYST` or `VIEWER` (`VIEWER` for `datamind-host`) |
| `iss` | `datamind-host` |
| `aud` | `datamind-mcp` |
| `iat`, `exp` | seconds since epoch; `exp = iat + 60` |
| `jti` | random UUID, unique per token (replays may be rejected) |

| `dms` (optional, 1.3.0) | `{"id": <lowercase UUID>, "cv": <connection version>, "mv": <mapping version>}`, exactly these keys; only on per-call user requests of a run bound to an external source |

What the server should do:
1. Reject a request with a missing, wrongly signed, expired, wrong-`iss` or wrong-`aud` token, or a `dms` that is not exactly `{id, cv, mv}`, with HTTP **401** (or 403). Accept `alg` `HS256` only. A clock skew of up to 5 s is fine.
2. Re-check RBAC on `tools/call` from the token's `role`: `VIEWER` may call `get_customer_metrics`, `retrieve_domain_context`, `describe_data_source` and `analyze_metric`; `DATA_ANALYST` and `ADMIN` may call all 6 tools.
3. With `dms`: list and allow only `describe_data_source`, `analyze_metric` and `retrieve_domain_context`, read the loaded source `(id, cv, mv)`, and answer an unknown one with `TOOL_FAILED` "The data source is not loaded" (the Host then calls `POST /internal/v1/sources/load` and retries once). Never answer a bound request from the internal stores.

In Python this is typically a JWT decode with algorithm `HS256`, audience `datamind-mcp`, issuer `datamind-host`, a small leeway, and required claims `sub`, `role`, `iat`, `exp`, `jti`. (The Host side is tested; no Python implementation has been tested against it yet.)

## 3. Tools

| Tool | Arguments (strict: unknown keys are refused) | Result |
|---|---|---|
| `get_customer_metrics` | `filter_params?` (whitelisted values), `date_range?` (YYYY-MM-DD, at most 365 days), `limit?` 1-50 | summary + up to 50 customers, `contact_email` masked as `x***@domain` |
| `search_activity_logs` | `user_id` (required), `event_types?`, `timestamp_range?`, `limit?` 1-50 | `returned` equals `events.length`; `event_counts` covers all matches |
| `predict_churn` | `customer_ids` only, 1-50 ids. Never feature values | `model_version`, `predictions[]`, `not_found[]` |
| `retrieve_domain_context` | `query` 1-500 characters, `topic?` | up to 5 matches |
| `describe_data_source` (1.3.0) | none | source kind, as-of, time zone, history boundaries, every capability once, concepts, data-quality notes; no ids, hosts or physical names |
| `analyze_metric` (1.3.0) | `metric`, `group_by?`, `period?` (only with `group_by: period`), `date_range?` (365 days), `filters?`, `limit?` 1-50 | aggregate rows (at most 50), total, coverage, as-of; or `available: false` with the reason |

The exact schemas, whitelists and limits are in `mcp-tool-contract.json` (`tools.<name>.arguments` / `.result`, `constants`, `rules`).

- Return the result as `structuredContent` (and, optionally, the same JSON as text content). Advertising `outputSchema` is recommended.
- Mark the tools read-only: `annotations.readOnlyHint: true`.
- The Host validates every result against the contract. A result with an unknown key, a wrong type or an unmasked email is discarded (`INVALID_TOOL_RESULT`) and never shown to the LLM.

## 4. Errors

Refuse invalid arguments, unknown tools and RBAC denials with a tool result like this (preferred):

```json
{ "isError": true, "content": [{ "type": "text", "text": "{\"code\":\"INVALID_TOOL_ARGUMENTS\",\"message\":\"limit must be at most 50\"}" }] }
```

`code` is a short machine string (`INVALID_TOOL_ARGUMENTS`, `FORBIDDEN_ROLE`, `UNKNOWN_TOOL`, `TOOL_FAILED`...); `message` must not contain stack traces, SQL or secrets. A JSON-RPC error (for example `-32602 Invalid params`) is also accepted.

## 5. Checking a server: `contract:verify`

From `host/`, with the server running:

```bash
npm run contract:verify -- --url http://localhost:8000/mcp
```

- The secret comes from `INTERNAL_SERVICE_SECRET` in the environment or `host/.env` (use `--secret-env NAME` for another variable). It is never printed.
- `--json` prints the report as JSON; `--timeout <ms>` sets the per-request budget (default 10000).
- Exit code 0 = conforms, 1 = at least one FAIL, 2 = usage error.

Every check prints `PASS`, `WARN` or `FAIL` with the field or reason, for example:

```
FAIL  get_customer_metrics.valid_call  customers.0.contact_email: contact_email must be masked (x***@domain)
FAIL  predict_churn.reject.feature_payload_instead_of_ids  accepted out-of-contract arguments
```

| Check | What it proves |
|---|---|
| `auth.no_token`, `auth.wrong_secret`, `auth.expired`, `auth.malformed_dms`, `auth.dms_extra_key` | requests without a valid token or with a malformed `dms` get 401/403 |
| `analyze_metric.outside_history` | a range before the history is `available: false`, `outside_history` |
| `connect` | initialize over Streamable HTTP works with the Host token |
| `<tool>.advertised`, `<tool>.input_schema` | the tool is listed and its input schema matches the contract (property names, `required`, `additionalProperties: false`) |
| `<tool>.valid_call` | a valid call returns a result that validates against the contract |
| `predict_churn.not_found` | unknown ids are reported, not dropped |
| `<tool>.reject.*` | out-of-contract arguments are refused, preferably as `{ code, message }` |
| `<tool>.rbac` | a `VIEWER` token cannot call `search_activity_logs` or `predict_churn` |
| `host_client` | the Host's production client can discover tools and read data |

Valid calls use ids taken from the server's own `get_customer_metrics` answer, so any dataset works.

## 6. Without the Python server

`npm run mcp:fake` (in `host/`) starts the in-repo fake server on `http://127.0.0.1:8000/mcp`. It implements this contract over the demo dataset and verifies the token exactly as described above, so the Host can run in live mode (`DEMO_FALLBACK_MODE=false`) without the real server. The fake server is for development and tests only.