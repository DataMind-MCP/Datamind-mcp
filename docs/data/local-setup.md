# Local database set-up (P3-01, extended in Phase 3)

DataMind uses PostgreSQL 16 and MongoDB 8.0 on the developer's Windows machine. They run as plain processes from portable archives, without Docker, WSL or Windows services. Both servers listen on the loopback interface only and require a password.

The scripts are in `scripts/dev-db/`. Binaries, data, logs and generated passwords stay in a devtools folder outside the repository, so Git never sees them.

## What gets created

Two PostgreSQL role sets keep development and destructive tests apart: the development set works only on `datamind_business`, the test set only on `datamind_business_test`. MongoDB has one user set per activity database. No new login can connect to `datamind_host`.

| Store | Database | Login | Used by | Connection setting |
|---|---|---|---|---|
| PostgreSQL | `datamind_host` | `datamind_host` (owner) | Host (Prisma) | `DATABASE_URL` in `host/.env` |
| PostgreSQL | `datamind_business` | `datamind_analytics_ro` | Python server at runtime | `BUSINESS_DB_URL` in `server/.env` |
| PostgreSQL | `datamind_business` | `datamind_owner` (owner) | Migrations, reset | `BUSINESS_DB_OWNER_URL` in `server/.env.scripts` |
| PostgreSQL | `datamind_business` | `datamind_loader` | Loader and materialiser scripts | `BUSINESS_DB_LOADER_URL` in `server/.env.scripts` |
| PostgreSQL | `datamind_business` | `datamind_scoring` | Batch scoring script (Phase 5) | `BUSINESS_DB_SCORING_URL` in `server/.env.scripts` |
| PostgreSQL | `datamind_business_test` | `datamind_test_owner` (owner), `datamind_test_loader`, `datamind_test_scoring`, `datamind_test_analytics_ro` | Destructive integration tests only | `DATAMIND_DESTRUCTIVE_TEST_BUSINESS_*_URL` in `server/.env.scripts` |
| PostgreSQL | `postgres` | `postgres` (superuser) | These scripts only | Secrets file only |
| MongoDB | `datamind_activity` | `activity_reader` (built-in `read`) | Python server at runtime | `MONGODB_URI`, `MONGODB_DB` in `server/.env` |
| MongoDB | `datamind_activity` | `activity_loader` (custom role `activityEventWriter`: `find`, `insert`, `update`, `remove` on `activity_events` only; no index, drop or `collMod` action) | Loader and reset scripts | `MONGODB_LOADER_URI` in `server/.env.scripts` |
| MongoDB | `datamind_activity` | `activity_owner` (built-in `dbAdmin`) | Validator and index set-up (`mongo_setup`, P3-06) | `MONGODB_OWNER_URI` in `server/.env.scripts` |
| MongoDB | `datamind_activity_test` | `activity_test_owner` (`dbAdmin`), `activity_test_loader` (`activityEventWriter`), `activity_test_reader` (`read`) | Destructive integration tests only | `DATAMIND_DESTRUCTIVE_TEST_MONGODB_*_URI` in `server/.env.scripts` |
| MongoDB | `admin` | `datamind_admin` (`root`) | These scripts only | Secrets file only |

The layout follows D9 in `CONTRACT_DECISIONS.md`. The Host gets no business credentials, and the Python service gets no Host credentials. The running server reads only `BUSINESS_DB_URL`, `MONGODB_URI` and `MONGODB_DB`; it never opens `server/.env.scripts`.

Each MongoDB user is created in its own database (the `authSource` of its URL) and holds exactly one role on that database. `dbAdmin` lets `activity_owner` create the collection, set the validator (`collMod`) and manage indexes, but gives no read or write access to documents.

Role-level settings (applied by provisioning, never by a migration):

| Role | Database | `search_path` | `default_transaction_read_only` | `statement_timeout` |
|---|---|---|---|---|
| `datamind_analytics_ro` | `datamind_business` | `public, pg_catalog` | `on` | `5s` |
| `datamind_test_analytics_ro` | `datamind_business_test` | `public, pg_catalog` | `on` | `5s` |
| owner, loader and scoring roles of each set | their own business database | `public, pg_catalog` | default (`off`) | default (`0`) |

