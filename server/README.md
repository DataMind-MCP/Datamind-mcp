# DataMind MCP Python service (`server/`)

FastAPI application that will host the FastMCP server (contract v1.1.0). Status: package layout and validated settings (P2-04); MCP Streamable HTTP transport at `/mcp` (P2-05); per-request Host service-token verification and the server-side RBAC gate (P2-06). Databases, tools and resources are added in later tasks (see `TASK_BREAKDOWN.md`).

## Layout

| Path | Purpose |
|---|---|
| `main.py` | Thin entry point (`uvicorn main:app`). Builds the app and exits with a short message on a configuration error |
| `app/main.py` | `create_app()` factory |
| `app/config/` | `settings.py` (validated settings), `log_config.py` (redacting logging) |
| `app/api/` | HTTP routes: `GET /health` (liveness) and `GET /health/ready` (database readiness, P3-08) |
| `app/security/` | `redaction.py` (log redaction), `service_token.py` (Host token verifier), `guard.py` (ASGI guard on `/mcp`), `rbac.py` (role to tool permissions) |
| `app/mcp/` | `server.py`: FastMCP server and its stateful Streamable HTTP app at `/mcp` (no tools registered yet) |
| `app/tools/`, `app/resources/` | MCP tools and resources (Phase 4). No tool exists yet |
| `app/repositories/` | PostgreSQL and MongoDB access (Phase 3). `connections.py`: pool and client lifecycle, timeouts and health checks (P3-08) |
| `app/services/`, `app/models/`, `app/domain_context/` | Shared logic, contract models and curated business rules |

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

## MCP transport

- `POST/GET/DELETE /mcp`: MCP Streamable HTTP, stateful sessions (`mcp-session-id`). The Host negotiates protocol `2025-06-18`.
- The legacy HTTP+SSE transport (`/sse`) is not served.
- Every request to `/mcp` needs `Authorization: Bearer <Host service token>` (HS256, `iss=datamind-host`, `aud=datamind-mcp`, at most 60 s, fresh `jti`). Anything else gets 401 before MCP handling. The caller identity is read from each request, so the Host can share one session between users.
- `tools/call` re-checks the role: VIEWER may call `get_customer_metrics` and `retrieve_domain_context` only.
- Library versions are pinned in `requirements.txt` (fastmcp 4.2.7, mcp 2.3.0); every pin was at least 14 days old when chosen.
- Check a running server against the Host contract from `host/`: `npm run contract:verify -- --url http://127.0.0.1:8000/mcp` (needs the same `INTERNAL_SERVICE_SECRET`).
