# Local database set-up (P3-01)

DataMind uses PostgreSQL 16 and MongoDB 8.0 on the developer's Windows machine. They run as plain processes from portable archives, without Docker, WSL or Windows services. Both servers listen on the loopback interface only and require a password.

The scripts are in `scripts/dev-db/`. Binaries, data, logs and generated passwords stay in a devtools folder outside the repository, so Git never sees them.

## What gets created

| Store | Database | Login | Used by | Connection setting |
|---|---|---|---|---|
| PostgreSQL | `datamind_host` | `datamind_host` (owner) | Host (Prisma) | `DATABASE_URL` in `host/.env` |
| PostgreSQL | `datamind_business` | `datamind_owner` (owner) | Migrations (P3-03) | Secrets file only |
| PostgreSQL | `datamind_business` | `datamind_analytics_ro` | Python server at runtime | `BUSINESS_DB_URL` in `server/.env` |
| PostgreSQL | `datamind_business` | `datamind_loader` | Seed and loader scripts | `BUSINESS_DB_LOADER_URL` in `server/.env` |
| PostgreSQL | `datamind_business` | `datamind_scoring` | Batch scoring script | `BUSINESS_DB_SCORING_URL` in `server/.env` |
| PostgreSQL | `postgres` | `postgres` (superuser) | These scripts only | Secrets file only |
| MongoDB | `datamind_activity` | `activity_reader` (built-in `read`) | Python server at runtime | `MONGODB_URI`, `MONGODB_DB` in `server/.env` |
| MongoDB | `datamind_activity` | `activity_loader` (built-in `readWrite`) | Loader script | `MONGODB_LOADER_URI` in `server/.env` |
| MongoDB | `admin` | `datamind_admin` (`root`) | These scripts only | Secrets file only |

The layout follows D9 in `CONTRACT_DECISIONS.md`. The Host gets no business credentials, and the Python service gets no Host credentials.

The scripts create **logins and empty databases only**. They create no tables, schemas, collections, validators, indexes or data. Those come with P3-03 (migrations), P3-04 (table privileges), P3-05 (generator and loader) and P3-06 (MongoDB validator and indexes), which build on the data contract approved on 2026-12-23 (P2-02). Until P3-04, the business roles can connect to `datamind_business` and nothing more.

## Folder layout

The devtools folder defaults to `.devtools` next to the repository (for example `E:\MCP-FYP\.devtools`). Set `$env:DATAMIND_DEVTOOLS` to use another folder. The scripts refuse a folder inside the repository.

```text
.devtools\
  downloads\   original archives
  pgsql\       PostgreSQL 16.16 binaries (bin\postgres.exe, bin\pg_ctl.exe, ...)
  mongodb\     MongoDB 8.0.40 binaries (bin\mongod.exe)
  data\pg16\   PostgreSQL cluster
  data\mongodb\  MongoDB data files
  data\mongod.conf  generated MongoDB configuration
  logs\        postgresql.log, mongod.log, initdb.log
  secrets\dev-db.env  generated passwords (readable by your Windows user only)
```

## Install

Do this once per machine.

1. Download the archives into `.devtools\downloads`:
   - PostgreSQL 16.16 Windows x64 binaries, `postgresql-16.16-1-windows-x64-binaries.zip`, from the EnterpriseDB binaries page.
   - MongoDB Community 8.0.40 Windows x64, `mongodb-windows-x86_64-8.0.40.zip`, from `fastdl.mongodb.org`.
2. Check the archives before extracting:

   ```powershell
   Get-FileHash -Algorithm SHA256 .devtools\downloads\*.zip
   ```

   | Archive | SHA-256 | Source of truth |
   |---|---|---|
   | `mongodb-windows-x86_64-8.0.40.zip` | `24f564e8287ffde78bf7504452ca077f81e3f9f80412fac52b278691da9b2720` | Matches `https://fastdl.mongodb.org/windows/mongodb-windows-x86_64-8.0.40.zip.sha256` |
   | `postgresql-16.16-1-windows-x64-binaries.zip` | `5c0d06f3d26a929ecb36dd931409f1e51a4181355794a259b90aae8bffc57a9f` | EnterpriseDB publishes no checksum; recorded on 2026-12-23. The executables carry a valid Authenticode signature (next step). |

