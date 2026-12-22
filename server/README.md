# DataMind MCP Python service (`server/`)

FastAPI application that will host the FastMCP server (contract v1.1.0). Status: package layout and validated settings (task P2-04). The MCP transport, service-token verification, databases, tools and resources are added in later tasks (see `TASK_BREAKDOWN.md`).

## Layout

| Path | Purpose |
|---|---|
| `main.py` | Thin entry point (`uvicorn main:app`). Builds the app and exits with a short message on a configuration error |
| `app/main.py` | `create_app()` factory |
| `app/config/` | `settings.py` (validated settings), `log_config.py` (redacting logging) |
| `app/api/` | HTTP routes. `GET /health` only, for now |
| `app/security/` | `redaction.py` now; service-token verification in P2-06 |
| `app/mcp/` | FastMCP wiring (P2-05) |
| `app/tools/`, `app/resources/` | MCP tools and resources (Phase 4). No tool exists yet |
| `app/repositories/` | PostgreSQL and MongoDB access (Phase 3) |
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
| `CORS_ORIGINS` | empty (CORS off) | Comma-separated exact origins such as `https://app.example.com`. No `*`, no paths |

The server refuses to start on a missing or malformed value. Error messages name the variable and the rule, never the value. Database URLs are held as secrets and logged only without credentials.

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
