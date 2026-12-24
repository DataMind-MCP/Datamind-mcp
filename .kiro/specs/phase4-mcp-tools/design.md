# Design Document: phase4-mcp-tools

## 1. Overview

### 1.1 Goals

- Expose three contract v1.1.0 tools (`get_customer_metrics`, `search_activity_logs`, `retrieve_domain_context`) and the three D4 resources from the Python FastMCP server, on the real development data.
- Keep one definition of every contract shape (strict Pydantic models). Arguments, results and the advertised input and output schemas all come from it.
- Return every refusal and failure as a contract error `{code, message}` with a safe message.
- Prove conformance with the Host's own verifier and one live Host question that uses two tools.

### 1.2 Scope

| In scope | Out of scope |
|---|---|
| P4-01 to P4-07, P4-09 | P4-08 completion (Blocked by P5-09, OD-3) |
| Python server: `app/models`, `app/tools`, `app/resources`, `app/domain_context`, `app/services` (composition), `app/mcp` (registration, errors, middleware), `app/main.py` (wiring) | `predict_churn` registration or any placeholder (D3) |
| Tests under `server/tests/` | Host code, Host configuration, Host tests |
| Minimal, approved changes to Phase 3 modules (section 13) | Business migrations, validator, roles, privileges, credentials |
| Seeding `datamind_host` through the Host's own seed for P4-09 (OD-5) | `/internal/v1/*` REST (P6-04), hosted LLM (P6-01), CI conformance (P6-02) |
| | FC-01 to FC-05, Phase 5, any GitHub operation |

### 1.3 Baseline (recorded 2026-12-24 on `feat/phase4-mcp-tools` at `577cc8d`)

| Item | Value |
|---|---|
| Branches | `feat/phase4-mcp-tools` created from `577cc8d`; `feat/phase3-data` `577cc8d`; `main` `1922ef6` |
| Quality_Gate | `black` exit 0 (122 files unchanged); `flake8` exit 0; `mypy` exit 0 (122 source files); `pytest` exit 0, `635 passed, 283 skipped` |
| `status.ps1 -Verify` | `verify: 31 passed, 0 failed` |
| Host_Fingerprint | `7b0bf736da78c24c3658cf864cc03e49707108a45111590bb65acaf248f91441`: 5 tables, 43 columns, 9 constraints, 20 indexes, 2 Prisma migrations; rows `_prisma_migrations` 2, every other table 0 |
| Contract | SHA-256 `df6b40b03e8e38a5a1219d6620bf8b7ea0c310bd96fc209a77935f6c1fe4fdf0`; `git diff --exit-code --quiet d981059 -- docs/contracts/mcp-tool-contract.json` exit 0 |
| Working tree | clean except the untracked readiness report, committed as `d4e621a` |

### 1.4 Dependency verification (OD-9, read-only, 2026-12-24)

| Package | Installed (pinned) | Newest found on PyPI | Advisories on the pinned version | Proposal |
|---|---|---|---|---|
| `fastmcp` | 4.2.7 (2026-12-04) | 4.2.11 (2026-12-22); 4.2.8 (2026-12-09), 4.2.9, 4.2.10 | none listed | No change |
| `mcp` | 2.3.0 (2026-10-02) | 2.4.1 (2026-12-23) | none listed | No change |
| `pydantic` | 2.14.4 | not reviewed (no Phase 4 need) | n/a | No change |
| `jsonschema` | 4.26.0, installed only as a dependency of `mcp` | n/a | n/a | See UI-4 |

The source was the PyPI JSON API (`/pypi/<name>/json` and `/pypi/<name>/<version>/json`), read through a script outside the repository. No dependency change is proposed. Newer `fastmcp` patch releases exist, but none fixes an advisory on 4.2.7, and 4.2.9 to 4.2.11 are younger than the 14-day policy.

Behaviour of the installed `fastmcp 4.2.7`, observed with two throw-away scripts in `%TEMP%` (in-memory client, not committed). The design depends on these facts:

| # | Observation | Consequence |
|---|---|---|
| F1 | With `strict_input_validation=True`, invalid arguments give `isError: true` with **plain Pydantic text that repeats the input value** (`input_value=500`), not JSON | A middleware must turn `fastmcp.exceptions.ValidationError` into `INVALID_TOOL_ARGUMENTS` with a safe message (section 8) |
| F2 | The `ValidationError` propagates through `Middleware.on_call_tool`'s `call_next`, and can be caught there (cause: `pydantic.ValidationError`) | Error shaping lives in the middleware |
| F3 | An exception raised inside a tool body is masked into `ToolError("Error calling tool '<name>'")` (plain text) **before** the middleware sees it. A `ToolError` whose message is the contract JSON passes through unchanged | Each tool catches its own errors and raises `tool_error(...)`. The middleware also normalises any non-JSON `ToolError` to `TOOL_FAILED` |
| F4 | Calling an unregistered tool raises `NotFoundError` through the middleware (plain text `Unknown tool: 'x'` without the middleware) | The middleware maps `NotFoundError` to `UNKNOWN_TOOL` |
| F5 | A parameter typed `X \| None = None` advertises `anyOf [X, null]` and **accepts an explicit `null`**. A parameter typed `X` with `Field(default=None)` advertises no `null` branch and refuses `null` | Optional arguments use the second form (requirement 2.3) |
| F6 | The top-level `inputSchema` carries `additionalProperties: false`, nested strict models too, and no `$defs` (schemas are dereferenced) | Matches the verifier's `compareInputSchema` |
| F7 | `outputSchema` generated from a strict model holds `additionalProperties: false` and `required` for every field without a default. Nullable fields become `anyOf [.., null]` | The output schema follows the model exactly; defaults decide `required` |
| F8 | `annotations={"readOnlyHint": True}` appears as `read_only_hint=True` on the wire | Every tool sets it |
| F9 | `resource(uri, mime_type=...)` is honoured in `resources/list` and in the read contents; an unknown URI gives a JSON-RPC error `Resource not found` | Resources register with their D4 MIME types |
| F10 | `Middleware.on_read_resource` and `on_list_resources` hooks exist and are called | Resource access control lives in the middleware (OD-8) |
| F11 | FastMCP's own warning for invalid arguments logs counts and error codes only, never input values (`_validation_error_summary`) | No input leaks through FastMCP logging |
| F12 | Camel-case attributes (`inputSchema`, `isError`, `structuredContent`, `mimeType`) are deprecated in the client types of this version | Tests use the snake-case names (requirement 16.3) |

