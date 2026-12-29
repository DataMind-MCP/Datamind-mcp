# Admin-managed AI providers (BYOK): design, contract changes and migration review

Implementation status (2026-12-27): built and tested locally (commits `91ad969` to `aa7d2a7`); the migration is applied to `datamind_host` and `datamind_host_test`. Real provider calls have not been made; they need a saved key and an explicitly authorised smoke test. Section 7.5 (offline retry) is not implemented.

Status: approved by the Project Owner on 2026-12-26 (Bring Your Own Key prompt: "Approve MCP contract version 1.2.0 …", "Update the REST contract to include ADMIN-only provider-management endpoints", durable admin audit "subject to migration review"). This document is the migration and contract review the approval asks for. Branch `feat/phase6-ui`, local only (W-08).

Supersedes, for the LLM provider, the open items LLM-1, LLM-2 and LLM-4 of `docs/architecture/LLM_PROVIDER_DESIGN.md`. The external database connector decisions (DS-1 to DS-8) are not affected and stay open.

## 1. Goals and non-goals

Goals: an ADMIN configures, tests, saves, activates, switches, replaces, disables and removes AI provider configurations in `Settings → AI Providers`; one provider is globally active; keys are encrypted at rest in the Host database; each answer names its real provider and model.

Non-goals: per-user keys; arbitrary base URLs; browser-to-provider calls; silent fallback; token streaming to the browser (section 7.4); external database connectors.

## 2. Provider registry

| Id | Label | Protocol | Credential check (no inference) | Inference | Key header |
|---|---|---|---|---|---|
| `xai` | xAI (Grok) | OpenAI-compatible Chat Completions, `https://api.x.ai/v1` | `GET /v1/models` | `POST /v1/chat/completions` | `Authorization: Bearer` |
| `anthropic` | Anthropic (Claude) | Messages API, `https://api.anthropic.com/v1` or a configured gateway origin (section 10), `anthropic-version: 2023-06-01` | `GET /v1/models` | `POST /v1/messages` (`tools[].input_schema`, `tool_use` / `tool_result` blocks) | `x-api-key`, or `Authorization: Bearer` for a gateway |
| `openai` | OpenAI | Chat Completions, `https://api.openai.com/v1` | `GET /v1/models` | `POST /v1/chat/completions` (`max_completion_tokens`) | `Authorization: Bearer` |
| `gemini` | Google Gemini | Gemini API `generateContent`, `https://generativelanguage.googleapis.com/v1beta` | `GET /v1beta/models` (keeps models whose `supportedGenerationMethods` include `generateContent`) | `POST /v1beta/models/{model}:generateContent` (`functionDeclarations`, `functionCall` / `functionResponse` parts) | `x-goog-api-key` |
| `groq` | Groq | OpenAI-compatible, `https://api.groq.com/openai/v1` | `GET /openai/v1/models` | `POST /openai/v1/chat/completions` | `Authorization: Bearer` |
| `local-rule` | Offline rule engine (not a language model) | none | none | in process | none |

Base URLs are constants in code. There is no user-entered URL. A new provider is added by writing an adapter class and one registry entry. The environment-only providers `openrouter` and `ollama` stay available through `LLM_PROVIDER` (existing behaviour) but are not offered in the admin screen.

Each adapter implements one interface:

```ts
interface ProviderAdapter {
  readonly id: ManagedProviderId;            // 'xai' | 'anthropic' | 'openai' | 'gemini' | 'groq' | 'local-rule'
  listModels(key, signal): Promise<ModelInfo[]>;                 // credential check, no inference
  testInference(key, model, signal): Promise<InferenceProbe>;    // one tiny prompt, explicit only
  createService(key, model, options): ILLMService;               // used by the orchestrator
}
```

`ILLMService.nextStep()` keeps returning `tool_calls` or `final`; each adapter converts its provider's wire format to and from that shape. The Host stays the only component that decides, validates (guard and RBAC) and executes MCP tools.

## 3. Contract changes

### 3.1 MCP contract 1.2.0 (approved)

