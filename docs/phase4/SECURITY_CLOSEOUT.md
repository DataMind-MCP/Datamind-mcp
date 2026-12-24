# Phase 4 security and operational closeout

- Date: 2026-12-24 (local time UTC+05:00; database timestamps below are UTC).
- Branch: `feat/phase4-mcp-tools` at `35d19d0`. No application code, schema, migration, role, credential, contract or Host record was changed for this closeout. No GitHub operation was run.
- Method: read-only scripts in `%TEMP%` that print paths, timestamps, sizes and **match counts only**. No secret value, token or matched string was printed to the terminal, written to this report or shown in chat.

## 1. Console log audit

### 1.1 What was persisted, and what was not

| Source | Persisted? | Notes |
|---|---|---|
| Python MCP server console (P4-09 background process, `main.py`) | **No** | Ran as an IDE background terminal. Its output was never read, captured to a file or saved, and the terminal was closed when the process stopped. No log file is written by the server (it logs to stderr only). |
| Node Host console (P4-09 background process, `npx tsx src/server.ts`) | **No** | Same as above. The Host logs to stdout only (pino); no log file exists in `host/`. |
| Output of the two P4-09 script runs that returned no output to the agent | **No** | The tool returned an empty result for these runs; nothing was saved. Their effect is visible in the database (sessions #1 and #2, section 2). |
| First seed run output | **No** | Captured in memory by the wrapper, which failed to decode it (cp1252) and discarded it without printing. |
| Second (idempotent) seed run, live-run evidence, Host row summaries | Yes | `%TEMP%` capture files and the session transcript; scanned below. |
| Kiro session transcript and saved tool outputs | Yes | `C:\Users\DELL\.kiro\sessions\...\messages.jsonl` (15.2 MB), `tool-outputs\*.txt`, `snapshots\**` |
| IDE logs and state | Yes | `%APPDATA%\Kiro\logs\**\*.log`, `%APPDATA%\Kiro\User\globalStorage\state.vscdb`, workspace `state.vscdb` |
| Database server logs | Yes | `E:\MCP-FYP\.devtools\logs\postgresql.log` (last written 2026-12-24 01:43), `mongod.log` (01:58), `initdb.log`. None was written during P4-09 (19:48 to 19:55 local). |

**The Python and Host console output of the P4-09 run cannot be verified.** It was never persisted. This report does not claim those logs were clean.

### 1.2 Scan of everything that was persisted

The scanner loaded 24 known values from the protected and git-ignored files:
- 3 Host seed passwords;
- the internal service secret;
- the 2 Host JWT signing secrets;
- 18 database and cache URL passwords and other long setting values.

It also searched for these patterns:
- JWT-shaped strings, each checked by HMAC against the real Host keys to tell real tokens from test tokens;
- postgres, mongodb and redis URLs that embed a user and password, each checked against the known passwords;
- `$argon2id$` hashes;
- `SEED_*_PASSWORD=` assignments.

Each value was searched in its raw, JSON-escaped and UTF-16 forms.

- Files scanned: 2,028 (transcript, saved tool outputs, file snapshots, 2026-12-24 `%TEMP%` files, IDE logs and state databases, database logs).
- Files with any match: 116.

| Category | Matches | Assessment |
|---|---:|---|
| Host seed passwords | **0** | Not present in any persisted artifact |
| Internal service secret | **0** | Not present |
| Host JWT signing secrets | **0** | Not present |
| JWT signed with a real Host key (access or service token) | **0** | No real token persisted |
| Other JWT-shaped strings | 0 | |
| `SEED_*_PASSWORD=` assignments with a value | 0 | |
| `$argon2id$` hashes | 0 | |
| URLs with an embedded password | 700 in 115 files | **0** of them hold a real password. All are test fixtures, placeholders and examples: `.env.example`, `.env.scripts.example`, tests such as `test_settings.py`, `test_scripts_config.py` and `test_mcp_boundary.py` markers, and probe scripts. They recur in the transcript, file snapshots and IDE logs because those files were written or shown. |
| Other long setting values | 4, in `messages.jsonl` only | All are `REDIS_URL` (host `.env`). It is a loopback URL with no username and no password, so it is not a credential. Transcript lines 66, 1847, 2238 and 6664 (2026-12-22 to 2026-12-24, all before P4-09). |

Files with matches, by location (timestamps local):

| Location | Files | Last write | Categories |
|---|---:|---|---|
| `...\sess_04eabf86...\messages.jsonl` | 1 | 2026-12-24 20:25:55 | URL fixtures 229; `REDIS_URL` 4 |
| `...\sess_04eabf86...\tool-outputs\execute_pwsh-2c65f7c9.txt`, `...-f0d5959b.txt` | 2 | 2026-12-22 22:24:42 | URL fixtures 1 each |
| `...\sess_04eabf86...\snapshots\**` (test, example and script files) | 102 | 2026-12-23 to 2026-12-24 | URL fixtures only |
| `%TEMP%\dm_outage_probe.py`, `dm_t3_e501.py`, `dm_t3_envex.py`, `dm_tc_old.py` | 4 | 2026-12-24 | URL fixtures only (markers and placeholders) |
| `%APPDATA%\Kiro\logs\20261213T130306\...\Kiro Logs.log` | 1 | 2026-12-14 00:12:56 | URL fixtures 3 |
| `%APPDATA%\Kiro\logs\20261222T175646\...\Kiro Logs.log` | 1 | 2026-12-23 08:49:16 | URL fixtures 24 |
| `%APPDATA%\Kiro\logs\20261223T100421\...\Kiro Logs.log` | 1 | 2026-12-24 20:25:55 | URL fixtures 87 |
| `%APPDATA%\Kiro\User\globalStorage\state.vscdb` | 1 | 2026-12-24 20:24:56 | URL fixtures 47 |
| `%APPDATA%\Kiro\User\workspaceStorage\0dff38d4...\state.vscdb` | 1 | 2026-12-24 20:23:44 | URL fixtures 9 |
| `E:\MCP-FYP\.devtools\logs\*` | 0 | | no match |

### 1.3 What the unpersisted consoles could have contained (code review)

This is a review of logging paths. It is not evidence that the consoles were clean.

- **Host:**
  - Request logs (`requestLogger.middleware.ts`, pino-http) record method, a PII-masked and secret-redacted URL, remote address and user agent. They never record the request body, so a login password is not in the request log.
  - pino redacts `req.headers.authorization`, `req.headers.cookie` and `res.headers["set-cookie"]`, and the keys `password`, `accessToken`, `refreshToken`, `token`, `secret` and `apiKey` at depths 1 to 3.
  - Login logs `login_succeeded` with user id and family id, or `login_failed` with a reason, never the password.
  - Seed output: with `SEED_*_PASSWORD` set, `seed.ts` prints `password from SEED_..._PASSWORD`, the variable name only. That variable was set for both seed runs.
- **Python:**
  - The service-token guard logs the rejection reason and correlation id only.
  - Tool and resource logs carry the tool, category, role and correlation id (tested in `tests/test_mcp_boundary.py`).
  - The redacting log formatter masks the configured database URLs and secrets.
  - The start-up summary prints database host and port without credentials.

## 2. Host database audit (`datamind_host`, read-only)

The session was read-only (`transaction_read_only = on`). Database time at the audit was 2026-12-24 15:27:48 UTC.

### 2.1 Users

| Email | Role | Active | Created (UTC) | Password stored as |
|---|---|---|---|---|
| `admin@datamind.com` | ADMIN | yes | 14:50:35 | argon2id hash |
| `analyst@datamind.com` | DATA_ANALYST | yes | 14:50:35 | argon2id hash |
| `viewer@datamind.com` | VIEWER | yes | 14:50:36 | argon2id hash |

These are exactly the three seeded accounts, with no other user. `updated_at` equals `created_at`, so the second seed run changed nothing. ADMIN was never used to log in.

### 2.2 Sessions and audit records

| # | Session | User | Created (UTC) | Status | Audit rows (same trace id) | Origin |
|---|---|---|---|---|---|---|
| 1 | `a1b5fbe2` | analyst | 14:53:00.729 | COMPLETED (0.62 s) | `get_customer_metrics` SUCCESS 34 ms; `search_activity_logs` SUCCESS 110 ms | Run 1: output not returned to the agent; the script stopped at the faulty `_id` check before the VIEWER step |
| 2 | `c49fd66b` | analyst | 14:53:03.409 | COMPLETED (0.04 s) | both tools SUCCESS (19 ms, 12 ms) | Run 2: same as run 1 |
| 3 | `2acf0765` | analyst | 14:53:16.170 | COMPLETED (0.06 s) | both tools SUCCESS (23 ms, 17 ms) | Run 3: output captured; stopped at the same check (traceback recorded in the transcript) |
| 4 | `d09ecea0` | analyst | 14:53:50.035 | COMPLETED (0.08 s) | both tools SUCCESS (26 ms, 12 ms) | Run 4: the fixed script, analyst step |
| 5 | `431f5216` | viewer | 14:53:50.205 | COMPLETED (0.05 s) | `get_customer_metrics` SUCCESS 18 ms | Run 4, viewer step; the Host withheld `search_activity_logs` for VIEWER |

- All five sessions hold the same masked question: "Show enterprise customers and their recent login activity".
- There are 9 audit rows in total, all SUCCESS and all linked to a session (0 orphans). None has an error text, and no audit parameter contains an `@`.
- The extra sessions (#1 to #3) are repeated successful runs of the same test. Each completed, and each wrote exactly the two expected tool rows. They contain no failed, denied or partial calls.

### 2.3 Tokens

| Token | Count | State at 15:27 UTC |
|---|---:|---|
| Access tokens (stateless JWT, `JWT_ACCESS_EXPIRES_IN=15m`) | 5 issued, 14:53:00 to 14:53:50 | **All expired** (at the latest by 15:08:50). None was stored in the database or any persisted artifact (0 real-key JWTs found). |
| Refresh tokens (`refresh_tokens`, `JWT_REFRESH_EXPIRES_IN=7d`) | 5 rows, one family each (one per login: analyst 4, viewer 1) | **All 5 active**: not revoked, not rotated, expiring 2026-12-31 14:53 UTC. The database holds only SHA-256 hashes. The plain tokens existed only as `httpOnly` cookies in the cookie jar of the test script's HTTP client, in memory, and were lost when the script exited. 0 found in persisted artifacts. |

## 3. Credential exposure assessment

### 3.1 Host seed passwords

- **Stored:** only in `E:\MCP-FYP\.devtools\secrets\host-seed.env`, outside the repository. Its ACL has 1 entry (the current user), with inheritance removed. Last written 2026-12-24 19:48:45; not modified since.
- **Where they travelled:**
  - the seed child process environment (two runs);
  - the memory of the live-run script;
  - the JSON body of `POST /api/v1/auth/login` over loopback HTTP (`127.0.0.1:4000`), five times.
  - They were never on a command line.
- **Evidence:** 0 occurrences in 2,028 persisted files, including the full session transcript, IDE logs and state, and database logs.
- **Not verifiable:** the two unpersisted consoles and the discarded output of the first seed run. By code review, none of these paths prints the password.

**Conclusion:** the available evidence does not indicate that the seed passwords were exposed. Because the consoles cannot be verified, exposure cannot be ruled out completely.

### 3.2 Tokens and service secrets

- No real access token, refresh token, service token or signing secret was found in any persisted artifact.
- The access tokens have expired.
- The refresh tokens are valid until 2026-12-31. Using one would need the plain token, which was never persisted.

### 3.3 Recommendation

| Item | Recommendation | Why |
|---|---|---|
| Seed password rotation | **Not required on the evidence. Optional as a precaution** | 0 persisted occurrences, and no logging path prints them. Risk is limited to unverifiable, already-closed local consoles on a single-user development machine, for local-only development accounts on loopback. The seed never changes an existing account, so rotation needs a deliberate path: a password-change feature (not in the Host yet; admin user management is P6-07), or deleting and re-seeding the three accounts, which removes their sessions and audit rows through the cascade. Either needs separate authorisation. |
| Refresh-token revocation | **Recommended as hygiene, low priority** | The 5 active tokens are orphaned (their holder process has exited), unusable without the never-persisted plain values, and expire by themselves on 2026-12-31. Revoking them (set `is_revoked`) or letting them expire are both acceptable. Revocation is a Host record change and needs separate authorisation. |
| Extra sessions and audit rows | **Keep** | They are truthful records of real successful runs. Deleting audit records would weaken the audit trail. |
| Service and JWT secrets, database passwords | **No action** | 0 occurrences anywhere. |

## 4. Process improvements for later live runs

1. Run background servers with stdout and stderr redirected to files under `%TEMP%`, scan those files with the counting scanner before reading them, and record the result. That would have made the P4-09 consoles verifiable.
2. Stop a live script at the first failed check before it opens a new session, or reuse one login, to avoid extra sessions and refresh tokens.
3. Decode child-process output as UTF-8 with replacement in every wrapper (already fixed in the seed wrapper).
4. Before any shared or demo environment, use fresh, separately managed seed credentials and set `AUDIT_STRICT` and `NODE_ENV=production`. The seed then requires explicit passwords.

## 5. Preservation

- No change to application code, database schemas, migrations, roles, credentials, the frozen contract (SHA-256 `df6b40b0...4fdf0`), Host records or the protected secrets file.
- No Phase 5 work and no GitHub operation.
- This report is the only file added. It is not committed.