### 1.5 Decision register

| Id | Decision | Where applied |
|---|---|---|
| D1 | v1.1.0 exactly; per-request identity; RBAC from the token role; masking in Python; `structuredContent`; `readOnlyHint`; `{code, message}` errors | Sections 3, 5, 8, 9 |
| D2 | Contract frozen; Project Owner approves changes | Section 14 |
| D3 | `predict_churn` ids only; not advertised until a model exists | Models only (3.4); not registered (5.4); `UNKNOWN_TOOL` (8.3) |
| D4 | Three resources; business rules through `retrieve_domain_context`; curated files; deterministic scoring; at most 5 matches | Sections 6, 7 |
| D5 | `user_id` is the business customer id; `sub` never filters data | 5.2 (Phase 3 Activity_Service) |
| D6 | Nine stored event types; newest first; UTC `Z`; full-match `event_counts`; full history up to the as-of when no range | 5.2 (Phase 3) |
| D7 | Derivations at the As_Of_Date; ordering; nullable averages; Rule_V1 source | 5.1 (Phase 3), 6.4, 7.2 |
| D8 | Churn label definition | 6.4 (content) |
| D9 | Runtime read-only logins only | 4.1 |
| D10 | Shared service layer, reused later by REST | 4.1 (Tool_Services wrap the same services) |
| OD-1 to OD-10 | Approved 2026-12-24 | Section 1.3, 6.4, 7, 9, 10, 12, 1.4 |

## 2. Architecture

### 2.1 Component diagram

```mermaid
flowchart TB
  Host["Node Host (StreamableHttpMcpClient)"] -->|"POST/GET/DELETE /mcp, Bearer token per request"| Guard
  subgraph Python["Python server (FastAPI + FastMCP)"]
    Guard["ServiceTokenGuard (P2-06, unchanged)"] --> FMCP["FastMCP server"]
    FMCP --> MW["ContractMiddleware: role gate + error shaping + resource access (P4-06)"]
    MW --> T1["tools/get_customer_metrics.py (P4-02)"]
    MW --> T2["tools/search_activity_logs.py (P4-03)"]
    MW --> T3["tools/retrieve_domain_context.py (P4-04)"]
    MW --> R["resources/catalog.py (P4-05)"]
    T1 & T2 & T3 & R --> M["models/contract.py (P4-01)"]
    T1 & T2 & T3 & R --> TS["services/runtime.py: ToolServices (async facade)"]
    TS --> CS["CustomerService (P3-09)"]
    TS --> AS["ActivityService (P3-10)"]
    TS --> DC["services/domain_context.py + domain_context/*.json (P4-04)"]
    TS --> RS["services/resources.py (P4-05)"]
    CS & AS & RS --> Repo["Metadata / Customer / Activity repositories (Phase 3)"]
    Repo --> Conn["DatabaseConnections (P3-08)"]
  end
  Conn -->|"datamind_analytics_ro (read-only)"| PG[("datamind_business")]
  Conn -->|"activity_reader"| MG[("datamind_activity")]
```

### 2.2 Sequence: one `tools/call`

```mermaid
sequenceDiagram
  participant H as Host
  participant G as ServiceTokenGuard
  participant F as FastMCP
  participant W as ContractMiddleware
  participant T as Tool
  participant S as ToolServices
  participant P as Phase 3 service
  H->>G: POST /mcp tools/call (Bearer token: sub, role)
  G->>G: verify token (401 on failure)
  G->>F: request + Identity in scope state
  F->>W: on_call_tool
  W->>W: contract tool? role allowed? (UNKNOWN_TOOL / FORBIDDEN_ROLE)
  W->>F: call_next
  F->>F: validate arguments against the tool signature (strict)
  alt invalid arguments
    F-->>W: fastmcp ValidationError
    W-->>H: isError {code: INVALID_TOOL_ARGUMENTS, message (no input values)}
  else valid
    F->>T: typed arguments (Contract_Models)
    T->>S: await get_customer_metrics(args)
    S->>P: run_blocking(service call, budget)
    P-->>S: DTO or ServiceError
    alt ServiceError / exception
      T-->>W: ToolError {code, message}
      W-->>H: isError {code, message}
    else success
      T-->>F: dict (model_dump json, exclude_unset)
      F-->>H: structuredContent + text, validated by the Host against outputSchema
    end
  end
```

### 2.3 Module tree (new or changed)