The scripts create **logins, users, empty databases and settings only**. They create no tables, schemas, collections, validators, indexes or data. Those come from the migration runner (P3-03, P3-04), the generator and loaders (P3-05, P3-06) and `mongo_setup` (P3-06), which build on the data contract approved on 2026-12-23 (P2-02). `datamind_activity_test` appears in `listDatabases` only once `mongo_setup` creates its collection; until then only its users exist.

Isolation limit: cluster-wide access is not changed. `postgres` has had its PUBLIC `CONNECT` revoked since P3-01. `template1` keeps PostgreSQL's default PUBLIC `CONNECT`, so every login, including the test logins, can still open a session on `template1` (it owns nothing there). Isolation of the business and test databases rests on per-database `REVOKE ALL ... FROM PUBLIC`, per-role `CONNECT` grants, explicit revokes from the other role set, the target-database allowlists of the scripts and the test-target guards. Isolation from `template1` is not claimed.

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
| One SHA-256 over roles, credential hashes, settings, database ACLs and MongoDB users (idempotence check; prints only the digest) | `$env:DM_DEVTOOLS='E:\MCP-FYP\.devtools'; server\.venv\Scripts\python.exe scripts\dev-db\provision.py state-digest` |
| Rotate the four PostgreSQL test-login passwords (after an exposure) | `$env:DM_DEVTOOLS='E:\MCP-FYP\.devtools'; server\.venv\Scripts\python.exe scripts\dev-db\provision.py rotate-test-pg` |

`rotate-test-pg` writes four new random passwords for the `datamind_test_*` logins to the secrets file first, applies them with `ALTER ROLE` as the superuser, proves each new password by a real login and each old one by a refused login, then rewrites `server/.env.scripts` and the derived section and restores the single-user access list. Development, MongoDB and Host passwords are not changed. Nothing secret is printed. If it stops part-way, `init.ps1` (bootstrap) re-applies the stored passwords.

`init.ps1` does the following:

1. Generates any missing passwords into the secrets file and restricts the folder to your Windows user.
2. Creates the PostgreSQL cluster with `initdb` (superuser `postgres`, SCRAM-SHA-256 authentication, UTF-8) and adds local settings to `postgresql.conf`: `listen_addresses = 'localhost'`, port 5432, `password_encryption = 'scram-sha-256'`, `timezone = 'UTC'`.
3. Writes `mongod.conf` with `bindIp: 127.0.0.1`, port 27017 and `authorization: enabled`.
4. Starts both servers, creates or updates the logins, users, databases and role settings in the tables above, and writes the URLs: runtime URLs into `host/.env` and `server/.env`, script-only and destructive-test URLs into `server/.env.scripts` and the derived section of the secrets file. It removes the old script URLs (`BUSINESS_DB_LOADER_URL`, `BUSINESS_DB_SCORING_URL`, `MONGODB_LOADER_URI`) from `server/.env`. Other lines in those files are kept. Every env file must be git-ignored before it is written.
5. Runs the security checks.

Running it again keeps existing data and passwords and changes nothing that is already correct: a password is set only for a new login or user, or when a login with the stored password fails; role settings and files are written only when they differ. `state-digest` and the env-file hashes are identical before and after a repeated run.

`stop.ps1` sends MongoDB the `shutdown` command and stops PostgreSQL with `pg_ctl stop -m fast`. Both flush their files; no process is killed.

After a reboot, run `start.ps1`. The servers are not Windows services and do not start on their own.

## Connection settings

- Python reads `BUSINESS_DB_URL`, `MONGODB_URI` and `MONGODB_DB` from `server/.env`. The URLs use `127.0.0.1`.
- The Host reads `DATABASE_URL` from `host/.env`. That URL uses `localhost`. PostgreSQL listens on both `127.0.0.1` and `::1`, so either address family works.
- Script commands read the git-ignored `server/.env.scripts` (placeholders in the committed `server/.env.scripts.example`). The devtools secrets file holds the same variable names in its derived section as a fallback.
- Destructive tests use only the `DATAMIND_DESTRUCTIVE_TEST_*` variables (test logins and test databases) and the allowlist `DATAMIND_DESTRUCTIVE_TEST_TARGETS=datamind_business_test,datamind_activity_test`. The P3-08 read-only tests keep their own `DATAMIND_TEST_*` variables.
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