3. Extract so that `.devtools\pgsql\bin\postgres.exe` and `.devtools\mongodb\bin\mongod.exe` exist.
4. Check versions and signatures:

   ```powershell
   .devtools\pgsql\bin\postgres.exe --version      # postgres (PostgreSQL) 16.16
   .devtools\mongodb\bin\mongod.exe --version      # db version v8.0.40
   (Get-AuthenticodeSignature .devtools\pgsql\bin\postgres.exe).Status   # Valid (EnterpriseDB Corporation)
   ```

   `mongod.exe` in the zip archive is not Authenticode-signed. Its integrity rests on the SHA-256 check in step 2.
5. Create the Python virtual environment and install `server/requirements-dev.txt` (see `server/README.md`). The scripts use its Python and the `psycopg` and `pymongo` drivers.
6. Copy `host/.env.example` to `host/.env` and `server/.env.example` to `server/.env`, and fill in the non-database values (for example `INTERNAL_SERVICE_SECRET`). The init script fills in the database values.

## Commands

Run from the repository root in PowerShell. `-ExecutionPolicy Bypass` applies to that one call only.

| Task | Command |
|---|---|
| First set-up (also safe to repeat) | `powershell -ExecutionPolicy Bypass -File scripts\dev-db\init.ps1` |
| Start both servers | `powershell -ExecutionPolicy Bypass -File scripts\dev-db\start.ps1` |
| Stop both servers cleanly | `powershell -ExecutionPolicy Bypass -File scripts\dev-db\stop.ps1` |
| Check they run and accept the credentials | `powershell -ExecutionPolicy Bypass -File scripts\dev-db\status.ps1` |
| Same, plus the security checks | `powershell -ExecutionPolicy Bypass -File scripts\dev-db\status.ps1 -Verify` |

`init.ps1` does the following:

1. Generates any missing passwords into the secrets file and restricts the folder to your Windows user.
2. Creates the PostgreSQL cluster with `initdb` (superuser `postgres`, SCRAM-SHA-256 authentication, UTF-8) and adds local settings to `postgresql.conf`: `listen_addresses = 'localhost'`, port 5432, `password_encryption = 'scram-sha-256'`, `timezone = 'UTC'`.
3. Writes `mongod.conf` with `bindIp: 127.0.0.1`, port 27017 and `authorization: enabled`.
4. Starts both servers, creates or updates the logins and databases in the table above, and writes the URLs into `host/.env` and `server/.env`. Other lines in those files are kept.
5. Runs the security checks.

Running it again keeps existing data and passwords. It resets every login to the password in the secrets file.

`stop.ps1` sends MongoDB the `shutdown` command and stops PostgreSQL with `pg_ctl stop -m fast`. Both flush their files; no process is killed.

After a reboot, run `start.ps1`. The servers are not Windows services and do not start on their own.

## Connection settings

- Python reads `BUSINESS_DB_URL`, `MONGODB_URI` and `MONGODB_DB` from `server/.env`. The URLs use `127.0.0.1`.
- The Host reads `DATABASE_URL` from `host/.env`. That URL uses `localhost`. PostgreSQL listens on both `127.0.0.1` and `::1`, so either address family works.
- To use a database client, take the password from `.devtools\secrets\dev-db.env`. For example, `.devtools\pgsql\bin\psql.exe -h 127.0.0.1 -U datamind_host -d datamind_host` prompts for `PG_HOST_PASSWORD`. Avoid putting passwords on a command line, where other processes can see them.

## Python service connections (P3-08)

The Python service opens one PostgreSQL pool and one MongoDB client at start-up and closes them at shutdown. Start-up never waits for a database, so the service starts even when a store is down.