```text
server/app/
  models/
    __init__.py                 (docstring exists)
    contract.py                 NEW  P4-01  all argument and result models
  services/
    dto.py                      CHANGED P4-01  re-exports result models from app.models.contract (UI-3)
    runtime.py                  NEW  P4-02  ToolServices: composition + async bridge
    domain_context.py           NEW  P4-04  loader + deterministic matcher
    resources.py                NEW  P4-05  resource renderers (schema text, model status)
  domain_context/
    __init__.py                 (docstring exists)
    churn.json, metrics.json, schema.json, guardrails.json   NEW P4-04
  tools/
    __init__.py                 CHANGED  register_tools(server, services)
    get_customer_metrics.py     NEW  P4-02
    search_activity_logs.py     NEW  P4-03
    retrieve_domain_context.py  NEW  P4-04
  resources/
    __init__.py                 CHANGED  register_resources(server, services)
    catalog.py                  NEW  P4-05
  mcp/
    server.py                   CHANGED  build_mcp_server() unchanged; build_contract_server(services) added
    rbac_middleware.py          CHANGED  becomes ContractMiddleware (role gate kept, error shaping, resource access)
    errors.py                   CHANGED  ServiceError -> code mapping, validation message builder
    __init__.py                 CHANGED  stale docstring corrected
  security/
    rbac.py                     CHANGED  RESOURCE_ROLES and can_read_resource() added
  main.py                       CHANGED  builds ToolServices from connections; default server = build_contract_server
server/tests/                   NEW tests listed in section 11; test_mcp_transport.py assertions updated
```

Unchanged: `app/repositories/*` (except UI-1), `app/security/guard.py`, `service_token.py`, `redaction.py`, `app/api/health.py`, `scripts/*`, `migrations/*`.

### 2.4 Import rules (existing `tests/test_import_boundary.py`, unchanged)

| From | May import | Must not import |
|---|---|---|
| `app/tools`, `app/resources`, `app/mcp` | `app.services.*`, `app.models.*`, `app.security.*`, `app.mcp.*`, `app.domain.*`, `fastmcp`, `pydantic` | anything under `app.repositories` (rule 2) |
| `app/services` | the three query repositories, `app.repositories.connections`, `app.models`, `app.domain` | `scripts` |
| `app/main.py` | `app.repositories.connections`, `app.services.runtime`, `app.mcp.*` | the query repositories (rule 3) |
| `app/models` | `app.domain`, `pydantic` | `app.repositories`, `app.services` (keeps models leaf-level; added to the test, see 11.1) |

No `importlib.import_module` or `__import__` is used (rule 8). Domain-context files are read with `pathlib` from a fixed list (section 6.2).

## 3. Contract models (P4-01)

### 3.1 Location and single definition

`server/app/models/contract.py` holds every contract shape. `server/app/services/dto.py` keeps its public names (`CustomerDTO`, `SummaryDTO`, `DateRangeDTO`, `CustomerMetricsOutput`, `ActivityEventDTO`, `ActivityLogsOutput`) as re-exports of the matching classes in `app.models.contract`. The Phase 3 services and tests therefore keep their imports, and there is one definition (requirement 2.7, UI-3).

### 3.2 Conventions

- `STRICT = ConfigDict(extra="forbid", strict=True, frozen=True)` on every model, as today.
- Patterns, enums and bounds come from `app.domain.constants` (already compared with the contract by `tests/test_domain_constants.py`).
- **Optional argument property** (contract: not in `required`): typed `T` with `Field(default=None)`. FastMCP and Pydantic then advertise no `null` branch, and an explicit `null` is refused (F5). Absence is detected with `model_fields_set` or `is None` after validation. `mypy` accepts the `None` default through a typed helper (`Optional[T]` behind `Annotated` with `json_schema_extra` removing `null`) if the plain form needs an ignore. The chosen form is fixed in P4-01 and must pass `mypy` without `type: ignore` (requirement 11.7).
- **Required nullable result property** (`date_range`, `avg_monthly_spend`, `avg_usage_score`, domain `topic`): `T | None` with **no default**, so it stays in `required` and is always set.
- **Optional result property** (keys of `filters`, `metadata` of an event, the bounds of an echoed `date_range` if UI-1 allows half-open ranges): typed `T` with a default and left unset when absent.
- **Serialisation:** tools return `model.model_dump(mode="json", exclude_unset=True)`. Required fields have no default and are therefore always set. Optional fields are emitted only when set. No global `exclude_none` (it would drop required `null` values).
- **Semantic validators** (`model_validator(mode="after")`): `date_range` (start ≤ end, at most `MAX_DATE_RANGE_DAYS`, only when both bounds are present), `timestamp_range` (start ≤ end after UTC normalisation, only when both are present). Messages name the field and rule only.

### 3.3 Classes

| Contract schema | Argument model | Result model |
|---|---|---|
| `get_customer_metrics` | `GetCustomerMetricsArgs` (`filter_params: CustomerFilters`, `date_range: DateRangeArg`, `limit: int 1..50`) | `CustomerMetricsOutput` (`filters: CustomerFilters`, `date_range: DateRangeOut \| None`, `limit`, `summary: SummaryDTO`, `customers: list[CustomerDTO] ≤ 50`) |
| `search_activity_logs` | `SearchActivityLogsArgs` (`user_id`, `event_types: list[EventType] 1..9`, `timestamp_range: TimestampRangeArg`, `limit 1..50`) | `ActivityLogsOutput` (`user_id`, `returned 0..50`, `event_counts: dict[EventType, int ≥ 0]`, `events ≤ 50` of `ActivityEventDTO`) |
| `predict_churn` | `PredictChurnArgs` (`customer_ids: list[EntityId] 1..50`) | `PredictChurnOutput` (`model_version 1..64`, `predictions ≤ 50`, `not_found ≤ 50`). **Not registered** |
| `retrieve_domain_context` | `RetrieveDomainContextArgs` (`query 1..500`, `topic: DomainTopic`) | `DomainContextOutput` (`query ≤ 500`, `topic: DomainTopic \| None`, `matches ≤ 5` of `DomainMatch {id, topic, title 1..200, content 1..2000}`) |

Changes to the Phase 3 result classes, kept to what the contract requires:

- `CustomerMetricsOutput.filters` changes from `dict[str, str]` to `CustomerFilters` (five optional enum keys, `extra="forbid"`), the contract's result shape. The Customer_Service builds it from the parsed filters.
- `ActivityEventDTO.metadata` stays required in the model, because the service always sets it. The contract allows it to be absent, so always emitting it is valid.
- `DateRangeDTO` changes only if UI-1 is decided for half-open ranges.

### 3.4 Tool function signatures

FastMCP builds the input schema from the function parameters. Each tool function therefore declares the top-level contract properties as parameters typed with the nested models above, and the argument model doubles as the documented aggregate for tests:

```python
async def get_customer_metrics(
    filter_params: CustomerFilters = Field(default=None, description=...),
    date_range: DateRangeArg = Field(default=None, description=...),
    limit: Limit = Field(default=None, description="Customers returned, 1-50 (default 20)"),
) -> dict[str, object]: ...
```

The descriptions are the contract's `description` texts. `output_schema` is passed explicitly at registration as `CustomerMetricsOutput.model_json_schema(mode="serialization")`, dereferenced, because the function returns a plain `dict` (section 10).

## 4. Tool_Services and wiring

### 4.1 `app/services/runtime.py`

```python
@dataclass(frozen=True)
class ToolServices:
    customers: CustomerService
    activity: ActivityService
    domain_context: DomainContextIndex
    resources: ResourceRenderer
    budget_s: float

    async def get_customer_metrics(self, args: GetCustomerMetricsArgs) -> CustomerMetricsOutput: ...
    async def search_activity_logs(self, args: SearchActivityLogsArgs) -> ActivityLogsOutput: ...
    def retrieve_domain_context(self, args: RetrieveDomainContextArgs) -> DomainContextOutput: ...  # pure, no I/O
    async def read_postgres_schema(self) -> str: ...
    def read_mongo_schema(self) -> str: ...  # static text, no I/O
    def read_model_metadata(self) -> str: ...  # '{"status":"not_trained"}'

def build_tool_services(connections: DatabaseConnections, settings: Settings) -> ToolServices: ...
```

- `build_tool_services` creates `MetadataRepository(connections)`, `CustomerRepository(connections)`, `ActivityRepository(connections, query_timeout_ms=settings.db_query_timeout_ms)`, `CustomerService(metadata, customers)` (`active_model_version=None` in Phase 4), `ActivityService(metadata, activity)`, the domain-context index (section 6) and the resource renderer (section 7).
- Async methods call `run_blocking(lambda: service.call(...), self.budget_s)` from `app.repositories.connections`. On `TimeoutError` they raise `ServiceError("timeout")`.
- **Budget:** `budget_s = (max(db_pool_timeout_ms, db_connect_timeout_ms, mongodb_server_selection_timeout_ms) + 3 × db_query_timeout_ms) / 1000 + 1`. With the defaults this is 21 s. The factor 3 covers the customer call's metadata, page and summary statements. The worker thread is bounded by the driver timeouts after the caller gives up (as in P3-08). The Host's own `MCP_TIMEOUT_MS` (default 5 s) usually ends a call first. The measured latency is recorded at Checkpoint B.
- `ToolServices` holds no request state, no identity and no token. RBAC stays in the middleware.

### 4.2 `create_app` and the server builders

- `build_mcp_server()` stays as it is (middleware, masking, strict validation, no tools). Phase 2 tests use it to register contract-named test tools.
- `build_contract_server(services: ToolServices) -> FastMCP` calls `build_mcp_server()`, then `register_tools(server, services)` and `register_resources(server, services)`.
- `create_app(settings=None, mcp_server=None)` creates `DatabaseConnections(settings)` first, then `services = build_tool_services(connections, settings)`, then `mcp_server = mcp_server or build_contract_server(services)`. The lifespan is unchanged: `connections.open()` once, the MCP lifespan inside it, then `connections.close()`.
- `application.state.tool_services = services` is added for tests and later REST reuse (D10).

## 5. Tools

### 5.1 `get_customer_metrics` (P4-02)

| Item | Value |
|---|---|
| Description | the contract text, verbatim |
| Annotations | `readOnlyHint: true` |
| Arguments → service | `filter_params` → a `dict` of the set keys; `date_range` → `{"start","end"}` (subject to UI-1); `limit` → `int` or `None` (the service applies 20) |
| Result | `CustomerMetricsResult.output` dumped with `exclude_unset=True`; `churn_risk_sources` is dropped (FC-01) |
| Roles | ADMIN, DATA_ANALYST, VIEWER |
| Errors | `ServiceError` mapped per section 8.2 |

### 5.2 `search_activity_logs` (P4-03)

| Item | Value |
|---|---|
| Arguments → service | `user_id`, `event_types` (list), `timestamp_range` (dict of the set bounds; `{}` per UI-2), `limit` |
| Result | `ActivityLogsOutput` dumped with `exclude_unset=True` |
| Roles | ADMIN, DATA_ANALYST (VIEWER refused by the middleware before the call) |
| Data filter | `user_id` only; `Identity.sub` is never passed (D5) |

### 5.3 `retrieve_domain_context` (P4-04)

| Item | Value |
|---|---|
| Arguments | `query` (1 to 500), `topic` (optional enum) |
| Result | `DomainContextOutput(query=query, topic=topic or None, matches=[...])` |
| Roles | ADMIN, DATA_ANALYST, VIEWER |
| I/O | none at call time (index built at start-up) |

### 5.4 `predict_churn`

Not registered, not advertised and no placeholder (D3, OD-3). `PredictChurnArgs` and `PredictChurnOutput` exist in `app.models.contract` for P5-09. A test asserts that `predict_churn` is absent from `tools/list`.

## 6. Domain context (P4-04, OD-4)

### 6.1 File format

One JSON file per topic in `server/app/domain_context/` (`churn.json`, `metrics.json`, `schema.json`, `guardrails.json`), UTF-8, validated at start-up by a strict model:

```json
{
  "version": "1.0.0",
  "topic": "churn",
  "entries": [
    {
      "id": "CTX-CHURN-01",
      "title": "Churn risk today: Rule_V1 operational business rule",
      "content": "...",
      "keywords": ["churn", "risk", "rule", "high", "medium", "low", "threshold"],
      "source": "docs/data/data-dictionary.md 11.2; CONTRACT_DECISIONS.md D7 9.3"
    }
  ]
}
```

`source` and `keywords` never appear in the tool output. `version` changes whenever content changes.

### 6.2 Loader

`DomainContextIndex.load()` reads exactly the four file names in a constant tuple, using `Path(__file__)` of the `app.domain_context` package. It validates each file (topic equals the file name; ids match `^CTX-(CHURN|SCHEMA|METRICS|GUARDRAILS)-[0-9]{2}$`, are unique, and carry the file's topic; title and content lengths within the contract limits) and builds an in-memory token index. A failure raises `ConfigurationError` naming the file and field, without content (requirement 6.9). No path ever comes from caller input.

### 6.3 Matching (deterministic)

1. Normalise with NFKC, then `casefold`. Tokens are `re.findall(r"[a-z0-9]+")` with length ≥ 2, minus a fixed stop-word tuple.
2. For each entry (filtered by `topic` when given), the score is `3 × |Q ∩ keywords| + 2 × |Q ∩ title tokens| + 1 × |Q ∩ content tokens|` over distinct tokens.
3. Drop score 0. Sort by `(-score, id)`. Take the first `MAX_DOMAIN_MATCHES` (5).
4. Matches carry `id`, `topic`, `title` and `content` only.

The same input always gives the same output. A unit test proves this over seeded random queries (`tests/prop.py`).

### 6.4 Content outline (sources only from approved documents)

| Topic | Entries (planned) | Source |
|---|---|---|
| `churn` | CTX-CHURN-01: Rule_V1 thresholds exactly as in data dictionary 11.2, labelled "operational business rule (`rule-v1`), not a trained ML prediction". CTX-CHURN-02: no trained churn model is available in this version, and `churn_risk` comes from Rule_V1 (UI-5). CTX-CHURN-03: churn label definition (T = as-of − 90 days, 90-day horizon, eligibility). CTX-CHURN-04: meaning of `not_found` (unknown id, or already churned at the as-of date). No probability, model band, model threshold or metric | data dictionary 11.2; D3; D7 9.3; D8; dataset.md section 7 |
| `metrics` | `monthly_spend`, `usage_score` (formula), `tenure_months`, `last_login_days`, `support_tickets_90d`; statuses `active`, `at_risk`, `churned`; derived "inactive"; the summary covers every match before `limit` | data dictionary sections 7 to 11; D7 |
| `schema` | Plain-language customer fields; activity event fields; nine event types; `user_id` equals the business customer id (D5); timestamps UTC | data dictionary; D5; D6 |
| `guardrails` | Read-only access; at most 50 rows and 50 ids; 365-day date window; whitelisted filter values; masked email and shortened contact name; no SQL or operators accepted | Contract rules; D1; D4 |

The content is written in plain English, at most 2,000 characters per entry, with no personal data and no internal role name.

## 7. Resources (P4-05, OD-4, OD-8)

### 7.1 Registration

| URI | Name | MIME | Renderer |
|---|---|---|---|
| `datamind://schema/postgresql` | `postgresql-schema` | `text/markdown` | `ToolServices.read_postgres_schema()` (async; reads `dataset_metadata` through the Metadata_Repository) |
| `datamind://schema/mongodb` | `mongodb-schema` | `text/markdown` | `ToolServices.read_mongo_schema()` (static) |
| `datamind://models/churn/metadata` | `churn-model-metadata` | `application/json` | `ToolServices.read_model_metadata()` returns exactly `{"status":"not_trained"}` |

### 7.2 PostgreSQL schema text

The text is built from a constant table in `app/services/resources.py`: contract field, source column, rule. It is copied from data dictionary 9.1 (D7). Live values are added from `dataset_metadata`: `as_of_date`, `dataset_version` and `customer_count`. The text includes the allowed filter values from `CUSTOMER_FILTER_VALUES`, the derived fields, the ordering rule and the line "Active `churn_risk` source: `rule` (Rule_V1). No trained model is active." It contains no role name, credential, host, port or row.

### 7.3 MongoDB schema text

The text is built from `app.domain.constants` (`EVENT_TYPES`, `BILLING_ACTIONS`, `CHANNELS`, `PRIORITIES`, metadata limits) and the D6 table: exposed fields `user_id`, `event_type`, `timestamp`, `metadata`; the metadata keys per event type; timestamps stored and returned as UTC with `Z`; newest first; `event_counts` over the full match; `user_id` equals `customers.id`. There is no collection or user name beyond `activity_events`.

### 7.4 Drift tests

- Every column named in 7.2 must appear in `server/migrations/postgresql/0001_business_schema.sql` (parsed as text).
- Every event type and metadata key named in 7.3 must appear in `server/migrations/mongodb/activity_events.validator.json`.

### 7.5 Access and errors

- `ContractMiddleware.on_read_resource` and `on_list_resources` require `current_identity()`. A missing identity raises `UNAUTHORIZED` (the guard normally stops it first). A role must be in `RESOURCE_ROLES = ROLES` (all three, OD-8). Unknown roles cannot occur after token verification (`bad_claims`), and the check is defence in depth.
- A refusal is a protocol error with the fixed message `Forbidden` or `Unauthorized`, with no content.
- If `dataset_metadata` cannot be read, the read fails with the fixed message `Resource unavailable` (requirement 7.7). Nothing partial is returned.

## 8. Error handling (P4-06)

### 8.1 Layers

1. **Service_Token_Guard** (unchanged): HTTP 401 JSON before MCP.
2. **ContractMiddleware.on_call_tool** (the Phase 2 role gate extended):
   - name not in `CONTRACT_TOOLS` → `UNKNOWN_TOOL` (unchanged).
   - role not allowed → `FORBIDDEN_ROLE` (unchanged).
   - `call_next(context)`:
     - `fastmcp.exceptions.ValidationError` → `INVALID_TOOL_ARGUMENTS` with a safe message (8.4).
     - `fastmcp.exceptions.NotFoundError` → `UNKNOWN_TOOL` "Tool '<name>' is not available" (covers `predict_churn` for ADMIN and DATA_ANALYST, F4).
     - `ToolError` whose text is a valid contract-error JSON → re-raised unchanged.
     - any other `ToolError` (FastMCP masking, F3) → `TOOL_FAILED` "The tool failed".
     - any other exception → `TOOL_FAILED`, logged with its type only.
3. **Tool body:** `try` around the service call. `ServiceError` → mapped per 8.2. Any other `Exception` → `TOOL_FAILED`. It raises `tool_error(code, message)`.

### 8.2 `ServiceError` mapping (`app/mcp/errors.py`)

| Category | Code | Message (fixed) |
|---|---|---|
| `validation` | `INVALID_TOOL_ARGUMENTS` | `Invalid value for '<field>'` (field name only) |
| `no_dataset` | `TOOL_FAILED` | `No dataset is loaded` |
| `not_configured` | `TOOL_FAILED` | `Data store is not configured` |
| `timeout` | `TOOL_FAILED` | `The data store did not answer in time` |
| `unavailable` | `TOOL_FAILED` | `The data store is unavailable` |
| `database_error` | `TOOL_FAILED` | `The data store returned an error` |
| `internal` | `TOOL_FAILED` | `The tool failed` |

No new error code is introduced. The codes are those of the contract README and the existing `ErrorCode` literal.

### 8.3 Unknown and unregistered tools

| Call | Role | Result |
|---|---|---|
| non-contract name (`debug_backdoor`, `no_such_tool`) | any | `UNKNOWN_TOOL` (Phase 2 test unchanged) |
| `predict_churn` | ADMIN, DATA_ANALYST | `UNKNOWN_TOOL` (not registered, D3) |
| `predict_churn` | VIEWER | `FORBIDDEN_ROLE` (the role gate runs first) |
| `search_activity_logs` | VIEWER | `FORBIDDEN_ROLE` |

### 8.4 Safe validation messages

The message is built from `pydantic.ValidationError.errors(include_input=False, include_url=False, include_context=False)`:

- Each error becomes `<path>: <msg>`, and the errors are joined with `; `.
- The whole message is capped at 300 characters.
- A path segment is kept only if it matches `^[A-Za-z0-9_.-]{1,64}$`, otherwise it becomes `<field>`.
- The message never contains `input_value`. Pydantic `msg` texts describe the rule (allowed values, bounds, pattern) and not the input.

### 8.5 Logging

Each failure produces one `WARNING` (refusal) or `ERROR` (failure) record with the tool, code, category or exception type, role and correlation id (`X-Correlation-ID`, the guard's 128-character printable rule). It never includes the arguments, results, token, SQL or URLs. The existing `RedactingFilter` stays installed.

## 9. Access control (D1, OD-8)

| Role | `get_customer_metrics` | `search_activity_logs` | `retrieve_domain_context` | `predict_churn` | 3 resources |
|---|---|---|---|---|---|
| ADMIN | allow | allow | allow | `UNKNOWN_TOOL` (unregistered) | allow |
| DATA_ANALYST | allow | allow | allow | `UNKNOWN_TOOL` | allow |
| VIEWER | allow | `FORBIDDEN_ROLE` | allow | `FORBIDDEN_ROLE` | allow |
| no valid token | 401 | 401 | 401 | 401 | 401 |

`TOOL_PERMISSIONS` in `app/security/rbac.py` is unchanged and still mirrors `host/src/domain/policies/rbac.policy.ts`. `RESOURCE_ROLES` and `can_read_resource(role)` are added. `tools/list` is not role-filtered on the server (the Host filters), and advertises exactly the three Registered_Tools.

## 10. Advertised schemas and Host compatibility (OD-7)

- **Input schema:** generated by FastMCP from the tool signature (F5, F6). A unit test compares it recursively with `tools.<name>.arguments` of the contract JSON: property names, `required`, `additionalProperties: false`, `enum`, `pattern`, numeric and length bounds and `minItems`/`maxItems`. `description` and `default` are allowed extras. The contract's `format: "date"` is not required (the verifier does not compare it). If FastMCP emits `format` from a Pydantic `date` type, the models use `str` with the contract pattern instead.
- **Output schema:** `<ResultModel>.model_json_schema(mode="serialization")`, dereferenced (no `$defs`/`$ref`), passed as `output_schema=` at registration. A unit test checks every result produced in the tests against both this schema and the contract result schema (validator choice: UI-4).
- **Host compatibility (requirement 10.3):** at Checkpoint C, a throw-away ES module in `%TEMP%` imports the Host's installed SDK by absolute path (`host/node_modules/@modelcontextprotocol/sdk`), connects to the running server with a valid service token (secret read from `host/.env` inside the script and never printed), and calls each Registered_Tool through `Client.callTool`. That call validates `structuredContent` against the advertised `outputSchema`. The verifier's `host_client` check (`StreamableHttpMcpClient`) is recorded as well. If any schema is refused, work stops and the keyword and tool are reported (requirement 10.4). Nothing is added to the repository.

## 11. Testing strategy (P4-07)

### 11.1 Unit tests (no database)

| File | Covers |
|---|---|
| `test_contract_models.py` | Every model vs the contract JSON at every level; valid and invalid samples; `null` refused for optional arguments; semantic validators; `predict_churn` models exist; no forbidden field names |
| `test_contract_dto_keys.py` (existing) | Unchanged, must keep passing through the re-exports |
| `test_tool_schemas.py` | The advertised `inputSchema` and `outputSchema` of the built contract server vs the contract; `readOnlyHint`; exactly three tools; `predict_churn` absent |
| `test_mcp_errors.py` | `ServiceError` mapping table; safe validation messages (marker inputs never echoed); path sanitising; non-JSON `ToolError` normalisation |
| `test_domain_context.py` | File validation (ids, topics, lengths, uniqueness); loader refuses a broken file without content; matcher determinism (seeded property test); topic filter; at most 5; score 0 excluded; Rule_V1 text equals data dictionary 11.2; no forbidden words such as "probability" or "model threshold" in `churn` |
| `test_resources_render.py` | Markdown content; `not_trained` JSON exact; drift tests of 7.4; no role names or credentials |
| `test_tool_services.py` | Composition; the async bridge with a slow fake gives `ServiceError("timeout")`; budget formula |
| `test_import_boundary.py` (existing) | Unchanged rules; a rule for `app/models` is added only if the Project Owner agrees (it adds a check, it does not relax one) |

### 11.2 Live MCP tests (uvicorn, fake ToolServices, no database)

These use `create_app(settings, mcp_server=build_contract_server(fake_services))` with the Phase 2 helpers (`tests/tokens.py`, `tests/live_server.py`). They cover:

- `tools/list` (exact names and annotations) and `resources/list` (exact URIs and MIME types).
- A valid call per tool.
- The role matrix of section 9 (3 roles × 4 tools, 3 roles × 3 resources).
- Every row of 8.2 via fakes raising each category.
- Invalid arguments (`limit: 500`, `where`, explicit `null`, `status: "deleted"`, 366-day range, end before start, `query: ""`, `topic: "secrets"`, `user_id` with `/`).
- Shared-session identity across roles.
- The error-text marker checks.

### 11.3 Development smoke (opt-in, `DATAMIND_DEV_SMOKE=1`)

`tests/test_dev_smoke.py` gains MCP-level checks against the real development stores through the real `create_app`: each Registered_Tool and each resource over `/mcp`, with the default and filtered calls, an unknown customer, and the as-of date in the PostgreSQL resource equal to `2026-12-23`. It uses read-only logins only.

### 11.4 Existing suites

- The full Quality_Gate.
- The destructive integration suite on the Test_Targets (variables loaded through the existing helper), which must still report 279 passed.
- The Phase 2 transport and auth tests, with the empty-list assertions of `test_mcp_transport.py` replaced per requirement 11.6.

### 11.5 Host-side checks (no Host change)

- Checkpoint B and C: `contract:verify` (section 12 of the tasks).
- Checkpoint C: SDK output-schema check (section 10).
- P4-09: live run (section 12).

## 12. P4-09 live run design (OD-5, OD-6)

### 12.1 Pre-inspection (read-only)

- `host/prisma/seed.ts` was inspected on 2026-12-24. It creates `admin@datamind.com` (ADMIN), `analyst@datamind.com` (DATA_ANALYST) and `viewer@datamind.com` (VIEWER) only when absent. It never updates an existing account. It reads `SEED_*_PASSWORD` (at least 12 characters). **Without them it prints a generated password to stdout**, which is not allowed here.
- `prisma db seed` runs only `tsx prisma/seed.ts` (`prisma.config.ts`). It runs no migration.
- Record the Host_Fingerprint, the row counts and `npx prisma migrate status` (read-only) before any write.

### 12.2 Seed safeguards

- A small script (outside the repository) generates three random passwords of 24 or more characters into a new file `E:\MCP-FYP\.devtools\secrets\host-seed.env`. The file has a current-user-only ACL (`icacls /inheritance:r /grant:r <user>:F`, as `write-env` does) and is never printed. It is outside the repository, so it cannot be committed. **[Open: UI-6]** for the location.
- The seed runs with those variables in its process environment only. Output is redirected to a file, scanned for the generated values, and then shown.
- Forbidden commands: `prisma migrate dev`, `migrate reset`, `db push`, `db execute`, and any `DELETE`, `TRUNCATE`, `UPDATE` or `DROP` on the Host_Database.

### 12.3 Run

1. Start Python (`server`, `main.py`) and the Host (its normal start command, with `host/.env` unchanged) as background processes.
2. `GET /health/ready` on both servers.
3. Log in as the analyst. The password comes from the secrets file into a script variable and is never echoed.
4. `POST /analytics/query` with a question that the `local-rule` router sends to `get_customer_metrics` and then `search_activity_logs` (for example "Show at-risk retail customers and the recent activity of the first one"). The exact wording is confirmed in a first try. If routing differs, only the wording changes; no code changes.
5. Record `meta.demoFallbackMode`, `meta.llmProvider` and the trace tools and statuses.
6. Optional negative check: the same question as VIEWER shows the activity tool `denied` by the Host.

### 12.4 After

- Read-only SQL as the Host's login for counts by table, the run's `query_sessions` status, and `mcp_tool_audit_logs` tool names and statuses for the run's trace id.
- Compare the structure part of the fingerprint (tables, columns, constraints, indexes, migrations) with the Baseline, and record the row deltas.
- Run `check_consistency --profile dev` and `status.ps1 -Verify`.

## 13. Unresolved issues (for the Project Owner)

| Id | Issue | Evidence | Proposal |
|---|---|---|---|
| UI-1 | **Half-open or empty `date_range` is valid under the contract and refused by Phase 3.** The contract and the Host zod schema make `start` and `end` each optional (`analytics.schemas.ts` `dateRangeSchema`: both `.optional()`; the 365-day rule applies only when both exist). `CustomerRepository.validate_date_range` requires exactly `{"start","end"}` (`server/app/repositories/customers.py` line 131; Phase 3 requirement 14.8). No document defines a half-open signup window | Contract JSON lines 156-177; Host schema lines 98-111 | Accept the contract shape. `start` only means `signup_date >= start`, `end` only means `signup_date <= end`, and `{}` means no date filter. The 365-day cap applies when both bounds are present (the Host's rule). Echo exactly the given bounds (`{}` for an empty object, `null` when absent). This changes `validate_date_range`, its SQL condition and `DateRangeDTO` (bounds optional), with new tests. Alternative: refuse half-open ranges with `INVALID_TOOL_ARGUMENTS`, which refuses contract-valid input and needs your explicit acceptance |
| UI-2 | `timestamp_range: {}` (valid under the contract) is not defined. The Activity_Repository may treat it as "range given", which drops the D6 as-of cap | `activity.py` lines 116-156 (`has_range`) | Treat `{}` exactly like an absent range (full history up to the as-of). Confirm the current behaviour with a test first; change the repository only if it differs |
| UI-3 | One definition of result models means moving the Phase 3 result DTOs into `app/models/contract.py`, with `app/services/dto.py` re-exporting them, and typing `filters` as the contract's object | Requirement 2.7; OD-7 | Approve the move (no behaviour change; existing tests keep their imports) |
| UI-4 | Validating results against JSON schemas in tests needs a JSON Schema validator. `jsonschema` 4.26.0 is installed only as a dependency of `mcp` | `pip show jsonschema`: required by `mcp` | Either declare `jsonschema==4.26.0` in `requirements-dev.txt` (a dependency change needing approval) or write a small validator limited to the keywords the contract uses (no dependency, more test code). Recommendation: declare it |
| UI-5 | The `churn` topic would state "no trained churn model is available in this version". That is true now and changes in Phase 5 | OD-4 | Approve the wording. Phase 5 updates the file and its `version` |
| UI-6 | The seed secrets file location `E:\MCP-FYP\.devtools\secrets\host-seed.env` is a new file | OD-5 | Approve, or name another location |
| UI-7 | Response for `predict_churn` called directly: `UNKNOWN_TOOL` for ADMIN and DATA_ANALYST, `FORBIDDEN_ROLE` for VIEWER (8.3). No document defines it | Phase 2 middleware order | Approve |
| UI-8 | Existing Phase 2 assertions of empty tool and resource lists (`tests/test_mcp_transport.py` lines 107 and 114) must change | Requirement 11.6 | Approve the update |
| UI-9 | Python 3.11 is still not verified locally. CI runs 3.11 only after Phase 6 | Risk register | No change (installing 3.11 needs separate approval) |
| UI-10 | Stale texts outside scope: `host/.env.example` lines 74-75 (Host file, no Host change allowed) | Readiness report 6.3 | Leave unchanged; record only |

## 14. Compliance check against the frozen contract and D1 to D10

| Rule | Design element | Result |
|---|---|---|
| Contract JSON byte-identical | No task edits it; checksum checked at every checkpoint | Preserved |
| Four tools, exact names and schemas (D1) | Three registered with contract schemas; `predict_churn` models only (D3) | Preserved; P4-08 Blocked (OD-3) |
| Strict objects, unknown keys refused | `extra="forbid"`, `additionalProperties: false`, strict validation | Preserved |
| `date_range` and `timestamp_range` rules | Model validators plus repository checks | Preserved; half-open ranges per UI-1 |
| `returned == len(events)`, full-match `event_counts` | Phase 3 Activity_Service unchanged | Preserved |
| Masked email before leaving Python | Phase 3 Customer_Service unchanged; contract pattern in the model | Preserved |
| `structuredContent`, `readOnlyHint`, `outputSchema` recommended | Sections 5, 10 | Preserved |
| Errors `{code, message}` with the four codes, no internals | Section 8 | Preserved, and strengthened by F1/F3 handling |
| Per-request identity, RBAC from the token (D1) | Middleware unchanged in principle; tested on a shared session | Preserved |
| `predict_churn` not advertised without a model (D3) | Not registered; test asserts absence | Preserved |
| Exactly three resources, D4 MIME types, `not_trained` (D4) | Section 7 | Preserved |
| `user_id` = customer id, `sub` never filters (D5) | Phase 3 Activity_Service; tools pass no identity | Preserved |
| D6 event rules | Phase 3 unchanged; UI-2 test | Preserved |
| D7 derivations and Rule_V1 source | Phase 3 unchanged; resource and context text | Preserved |
| D8 label text | Context content only | Preserved |
| D9 read-only runtime logins | `build_tool_services` uses the existing connections only | Preserved |
| D10 shared service layer | `ToolServices` wraps the Phase 3 services; REST later reuses them | Preserved |
| FC-01 to FC-05 not implemented | No `churn_risk_source`, no rules resource, no lookup, no `not_scorable`, no rename | Preserved |
| W-08 | Local commits only | Preserved |

## 15. Correctness properties (tested)

1. For every valid argument set accepted by the contract argument schema, the server either returns a result valid under the contract result schema or a contract error. It never returns plain text.
2. For every invalid argument set, the response is `INVALID_TOOL_ARGUMENTS`, and its message contains none of the input string values (seeded property test with marker strings).
3. `retrieve_domain_context` is a pure function of `(query, topic)` and the file `version`.
4. For every role and tool pair, the result follows the matrix in section 9 on a shared session with changing identities.
5. No result contains `churn_risk_source`, `event_id` or an unmasked email.
