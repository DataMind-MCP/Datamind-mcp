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
requests targeting `main` or `develop`. It has five independent jobs:

- `python-server-ci`: installs server dependencies, runs Flake8, Black check, mypy and pytest.
- `node-host-ci`: installs host dependencies with `npm ci`, then runs typecheck, tests and the TypeScript build.
- `node-host-db-ci`: applies the Host migrations to a PostgreSQL 16 service and runs `npm run test:db`.
- `react-client-ci`: installs client dependencies, runs format check, lint, typecheck, test, build and a runtime-dependency audit.
- `python-conformance-ci`: the real-Python conformance job (P6-02), described below.

Any failing step fails the job.

### `python-conformance-ci` (P6-02, OD-P6-6)

Runs on `ubuntu-latest` with Python 3.11 (`actions/setup-python@v6`, pip cache), Node 24 (`actions/setup-node@v6`) and two service containers with health checks: `postgres:16` and `mongo:8.0` (authentication on). Everything is built inside the job; it uses no committed `.env`, dataset or model binary, no Windows path and no developer credential.

1. `pip install -r server/requirements-dev.txt`.
2. Logins and databases: the same `scripts/dev-db/provision.py` as local development (`ensure-secrets`, `bootstrap`, `write-env`) with `DM_DEVTOOLS` under `$RUNNER_TEMP`. The PostgreSQL superuser and MongoDB root passwords are throwaway values defined in the workflow for these containers only; every other password is generated, and every value is masked with `::add-mask::` before first use. The `DATAMIND_DESTRUCTIVE_TEST_*` variables are taken from the generated `server/.env.scripts`.
3. `python -m scripts.migrate --profile test` and `python -m scripts.mongo_setup --profile test`.
4. `python -m scripts.reset_dataset --profile test` with both `--confirm-*` flags, seed `20261223`, as-of `2026-12-23`, 2,000 customers, into a temporary dataset directory.
5. `python -m scripts.verify_dataset --profile test` and `python -m scripts.check_consistency --profile test`.
6. `python -m ml.train --profile test` into temporary `--models-dir`, `--artifacts-dir` and `--docs-dir`, then `python -m scripts.ci_compare_model --committed models/churn/churn-rf-ds-6f4f387c9517-v1.json --candidate-dir <temp models>`. It fails on any difference in model version, dataset reference, feature schema, selected candidate, training counts, bands, confusion matrix or holdout metrics (floats within 1e-9).
7. The Python server on a free port with a generated, masked `INTERNAL_SERVICE_SECRET` (64 characters), the test analytics and reader logins and the freshly trained model; then `npm ci` in `host/` and `npm run contract:verify -- --url http://localhost:<port>/mcp`. The step also fails if the secret appears in the server log.
8. `python -m pytest tests/integration` with the destructive-test variables. It runs last because the destructive suite empties and rebuilds the test stores.

Python 3.11 caveat: the committed metadata was produced on Python 3.12.10. The artifact SHA-256 and library-version comparison is printed as information only, because a joblib pickle written by another Python version may differ byte for byte. On GitHub Actions (2026-12-29, first pass on PR #17, https://github.com/DataMind-MCP/Datamind-mcp/actions/runs/52483768283) training on Python 3.11.18 reproduced every compared field (10 fields, 0 failures: holdout PR-AUC 0.379, ROC-AUC 0.906, F1 0.500); only the artifact SHA-256 and the recorded Python version differ, as expected. The local equivalent (Python 3.12, local test targets, port 8010) is recorded in `PROGRESS_LOG.md`.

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
