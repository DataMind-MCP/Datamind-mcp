# DataMind MCP Python service (`server/`)

FastAPI application hosting the FastMCP server (contract v1.1.0). Status:
- package layout and validated settings (P2-04);
- MCP Streamable HTTP transport at `/mcp` (P2-05);
- per-request Host service-token verification and the server-side RBAC gate (P2-06);
- business data stores, migrations, synthetic dataset, repositories and services (Phase 3);
- Phase 4: the tools `get_customer_metrics`, `search_activity_logs` and `retrieve_domain_context`, and the three D4 resources, on the real data.

`predict_churn` is not registered until a trained model exists (P5-09); see `TASK_BREAKDOWN.md`.

## Layout

| Path | Purpose |
|---|---|
| `main.py` | Thin entry point (`uvicorn main:app`). Builds the app and exits with a short message on a configuration error |
| `app/main.py` | `create_app()` factory |
| `app/config/` | `settings.py` (validated settings), `log_config.py` (redacting logging) |
| `app/api/` | HTTP routes: `GET /health` (liveness) and `GET /health/ready` (database readiness, P3-08) |
| `app/security/` | `redaction.py` (log redaction), `service_token.py` (Host token verifier), `guard.py` (ASGI guard on `/mcp`), `rbac.py` (role to tool permissions) |
| `app/mcp/` | `server.py`: `build_mcp_server()` (bare) and `build_contract_server(services)` (Phase 4 tools and resources), stateful Streamable HTTP app at `/mcp`. `rbac_middleware.py`: `ContractMiddleware` (role gate, contract errors, resource access). `errors.py`: `{code, message}` errors with safe messages |
| `app/tools/`, `app/resources/` | One module per MCP tool (`get_customer_metrics`, `search_activity_logs`, `retrieve_domain_context`, and `predict_churn` only while a verified model is active) and `resources/catalog.py` (the three D4 resources). They reach data only through `app.services.runtime.ToolServices` |
| `app/ml/` | Phase 5 runtime ML code: raw facts, Feature_Schema `fs-1` and the Feature_Builder, preprocessing, scoring rules, Model_Loader. No pandas or matplotlib |
| `ml/` | Phase 5 training entry points (`python -m ml.eda`, `python -m ml.train`); see `docs/ml/README.md` |
| `models/churn/` | Committed model metadata JSON; artifacts live in the git-ignored `.artifacts/churn/` |
| `app/domain/` | Standard-library business rules and formats (Phase 3): constants, ids, canonical formats and the numeric policy, `status_rules.py` (Active_Predicate, windows, `usage_score`, Rule_V1, status), `sql_fragments.py` (the one SQL Active_Predicate), `dataset_files.py` |
| `app/repositories/` | PostgreSQL and MongoDB access. `connections.py` (P3-08); `metadata.py`, `customers.py` (P3-09) and `activity.py` (P3-10): validated, parameterised, read-only queries returning Raw_Records |
| `app/services/` | `customers.py` and `activity.py` (Customer_Service, Activity_Service): masking, service errors; `dto.py` re-exports the contract models. `runtime.py`: Tool_Services (composition on one `DatabaseConnections`, worker-thread bridge with a time budget). `domain_context.py`: curated-content loader and deterministic matcher. `resources.py`: resource texts. The only importers of the query repositories |
| `app/models/` | `contract.py`: the single strict Pydantic definition of every contract v1.1.0 argument, result and error shape (P4-01) |
| `app/domain_context/` | Versioned curated business rules per topic (`churn`, `metrics`, `schema`, `guardrails`), each entry citing its approved source (P4-04) |
| `migrations/postgresql/` | `0001_business_schema.sql`, `0002_table_privileges.sql` (forward-only, checksummed) |
| `migrations/mongodb/` | `activity_events` validator and index definitions |
| `scripts/` | Maintenance commands run as `python -m scripts.<name>` (below). Script-only credentials come from `server/.env.scripts`, never from the server's settings |

