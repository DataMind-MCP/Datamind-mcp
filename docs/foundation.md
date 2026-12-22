# DataMind MCP - Project Foundation

## Monorepo folders

| Folder               | Purpose                                                 |
| -------------------- | ------------------------------------------------------- |
| `client/`            | React.js frontend (placeholder for now)                 |
| `host/`              | Node.js + Express + TypeScript MCP client / API gateway |
| `server/`            | Python FastAPI + FastMCP server                         |
| `docs/`              | Project documentation and contracts                     |
| `infra/`             | Infrastructure configuration (empty for now)            |
| `.github/workflows/` | GitHub Actions CI pipeline                              |

## Branch strategy

- `main` = stable code
- `develop` = integration branch
- `feature/*` = individual work (branch from `develop`, open a PR back into `develop`)

## Local setup

Requirements: Python 3.11, Node.js 22 or later (CI uses 24.x), npm.

Server (Python):

```bash
cd server
python -m venv .venv
# Windows: .venv\Scripts\activate    macOS/Linux: source .venv/bin/activate
pip install -r requirements-dev.txt
copy .env.example .env               # macOS/Linux: cp .env.example .env
# Edit .env: set INTERNAL_SERVICE_SECRET (same value as host/.env, 32+ characters).
# The server refuses to start while it is missing or still the placeholder.
uvicorn main:app --reload --port 8000
```

Host (Node.js):

```bash
cd host
npm ci
copy .env.example .env               # macOS/Linux: cp .env.example .env
```

Client:

```bash
cd client
npm ci
```

## CI workflow

`.github/workflows/ci.yml` runs on pushes to `main` and `develop`, and on pull
requests targeting `main` or `develop`. It has three independent jobs:

- `python-server-ci`: installs server dependencies, runs Flake8, Black check, mypy and pytest.
- `node-host-ci`: installs host dependencies with `npm ci`, then runs typecheck, tests and the TypeScript build.
- `react-client-ci`: installs client dependencies, runs test and build.

Any failing step fails the job.

## Local validation

Run the same checks as CI before pushing:

```bash
# server/
flake8 .
black --check .
mypy
pytest

# host/
npm run lint
npm run build

# client/
npm test
npm run build
```