| Change | Where | Compatibility |
|---|---|---|
| `meta.llmProvider` enum becomes `openai`, `groq`, `openrouter`, `ollama`, `gemini`, `xai`, `anthropic`, `local-rule` | `finalResponse.meta` and the `result` SSE frame | Additive; existing values kept |
| Optional `meta.modelId` (string, 1-200 characters, `^[\w.:/@+-]+$`) | same | Additive, optional |
| `version` 1.1.0 → 1.2.0 | header | Version bump per change-control rule 2 |
| Four tools: names, argument and result schemas, constants, error codes, resources | unchanged | Byte-identical sections (checked by a test) |

The Python server does not consume `finalResponse` (it is Host output); `contract:verify` and the Python tool models are unaffected. The SHA-256 pin in `server/tests/test_rest_contract.py` and the version assertion in `server/tests/test_domain_constants.py` are updated in the same commit.

### 3.2 REST contract 1.1.0

Existing fields:

| Field | Change |
|---|---|
| `$defs.LlmProvider` | Same enum as 3.1 |
| `CapabilitiesData.llmModel` | New, optional (string or null) |
| `system.status` `llm` | Unchanged shape (`provider`, `model`, `configured`); `provider` uses the new enum |

New ADMIN-only endpoints (rate-limit tier `admin`, bearer auth, strict schemas, `additionalProperties: false` everywhere):

| Method and path | Body | Response `data` | Notes |
|---|---|---|---|
| `GET /admin/ai-providers` | none | `{ storage, active, registry[], configs[] }` | `storage`: `ready` or `not_configured` (no master key). `active`: `{ provider, modelId, source: 'admin'\|'environment', configId, activatedAt }` |
| `POST /admin/ai-providers/test` | `{ provider, apiKey }` | `{ status, models[], checkedAt }` | Candidate check; nothing stored; model list only, no inference |
| `POST /admin/ai-providers/configs` | `{ provider, apiKey?, modelId }` | `ProviderConfigSummary` (201) | Runs the credential check first; refuses (422) when it fails; one configuration per provider (409) |
| `PATCH /admin/ai-providers/configs/:configId` | `{ modelId?, apiKey? }` | `ProviderConfigSummary` | Replace key or change model; re-validates; the active snapshot changes only on activation |
| `POST /admin/ai-providers/configs/:configId/models` | none | `{ status, models[], checkedAt }` | Refresh models with the stored key |
| `POST /admin/ai-providers/configs/:configId/inference-test` | `{ confirmUsage: true }` | `{ status, modelId, latencyMs, usage? , checkedAt }` | Explicit; may incur charges; one prompt, at most 16 output tokens |
| `POST /admin/ai-providers/configs/:configId/activate` | none | `GET` payload | Re-checks the credentials and model, then switches atomically; on failure the previous provider stays active (422) |
| `POST /admin/ai-providers/configs/:configId/disable` | none | `ProviderConfigSummary` | Refused (409 `PROVIDER_ACTIVE`) for the active configuration |
| `POST /admin/ai-providers/configs/:configId/enable` | none | `ProviderConfigSummary` | |
| `DELETE /admin/ai-providers/configs/:configId` | none | 204 | Refused for the active configuration; purges the ciphertext |

`ProviderConfigSummary`: `{ id, provider, label, modelId, keyConfigured, enabled, active, lastValidatedAt, lastValidationStatus, lastInferenceTestAt, lastInferenceStatus, createdAt, updatedAt }`. Never the key, a masked key, ciphertext, nonce, tag or key version.

`status` values (fixed): `ok`, `auth_failed`, `model_unavailable`, `rate_limited`, `timeout`, `unavailable`, `bad_response`, `error`.

New error codes: `PROVIDER_CHECK_FAILED` 422 (with `details.reason` = a status value), `PROVIDER_ACTIVE` 409, `PROVIDER_ALREADY_CONFIGURED` 409, `PROVIDER_STORAGE_UNAVAILABLE` 503. Existing: `RESOURCE_NOT_FOUND`, `FORBIDDEN_ROLE`, `SYNTACTIC_VALIDATION_FAILED`.

### 3.3 Decisions affected