## Configuration

Read from environment variables and an optional `.env` (git-ignored). Copy `.env.example` and edit it.

| Variable | Default | Rule |
|---|---|---|
| `INTERNAL_SERVICE_SECRET` | none, **required** | 32 to 512 printable ASCII characters, no spaces, not a placeholder, at least 8 distinct characters. Same value as `host/.env` |
| `APP_ENV` | `development` | `development`, `test` or `production` (production hides `/docs` and `/openapi.json`) |
| `HOST` | `127.0.0.1` | IP address or host name |
| `PORT` | `8000` | 1 to 65535 |
| `LOG_LEVEL` | `INFO` | `DEBUG`, `INFO`, `WARNING`, `ERROR`, `CRITICAL` (any case) |
| `BUSINESS_DB_URL` | unset | Optional. `postgresql://`, `postgres://` or `postgresql+psycopg://`, with host and one database name |
| `MONGODB_URI` | unset | Optional. `mongodb://` (one or more `host[:port]`) or `mongodb+srv://` (one host, no port) |
| `MONGODB_DB` | `datamind_activity` | 1 to 63 letters, digits, `_` or `-` |
| `DB_CONNECT_TIMEOUT_MS` | `5000` | 1000 to 60000. PostgreSQL rounds up to whole seconds (minimum 2 s) |
| `DB_QUERY_TIMEOUT_MS` | `5000` | 100 to 120000. PostgreSQL `statement_timeout`; MongoDB socket timeout |
| `DB_POOL_TIMEOUT_MS` | `5000` | 100 to 60000. Wait for a free PostgreSQL connection |
| `DB_POOL_MIN_SIZE` / `DB_POOL_MAX_SIZE` | `1` / `5` | 0 to 20 / 1 to 50; minimum not above maximum |
| `MONGODB_SERVER_SELECTION_TIMEOUT_MS` | `5000` | 100 to 60000 |
| `CORS_ORIGINS` | empty (CORS off) | Comma-separated exact origins such as `https://app.example.com`. No `*`, no paths |
| `CHURN_MODEL_VERSION` | unset (no model) | Phase 5. The exact churn model version to load, for example `churn-rf-ds-6f4f387c9517-v1`. Verified before loading; on any failure the server runs without `predict_churn` and logs the reason. See `docs/ml/README.md` |
| `CHURN_MODEL_DIR` / `CHURN_ARTIFACT_DIR` | `server/models/churn` / `server/.artifacts/churn` | Committed metadata JSON / git-ignored artifacts |

The server refuses to start on a missing or malformed value. Error messages name the variable and the rule, never the value. Database URLs are held as secrets and logged only without credentials.

Local databases: see `docs/data/local-setup.md`.

## Commands

```bash
python -m venv .venv
# Windows: .venv\Scripts\activate    macOS/Linux: source .venv/bin/activate
pip install -r requirements-dev.txt
black --check .
flake8 .
mypy
pytest
uvicorn main:app --reload
```

CI runs these on Python 3.11 (`.github/workflows/ci.yml`).

## Business data commands (Phase 3)

Run from `server/`. `--profile dev` (default) uses the development script variables and reaches only `datamind_business` and `datamind_activity`; `--profile test` uses only the `DATAMIND_DESTRUCTIVE_TEST_*` variables and reaches only allowlisted `_test` databases. Every command prints fixed messages without URLs or passwords and exits 0 (success), 1 (refused or a failed check) or 2 (configuration, connection or timeout).