| Setting (`server/.env`) | Default | Meaning |
|---|---|---|
| `DB_CONNECT_TIMEOUT_MS` | 5000 | Time to open one connection. PostgreSQL rounds up to whole seconds, minimum 2 s. |
| `DB_QUERY_TIMEOUT_MS` | 5000 | PostgreSQL `statement_timeout`; MongoDB socket read timeout. |
| `DB_POOL_TIMEOUT_MS` | 5000 | Wait for a free PostgreSQL connection from the pool. |
| `DB_POOL_MIN_SIZE`, `DB_POOL_MAX_SIZE` | 1, 5 | PostgreSQL pool size; the maximum also caps the MongoDB pool. |
| `MONGODB_SERVER_SELECTION_TIMEOUT_MS` | 5000 | Wait for a reachable MongoDB server. |

Runtime PostgreSQL sessions also set `default_transaction_read_only = on`.

`GET http://127.0.0.1:8000/health/ready` reports each store as `up`, `down` (with `error` set to `timeout` or `unavailable`) or `not_configured`. It answers 503 when a configured store is down, and in production also when one is not configured. The body never contains a URL, user name or driver message. `GET /health` stays a liveness probe that touches no database.

The database integration tests are opt-in. With the servers running, set the two variables to the runtime URLs from `server/.env` in the same PowerShell session, then run pytest:

```powershell
cd server
foreach ($l in Get-Content .env) {
    if ($l -match '^BUSINESS_DB_URL=(.+)$') { $env:DATAMIND_TEST_BUSINESS_DB_URL = $Matches[1] }
    if ($l -match '^MONGODB_URI=(.+)$') { $env:DATAMIND_TEST_MONGODB_URI = $Matches[1] }
}
.venv\Scripts\python.exe -m pytest -q tests\test_connections.py
```

Without them, those tests are skipped and the rest of the suite needs no database.

## Security checks

`status.ps1 -Verify` (and the end of `init.ps1`) checks:

- PostgreSQL listens on loopback only. `pg_hba.conf` allows SCRAM-SHA-256 from `127.0.0.1` and `::1` only, and every stored password is a SCRAM hash.
- No application role is a superuser or can create roles or databases, replicate, or bypass row security.
- PUBLIC cannot connect to `postgres`, `datamind_host` or `datamind_business`. Each database accepts only its own roles, and `datamind_analytics_ro` is refused by `datamind_host`.
- `datamind_business` holds no schemas or tables yet.
- MongoDB binds `127.0.0.1` only and enforces authentication. Unauthenticated commands fail, `activity_reader` cannot write, each user holds exactly one role on `datamind_activity`, and the database holds no collections yet.

The scripts never print passwords or URLs. Error messages from the provisioning helper have any known password replaced by `***`.

## Troubleshooting

| Symptom | Cause and fix |
|---|---|
| `running scripts is disabled on this system` | Call the scripts through `powershell -ExecutionPolicy Bypass -File ...` as shown above. |
| `Port 5432 (or 27017) is used by another program` | Another server is running, for example a PostgreSQL Windows service. Stop it (`Get-NetTCPConnection -LocalPort 5432` shows the owning process) or change the port in `common.ps1`. |
| `PostgreSQL did not start` | Read `.devtools\logs\postgresql.log`. If it mentions an existing `postmaster.pid` and no `postgres.exe` process is running (`Get-Process postgres`), the file is left from a crash: delete `.devtools\data\pg16\postmaster.pid` and start again. |
| `MongoDB did not start` | Read `.devtools\logs\mongod.log`. If `mongod.exe` fails with a missing DLL, run `.devtools\mongodb\bin\vc_redist.x64.exe`. |
| `password authentication failed` | The login and the env file are out of step. Run `init.ps1` again; it resets every login to the secrets file. |
| `the admin user exists with another password` | The MongoDB data folder was created with another secrets file. Restore that file, or stop the servers and delete `.devtools\data\mongodb` to start MongoDB empty. |
| `secrets file is incomplete` | Run `init.ps1`; it adds any missing password. |
| Host readiness shows `postgres` down | Start the servers, then run `npx prisma migrate deploy` in `host/` once for a new cluster. |

To start again from nothing: run `stop.ps1`, delete `.devtools\data`, and run `init.ps1`. Keep the secrets file, or delete it as well to generate new passwords. This deletes all local data.