| Decision | Change | Recorded in |
|---|---|---|
| D1 / D2 | Contract 1.2.0 approved and frozen on 2026-12-26 (provider enum, optional `modelId`); 1.1.0 history kept | `CONTRACT_DECISIONS.md` approval record |
| D9 | Host database gains `llm_provider_configs`, `llm_provider_state`, `admin_audit_events`; LLM provider keys are Host secrets, encrypted with a Host-only key. Rule 1 (no business-database credentials on the Host) is unchanged | `CONTRACT_DECISIONS.md` D9 |
| D10 | REST contract 1.1.0 | `CONTRACT_DECISIONS.md` D10, `docs/api/` |
| D3-D8 | None | |

## 4. Migration review (`20261227100000_p6_llm_provider_configs`)

Additive only: three new tables, no change to existing tables or data. Applied with `prisma migrate deploy` after a backup of `datamind_host`, then to `datamind_host_test`.

```sql
CREATE TABLE llm_provider_configs (
  id                     uuid PRIMARY KEY,
  provider               varchar(32)  NOT NULL UNIQUE
                         CHECK (provider IN ('xai','anthropic','openai','gemini','groq','local-rule')),
  model_id               varchar(200) NOT NULL,
  enabled                boolean      NOT NULL DEFAULT true,
  key_ciphertext         bytea,
  key_nonce              bytea,
  key_tag                bytea,
  key_version            varchar(32),
  last_validated_at      timestamptz(6),
  last_validation_status varchar(32),
  last_inference_test_at timestamptz(6),
  last_inference_status  varchar(32),
  created_by             uuid REFERENCES users(id) ON DELETE SET NULL,
  updated_by             uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at             timestamptz(6) NOT NULL DEFAULT now(),
  updated_at             timestamptz(6) NOT NULL,
  -- local-rule stores no key; every other provider stores all four parts.
  CONSTRAINT llm_key_parts CHECK (
    (provider = 'local-rule' AND key_ciphertext IS NULL AND key_nonce IS NULL AND key_tag IS NULL AND key_version IS NULL)
    OR (provider <> 'local-rule' AND key_ciphertext IS NOT NULL AND key_nonce IS NOT NULL AND key_tag IS NOT NULL
        AND key_version IS NOT NULL AND octet_length(key_nonce) = 12 AND octet_length(key_tag) = 16))
  -- The explicit IS NOT NULL on nonce and tag is required: octet_length(NULL) = 12 is NULL,
  -- and a CHECK that evaluates to NULL passes (found by the DB test, fixed before datamind_host was migrated).
);

-- Exactly one row: which configuration is active (NULL = the LLM_PROVIDER environment setting).
CREATE TABLE llm_provider_state (
  id               smallint PRIMARY KEY CHECK (id = 1),
  active_config_id uuid REFERENCES llm_provider_configs(id) ON DELETE RESTRICT,
  revision         integer NOT NULL DEFAULT 0,
  activated_by     uuid REFERENCES users(id) ON DELETE SET NULL,
  activated_at     timestamptz(6)
);
INSERT INTO llm_provider_state (id) VALUES (1);

CREATE TABLE admin_audit_events (
  id          uuid PRIMARY KEY,
  actor_id    uuid REFERENCES users(id) ON DELETE SET NULL,
  action      varchar(64) NOT NULL,   -- llm_provider.configured | key_replaced | model_changed | tested | inference_tested | activated | disabled | enabled | removed
  target_type varchar(32) NOT NULL,   -- llm_provider
  target_id   varchar(64),            -- configuration id
  provider    varchar(32),
  outcome     varchar(16) NOT NULL CHECK (outcome IN ('success','refused','failed')),
  code        varchar(64),            -- fixed status or error code only
  trace_id    varchar(64) NOT NULL,
  created_at  timestamptz(6) NOT NULL DEFAULT now()
);
CREATE INDEX admin_audit_events_created ON admin_audit_events (created_at DESC);
CREATE INDEX admin_audit_events_target ON admin_audit_events (target_type, target_id);
```

Review notes:

- No key material in clear: `key_ciphertext`, `key_nonce`, `key_tag`, `key_version` only. `ON DELETE RESTRICT` on the active configuration plus the API rule stop removal of the active provider.
- `admin_audit_events` holds ids, the action, the provider id, the outcome, a fixed code and the trace id. No request body, key, ciphertext, email or model output. It is generic so the user-administration events (P6-07, logs only today) can move to it later; that move is not part of this change.
- Rollback: drop the three tables (no other table references them). Data loss is limited to saved provider configurations and their audit rows.
- Privileges: the Host role already owns `datamind_host`; no new role.

