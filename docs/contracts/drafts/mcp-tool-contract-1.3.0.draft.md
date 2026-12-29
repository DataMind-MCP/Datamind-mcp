# MCP contract 1.3.0 — review draft (not in force)

Status: Stage 0 review draft, 2026-12-27. Approved in direction by the Project Owner (EDS-2/DS-2, EDS-3, EDS-4, EDS-9, EDS-10, EDS-11). **The machine-readable delta is `mcp-tool-contract-1.3.0.delta.schema.json` (this folder); where this page and the JSON differ, the JSON wins.** The contract in force stays `docs/contracts/mcp-tool-contract.json` 1.2.0 (SHA-256 `bd5881b590aab2f1252e4e6c9f5ae84303e13e74a0ebcfaa1a381eb78e7f88d7`) until the approved contract commit of task P9-14: Host schemas first, `npm run contract:export`, fake server, Python models, `contract:verify`, pins updated in the same commit (change-control rule 2). Previous versions are archived in `docs/contracts/archive/` (1.1.0 `fc83ba8e…a9a0f`, 1.2.0 `bd5881b5…f88d7`).

## 1. Unchanged from 1.2.0

Transport; error codes `INVALID_TOOL_ARGUMENTS`, `FORBIDDEN_ROLE`, `UNKNOWN_TOOL`, `TOOL_FAILED`; constants and rules; the three resource URIs; the four tools `get_customer_metrics`, `search_activity_logs`, `predict_churn`, `retrieve_domain_context` (names, descriptions, argument and result schemas byte-identical: the implementation commit adds a test comparing them with the 1.2.0 freeze hash `4db3a4cc…b589a`); `finalResponse` and SSE frames except the optional `meta.dataSource`.

## 2. `dms` token claim (README §2)

| Field | Schema |
|---|---|
| `id` | UUID, lowercase (`^[0-9a-f]{8}-…-[0-9a-f]{12}$`) |
| `cv` | integer 1-2147483647 (connection version) |
| `mv` | integer 1-2147483647 (mapping version) |

Strict object; anything else is 401 before any MCP or internal handling. Optional; absent = internal stores. Set only by the Host, per HTTP request, after authorising the caller; never from tool arguments, request bodies, other headers or model output; never on connection-level requests; the shared MCP session carries no source. An unknown `(id, cv, mv)` on Python: internal API 503 `SOURCE_NOT_LOADED`, MCP `TOOL_FAILED` "The data source is not loaded"; the Host loads the source and retries once.

## 3. New tools (all roles; read-only; aggregates only)

### 3.1 `describe_data_source`

Description sent to the LLM: "Describe the data source of this conversation: DataMind's internal dataset or an external source, its as-of time, time zone and history boundaries, which analyses are available and which data is missing. Call it before answering questions about revenue, trends or segments, or when a question may not be supported. Takes no arguments; the Host fixes the source for the conversation."

Arguments: `{}` (strict). Result: `source` (`kind`, `label`, `as_of`, `as_of_policy` `dataset`/`request_time`/`mapped_field`, `time_zone`, `history` `{earliest, latest, max_range_days}`, `mapping_version`), `capabilities` (every Capability exactly once with `available` and `missing` concept fields), `concepts` (mapped, missing optional fields), `data_quality` (fixed codes with counts and shares). No source id, host or physical name.

### 3.2 `analyze_metric`

Description sent to the LLM: "Compute one aggregate metric over this conversation's data source, optionally grouped by period or by a customer attribute and limited to a date range inside the source's history. When the source cannot support the request the result has available=false, a reason and the missing data: say so instead of estimating. Never returns individual customer records."

Arguments (strict): `metric` (`customer_count`, `active_customers`, `churned_customers`, `revenue`, `transaction_count`, `transaction_amount`, `mrr`, `event_count`, `active_accounts`, `support_tickets`), optional `group_by` (`period`, `plan_tier`, `region`, `industry`, `status`, `event_type`), `period` (`day`, `week`, `month`, `quarter`; required with `group_by: period`, refused otherwise), `date_range` (`{start, end}` as in `get_customer_metrics`, at most 365 days), `filters` (the whitelisted customer filters), `limit` 1-50 (default 24). No field can carry a source, credential, URL, SQL or query (checked by the generator).

Result (strict): `metric`, `unit`, `currency`, `group_by`, `period`, `date_range` used, `available`, `unavailable_reason` (`capability_unavailable`, `unsupported_grouping`, `unsupported_filter`, `outside_history`), `missing`, `rows` `{key, value, count}` (≤ 50), `total`, `coverage` `{considered, excluded, reasons}`, `as_of`, `capability`. `available: false` forces `rows: []`, `total: null` and a reason; `available: true` forces a total, no reason and no missing fields.

Historical boundaries (EDS-3): a `date_range` outside `history` returns `available: false`, `outside_history`; nothing is estimated.

## 4. Answer provenance (EDS-4)

`finalResponse.meta` and the `result` SSE frame gain the optional strict `dataSource`: `kind`, `id` (`internal` or the source UUID), `label`, `mappingVersion` (null for internal), `asOf`. Internal implies `id: internal` and `mappingVersion: null`. Set by the Host from the run's source snapshot after the run; it is not part of any tool result, so the LLM never sees the source id. The UI labels external answers "External source: <label>".

## 5. RBAC and advertising

`allowedToolsFor`: ADMIN and DATA_ANALYST all six tools; VIEWER `get_customer_metrics`, `retrieve_domain_context`, `describe_data_source`, `analyze_metric`. For a request bound to an external source Python advertises `describe_data_source`, `analyze_metric`, `retrieve_domain_context` always, `get_customer_metrics` and `search_activity_logs` only for a Legacy_Profile mapping, `predict_churn` never. `contract:verify` gains checks for both tools (schemas, RBAC, the unavailable path) and for a malformed `dms` (401).