| Command | Purpose |
|---|---|
| `python -m scripts.migrate` | Apply the PostgreSQL migrations as the database owner (advisory lock, SHA-256 history) |
| `python -m scripts.mongo_setup` | Create or update the `activity_events` validator and its four indexes (`dbAdmin` user) |
| `python -m scripts.generate_dataset --seed N --as-of YYYY-MM-DD [--customers N] [--output-dir PATH]` | Write the five canonical Dataset_Files (standard library only, deterministic) |
| `python -m scripts.load_postgres` / `python -m scripts.load_mongo` | Load a verified dataset into empty stores (no override flag exists) |
| `python -m scripts.materialize_metrics` | Compute `customer_metrics` and `customers.status` |
| `python -m scripts.check_consistency` | Seven read-only cross-store checks |
| `python -m scripts.verify_dataset` | Read-only export, checksum and regeneration comparison |
| `python -m scripts.reset_dataset --confirm-business-db NAME --confirm-activity-db NAME --seed N --as-of YYYY-MM-DD` | The only command that empties the stores: generate and validate first, then replace both stores. See `docs/data/reset-runbook.md` |
| `python -m scripts.score_batch --model-version V --confirm-business-db NAME [--limit N] [--dry-run]` | Phase 5: idempotent upsert of churn predictions into `churn_predictions` as the Scoring_Role (counts only in the output) |

## Tests

- `pytest`: unit tests and every integration test that needs no database. Database tests skip and name the missing variables.
- Destructive integration tests (`tests/integration/`, marker `destructive`): set the `DATAMIND_DESTRUCTIVE_TEST_*` variables (for example from `server/.env.scripts`) and run `pytest tests/integration`. The harness refuses any database that is not an allowlisted `_test` target. Known secrets are masked in pytest reports.
- Final-gate test (marker `final_gate`): additionally set `DATAMIND_FINAL_GATE=1` for two full 2,000-customer resets.
- Cross-interpreter check: set `DATAMIND_CROSS_PYTHONS` to two or more interpreter paths separated by `;` and run `pytest tests/test_gen_cross_interpreter.py`.
- P3-08 live health tests: set `DATAMIND_TEST_BUSINESS_DB_URL` and `DATAMIND_TEST_MONGODB_URI` (read-only logins).

## MCP transport

- `POST/GET/DELETE /mcp`: MCP Streamable HTTP, stateful sessions (`mcp-session-id`). The Host negotiates protocol `2025-06-18`.
- The legacy HTTP+SSE transport (`/sse`) is not served.
- Every request to `/mcp` needs `Authorization: Bearer <Host service token>` (HS256, `iss=datamind-host`, `aud=datamind-mcp`, at most 60 s, fresh `jti`). Anything else gets 401 before MCP handling. The caller identity is read from each request, so the Host can share one session between users.
- `tools/call` re-checks the role: VIEWER may call `get_customer_metrics` and `retrieve_domain_context` only.
- Tools (Phase 4): `get_customer_metrics`, `search_activity_logs` and `retrieve_domain_context`, with contract input schemas, `outputSchema` and `readOnlyHint`. `predict_churn` is not registered: ADMIN and DATA_ANALYST get `UNKNOWN_TOOL`, VIEWER gets `FORBIDDEN_ROLE`.
- Resources: `datamind://schema/postgresql`, `datamind://schema/mongodb` (both `text/markdown`) and `datamind://models/churn/metadata` (`application/json`, `{"status":"not_trained"}`). Every role may read them with a valid token.
- Every refusal or failure is an `isError` result with JSON `{code, message}` (`INVALID_TOOL_ARGUMENTS`, `FORBIDDEN_ROLE`, `UNKNOWN_TOOL`, `TOOL_FAILED`). Messages never repeat input values, SQL, URLs or credentials.
- Development smoke over `/mcp` on the loaded development stores: `DATAMIND_DEV_SMOKE=1 pytest tests/test_dev_smoke.py` (runtime read-only logins from `server/.env`).
- Library versions are pinned in `requirements.txt` (fastmcp 4.2.7, mcp 2.3.0); every pin was at least 14 days old when chosen.
- Check a running server against the Host contract from `host/`: `npm run contract:verify -- --url http://127.0.0.1:8000/mcp` (needs the same `INTERNAL_SERVICE_SECRET`).