## 5. Encryption

- AES-256-GCM (Node `crypto`), a random 12-byte nonce per encryption, a 16-byte tag, additional authenticated data `datamind-llm-key:v1|<configId>|<provider>`, so a ciphertext cannot be moved to another row or provider. A configuration with a gateway endpoint appends `|<baseUrl>|<authScheme>`, so a stored key cannot be redirected to another origin without re-entering it; rows without an endpoint keep the original AAD.
- Keys: `LLM_CREDENTIALS_KEYS` in the git-ignored `host/.env` (or a secret manager): comma-separated `<keyVersion>:<base64 of 32 random bytes>`, the first entry is current. It is distinct from every other secret (the env schema refuses equality with the JWT, internal-service and any datasource key) and never sent to Python.
- Rotation: add a new key in front, run `npm run llm:rekey` (re-encrypts every row with the current key in one transaction, preserving the configuration), then remove the old key. Rows encrypted with an unknown key version are reported, never deleted.
- No master key: the admin screen shows `storage: not_configured` and refuses to save keyed providers (503 `PROVIDER_STORAGE_UNAVAILABLE`); the environment provider keeps working.
- Plaintext keys exist only in the request handler, the adapter's request headers and the in-memory service instance. They are excluded by pino redaction (`*.apiKey`, `headers.authorization`, `headers.x-api-key`, `headers.x-goog-api-key`) and by `redactSecretsInText` on every upstream error.

## 6. Activation, snapshots and restart