`status.ps1 -Verify` (and the end of `init.ps1`) runs the security checks and prints `PASS` or `FAIL` with a name for each, never a value, followed by `verify: N passed, M failed`. The number of checks is the one printed; it grows when a check is added. On 2026-12-23 it printed 30. The checks cover:

- PostgreSQL listens on loopback only. `pg_hba.conf` allows SCRAM-SHA-256 from `127.0.0.1` and `::1` only, and every stored password is a SCRAM hash.
- No application role (both sets, nine logins) is a superuser or can create roles or databases, replicate, or bypass row security.
- PUBLIC cannot connect to `postgres`, `datamind_host`, `datamind_business` or `datamind_business_test`. Each database is owned by its owner and accepts only its own roles.
- Role settings are stored per database in `pg_db_role_setting`, and none cluster-wide. Real sessions as each of the eight business roles show the expected `search_path`, read-only default and timeout.
- Role-set isolation, by privilege and by real logins: each login connects only to its own database and is refused by `datamind_host`, `postgres` and the other business database. `template1` is excluded and reported as a NOTE (see the isolation limit above).
- `datamind_business` and `datamind_business_test` each hold only expected objects: schema `public` and, in it, only the six business tables, `migration_history`, the `customer_metrics` identity sequence and the named indexes and constraints of the design, all owned by that database's owner. An extra table, view, materialised view, function, sequence, type or schema fails. An empty database passes.
- MongoDB binds `127.0.0.1` only and enforces authentication. Unauthenticated commands fail. Exactly the expected users exist, each with one role on its own database; the activity owners hold only `dbAdmin`. Readers and owners cannot write documents. No user authenticates or reads in the other activity database. Each activity database holds only the collection `activity_events` (or nothing).
- `server/.env`, `server/.env.scripts` and `host/.env` are accessible only by the current Windows user. `write-env` re-applies this after every write (`icacls /inheritance:r /grant:r <user>:F`), because an atomic file replace would otherwise inherit the repository folder's access list.
- `server/.env` and `host/.env` hold no script or destructive-test variables. `server/.env.scripts` is git-ignored and complete, and the example file is not ignored. No tracked file contains a generated password (only the count is printed).

Two P3-01 checks changed meaning in Phase 3: "`datamind_business` has no schemas or tables yet" and "`datamind_activity` has no collections yet" became the strict object allowlists above, because migrations and loaders create objects.

The scripts never print passwords or URLs. Error messages from the provisioning helper have any known password replaced by `***`.

## Troubleshooting

| Symptom | Cause and fix |
|---|---|
| `running scripts is disabled on this system` | Call the scripts through `powershell -ExecutionPolicy Bypass -File ...` as shown above. |
| `Port 5432 (or 27017) is used by another program` | Another server is running, for example a PostgreSQL Windows service. Stop it (`Get-NetTCPConnection -LocalPort 5432` shows the owning process) or change the port in `common.ps1`. |
| `PostgreSQL did not start` | Read `.devtools\logs\postgresql.log`. If it mentions an existing `postmaster.pid` and no `postgres.exe` process is running (`Get-Process postgres`), the file is left from a crash: delete `.devtools\data\pg16\postmaster.pid` and start again. |
| `MongoDB did not start` | Read `.devtools\logs\mongod.log`. If `mongod.exe` fails with a missing DLL, run `.devtools\mongodb\bin\vc_redist.x64.exe`. |
| `password authentication failed` | The login and the env file are out of step. Run `init.ps1` again; it resets the password of every login whose stored password no longer works. |
| `the admin user exists with another password` | The MongoDB data folder was created with another secrets file. Restore that file, or stop the servers and delete `.devtools\data\mongodb` to start MongoDB empty. |
| `secrets file is incomplete` | Run `init.ps1`; it adds any missing password (for example the test-set passwords after the Phase 3 update). |
| `... is not git-ignored` | `write-env` refuses to write an env file that Git would track. Check `.gitignore` (it must ignore `server/.env.scripts` and re-include only `server/.env.scripts.example`). |
| Host readiness shows `postgres` down | Start the servers, then run `npx prisma migrate deploy` in `host/` once for a new cluster. |

To start again from nothing: run `stop.ps1`, delete `.devtools\data`, and run `init.ps1`. Keep the secrets file, or delete it as well to generate new passwords. This deletes all local data.