- `ActiveLlmResolver` holds the active snapshot `{ provider, modelId, service, configId, revision, source }`. A run takes the snapshot when it starts and uses it to the end, so a switch never changes a running question.
- Activation: decrypt the stored key → `listModels` (credential check) → the selected model must be listed → in one transaction update `llm_provider_state` (`active_config_id`, `revision = revision + 1`) and write the audit row → build the new service → replace the in-memory snapshot. Any failure before the commit leaves the previous provider active and returns 422.
- Every new run reads `llm_provider_state.revision` (one primary-key read). If the revision differs from the snapshot, the resolver reloads the configuration, so other Host instances follow a switch on their next request.
- Start-up: the resolver loads the active configuration from the database. If none is active, the `LLM_PROVIDER` environment setting is used (today's behaviour). If the active configuration cannot be loaded (missing master key, unknown key version, decryption failure), questions fail with 503 `LLM_NOT_AVAILABLE` and the status shows the reason code. There is no silent switch to `local-rule`; an ADMIN can activate another configuration, including `local-rule`.

## 7. Behaviour details

### 7.1 Credential check versus inference test

Opening the screen calls only `GET /admin/ai-providers`, which reads the database and makes no provider call. The credential check calls the provider's model-list endpoint, which runs no inference. The inference test is a separate button with the text "Sends one short prompt to <provider>. Your provider may charge for it." and the body `{ "confirmUsage": true }`.

The inference test sends one tool definition (`datamind_probe`) with the prompt. Analytics answers always send tools, so a model that rejects tool calling (for example Groq `allam-2-7b`) fails the test with `model_unavailable` instead of passing and then failing every question.

### 7.2 Errors

| Upstream | Status value | HTTP to the admin | Answer error for users |
|---|---|---|---|
| 401, 403 | `auth_failed` | 422 `PROVIDER_CHECK_FAILED` | 502 `LLM_UPSTREAM_ERROR`, `details.reason = auth` |
| 404 or 400 naming the model; model not in the list | `model_unavailable` | 422 | 502, `details.reason = model` |
| 429 | `rate_limited` | 422 | 502, `details.reason = rate_limited` |
| timeout | `timeout` | 422 | 504 `LLM_UPSTREAM_TIMEOUT` |
| 5xx, network | `unavailable` | 422 | 502, `details.reason = unavailable` |
| malformed body | `bad_response` | 422 | 502, `details.reason = bad_response` |

Messages are fixed. Upstream text appears only in server logs, redacted and PII-masked.

### 7.3 Answer metadata

Every answer carries `meta.llmProvider` (the snapshot's provider) and `meta.modelId` (the model the provider reported, otherwise the configured one; `baseline-keyword-router-v1` for `local-rule`). The workspace shows "Answered by <label> · <model>", and for local-rule "Offline rule engine (not a language model)".

### 7.4 Streaming

The SSE stream carries progress, tool, result and error frames, as it does today. The adapters call providers without token streaming: figures must pass number verification before they are shown, and the SSE events of contract 1.2.0 are unchanged. Token streaming stays a separate decision (LLM-3).

### 7.5 Explicit offline retry

Not implemented in this change. It would need a request field in `analytics.query` (a contract decision). When a provider fails, the answer shows a sanitized error; nothing falls back.

## 8. Security summary

| Threat | Control |
|---|---|
| Key exposure in the browser | Password-type input, held in form state until the request completes, cleared after save, never in storage, URL or query cache; GET responses carry no key material |
| Key exposure on the server | AES-256-GCM at rest with a Host-only key; pino redaction; fixed error messages; audit rows without values; tests scan responses and logs for the test key |
| Unauthorised management | `requireRole('ADMIN')` on the routes and in the service; 403 for DATA_ANALYST and VIEWER |
| SSRF through provider URLs | Base URLs are constants, except the optional Anthropic gateway origin: ADMIN-only, exact host allowlist managed by the operator, DNS and peer address checks on every request, no redirects (section 10.1) |
| LLM reaching data or credentials | The LLM sees only tool descriptors, the masked question and masked tool results; tools run through the Host guard and RBAC; it never receives keys, database URLs or SQL |
| Mid-flight switch | Per-run snapshot |
| Lost configuration after key rotation | `llm:rekey`, unknown key versions reported, not deleted |

## 9. Test plan

Mocked fetch for every provider (no network): credential check success and failure for 401, 403, 404, 429, timeout, 5xx and malformed bodies; model list parsing and filtering; text answer; tool calls and continuation in each provider's format (OpenAI-style `tool_calls`, Anthropic `tool_use`/`tool_result`, Gemini `functionCall`/`functionResponse`); final synthesis through the orchestrator; key never in errors or logs. Encryption round trip, wrong AAD, wrong key, rotation with `llm:rekey`. Service and routes: ADMIN-only, non-admin 403, one configuration per provider, activation only after a passing check, the previous provider kept on failure, refusal to disable or remove the active configuration, atomic switch with concurrent runs (runs started before the switch report the old provider, runs after it the new one), restart with a persisted active configuration, `storage: not_configured`. DB tests on `datamind_host_test` for the migration and the repository. Client tests for the screen (states, no key shown, form cleared, inference disclosure, 403 for other roles). Contract tests: 1.2.0 export current, tool sections byte-identical, REST 1.1.0 examples validate.

Real provider calls happen only in a separate, explicitly authorised smoke test.

## 10. Anthropic-compatible gateways

An `anthropic` configuration may carry `endpoint: { baseUrl, authScheme }` (REST `ProviderEndpoint`). Other providers reject it with 422 `ENDPOINT_NOT_ALLOWED`.

- `baseUrl` is an `https` origin such as `https://api.fableaiapi.com`, at most 200 characters, with no path, query, fragment or credentials; a trailing slash is removed. Anything else is 422 `INVALID_BASE_URL`. The Host appends `/v1/models` and `/v1/messages`. A configured gateway is never replaced by `api.anthropic.com`.
- `authScheme` is `x-api-key` (Anthropic's header) or `bearer` (`Authorization: Bearer <key>`). `anthropic-version: 2023-06-01` is always sent.
- The model is chosen from the gateway's `GET /v1/models` list; ids are used exactly as listed.
- Changing or removing the endpoint requires the key again (`API_KEY_REQUIRED`), because the endpoint is part of the key's AAD.
- Storage: migration `20261229100000_llm_provider_endpoint` adds nullable `base_url` and `auth_scheme` columns with CHECK `llm_endpoint_parts` (both set or both null).

### 10.1 Outbound policy for gateways (SSRF)

The gateway origin is the only LLM URL an ADMIN chooses, so it gets the external-source egress rules (`server/app/datasources/egress.py`), stricter: an LLM gateway is always a public service, so there is no private-network allowlist and no loopback mode. Code: `host/src/infrastructure/llm/gatewayEgress.ts`; tests `host/tests/llm.gatewayEgress.test.ts`.

- Allowlist: exact host names. Built in: `api.anthropic.com`, `api.fableaiapi.com`. Others only through the operator setting `LLM_GATEWAY_ALLOWED_HOSTS` (comma-separated, at most 20, plain lower-case DNS names, validated at start-up). The admin screen cannot widen it; a host removed from it fails the next call of a stored configuration.
- URL: `https`, default port 443, a DNS host name (IP literals in any notation, single-label names and trailing dots are refused), no credentials, path, query or fragment in the base URL.
- Every request resolves the name again (no cache) and every returned address must be public unicast. Refused: loopback, RFC 1918, `100.64.0.0/10` (including `100.100.100.200`), `198.18.0.0/15`, link-local and cloud metadata (`169.254.0.0/16`, `fd00:ec2::254`), unspecified, multicast, broadcast, documentation and reserved ranges, IPv6 outside `2000::/3`, `2001::/23`, `2002::/16`; IPv4-mapped and NAT64 addresses are judged by their IPv4 address. One refused address refuses the request (a mixed DNS answer is treated as rebinding).
- The socket is opened to a checked address (pinned), TLS verifies the certificate for the host name (SNI), and the connected peer must equal the checked address before any byte, and so the key, is written.
- Redirects are never followed (any 3xx fails). One connection per request, 10 s connect timeout, 30 s idle timeout, the caller's deadline and abort, a response cap of 8 MB.
- A refusal is final (not retried) and reaches the admin as status `error` and users as `LLM_UPSTREAM_ERROR`; the reason code is logged, never the host name or an address.
- Constant provider URLs (api.anthropic.com without an endpoint, Groq, OpenAI, xAI, Gemini) keep the standard fetch.

## 11. Provider-side tool-argument validation

Groq validates the model's tool arguments itself and answers 400 `tool_use_failed` instead of returning the call (seen live with `openai/gpt-oss-120b` on `analyze_metric`: a metric outside the enum, `group_by` as a list). The Host guard never sees such a call, so the model could not correct it. The OpenAI-compatible adapter now asks once more within the same deadline, adding one fixed note (`TOOL_ARGUMENT_REPAIR_NOTE`); the provider's error text and the failed generation are never sent back. A second rejection fails the step. Tests: `host/tests/llm.toolArgumentRepair.test.ts`.

## 12. Live verification (2026-12-29, local)

| Run | Provider and model | Result |
|---|---|---|
| Model list | Groq `/models`; FableAI `/v1/models` (18 models, through the gateway policy) | ok |
| Inference test (one prompt with the probe tool) | Groq `openai/gpt-oss-120b`: 181 ms, 133 in / 16 out tokens; FableAI `claude-sonnet-5-5`: 1,264 ms, 376 in / 2 out | ok; Groq `allam-2-7b` fails with `model_unavailable` (no tool calling) |
| "Hi", "What can you do?" (no tool) | Groq; FableAI | answered, 0 tool calls |
| Churn-risk question (`get_customer_metrics`) | Groq (1.89 s); FableAI (4.07 s) | answered, figures verified |
| "Compare Starter and Enterprise customers" (multi-tool) | FableAI | answered in 7.78 s, 13 MCP tool calls |
| "Which high-risk customers are most likely to churn?" (`get_customer_metrics`, `predict_churn`) | FableAI | answered in 5.76 s |
| Same two multi-step questions | Groq | tools ran; the final step hit the account's 8,000 tokens-per-minute limit (429, shown as the rate-limit message); a three-step question needs about 13,000 tokens |
| Timeout (`LLM_TIMEOUT_MS=1000`) | FableAI | 504 `LLM_UPSTREAM_TIMEOUT` |
| Cancel during a run | FableAI | session `aborted`, `CLIENT_DISCONNECTED`, no tool call |
| Switch local-rule ↔ Groq ↔ FableAI | all | takes effect on the next question |
