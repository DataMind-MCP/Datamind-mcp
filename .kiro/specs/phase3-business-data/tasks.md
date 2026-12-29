# Implementation Plan

## Overview

This plan implements the spec `phase3-business-data` on the local branch `feat/phase3-data`. It covers the P2-02 approval record, the extension of the P3-01 provisioning, and the tasks P3-02 to P3-07 and P3-09 to P3-12, followed by a final gate and report. P3-01 and P3-08 stay Completed and are reused, not rebuilt. P2-08 stays Completed with its readiness evidence. Contract v1.1.0 does not change.

W-08 applies to every step: local commits only, no `git fetch`, `pull`, `push`, pull request, GitHub Actions run, or IDE publish/sync action, and no change to `main`. No history rewrite, no `--amend`, no `reset --hard`, no branch deletion. The stop rule: when the final report (task 17) is delivered, work stops. No Phase 4 code or files are created until the Project Owner authorises Phase 4.

Working rules that apply to every task:

- Order follows the dependency graph. P3-05 also depends on P3-04, and P3-11 also depends on P3-07 (the two corrections of Requirement 3). A task starts only when every task id in its "Depends on" cell is Completed.
- Every task that adds or changes a Python module or script under `server/` adds unit tests that run without a database, then runs the Quality_Gate from `server/` with the project virtual environment: `black --check --diff .`, `flake8 .`, `mypy`, `pytest`. All four must exit 0 in the same run on the committed working tree. After 3 failed fix-and-re-run attempts the task is marked Blocked, and the Project Owner is told. Fixes never delete tests, add skip markers, or add `noqa`, `type: ignore` or configuration exclusions unless the reason is recorded in `PROGRESS_LOG.md`.
- Tests are not optional. Destructive integration tests run only through the allowlist harness on `datamind_business_test` and `datamind_activity_test` with Test_Role_Set credentials. They skip with named variables when a variable is missing. Nothing destructive ever touches `datamind_host`, `datamind_business` or `datamind_activity` except the one explicit, confirmed dev-store reset in task 10.
- Figures written to any planning document are copied from command output, together with the command that printed them. No estimate is written as a result.
- Evidence and commits: a task is marked Completed in `TASK_BREAKDOWN.md` only after its acceptance check passed, `PROGRESS_LOG.md` holds the commands and their real results, and the work is committed locally. The commit SHA cannot sit inside the commit it names. Each task therefore ends with (a) the work commit, then (b) a small follow-up commit that adds the SHA to the `PROGRESS_LOG.md` entry and ticks this file's boxes. The one exception is task 1, whose planning-document commit must hold no other file (Requirement 2.10). Its SHA is recorded in the first commit of task 2 instead.
- Commit messages name the task id (for example `P3-03: ...`). Only specific files are staged by name. Each commit is checked with `git diff --cached --stat` before it is made.
- If a task cannot proceed because of a condition outside its dependencies (a missing Project Owner decision, an unavailable local database), the task is marked Blocked in `TASK_BREAKDOWN.md` with the blocker named, and the Project Owner is told.

## Tasks

- [x] 1. P2-02 Approval recording and Phase 3 re-status
  - [x] 1.1 Objective, scope, files and dependencies
    - Objective: record the Project Owner's approval of D1 to D10 exactly as documented (approval date and freeze date 2026-12-23), propagate it to every document that states approval status, correct two dependencies, and re-status P3-02 to P3-12. Documentation only. No code, no database.
    - Depends on: P2-01 (Completed). P3-01, P3-08 and P2-08 stay Completed and their evidence text is not edited.
    - Files expected to change: `CONTRACT_DECISIONS.md`, `docs/contracts/README.md`, `docs/DataMind_Agent_Handoff_Brief.md` (section 3, line 41 status text, R2 row), `docs/DataMind_Owner_Handoff_Brief.md` (R2 note), `docs/data/local-setup.md` (approval sentence), `IMPLEMENTATION_PLAN.md` (prerequisites, dependency graph, risk R2 row, P4-06 scope text), `TASK_BREAKDOWN.md`, `PROGRESS_LOG.md`.
    - Files that must NOT change: `docs/contracts/mcp-tool-contract.json`, any other file, FC-01 to FC-05 text and labels, dated historical `PROGRESS_LOG.md` entries.
    - Acceptance: Requirements 1, 2 and 3 pass as checked in 1.4, 1.7 and 1.8. P2-02 is Completed only after the stale-approval search finds zero stale matches.
    - _Requirements: 1.1, 1.8, 2.3, 3.9, 3.10_
  - [x] 1.2 Record the W-08 git-state snapshot (local commands only)
    - Run `git rev-parse main feat/phase3-data` and `git for-each-ref refs/heads refs/remotes --format="%(refname) %(objectname)"` (also `develop` if it exists). Record the SHAs and the commands in `PROGRESS_LOG.md`.
    - Read the IDE user setting `git.autofetch` from the IDE user settings file. Record its value. If it is not `false`, report it to the Project Owner as a W-08 risk. Change no user-level setting unless the Project Owner says so. Continue with local commits regardless.
    - Record as a fact, not as a stop condition, that `feat/phase3-data` already has the upstream `origin/feat/phase3-data` at `d981059` from an earlier IDE publish action. Leave the upstream configuration unchanged. Run no remote operation against it.
    - Keep the recorded remote-tracking SHAs. Compare them again at every checkpoint and in task 17. If one changed, record the changed refs and the reflog entry, tell the Project Owner, do not undo it with a remote operation, and base no work on the changed ref.
    - _Requirements: 19.1, 19.2, 19.3, 19.4, 19.5, 19.6, 19.7_
  - [x] 1.3 Commit the spec files in their own local commit
    - Check `git status --short` and `git diff --cached --stat` first. Nothing else may be staged.
    - Stage by name: `.kiro/specs/phase3-business-data/requirements.md`, `design.md`, `tasks.md`, `.config.kiro`. Commit on `feat/phase3-data` only, for example `docs(spec): add phase3-business-data spec (W-08, local)`. Do not push.
    - This commit stays separate from the approval commit of 1.10.
    - _Requirements: 19.1, 19.2, 19.9_
  - [x] 1.4 Edit `CONTRACT_DECISIONS.md` to record the approval
    - Header Status field: approved and frozen. Section 1 summary table: D1 to D10 approved on 2026-12-23.
    - Approval_Record (section D2): fill all three rows with 2026-12-23 in the "Approved by the Project Owner (date)" column, role only, no personal name and no signature. Row "contract v1.1.0 (`mcp-tool-contract.json` + `contracts/README.md`)": version 1.1.0, freeze date 2026-12-23, status "Approved, frozen". Rows "decisions D3 to D9 (document version 1.1)" and "decision D10 (REST contract draft 1)": status "Approved", freeze-date cell "n/a".
    - Change the label "Final proposed decision." to "Approved decision (2026-12-23)." in each of D1 to D10. Change each "Approval required." paragraph of D1 to D10 to an approved record that states 2026-12-23. No other word of any decision changes.
    - Add the W-08 note to the D2 text: the approval is recorded through a feature-branch pull request, under W-08 it is recorded locally on `feat/phase3-data`, and the pull request is deferred until after Phase 6.
    - Record that FC-04 is not adopted, and that under D3 unknown customer ids and customers already churned at the As_Of_Date are returned in `not_found`.
    - Record the D8 academic supervisor confirmation as "pending, required only if the academic programme requires it". Write no supervisor name, signature, date or approval.
    - Leave FC-01 to FC-05 (section 13) unchanged and unapproved.
    - If the Project Owner has not given a name, signature or date for a field, keep the `__________` placeholder and report the field to the Project Owner.
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 1.8, 1.11_
  - [x] 1.5 Propagate the approval to the other documents
    - `docs/contracts/README.md`: status line says contract v1.1.0 was approved on 2026-12-23 and frozen on 2026-12-23.
    - `docs/DataMind_Agent_Handoff_Brief.md`: section 3 states the approval date and freeze date; line 41 "Status: exported only, not frozen" becomes the approved and frozen status; the R2 risk row matches the Approval_Record.
    - `docs/DataMind_Owner_Handoff_Brief.md`: R2 note and any current-status statement match the Approval_Record.
    - `docs/data/local-setup.md`: approval sentence matches the Approval_Record.
    - `IMPLEMENTATION_PLAN.md`: prerequisites, dependency graph (shows P3-04 before P3-05 and P3-07 before P3-11), risk R2 row, and P4-06 scope text (masking removed because the Customer_Service delivers it in Phase 3; MCP-boundary validation, limits and safe error mapping stay).
    - `PROGRESS_LOG.md`: current decision register shows D1 to D10 approved, blocker text no longer names P2-02, and a new dated entry is added. Entries dated before 2026-12-23 are not changed.
    - Section labels and the not-approved status of FC-01 to FC-05 stay unchanged in every document.
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 3.3, 3.4_
  - [x] 1.6 Edit `TASK_BREAKDOWN.md` dependencies, scope and statuses
    - Change exactly two "Depends on" cells: add P3-04 to P3-05, and add P3-07 to P3-11. Change no other "Depends on" cell. Record each change and its reason in `PROGRESS_LOG.md` (P3-05 loads data under privileges that P3-04 defines; P3-11 runs on a dataset built by the P3-07 Reset_Command). Update the dependency graph in this file and in `IMPLEMENTATION_PLAN.md`.
    - Remove masking from the P4-06 scope text. Keep MCP-boundary validation, limits and safe error mapping. No weight changes.
    - Do not mark P2-02 Completed yet. That happens in 1.8, after the stale search in 1.7 reports zero stale matches.
    - _Requirements: 3.2, 3.3, 3.4, 3.5_
  - [x] 1.7 Verification: contract unchanged, permitted diff classes, stale-approval search
    - Run `git diff --exit-code -- docs/contracts/mcp-tool-contract.json`. It must exit 0 with no output. Record the command and result in `PROGRESS_LOG.md`.
    - Run `git diff -- CONTRACT_DECISIONS.md`. Record it. Every hunk must belong to a permitted line class: header Status, section 1 status entries, "Final proposed decision." labels, "Approval required." paragraphs, Approval_Record rows, the W-08 note on D2, the FC-04 and D3 `not_found` record, the D8 supervisor-confirmation record. Revert any other change, re-run the diff, and keep P2-02 not Completed until both diffs pass.
    - Search, case-insensitively, the distinct files of the nine named documents (the six Planning_Documents and the three Approval_Scope_Documents; the Agent brief is in both lists, so the distinct file count is eight) for the terms "proposed", "unapproved", "not approved", "pending approval", "awaiting approval", "not frozen", "blocked by P2-02" and "Final proposed decision". Example: `Select-String -Path CONTRACT_DECISIONS.md,docs\contracts\README.md,docs\DataMind_Agent_Handoff_Brief.md,docs\DataMind_Owner_Handoff_Brief.md,docs\data\local-setup.md,IMPLEMENTATION_PLAN.md,TASK_BREAKDOWN.md,PROGRESS_LOG.md -Pattern 'proposed|unapproved|not approved|pending approval|awaiting approval|not frozen|blocked by P2-02|Final proposed decision'`.
    - Record the command, the match count and each match's file and line. Classify each match. A match is stale only when it states a current status of D1 to D10, contract v1.1.0 or P2-02, or is "Final proposed decision" inside a D1 to D10 section. FC-01 to FC-05 labels and dated historical log entries are excluded, each with its reason recorded.
    - If any match is stale, correct it and repeat the search, recording every repeat. After three consecutive searches that each find stale text, stop, keep P2-02 not Completed, and report the remaining matches with file and line to the Project Owner.
    - _Requirements: 1.9, 1.10, 1.12, 2.5, 2.6, 2.8, 2.9_
  - [x] 1.8 Mark P2-02 Completed, re-status Phase 3, recalculate progress
    - Only after 1.7 reports zero stale matches and both diffs pass: set P2-02 to Completed with the evidence text (approval date, freeze date, diff and search results).
    - Remove every "blocked by P2-02" reference from P3-02, P3-03, P3-04, P3-05, P3-06, P3-07, P3-09, P3-10, P3-11 and P3-12. Set no Phase 3 task to Blocked because of P2-02.
    - Re-status by real dependencies: P3-02 Not Started (P2-02 Completed). P3-03 Not Started (P3-02). P3-04 Not Started (P3-03). P3-05 Not Started (P3-02, P3-03, P3-04). P3-06 Not Started (P3-05). P3-07 Not Started (P3-05, P3-06). P3-09 Not Started (P3-03, P3-04). P3-10 Not Started (P3-06). P3-11 Not Started (P3-07, P3-09). P3-12 Not Started (P3-07, P3-10). Each Status cell names its not-Completed dependencies. Use In Progress only if the branch already holds work for the task.
    - Keep P3-01 and P3-08 Completed with their existing evidence text unchanged.
    - In the same edit update "Last updated", the Phase 3 and complete-project rows of the progress summary, and the status counts line. Recompute progress as completed points divided by total points, to one decimal place. Check that the counts equal the number of tasks with each status in the status tables.
    - _Requirements: 2.7, 3.1, 3.5, 3.6, 3.7, 3.9, 3.11, 20.8_
  - [x] 1.9 Tests and security checks for this documentation task
    - Tests: there is no code. The checks in 1.7 and `git diff --cached --stat` act as the tests. Re-run the stale search once more on the staged state.
    - Security: confirm that no password, URL with credentials, name, signature or personal value was added. Run `git diff --cached` and read it. Confirm that only the eight listed files are staged.
    - _Requirements: 1.8, 1.9, 2.10, 18.1_
  - [x] 1.10 Documentation and progress record, then commit the approval documents locally
    - `PROGRESS_LOG.md` entry: commands run (`git diff --exit-code ...`, the contract diff, each stale search with counts and classifications), real results, the W-08 snapshot of 1.2, and the decision register. State that the commit SHA is recorded in the first commit of task 2, because this commit may hold no other file.
    - Commit on `feat/phase3-data` in exactly one local commit that holds only the eight planning and scope documents, for example `P2-02: record approval of D1-D10 and re-status Phase 3 (W-08, local)`. `docs/contracts/mcp-tool-contract.json` stays unchanged. No push, no GitHub operation.
    - _Requirements: 2.10, 3.8, 19.1, 19.2, 20.5, 20.6_

- [x] 2. P3-02 Data dictionary and dataset specification (D5 to D8)
  - [x] 2.1 Objective, scope, files and dependencies
    - Objective: write `docs/data/data-dictionary.md` and `docs/data/dataset.md` so that migrations, generator and repositories implement one agreed definition. Documentation only, no code.
    - Depends on: P2-02 (Completed). Set P3-02 to In Progress when work starts.
    - Files expected to change: `docs/data/data-dictionary.md` (new), `docs/data/dataset.md` (new), `TASK_BREAKDOWN.md`, `PROGRESS_LOG.md` (also records the SHA of the task 1 commit).
    - Acceptance: the review checklist of 2.5 holds one pass entry per criterion 4.1 to 4.21 and 4.25 before P3-03 starts. No conflict with D5 to D8 remains.
    - _Requirements: 4.22, 3.7_
  - [x] 2.2 Write `docs/data/data-dictionary.md`
    - Columns, types, nullability, ranges and the contract v1.1.0 mapping (or "not exposed") for the six Business_Tables from D7 section 9.2. Allowed values of every enum column.
    - Derived fields relative to the As_Of_Date: `tenure_months`, `monthly_spend`, `support_tickets_90d`, `last_login_days` (capped at 3,650), `contract_months`.
    - The `usage_score` formula: event types and weights, the constant `K`, rounding with ROUND_HALF_EVEN, the zero-event value, and clamping to 0 to 100. Status rules and Rule_V1 thresholds as in D7 section 9.3, with the statement that the Status_Rules module is their single implementation. "inactive" is derived and never stored.
    - The Active_Predicate (`end_date` inclusive, `cancelled_at` is the day the cancellation takes effect), its two implementations (Python reference in the Status_Rules module and the single SQL constant `ACTIVE_ON_DATE_SQL` in `server/app/domain/sql_fragments.py`), and the two drift tests.
    - The subscription lifecycle (renewal, upgrade and downgrade close and open rows; cancellation sets `cancelled_at`; exactly one `billing_update` per change), `subscriptions.status` agreement, and the at-most-one-active invariant.
    - The windows table: 90-day window (A − 90 days < d ≤ A), 30-day window (A − 30 days < d ≤ A), `last_login_days`, nothing after A counted, signup `date_range` inclusive on both bounds.
    - Event metadata keys, value types and allowed values per Contract_Event_Type, the D6 metadata rules (keys of at most 64 code points, no minimum, any characters, no narrowing), decimal128 `amount`, UTC BSON dates, and the D5 `user_id` to `customer_id` mapping.
    - Masking rules (Masked_Email, contact-name shortening, single-word name, whitespace collapse, empty name refused by a `CHECK`).
    - Canonical CSV and JSONL column order and format. The numeric policy: `Decimal`, ROUND_HALF_EVEN named explicitly, rounded once at the persistence or serialisation boundary, SQL never rounds. The constraint list of design 3.1.2.
    - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.7, 4.8, 4.14, 4.15, 4.16, 4.17, 4.18, 4.20, 4.25_
  - [x] 2.3 Write `docs/data/dataset.md`
    - Generator_Parameters with type, default and range: seed 0 to 4,294,967,295; customer count default 2,000, range 1 to 100,000; `as_of_date` default the current UTC date. State that `HISTORY_MONTHS` = 24 is a versioned constant bound into `generator_version` and recorded as `history_months`, not a parameter. State the 100,000 safeguard and natural id widening (no 9,999 limit).
    - The churn label from D8 (Snapshot_Date T = As_Of_Date − 90 days, 90-day horizon, eligibility, `churned_within_90d`, exclusion of customers churned on or before T). The seven leakage controls, numbered 1 to 7, with the excluded feature sources.
    - The synthetic-data statement. The Dataset_Checksum recipe (per-file SHA-256 lines in the fixed order, business part and activity part, manifest and any time excluded). Id formats and numeric Id_Sequence sort order. Canonical file formats.
    - The structural churn hazard: the enumerated inputs (Latent_Risk, plan tier, industry, contract renewal timing, seeded noise), `churned_at` produced only by the hazard process, Latent_Risk never written anywhere, statistical leakage checks deferred to P5-01.
    - A "Realised figures" section that says "none yet" until task 8 fills it from script output.
    - _Requirements: 4.9, 4.10, 4.11, 4.12, 4.13, 4.19, 4.20, 4.21, 4.25_
  - [x] 2.4 Consistency checks against the approved sources (tests for this documentation task)
    - Compare every enum list and threshold in both documents with `CONTRACT_DECISIONS.md` D5 to D8 and, read only, with `docs/contracts/mcp-tool-contract.json`. Use `Select-String` or a read of the files. Record each comparison.
    - If a conflict with an approved decision is found, change the document to match the decision, record the conflicting text, the decision section and the correction in `PROGRESS_LOG.md`, and report it to the Project Owner.
    - If a D5 to D8 value or rule seems to need a change, keep the approved value, record the proposed change as not approved, and apply it only after the Project Owner approves it.
    - _Requirements: 4.23, 4.24_
  - [x] 2.5 Review checklist recorded in `PROGRESS_LOG.md` before P3-03 starts
    - One entry per criterion of 4.1 to 4.21 and 4.25, each with pass or fail and a pointer to the section of the document that satisfies it. P3-03 is not marked In Progress until every entry passes.
    - _Requirements: 4.22_
  - [x] 2.6 Security checks
    - Neither document holds a credential, a real person's data, or a real company name. Both state that the data is synthetic and that metrics on it do not estimate real-world performance.
    - _Requirements: 4.12, 18.1_
  - [x] 2.7 Documentation and progress updates, then commit locally
    - `TASK_BREAKDOWN.md`: P3-02 Completed with evidence (the review checklist result and the commit), "Last updated", summary rows and counts recalculated, weights unchanged. `PROGRESS_LOG.md`: dated entry with the commands run, real results, and the SHA of the task 1 approval commit (the SHA could not be written in that commit).
    - Commit "Commit locally on feat/phase3-data (no push, W-08)": stage the four files by name, commit with `P3-02: ...` in the message, then a follow-up commit that adds this commit's SHA to the log entry and ticks the boxes in this file. No push.
    - _Requirements: 3.8, 19.1, 19.2, 20.5, 20.6, 20.8_

- [x] 3. Provisioning extension and credential separation (extends P3-01, no new task id, no weight change)
  - [x] 3.1 Objective, scope, dependencies and integration reason (written first)
    - Objective: extend `scripts/dev-db/provision.py` (and `.ps1` comments only) so that the MongoDB DDL user, the dedicated test databases and the Test_Role_Set, role-level settings and the git-ignored script credentials file exist before migration 0002 names all eight PostgreSQL logins. P3-01 stays Completed and its TASK_BREAKDOWN evidence text is not edited. The new evidence goes to `PROGRESS_LOG.md` only.
    - Depends on: P3-01 (Completed), P2-02 (Completed). Needed by: P3-03, P3-04, P3-06 and the test harness.
    - Before any edit, write the integration reason in `PROGRESS_LOG.md`: verify checks 8 and 15 ("no tables yet", "no collections yet") cannot stay true after P3-03 and P3-05; P3-06 needs `activity_owner`; P3-04 needs role settings; Requirements 21 and 25 need test databases with their own roles; script URLs leave `server/.env`; idempotence needs "do not reset a password that already works".
    - Record a baseline before editing: `py -0p`, `powershell -ExecutionPolicy Bypass -File scripts\dev-db\status.ps1 -Verify` (15 checks), and a SHA-256 of `server/.env`, `host/.env` and the devtools secrets file (hashes only, never contents).
    - **Answered by the Project Owner (2026-12-23):** no cluster-wide PUBLIC `CONNECT` change. Do not revoke on `template1`; leave the P3-01 revoke on `postgres` as it is. Isolate with per-database permissions, explicit allowlists and test-target guards, and document that test logins can still open a session on `template1`.
    - _Requirements: 20.7, 21.1, 3.9_
  - [x] 3.2 Extend `provision.py`: secrets, roles, databases, role settings
    - `SECRET_KEYS`: add `MONGO_OWNER_PASSWORD`, `PG_TEST_OWNER_PASSWORD`, `PG_TEST_LOADER_PASSWORD`, `PG_TEST_SCORING_PASSWORD`, `PG_TEST_ANALYTICS_PASSWORD`, `MONGO_TEST_OWNER_PASSWORD`, `MONGO_TEST_LOADER_PASSWORD`, `MONGO_TEST_READER_PASSWORD`. Every test secret is generated independently. `ensure_secrets` keeps unknown lines below the `# ---- derived` marker.
    - `PG_ROLES`: add `datamind_test_owner`, `datamind_test_loader`, `datamind_test_scoring`, `datamind_test_analytics_ro` with `LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS`. Development roles unchanged.
    - `PG_DATABASES`: add `datamind_business_test` owned by `datamind_test_owner`, `CONNECT` for the four test roles only, revoked from PUBLIC and from every development role. Revoke `CONNECT` on `datamind_business_test` from the development roles explicitly. Per the Project Owner's answer in 3.1, no revoke on `template1` is added and the P3-01 revoke on `postgres` stays as it is. The superuser and the Host login (explicit `CONNECT` on `datamind_host`) stay unaffected.
    - `MONGO_DATABASES = {db: {user: (secret_key, role)}}`: `datamind_activity` with `activity_owner` (`dbAdmin`), `activity_loader` (`readWrite`), `activity_reader` (`read`); `datamind_activity_test` with `activity_test_owner` (`dbAdmin`), `activity_test_loader` (`readWrite`), `activity_test_reader` (`read`), each with `authSource` equal to its database. No user appears in two databases.
    - `apply_role_settings`: per database with `ALTER ROLE ... IN DATABASE ...`, composed with `psycopg.sql` (`sql.Identifier` for names, `sql.Literal` for constant values, `search_path` as a constant). Analytics roles: `default_transaction_read_only = on`, `statement_timeout` 5000 ms. All four business roles of each set: `search_path` `public, pg_catalog`. Owner, Loader and Scoring roles get no read-only default and no timeout. Issue no statement when `pg_db_role_setting` already holds the wanted list. Role-level settings are never applied by a migration file.
    - A role password is set only when the role is new or a login with the stored password fails. `ensure_mongo_user` creates a user, or updates it only when its roles differ or authentication with the stored password fails.
    - New command `state-digest`: prints one SHA-256 over non-secret state and credential hashes (role attributes, `pg_db_role_setting`, database owners and ACLs, Mongo `usersInfo` with `showCredentials`). It prints only the digest.
    - `ping`: also connects as each development role to `datamind_business`, each test role to `datamind_business_test`, each development Mongo user to `datamind_activity`, each test user to `datamind_activity_test`. It prints no values.
    - The Provisioning_Administrator is used for nothing new except the role settings.
    - _Requirements: 21.2, 21.3, 21.7, 21.8, 6.5, 6.16, 6.17, 9.8_
  - [x] 3.3 Credential files, `.gitignore`, examples
    - `write_env`: `server/.env` keeps `BUSINESS_DB_URL`, `MONGODB_URI`, `MONGODB_DB` only. `BUSINESS_DB_LOADER_URL`, `BUSINESS_DB_SCORING_URL` and `MONGODB_LOADER_URI` are removed with a new `remove` argument of `update_env_file`. `host/.env` keeps `DATABASE_URL` only.
    - `server/.env.scripts` is created from an in-code template or updated in place (user lines kept). It holds `BUSINESS_DB_OWNER_URL`, `BUSINESS_DB_LOADER_URL`, `BUSINESS_DB_SCORING_URL`, `MONGODB_OWNER_URI`, `MONGODB_LOADER_URI` and the Destructive_Test_Variables, which carry Test_Role_Set credentials only, including `DATAMIND_DESTRUCTIVE_TEST_TARGETS=datamind_business_test,datamind_activity_test`. The devtools secrets file gets the same names in its derived section.
    - `update_env_file` computes the new text first, writes only when it differs, calls `assert_git_ignored` for each path before writing, and writes atomically with `os.replace`. Nothing prints a URL. The print line lists variable names only.
    - `.gitignore`: add `server/.env.scripts`, the negation `!server/.env.scripts.example`, and `server/data/` (covers `server/data/generated/` and its temporary siblings).
    - Create the committed placeholder `server/.env.scripts.example` with every variable name of design 5.1 and `<placeholder>` values that differ from every real value. Update `server/.env.example` (script URL comments removed, pointer to `.env.scripts.example`).
    - The runtime `Settings` class is not changed and never opens `server/.env.scripts`.
    - _Requirements: 21.4, 21.5, 18.1, 18.2, 18.6, 7.20_
  - [x] 3.4 Extended verify checks (count as printed; 30 on 2026-12-23)
    - Keep the 15 existing checks. Replace check 8 ("`datamind_business` has no schemas or tables yet") and check 15 ("`datamind_activity` has no collections yet") with strict allowlists. Business databases (`datamind_business` and `datamind_business_test`, each separately): only schema `public` and, inside it, only the six Business_Tables, `migration_history`, `customer_metrics_id_seq`, and the indexes and constraints in the constant `EXPECTED_BUSINESS_OBJECTS`, all owned by that database's Owner_Role. An unexpected table, view, materialised view, function, sequence, type or schema fails. A subset (including an empty database) passes. Activity databases (each separately): only the collection `activity_events`; an unexpected collection fails; an absent database passes.
    - Add the 10 new checks of design 4.5: role settings in `pg_db_role_setting`; real sessions as each analytics role show read-only on, 5 s timeout and the pinned `search_path` (and each Owner_Role shows no read-only default and timeout 0); every MongoDB application user holds exactly one role on its own database; no application role is a superuser (now over the test roles too); the test databases exist, `datamind_business_test` owned by `datamind_test_owner` and closed to PUBLIC; `server/.env` and `host/.env` hold none of the script or destructive variable names; no tracked file contains any secret value (counts printed only); `server/.env.scripts` is git-ignored; PostgreSQL role-set isolation by `has_database_privilege` over every `datallowconn` database; MongoDB role-set isolation by `usersInfo`.
    - Every check prints PASS or FAIL and a name, never a value. A failed step exits non-zero with a message naming the step.
    - `.ps1` files: change comments only ("creates login roles, users and empty databases only" becomes accurate for the P3-01 part, and a line points to `migrate`). `start.ps1` and `stop.ps1` are untouched.
    - _Requirements: 21.6, 21.8, 21.10, 21.11, 6.17_
  - [x] 3.5 Unit tests (no database where feasible)
    - `tests/test_provision_helpers.py`: loads `scripts/dev-db/provision.py` with `importlib`. Tests `update_env_file` (remove, create, idempotent second run writes nothing), URL builders (output never printed), role-setting comparison on fakes (no statement when equal), password-change rule on fakes, and the allowlist logic with fake catalogs: an extra table, view, materialised view, function, sequence, type, schema or collection fails; a subset passes.
    - `tests/test_settings_script_vars.py`: builds `Settings` with every script variable present in the environment and asserts that `safe_summary()` and `secret_values()` are unchanged, and a second test searches `app/` for the string `.env.scripts` and expects no hit.
    - The test that `EXPECTED_BUSINESS_OBJECTS` equals the names parsed from `0001_business_schema.sql` is added in task 5, when that file exists.
    - _Requirements: 20.1, 21.7, 21.10, 18.2_
  - [x] 3.6 Live verification on the local servers
    - Run `powershell -ExecutionPolicy Bypass -File scripts\dev-db\init.ps1` twice. Record the `state-digest` output and the SHA-256 of each env file before and after. Second run must change nothing (equal digests, equal file hashes) and exit 0.
    - Run `powershell -ExecutionPolicy Bypass -File scripts\dev-db\status.ps1 -Verify`. Every check must PASS. Record the real check count printed (2026-12-23: 30) and the exit status.
    - With the server running as in P3-08, run `GET http://127.0.0.1:8000/health/ready` and record status 200. Re-run the existing P3-08 tests (`pytest tests/test_connections.py`).
    - `git check-ignore server/.env.scripts` reports the path as ignored. `git check-ignore -v server/.env.scripts.example` reports no match. `git check-ignore server/data/generated/x` reports the path as ignored.
    - _Requirements: 20.7, 21.5, 21.7, 21.9, 21.10, 7.20_
  - [x] 3.7 Security checks
    - Secret scan of every committable file and of the captured logs: search for each secret value (development and test) as a substring, in memory or with the provisioning verify check 7. Record counts only, never a value.
    - Confirm that no command printed a password, a full connection URL or a secret on success or failure, including a deliberately failed step.
    - Confirm least privilege: the Provisioning_Administrator is used only for the existing P3-01 steps and the role settings, and every new role and user holds exactly the roles of the design. No Development_Role_Set login has `CONNECT` on `datamind_business_test`, and no test login has `CONNECT` on `datamind_business`, `datamind_host` or `postgres`. `template1` keeps its default PUBLIC `CONNECT` (no cluster-wide change, Project Owner decision 2026-12-23); it is reported as a note, and isolation from it is not claimed.
    - _Requirements: 18.1, 18.4, 18.5, 21.2, 21.6, 21.8_
  - [x] 3.8 Quality_Gate and acceptance
    - From `server/`: `black --check --diff .`, `flake8 .`, `mypy`, `pytest`. All exit 0. Record each exit status and the printed summary line.
    - Acceptance: criteria 21.1 to 21.11 pass as shown by 3.5 to 3.7. Resolved (2026-12-23): `docs/data/local-setup.md` states the count printed by `status.ps1 -Verify` and the latest value.
    - _Requirements: 20.1, 20.2, 20.3, 20.4, 21.10_
  - [x] 3.9 Documentation and progress updates
    - `docs/data/local-setup.md`: new users and databases, the credential split, the changed meaning of the two verify checks, the check count as agreed in 3.8, new commands (`state-digest`), the `server/.env.scripts` file and the corrected statements ("empty databases only", script URLs in `server/.env`).
    - `PROGRESS_LOG.md`: the integration reason, baseline and final digests, env-file hashes (hashes only), each command with exit status and real output lines, the Project Owner's answers. `TASK_BREAKDOWN.md`: no status change (P3-01 stays Completed with its evidence text unchanged).
    - _Requirements: 20.5, 20.6, 21.1, 21.10, 3.9_
  - [x] 3.10 Commit locally on feat/phase3-data (no push, W-08)
    - Stage by name: `scripts/dev-db/provision.py`, changed `.ps1` files, `.gitignore`, `server/.env.scripts.example`, `server/.env.example`, the new tests, `docs/data/local-setup.md`, `PROGRESS_LOG.md`. Check that `server/.env`, `server/.env.scripts` and the devtools file are not staged. Message names "P3-01 extension". Then the follow-up commit with the SHA. No push.
    - _Requirements: 19.1, 19.2, 19.4, 18.7_

- [x] 4. Checkpoint A: provisioning ready
  - Run the Quality_Gate from `server/` and `status.ps1 -Verify`. Confirm both exit 0. Compare the remote-tracking ref SHAs with the snapshot of 1.2.
  - Confirm that the Project Owner's answers (PUBLIC `CONNECT` on `postgres` and `template1`, check-count wording) are recorded. Ask the Project Owner if questions arise before P3-03 starts.
  - _Requirements: 19.7, 20.3, 21.9_

- [x] 5. P3-03 PostgreSQL migrations and Migration_Runner (D7)
  - [x] 5.1 Objective, scope, files and dependencies
    - Objective: versioned, forward-only SQL migrations for the six Business_Tables, and the Migration_Runner that applies them safely as the Owner_Role. Also the shared foundations this task needs: constants, the shared SQL fragment, the script core modules.
    - Depends on: P3-01 (Completed), P3-02 (Completed, with the review checklist recorded), task 3 (the Test_Role_Set and `.env.scripts` exist). Set P3-03 to In Progress when work starts.
    - Files expected to change: `server/app/domain/__init__.py`, `server/app/domain/constants.py`, `server/app/domain/sql_fragments.py` (holds `ACTIVE_ON_DATE_SQL` and the numeric-id order fragment); `server/migrations/postgresql/0001_business_schema.sql`; `server/scripts/__init__.py`, `_cli_core.py`, `_config.py`, `_db.py`, `_report.py`, `migrate.py`; `server/mypy.ini` (`files = app, main.py, tests, scripts`); `server/pytest.ini` (`markers = destructive, final_gate`, the only change); `server/tests/integration/conftest.py` and test files listed below; `docs/data/data-dictionary.md` (advisory lock key); `TASK_BREAKDOWN.md`, `PROGRESS_LOG.md`.
    - Acceptance: Requirement 5 criteria 5.1 to 5.15 and 5.17 to 5.25 pass. Criterion 5.16 (the same files, including the privilege migration, on both databases) completes in task 6 with 0002.
    - _Requirements: 5.1, 5.16, 3.7, 20.1_
  - [x] 5.2 Shared domain foundations
    - `app/domain/constants.py`: enums, id patterns, event types, filter values (from contract v1.1.0), limits, window sizes, `HISTORY_MONTHS = 24`, `GENERATOR_VERSION` (includes the RNG identifier and `hist24`), `MONEY_ROUNDING = ROUND_HALF_EVEN`. Standard library only.
    - `app/domain/sql_fragments.py`: the single constant `ACTIVE_ON_DATE_SQL` parameterised on the date (`start_date <= %(d)s AND (end_date IS NULL OR end_date >= %(d)s) AND (cancelled_at IS NULL OR cancelled_at > %(d)s)` in the project's placeholder style) and the numeric id order fragment. Placeholders only, no formatting of caller values.
    - _Requirements: 4.15, 4.25, 7.4, 7.22_
  - [x] 5.3 Write `0001_business_schema.sql`
    - Six tables in schema `public` with the columns, types and nullability of the Data_Dictionary (`date` columns, `transaction_date` as `timestamptz(3)`, money `numeric(12,2)`, `customer_metrics.id` identity). No grants, no role names, no role settings in this file. LF endings only.
    - Primary keys on all six tables. Foreign keys: `subscriptions.customer_id`, `transactions.customer_id`, `customer_metrics.customer_id`, `churn_predictions.customer_id` to `customers.id`, and `transactions.subscription_id` to `subscriptions.id`. Unique `customer_metrics.customer_id`; primary key (`customer_id`, `model_version`) on `churn_predictions`.
    - `CHECK` constraints (named): the enum sets of 5.7, the id patterns of 5.8 (`customers.id` matches both `^CUST-[0-9]{4,}$` and `^[A-Za-z0-9_-]{1,64}$`; `^SUB-[0-9]{6,}$`; `^TXN-[0-9]{6,}$`; referencing columns match the same patterns), `subscriptions.status` consistent with `cancelled_at`, `end_date` not before `start_date`, `seats >= 0`, non-empty trimmed `contact_name`, `term_months` in {1, 12, 24, 36}, `monthly_price >= 0`, `usage_score` 0 to 100, `churn_probability` 0 to 1.
    - Indexes on `customers.segment`, `industry`, `region`, `status`, `created_at`, and on `customer_id` in `subscriptions` and `transactions` (and the `transactions.subscription_id` index named in design 4.5).
    - No exclusion constraint for the one-active-subscription rule (the checker and tests enforce it).
    - _Requirements: 5.1, 5.6, 5.7, 5.8, 5.9, 5.10, 5.11, 5.13_
  - [x] 5.4 Script core: `_cli_core.py`, `_config.py`, `_db.py`, `_report.py`
    - `_cli_core.py` (standard library only): `run_cli`, `ExitCode`, `ConfigError`, `CommandFailure`. A non-domain exception prints `error: unexpected failure (<ExceptionType>)` and exits 2, never a traceback.
    - `_config.py`: profiles `dev` and `test` with their variable tables (the `test` profile reads only `DATAMIND_DESTRUCTIVE_TEST_*`), `Credentials` (repr and str hide values; `require(role)` raises `ConfigError` naming the variable), precedence (process environment, `server/.env.scripts`, `server/.env` runtime names only, devtools secrets file), `parse_statement_timeout` (1,000 to 600,000, argument over environment variable, default 60,000, checked before any connection), `assert_business_target`, `assert_activity_target` (compare the name the server reports, not the URL).
    - `_db.py`: connect helpers, Maintenance_Session (`set_config('statement_timeout', %s, false)` with the value bound, on its own connection only), error mapping to a fixed vocabulary (`connection`, `authentication`, `timeout`, `permission`, `constraint`, `other`, the store name, and the SQLSTATE class for PostgreSQL).
    - `_report.py`: a reporter that passes each line through `redact_text(text, credentials.secrets())` from `app.security.redaction`. ASCII output only.
    - _Requirements: 5.12, 5.14, 5.24, 18.1, 18.3, 18.4, 18.5, 25.2, 25.9_
  - [x] 5.5 Write `scripts/migrate.py` (Migration_Runner)
    - CLI `python -m scripts.migrate [--profile dev|test] [--migrations-dir PATH] [--statement-timeout-ms N]`. Owner_Role credentials only. Exit codes 0, 1, 2 as in design 6.2.
    - Order of work: parse timeout; load credentials; connect (`connect_timeout=10`); `SET TIME ZONE 'UTC'`, `SET search_path = public, pg_catalog`, session timeout; check `current_database()` against the profile guard; refuse a database that holds a `users` or `_prisma_migrations` table (including `datamind_host`); advisory lock `0x444D4D4947` with a 10 s wait and the message "another migration is running"; idempotent `migration_history` bootstrap inside the lock; discover files and validate names (`^[0-9]{4}_[a-z0-9]+(_[a-z0-9]+)*\.sql$`), unique numbers, no `\r`; verify applied checksums and that no applied file is missing; refuse a pending file numbered below the highest applied; scan pending files for non-transactional statements (and `BEGIN`, `COMMIT`, `ROLLBACK`) before running any; apply each file in its own transaction together with its `migration_history` row; on error roll back, print file name and SQLSTATE class only, exit 1.
    - Forward-only: no down-migration and no rollback command. No role-level setting is changed.
    - Record the lock key in `docs/data/data-dictionary.md`.
    - _Requirements: 5.1, 5.2, 5.3, 5.4, 5.5, 5.12, 5.14, 5.15, 5.17, 5.18, 5.19, 5.20, 5.21, 5.22, 5.23, 5.24, 5.25_
  - [x] 5.6 Unit tests (no database)
    - `test_migrate_unit.py`: name pattern, duplicates, order rule, checksum, `\r` refusal, scanner cases (each forbidden statement, comments, strings, dollar quotes, transaction-control statements), error output has file and SQLSTATE class and no SQL text.
    - `test_migration_files.py`: file names, no role-setting statements, every table has a primary key, each constraint in 5.7 and 5.8 is present by name, `EXPECTED_BUSINESS_OBJECTS` in `provision.py` equals the names parsed from `0001_business_schema.sql`.
    - `test_scripts_config.py`: precedence, missing variable named, timeout parse (1,000, 600,000, 999, 600,001, non-integer), allowlist guards, test profile ignores development variables, no destructive variable maps to a development login (Requirement 25.9).
    - `test_scripts_output.py`: a marker string in a URL or password never appears in stdout, stderr or logs on any failure, no traceback, error vocabulary.
    - `test_sql_fragments.py` (text part): `ACTIVE_ON_DATE_SQL` holds only placeholders. `test_numeric_policy.py` (first part): no `round(`, `avg(`, `trunc(`, `::float` or money division in any SQL constant. The AST scan for drift test (a) of Requirement 4.15 is written now and passes for modules that do not exist yet.
    - _Requirements: 5.5, 5.17, 5.18, 5.23, 5.25, 4.15, 4.25, 18.4, 25.9, 20.1_
  - [x] 5.7 Integration harness and tests on `datamind_business_test`
    - `tests/integration/conftest.py`: the `targets` fixture reads the Destructive_Test_Variables, skips naming the missing variables, checks that `current_database()` ends in `_test` and is in `DATAMIND_DESTRUCTIVE_TEST_TARGETS`, and opens no destructive connection otherwise. Every destructive helper takes the fixture. Skip messages and tracebacks hold only variable and database names. The Health_Test_Variables and the existing `test_connections.py` stay unchanged.
    - `test_it_migrations.py` (marker `destructive`): apply from empty (exit 0, six tables, columns equal the Data_Dictionary); second run applies nothing and leaves `migration_history` and columns unchanged; failing file rolls back and adds no history row; checksum tamper refusal; missing applied file refusal; second Migration_Runner process while the advisory lock is held exits non-zero within 15 s with "another migration is running" and changes nothing; misnamed, duplicate-numbered and lower-numbered new files each refused naming the file; `CREATE INDEX CONCURRENTLY`, `VACUUM`, `CREATE DATABASE`, `ALTER SYSTEM` each refused before any pending file runs; refusal on a database holding `users` or `_prisma_migrations` and on a wrong database name.
    - `test_it_constraints.py`: one violating insert per enum, numeric and format `CHECK`, row count unchanged; foreign-key violations for each referencing table including `transactions.subscription_id`; each refused with the right error class.
    - After `migrate`, the catalog's object set EQUALS `EXPECTED_BUSINESS_OBJECTS` (not only a subset).
    - _Requirements: 5.1, 5.2, 5.3, 5.4, 5.5, 5.11, 5.13, 5.15, 5.17, 5.18, 5.19, 5.23, 16.1, 16.2, 16.3, 16.10, 16.12, 16.13, 16.14, 25.1, 25.2, 25.3, 25.4, 25.5, 25.7_
  - [x] 5.8 Apply to the development database only after the tests pass
    - Run `python -m scripts.migrate --profile dev` as `datamind_owner` against `datamind_business`. Record the output. Re-run it and record `up to date`.
    - Re-run `status.ps1 -Verify` and record that the strict allowlist check 8 passes on both business databases.
    - _Requirements: 5.1, 5.2, 21.10_
  - [x] 5.9 Security checks
    - No password, URL or secret value in any output or error (marker test and a manual run with a wrong password). Migration SQL holds no credential and no role name (role names appear only in 0002).
    - Allowlist and Host-table refusal confirmed against `datamind_host` with a read-only connection (no write). Parameterised history insert only. No role-level setting altered.
    - Done differently (recorded in `PROGRESS_LOG.md`, 2026-12-24): the migration tooling never connects to `datamind_host`; the Host-table refusal is proven by unit tests, by real runs on `datamind_business_test` holding a `users` or `_prisma_migrations` table, and by the unchanged read-only Host fingerprint.
    - _Requirements: 5.12, 5.14, 5.15, 5.24, 18.1, 18.4_
  - [x] 5.10 Quality_Gate and acceptance
    - From `server/`: `black --check --diff .`, `flake8 .`, `mypy` (now covering `scripts`), `pytest`; then the destructive tests with the Destructive_Test_Variables set. Record exit statuses and the pass, fail and skip counts as printed.
    - Check against the acceptance check of `TASK_BREAKDOWN.md` section 5 for P3-03.
    - _Requirements: 20.1, 20.2, 20.3, 20.4_
  - [x] 5.11 Documentation and progress updates
    - `TASK_BREAKDOWN.md`: P3-03 Completed with evidence (commands and counts), "Last updated", summary rows, counts recalculated, weights unchanged; P3-04 and later statuses re-derived by dependencies. `PROGRESS_LOG.md`: dated entry with commands, exit statuses, real results and the commit SHA (follow-up commit).
    - _Requirements: 3.8, 3.11, 20.5, 20.6, 20.8_
  - [x] 5.12 Commit locally on feat/phase3-data (no push, W-08)
    - Stage by name. Message `P3-03: ...`. Follow-up commit with the SHA and ticked boxes. No push, no amend.
    - _Requirements: 19.1, 19.2, 19.4_

- [x] 6. P3-04 PostgreSQL roles and table privileges (D9)
  - [x] 6.1 Objective, scope, files and dependencies
    - Objective: one idempotent privilege migration that gives each role only the access it needs, for both role sets, and tests that prove every grant and refusal.
    - Depends on: P3-03 (Completed). Role logins and role settings already exist from task 3. Set P3-04 to In Progress when work starts.
    - Files expected to change: `server/migrations/postgresql/0002_table_privileges.sql`, `server/tests/integration/test_it_privileges.py`, `server/tests/integration/test_it_isolation.py` (PostgreSQL part), `server/tests/test_migration_files.py` (additions), `TASK_BREAKDOWN.md`, `PROGRESS_LOG.md`.
    - Acceptance: Requirement 6 criteria 6.1 to 6.17 pass on `datamind_business_test` (Test_Role_Set) and on `datamind_business` (Development_Role_Set).
    - _Requirements: 6.1, 6.16, 3.7_
  - [x] 6.2 Write `0002_table_privileges.sql`
    - Two literal role maps in the file (development and test). The file selects the map by `current_database()` and refuses with an error (rolling back) when `current_database()` is neither of the two names or when `current_user` is not the Owner_Role of the matched set. No role name comes from a setting, argument or environment variable. No `current_setting` call.
    - Ownership: the Owner_Role owns the six tables, `migration_history` and the identity sequence. `REVOKE ALL` from PUBLIC on the six tables, `migration_history` and the `public` schema `CREATE`. Revoke-then-grant, with `format('%I')` for identifiers, so a second run leaves identical privileges.
    - Analytics_Role: `CONNECT`, `USAGE` on `public`, `SELECT` on the six tables only. Scoring_Role: the same plus `INSERT`, `UPDATE`, `DELETE` on `churn_predictions` only. Loader_Role: `CONNECT`, `USAGE`, `SELECT`, `INSERT`, `UPDATE` on `customers`, `subscriptions`, `transactions`, `customer_metrics`, `dataset_metadata`, the sequence privilege for `customer_metrics`, no `DELETE`, no `TRUNCATE`, nothing on `churn_predictions`. No role gets a privilege on `migration_history` beyond the Owner_Role.
    - Same bytes and checksum on both databases.
    - _Requirements: 6.1, 6.2, 6.3, 6.7, 6.9, 6.11, 6.12, 6.13, 6.14, 5.16_
  - [x] 6.3 Unit tests (no database)
    - `test_migration_files.py` additions: `0002` holds exactly the two role maps and the eight role literals equal the role lists in `provision.py`; no `current_setting`; each table named in the privilege file; no role-setting statement; file has LF endings.
    - _Requirements: 5.16, 6.2, 6.16, 20.1_
  - [x] 6.4 Integration tests on `datamind_business_test` (destructive harness only)
    - `test_it_privileges.py`, run as the `datamind_test_*` logins: Analytics_Role `INSERT`, `UPDATE`, `DELETE`, `TRUNCATE`, `CREATE`, `DROP` refused (permission or read-only error), session shows `default_transaction_read_only = on`, `statement_timeout` 5 s and `search_path = public, pg_catalog` by `SHOW` and `pg_db_role_setting`; `SELECT pg_sleep(6)` is cancelled with a query-cancelled error and `pg_sleep(1)` completes; Owner, Loader and Scoring sessions show no read-only default and no role timeout; `SET statement_timeout` on a Loader session works and changes no role setting.
    - Scoring_Role: `INSERT`, `UPDATE`, `DELETE` on `churn_predictions` succeed (the test inserts a customer as Owner first and removes its rows afterwards); the same three on the other five tables are refused.
    - Loader_Role: `INSERT` and `UPDATE` on the five loader tables succeed; `DELETE` and `TRUNCATE` on every Business_Table and any statement on `churn_predictions` are refused; `CREATE`, `ALTER`, `DROP` refused for Loader and Scoring.
    - Writes to `migration_history` by Analytics, Loader and Scoring refused.
    - Run the privilege migration a second time and compare ACLs on every table, the sequence and the schema (identical). Run the body of `0002` as `datamind_test_loader` on the test database: it fails with the owner-check error and changes no ACL.
    - `test_it_isolation.py` (PostgreSQL part): a test login connecting to `datamind_business`, `datamind_host` or `postgres` is refused; a development login connecting to `datamind_business_test` is refused; the same facts from `has_database_privilege`. No destructive connection is opened.
    - _Requirements: 6.3, 6.4, 6.5, 6.6, 6.7, 6.8, 6.9, 6.10, 6.11, 6.12, 6.13, 6.14, 6.15, 6.16, 6.17, 16.4, 16.5, 16.6, 25.8_
  - [x] 6.5 Apply to the development database
    - After the test target passes: `python -m scripts.migrate --profile dev` applies `0002` to `datamind_business` as `datamind_owner`. Run it twice. Check the privilege matrix on the development roles by catalog queries (read-only, no data change) and record the results.
    - Re-run `status.ps1 -Verify` and `/health/ready` (the runtime role must still read after the revoke).
    - _Requirements: 5.16, 6.1, 6.2, 6.11, 20.7_
  - [x] 6.6 Security checks
    - PUBLIC holds no privilege on the six tables, `migration_history` and `CREATE` on `public`. No application role is a superuser. Runtime has only `datamind_analytics_ro`. The migration cannot be steered by external input.
    - Output holds no secret (marker test again for the privilege tests).
    - _Requirements: 6.2, 6.5, 6.16, 18.4_
  - [x] 6.7 Quality_Gate and acceptance
    - Same four commands from `server/`, then the destructive tests. Record exit statuses and real counts. Acceptance check of `TASK_BREAKDOWN.md` section 5 for P3-04.
    - _Requirements: 20.1, 20.2, 20.3, 20.4_
  - [x] 6.8 Documentation and progress updates
    - `TASK_BREAKDOWN.md`: P3-04 Completed with evidence; counts and progress recalculated. `PROGRESS_LOG.md`: entry with commands, results, SHA. `docs/data/data-dictionary.md`: privilege matrix table for the four roles.
    - _Requirements: 3.8, 3.11, 20.5, 20.6, 20.8_
  - [x] 6.9 Commit locally on feat/phase3-data (no push, W-08)
    - Stage by name. Message `P3-04: ...`. Follow-up commit with the SHA. No push.
    - _Requirements: 19.1, 19.2, 19.4_

- [x] 7. Checkpoint B: schema and privileges ready
  - Run the Quality_Gate and the destructive tests built so far. Confirm `status.ps1 -Verify` passes and `/health/ready` returns 200. Compare remote-tracking SHAs with the snapshot. Confirm `main` is unchanged.
  - Ask the Project Owner if questions arise before P3-05 starts (P3-05 needs the Python 3.11 decision in task 8).
  - _Requirements: 19.7, 20.3, 20.7_

- [x] 8. P3-05 Deterministic synthetic generator and PostgreSQL loader (D8)
  - [x] 8.1 Objective, scope, files and dependencies
    - Objective: a seeded generator that writes five canonical files with a checksum, and a loader that puts the business rows into `datamind_business` under the Loader_Role.
    - Depends on: P3-02, P3-03 and P3-04 (all Completed; P3-04 is the correction of Requirement 3). Set P3-05 to In Progress when work starts.
    - Files expected to change: `server/app/domain/ids.py`, `formats.py`, `status_rules.py`, `dataset_files.py` (and additions to `constants.py`); `server/scripts/gen/__init__.py`, `rng.py`, `params.py`, `lists.py`, `simulate.py`, `assemble.py`; `server/scripts/generate_dataset.py`, `load_postgres.py`, `_export.py` (PostgreSQL part); `server/tests/prop.py`; unit and integration tests listed below; `docs/data/dataset.md` (realised figures); `TASK_BREAKDOWN.md`, `PROGRESS_LOG.md`.
    - Acceptance: Requirements 7 and 8 pass. Output is byte-identical across separate processes and across the locally installed interpreters verified in 8.7.
    - _Requirements: 7.1, 8.1, 3.7_
  - [x] 8.2 Domain modules (standard library only)
    - `ids.py`: `make_id`, `id_sequence`, numeric sort keys. Formats `CUST-` (at least four digits, widening without a 9,999 cap), `SUB-` (six), `TXN-` (six), `EVT-` (eight). Every id also matches `^[A-Za-z0-9_-]{1,64}$`.
    - `formats.py`: money as `Decimal` with `quantize` and `ROUND_HALF_EVEN` passed explicitly (never the global context), `div_round_half_even`, fixed two-decimal text, refusal of `float` arguments, date and UTC timestamp formats (`YYYY-MM-DDTHH:MM:SS.mmmZ`), CSV row writer (RFC 4180 quoting only when needed, NULL as an empty field, LF), canonical JSON line (sorted keys, `,` and `:` separators, `ensure_ascii`, `amount` as a number whose text is the two-decimal text).
    - `status_rules.py`: the Active_Predicate (`is_active_on`), windows, `whole_months`, `usage_score` (weights, `K`, rounding, clamp), Rule_V1, status, `EventAccumulator`, `derive_customer`. The only Python implementation of these rules.
    - `dataset_files.py`: write and read the five files, manifest (sorted keys, 2-space indent, LF, no timestamp), Dataset_Checksum (business part and activity part), `dataset_version = "ds-" + first 12 hex of the checksum`, atomic directory swap with retries and failure injection hooks for tests.
    - _Requirements: 4.3, 4.4, 4.5, 4.15, 4.16, 4.17, 4.18, 4.19, 4.20, 4.25, 7.19, 7.22, 7.24_
  - [x] 8.3 Generator
    - `rng.py`: Mersenne Twister with only `random()` and `getrandbits()` as primitives, own helpers for integers, choices and shuffles, per-customer substreams from SHA-256, no libm functions. `params.py`: seed 0 to 4,294,967,295, customer count 1 to 100,000 (default 2,000), `as_of_date` a valid calendar date (default current UTC date); an invalid value exits non-zero naming the parameter and writes nothing. `lists.py`: built-in synthetic names, companies and features; emails only on `example.com`, `example.org`, `example.net`.
    - `simulate.py`: per-customer attributes, subscription lifecycle (renew, upgrade, downgrade close and open rows; cancel sets `cancelled_at`; exactly one `billing_update` per change), transactions, events. The churn hazard function `cancel_probability` takes exactly the five enumerated inputs of Requirement 4.21 (Latent_Risk, plan tier, industry, contract renewal timing, seeded noise) as six parameters, because renewal timing is `term_months` plus `renewal_index` (design 7.4, property 11). A signature test asserts these six parameters, and `churned_at` is set only there. The Latent_Risk is never written or printed. `HISTORY_MONTHS = 24` is not read from argv, environment or any argument.
    - `assemble.py`: post-pass id assignment, ordering, reference `usage_score` and `rule_churn_risk` per customer (function for tests), `customers.status` computed through `status_rules.py`, statistics.
    - `generate_dataset.py`: CLI `python -m scripts.generate_dataset --seed N [--as-of YYYY-MM-DD] [--customers N] [--output-dir PATH]` (also `DATAMIND_DATASET_DIR`, default `server/data/generated/`). Writes the five files atomically through a temporary directory next to the output directory. Prints realised row counts, event counts for the nine types, the realised churn rate and the Dataset_Checksum. Refuses an output path equal to a filesystem root or to the repository root.
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 7.7, 7.8, 7.9, 7.10, 7.11, 7.13, 7.14, 7.15, 7.16, 7.17, 7.18, 7.19, 7.20, 7.21, 7.22, 7.23, 7.24_
  - [x] 8.4 PostgreSQL loader and exporter (PostgreSQL part)
    - `load_postgres.py`: verifies the five files first (missing file, per-file SHA-256 against the manifest, recomputed Dataset_Checksum against `dataset_checksum`) and writes nothing on a mismatch. Refuses to load when `customers`, `subscriptions`, `transactions` or `dataset_metadata` holds any row, with no override flag. Loads customers, subscriptions, transactions and one `dataset_metadata` row in one transaction as the Loader_Role through `COPY ... FROM STDIN` with fixed column lists from an allowlist in code, and no file-derived value in SQL text. `generated_at` is set at load time and appears in no file or checksum. Writes no `customer_metrics` and no `churn_predictions` row. On a constraint failure it rolls back and prints the table and the row `id`. Prints the inserted counts. A missing credential or refused connection prints the variable or failure kind without any secret.
    - `_export.py` (PostgreSQL part): exports the six business rows in canonical form sorted by numeric Id_Sequence and recomputes the business part of the checksum.
    - _Requirements: 8.1, 8.2, 8.3, 8.4, 8.5, 8.6, 8.7, 8.8, 8.9, 8.10_
  - [x] 8.5 Unit tests (no database)
    - `test_domain_ids.py` (width change 9,999 to 10,000, 100,000, numeric sort, entity patterns), `test_domain_formats.py` (money text, float refusal, half-way table under a changed global decimal context: 0.125 to 0.12, 0.135 to 0.14, 2.675 to 2.68, 1.005 to 1.00 at three decimals, `div_round_half_even`, all cents 0.00 to 20,000.00 round trip, CSV quoting, NULL, LF, canonical JSON), `test_status_rules.py` (predicate boundaries, windows A−89 included and A−90 excluded, `whole_months` month ends, usage score zero and range, Rule_V1 thresholds, status precedence, events after A ignored), `test_sql_fragments.py` (parity of `ACTIVE_ON_DATE_SQL` with `is_active_on` on an in-memory evaluator of the boundary table; drift test (a): every predicate user imports the constant and no other file holds the predicate's column pattern), `test_dataset_files.py` (checksum recipe, manifest keys including `history_months`, atomic swap with failure injection, stale temporary cleanup, tamper detection).
    - `test_gen_rng.py` (fixed first 20 outputs per helper, no use of other `random` APIs by AST), `test_gen_params.py` (1 and 100,000 accepted, 0 and 100,001 refused, seed bounds, invalid date, message names the parameter, nothing written), `test_gen_simulation.py` (50-customer dataset: every id format and gap-free sequences, foreign keys resolve, no date after A or before A minus 24 months, at most one active subscription on every date, `subscriptions.status` agrees with the predicate, `churned_at` equals the last subscription's `cancelled_at`, one lifecycle `billing_update` per change, one `purchase` event per completed transaction and none for refunded or failed, every metadata rule, emails on reserved domains, hazard function signature accepts exactly the enumerated inputs, generated status equals `derive_customer`), `test_gen_determinism.py` (byte equality across two separate `subprocess` runs), `test_gen_stdlib_only.py` (AST: imports only the standard library and `app.domain`; `GENERATOR_VERSION` contains `hist24`; `HISTORY_MONTHS` not read from argv, environment or a function parameter).
    - Structural leakage test: generate a dataset, then scan every output file, stdout and log lines for the latent values of all customers and assert none appears. `tests/prop.py` offers `for_seeds(n=200)` (standard library, no Hypothesis; `DATAMIND_PROP_EXAMPLES` overrides `n`).
    - `test_loaders_unit.py` (PostgreSQL part): file-verification errors, row-id extraction from a COPY error context, no override parameter, `test_numeric_policy.py` extended (no `float` annotation or literal in money paths by AST).
    - _Requirements: 7.1, 7.2, 7.4, 7.6, 7.7, 7.8, 7.9, 7.13, 7.15, 7.17, 7.18, 7.21, 7.22, 7.24, 4.15, 4.25, 8.5, 8.8, 8.9, 20.1_
  - [x] 8.6 Integration tests on `datamind_business_test` (destructive harness only)
    - `test_it_loaders.py` (PostgreSQL part), with a 200-customer dataset generated by `generate_dataset` (the Reset_Command does not exist yet): load commits and prints counts equal to the files; `customer_metrics` and `churn_predictions` stay empty; `dataset_metadata` holds the manifest values and a load-time `generated_at`; export of the loaded rows reproduces the business part of the checksum; a second load is refused with the rows unchanged; a constraint violation rolls back everything and names the table and `id`; a tampered file is refused before any write; a missing credential or wrong password prints no secret.
    - _Requirements: 8.1, 8.2, 8.3, 8.4, 8.5, 8.6, 8.7, 8.9, 8.10, 25.3, 25.6_
  - [x] 8.7 Cross-interpreter determinism check (Python 3.12 vs 3.14, then 3.11 only with authorisation)
    - Step (a): run `py -0p` first and record the installed interpreters (expected 3.12, 3.14, 3.15; 3.11 absent).
    - Step (b): `test_gen_cross_interpreter.py` (opt-in, interpreters from `DATAMIND_CROSS_PYTHONS` or `py -0p`) generates in separate processes on 3.12 and 3.14 for these sets: seed 42, as-of 2026-12-31 (month end), 60 customers; seed 4294967295, as-of 2028-02-29 (leap day), 60 customers; seed 0, as-of 2026-12-23, 200 customers. It asserts equal SHA-256 of every file, equal manifest bytes and equal Dataset_Checksum. Python 3.15 (pre-release) runs for information only and is not a gate.
    - Step (c) — **Ask the Project Owner:** "May I install Python 3.11 side by side (per user, from python.org or `winget install --id Python.Python.3.11 --scope user`) to compare 3.11 with 3.12? I will not replace or modify the Python 3.12 install or the server virtual environment." Do nothing until the answer is recorded. If authorised: record `py -0p` and the SHA-256 of `server\.venv\pyvenv.cfg` before and after, create a throwaway venv outside the repository (`py -3.11 -m venv %TEMP%\dm-py311-check`), run the same test including that interpreter, delete the venv afterwards, and confirm the server venv still reports 3.12.
    - Step (d): if authorisation is not given, or the install cannot be made safely, record "Python 3.11 compatibility is not verified; CI after Phase 6 is the first 3.11 evidence" as an explicit pending verification. Never claim 3.11 compatibility without a recorded comparison. `mypy` with `python_version = 3.11` is described as syntax and typing evidence only.
    - _Requirements: 7.23, 20.9_
  - [x] 8.8 Realised figures from script output
    - Run, from `server/`, the generator with a fixed command, for example `python -m scripts.generate_dataset --seed 20261223 --as-of 2026-12-23 --customers 2000 --output-dir <temporary directory under server/data/>`. Copy the printed counts, event counts, churn rate and Dataset_Checksum into `docs/data/dataset.md` "Realised figures" with the exact command, parameters, interpreter version and date. Record nothing that the command did not print.
    - Confirm `git check-ignore server/data/generated/customers.csv` reports the path as ignored.
    - _Requirements: 7.11, 7.12, 7.20, 20.6_
  - [x] 8.9 Security checks
    - The latent value is in no file, log or output (leakage test). No password or URL in loader output (marker test). Loader runs as the Loader_Role only, never the Owner_Role or Provisioning_Administrator. Every SQL text is a constant; loader identifiers come from the allowlist. Generated emails use reserved example domains and names come from built-in lists, so no real personal data exists.
    - `git ls-files` and `git status` show no generated dataset file staged or tracked.
    - _Requirements: 7.7, 7.10, 8.8, 18.1, 18.4, 18.7_
  - [x] 8.10 Quality_Gate and acceptance
    - Four commands from `server/`, then the destructive tests and the cross-interpreter test. Record exit statuses and real counts. Acceptance check of `TASK_BREAKDOWN.md` section 5 for P3-05.
    - _Requirements: 20.1, 20.2, 20.3, 20.4_
  - [x] 8.11 Documentation and progress updates
    - `TASK_BREAKDOWN.md`: P3-05 Completed with evidence; counts and progress recalculated. `PROGRESS_LOG.md`: commands, results, the `py -0p` listing, interpreter versions on which byte identity was verified (or the explicit pending verification), the Project Owner's answer on Python 3.11, and the SHA.
    - _Requirements: 3.8, 3.11, 20.5, 20.6, 20.8, 20.9_
  - [x] 8.12 Commit locally on feat/phase3-data (no push, W-08)
    - Stage by name. Message `P3-05: ...`. Follow-up commit with the SHA. No push.
    - _Requirements: 19.1, 19.2, 19.4_

- [x] 9. P3-06 MongoDB validator, indexes, users and event loader (D6, D9)
  - [x] 9.1 Objective, scope, files and dependencies
    - Objective: a `$jsonSchema` validator and indexes administered by `activity_owner` only, and an event loader that uses `activity_loader` only.
    - Depends on: P3-01 (Completed), P3-05 (Completed). The MongoDB users exist from task 3. Set P3-06 to In Progress when work starts.
    - Files expected to change: `server/migrations/mongodb/activity_events.validator.json`, `server/migrations/mongodb/activity_events.indexes.json`, `server/scripts/mongo_setup.py`, `server/scripts/load_mongo.py`, `server/scripts/_export.py` (MongoDB part), `server/tests/test_mongo_validator_schema.py`, `server/tests/test_loaders_unit.py` (additions), `server/tests/integration/test_it_mongo_validator.py`, `server/tests/integration/test_it_loaders.py` (MongoDB part), `TASK_BREAKDOWN.md`, `PROGRESS_LOG.md`.
    - Acceptance: Requirements 9 and 10 pass.
    - _Requirements: 9.1, 10.1, 3.7_
  - [x] 9.2 Validator and index definition files
    - Validator: validation level `strict`, action `error`. Required `event_id`, `customer_id`, `event_type`, `timestamp` (BSON `date`), `metadata` (object). Whole-value `\z` anchors on `^EVT-[0-9]{8,}$`, `^CUST-[0-9]{4,}$`, `^TXN-[0-9]{6,}$`. Metadata keys: `patternProperties` `\A[\s\S]{0,64}\z` with `additionalProperties: false` (no character-set narrowing). Metadata value types: string (at most 200 characters), `double`, `int`, `long`, `decimal`, `bool`, `null`. Six `oneOf` branches keyed on `event_type` covering the nine types: channel branch for `login`, `logout`, `page_view`, `dashboard_view`, `report_export`, `api_call`; `support_ticket` (`ticket_category`, `priority`); `billing_update` (`billing_action`, and for `purchase` a `transaction_id` and a decimal `amount`); `feature_usage` (`feature`, `channel`). `purchase` `amount` is BSON `decimal`.
    - Indexes file: `{customer_id: 1, timestamp: -1}`, `{event_type: 1, timestamp: -1}`, unique `{event_id: 1}`.
    - _Requirements: 9.2, 9.3, 9.4, 9.5, 9.6, 9.15, 9.16, 9.17_
  - [x] 9.3 `mongo_setup.py` (Mongo_Setup_Command)
    - Runs as `activity_owner` (or `activity_test_owner` with `--profile test`), never as the Provisioning_Administrator. Creates the collection with the validator when absent, or updates it with `collMod` when present. Leaves exactly four indexes (`_id`, the two compound indexes, unique `event_id`): drops an unexpected index and recreates one whose options differ. Idempotent on a collection that already holds events. Uses a 30 s connection and authentication timeout. A connection, authentication, validator or index failure prints the failed step without a password or URI and exits non-zero.
    - _Requirements: 9.1, 9.6, 9.7, 9.8, 9.14_
  - [x] 9.4 `load_mongo.py` (Event_Loader) and the exporter (MongoDB part)
    - Verifies the five files before any write (missing or unreadable file, event missing a required field: no insert, non-zero exit naming the file or `event_id`). Refuses when the collection holds any event, with no override flag. Parses JSONL without binary floating point (fractions as `Decimal`, accepted only as the `amount` of a `purchase` event and only as two-decimal text). Maps `user_id` to `customer_id`. Stores `timestamp` as a UTC BSON date and `amount` as decimal128 created from the canonical text. Ordered batches. On a refused document it deletes by the `event_id` set of that run (delete operations only, never `drop`), prints the first refused `event_id` and the reason, exits non-zero. Connection or authentication failure within 30 s: no insert, message says which, no URI. Prints the counts per event type and the total.
    - `_export.py` (MongoDB part): exports the collection in canonical JSONL (sorted by `timestamp`, then numeric event Id_Sequence), reading decimal128 back to `Decimal` and writing the same two-decimal text, and recomputes the activity part of the checksum.
    - _Requirements: 10.1, 10.2, 10.3, 10.4, 10.5, 10.6, 10.7, 10.8, 10.9_
  - [x] 9.5 Unit tests (no database)
    - `test_mongo_validator_schema.py`: enums equal the contract, patterns anchored with `\z`, level and action, four index definitions, key pattern exactly `\A[\s\S]{0,64}\z` with `additionalProperties: false`, the seven allowed BSON types, six `oneOf` branches cover the nine event types, `purchase` amount is `decimal`.
    - `test_loaders_unit.py` additions: cleanup by event-id set with a fake collection (zero events after a refused batch), AST check that `load_mongo.py` has no `drop`, `drop_collection` or `drop_index` call and that `mongo_setup.py` never drops the collection (it may drop only an unexpected index), no override parameter, decimal parsing without float, refusal of a fractional number outside a `purchase` `amount`.
    - _Requirements: 9.15, 9.16, 9.17, 10.2, 10.5, 10.8, 10.9, 20.1_
  - [x] 9.6 Integration tests on `datamind_activity_test` (destructive harness only)
    - Run `python -m scripts.mongo_setup --profile test` first (twice; second run changes nothing).
    - `test_it_mongo_validator.py`, one test per case, count unchanged after each refusal: 65-character key; nested object; array; 201-character string; wrong primitive types (date, ObjectId, binary, regex); missing event-type-required field for each of the six branches; wrong `channel`, `priority`, `billing_action`; `purchase` without `transaction_id` or `amount`, bad `transaction_id`, non-decimal `amount`; bad `event_id` (for example seven digits), bad `customer_id` (`CUST-001`, `cust-0001`), ids with a trailing newline; non-date `timestamp` (string, number); unknown `event_type`; each of the five required fields missing. Accepted: 64-character key, 200-character string, keys `a-b`, `a b`, `ÐºÐ»ÑŽÑ‡`, `ã‚­ãƒ¼`, 64 non-ASCII letters, and one fully valid document per event type and per `billing_action` including `purchase` with decimal128 `amount` (count rises by 1 each).
    - Record, as a fact in `PROGRESS_LOG.md` and in the Data_Dictionary, how MongoDB 8.0.40 treats `a.b` and `$x` keys inside `metadata` (design open issue 2). Do not narrow the validator.
    - Indexes exist and the explain plan of a `customer_id` filter with `timestamp` descending sort shows an index scan on the compound index and no collection scan. Duplicate `event_id` refused with a duplicate-key error. Reader refused insert, update, delete. Loader refused `collMod`, `createIndex`, `dropIndexes`, `drop`. Owner can `collMod` and `createIndex` and is refused an insert. Count, validator and indexes unchanged after each refusal. `collMod` rerun with a different validator on a populated collection keeps the events.
    - `test_it_loaders.py` (MongoDB part): load a 200-customer dataset, count equals the file, `amount` stored as BSON `decimal` with scale two, export reproduces the activity part of the checksum, refusal on a non-empty collection, forced refusal in a batch deletes the run's events and leaves zero, wrong password prints no URI.
    - _Requirements: 9.1, 9.2, 9.3, 9.4, 9.5, 9.6, 9.7, 9.8, 9.9, 9.10, 9.11, 9.12, 9.13, 9.15, 9.16, 9.17, 10.1, 10.2, 10.3, 10.4, 10.6, 10.7, 10.9, 17.1, 17.2, 17.3, 17.4, 17.15, 17.16, 17.17_
  - [x] 9.7 Apply to the development database
    - After the test target passes, run `python -m scripts.mongo_setup --profile dev` against `datamind_activity` as `activity_owner`, twice. Re-run `status.ps1 -Verify` and record that the strict allowlist check for the activity databases passes. Events are loaded into the development store in task 10 only.
    - _Requirements: 9.1, 9.7, 21.10_
  - [x] 9.8 Security checks
    - `activity_owner` holds only `dbAdmin`, `activity_loader` only `readWrite`, `activity_reader` only `read`, each on one database. The Provisioning_Administrator is not used by `mongo_setup`. The loader has no drop or index privilege. No URI or password in any output (marker test). Validator JSON holds no credential.
    - _Requirements: 9.8, 9.10, 10.8, 18.1, 18.4_
  - [x] 9.9 Quality_Gate and acceptance
    - Four commands from `server/`, then the destructive tests. Record exit statuses and real counts. Acceptance check of `TASK_BREAKDOWN.md` section 5 for P3-06.
    - _Requirements: 20.1, 20.2, 20.3, 20.4_
  - [x] 9.10 Documentation and progress updates
    - `TASK_BREAKDOWN.md`: P3-06 Completed with evidence; counts and progress recalculated. `PROGRESS_LOG.md`: commands, results, the 8.0.40 field-name finding, SHA. `docs/data/data-dictionary.md`: any MongoDB storage constraint on field names, stated as a MongoDB constraint and not as a contract change.
    - _Requirements: 3.8, 3.11, 20.5, 20.6, 20.8_
  - [x] 9.11 Commit locally on feat/phase3-data (no push, W-08)
    - Stage by name. Message `P3-06: ...`. Follow-up commit with the SHA. No push.
    - _Requirements: 19.1, 19.2, 19.4_

- [x] 10. P3-07 Metrics materialisation, reset, consistency check and verify
  - [x] 10.1 Objective, scope, files and dependencies
    - Objective: compute `customer_metrics` and `customers.status` from both stores, give the Project Owner one explicit, privileged, generate-validate-then-destroy reset command, a consistency checker, and a non-destructive `verify_dataset`.
    - Depends on: P3-05 and P3-06 (both Completed). Set P3-07 to In Progress when work starts.
    - Files expected to change: `server/scripts/materialize_metrics.py`, `reset_dataset.py`, `check_consistency.py`, `verify_dataset.py`; `docs/data/reset-runbook.md`; tests listed below; `docs/data/dataset.md` (dev realised figures); `TASK_BREAKDOWN.md`, `PROGRESS_LOG.md`.
    - Acceptance: Requirements 11, 12 and 13 pass.
    - _Requirements: 11.1, 12.3, 13.1, 3.7_
  - [x] 10.2 `materialize_metrics.py` (Metrics_Materializer)
    - Roles: Loader_Role for PostgreSQL, Activity_Reader_User for MongoDB. Reads the As_Of_Date from `dataset_metadata`; no dataset (no metadata row or no customer) exits non-zero with "no dataset is loaded" and writes nothing. Streams events from MongoDB sorted by the index. Computes `purchase_count`, `total_spending` (exact `Decimal`), `support_requests` (90-day window), `last_login_date`, `last_activity_date`, `login_frequency` (count in the 30-day window times 7 divided by 30, exact integer arithmetic, rounded once with ROUND_HALF_EVEN), `usage_score`, `rule_churn_risk` (Rule_V1), and `customers.status` through `status_rules.py` only. Writes one row per customer with `INSERT ... ON CONFLICT (customer_id) DO UPDATE` in one transaction. Passes quantised `Decimal` values as bound parameters; no SQL rounding. Prints rows written and status changes. Failure in either store rolls back and names the store. `--statement-timeout-ms` and `DATAMIND_MAINTENANCE_STATEMENT_TIMEOUT_MS` accepted (1,000 to 600,000; invalid value exits before connecting).
    - _Requirements: 11.1, 11.2, 11.3, 11.4, 11.5, 11.6, 11.7, 11.9, 11.10, 11.11_
  - [x] 10.3 `check_consistency.py` (Consistency_Checker) and `verify_dataset.py`
    - Roles: Analytics_Role and Activity_Reader_User only, read-only session, session timeout via `SET`. Named checks: orphan events; transaction-to-event; event-to-transaction (`transaction_id`, amount to the cent, timestamp); support tickets (90-day window up to the As_Of_Date from `dataset_metadata`); metrics rows (zero or more than one per customer); subscription status plus `churned_at` rule; subscription overlap (using the Shared_SQL_Predicate). Exit 0 with each name and count 0; exit 1 and up to 20 customer ids per failing check, in numeric order; exit 2 for connection failure, timeout, bad timeout setting (before connecting), or no `dataset_metadata` row (without running checks). No password, URL or secret in output. Pure comparison functions are separated for unit tests.
    - `verify_dataset.py`: non-destructive. Exports both stores, compares them with the `dataset_metadata` checksum and with a regenerated dataset, removes its temporary directory (under `server/data/`) in `finally`.
    - _Requirements: 13.1, 13.2, 13.3, 13.4, 13.5, 13.6, 13.7, 13.8, 13.9, 13.10, 13.11, 13.12, 8.7, 10.4_
  - [x] 10.4 `reset_dataset.py` (Reset_Command) and `docs/data/reset-runbook.md`
    - Required arguments: `--seed`, `--as-of`, `--confirm-business-db`, `--confirm-activity-db` (customers optional). Parameter errors exit before step 1.
    - Read-only cheap refusals first (confirmation equals `current_database()` and the Mongo database name; allowlist `datamind_business`, `datamind_activity` or a Test_Target; refuse `datamind_host` and any database with a `users` or `_prisma_migrations` table). The same checks repeat on the destructive connection before the truncation.
    - Eight steps in order: (1) generate into a staging directory next to the output directory; (2) validate (re-hash each file against the manifest, recompute the checksum, check manifest against parameters, row and event counts, id formats); (3) after steps 1 and 2 and the repeated guards, one `TRUNCATE` listing the six tables as the Owner_Role in one transaction (leaves `migration_history`), then delete all documents as the Activity_Loader_User; (4) PG_Loader; (5) Event_Loader; (6) Metrics_Materializer; (7) Consistency_Checker; (8) atomic directory swap. Never drops the collection, an index or the validator. Passes no override flag to either loader. Writes nothing to `datamind_host` and opens no other connection.
    - A failure at step 1 or 2 removes the staging directory, names the step and file, exits non-zero, and leaves both stores and the output directory unchanged. A failure from step 3 on prints `business store: unchanged | empty | loaded | materialised` and `activity store: unchanged | empty | loaded`, states that a re-run with the same parameters replaces everything, exits non-zero. A test-only hook (keyword argument of the command function, not a flag or variable) runs after step 1 and before step 2.
    - `reset-runbook.md`: confirmation arguments, allowlist and refusal rules, the eight steps and the order, credentials per step, the advisory lock key, the profile switch, the command list for `python -m scripts.*`, the statement that no ordinary loader can empty a store, the statement that the two stores cannot form one atomic transaction and each PostgreSQL step is its own transaction, the failure states and recovery (re-run with the same parameters, then `verify_dataset`).
    - _Requirements: 12.1, 12.2, 12.3, 12.4, 12.5, 12.6, 12.7, 12.8, 12.9, 12.10, 12.11, 12.12, 12.13, 12.14, 12.15, 12.16, 5.19_
  - [x] 10.5 Unit tests (no database)
    - `test_reset_guards.py`: confirmation mismatch, allowlist, Host-table refusal with fakes, a connection that reports `datamind_business` under the `test` profile is refused, a connection recorder proves no other connection opens.
    - `test_reset_order.py`: with fakes and a call-order log, no destructive call happens before step 2 passes; a corrupted staged file, a generator `OSError` and a hook exception each give a non-zero exit and zero destructive calls; the guards repeat before the truncation; per-step state lines for failures at steps 3 to 7; loaders accept no override parameter.
    - `test_consistency_logic.py`: the comparison functions on small dictionaries, ascending numeric order and the 20-id cap. A materialiser unit test checks `login_frequency` and `usage_score` rounding and the independent reference calculation over a generated 50-customer dataset (model-based check of Requirement 11.8).
    - _Requirements: 11.4, 11.5, 11.6, 11.8, 12.1, 12.2, 12.3, 12.6, 12.13, 12.15, 12.16, 13.9, 20.1_
  - [x] 10.6 Integration tests on the Test_Targets (200 customers, destructive harness only)
    - `test_it_loaders.py` additions: after the PG and Mongo loads, the materialiser reports 0 status changes, a second run leaves every `customer_metrics` value and every `customers.status` unchanged, export after materialisation reproduces the business part of the checksum, a store failure rolls back.
    - A reset run on both Test_Targets with `--seed 20261223 --as-of 2026-12-23 --customers 200` exits 0, `check_consistency` exits 0 with every count 0, `verify_dataset` passes. Reset on a populated store replaces it (one `dataset_metadata` row). The full reset suite (`test_it_reset.py`) is completed in task 15.
    - _Requirements: 11.1, 11.7, 11.8, 12.3, 12.9, 12.10, 13.8, 17.11_
  - [x] 10.7 Load the development stores through the reset (explicit confirmation required)
    - **Done (2026-12-24):** the Project Owner authorised one controlled development reset (seed 20261223, as-of 2026-12-23, 2,000 customers, `datamind_business` and `datamind_activity`). Read-only pre-flight first: every business table and `activity_events` held 0 rows, schema, validator (strict) and four indexes present, no Host table in `datamind_business`. The reset ran once: exit 0 in 72.6 s; customers 2000, subscriptions 6870, transactions 15260, customer_metrics 2000, churn_predictions 0, dataset_metadata 1, activity_events 395311; Dataset_Checksum `6f4f387c95176fbcd383a77be7490ae77a7a9573ed5a5f48b63940b1673bbae5`, Dataset_Version `ds-6f4f387c9517`. `verify_dataset --profile dev` exit 0 (5 PASS, 50.5 s); `check_consistency --profile dev` exit 0, all seven counts 0 (1.8 s); `status.ps1 -Verify` 31 passed, 0 failed; `GET /health/ready` 200 `ready`, both stores `up`. `datamind_host` unchanged (5 tables, same rows, fingerprint `7b0bf736…91441` before and after). Figures and commands: `docs/data/dataset.md` section 12.
    - **Ask the Project Owner** to confirm before running: "I will run the Reset_Command against `datamind_business` and `datamind_activity` (development stores, currently empty) with `--seed 20261223 --as-of 2026-12-23 --customers 2000` and both confirmation arguments. Proceed?" Record the answer.
    - Run it, then `check_consistency`, `verify_dataset`, `status.ps1 -Verify` and `GET /health/ready`. Copy the real counts, event counts, checksum and durations from the output into `docs/data/dataset.md` "Realised figures" with the exact commands. Confirm `datamind_host` holds the same tables and row counts as before (read-only check).
    - _Requirements: 12.7, 12.9, 12.12, 20.6, 20.7_
  - [x] 10.8 Security checks
    - The Owner_Role truncates only inside the reset and only after the guards. Loader has no `DELETE` or `TRUNCATE`. Checker and `verify_dataset` use read-only roles. No secret in any output (marker test across all new commands, success and failure). The staged and output directories hold synthetic data only and are git-ignored.
    - _Requirements: 6.9, 12.12, 13.12, 18.4, 18.5_
  - [x] 10.9 Quality_Gate and acceptance
    - Four commands from `server/`, then the destructive tests. Record exit statuses and real counts. Acceptance check of `TASK_BREAKDOWN.md` section 5 for P3-07.
    - _Requirements: 20.1, 20.2, 20.3, 20.4_
  - [x] 10.10 Documentation and progress updates
    - `TASK_BREAKDOWN.md`: P3-07 Completed with evidence; counts and progress recalculated; P3-09 to P3-12 statuses re-derived by dependencies. `PROGRESS_LOG.md`: commands, results, the dev-store load figures, SHA.
    - _Requirements: 3.8, 3.11, 20.5, 20.6, 20.8_
  - [x] 10.11 Commit locally on feat/phase3-data (no push, W-08)
    - Stage by name (no dataset file, no env file). Message `P3-07: ...`. Follow-up commit with the SHA. No push.
    - _Requirements: 19.1, 19.2, 19.4, 18.7_

- [x] 11. Checkpoint C: data stores built and verified
  - Run the Quality_Gate, the destructive tests, `check_consistency` and `verify_dataset` on the development stores, `status.ps1 -Verify` and `/health/ready`. Compare remote-tracking SHAs with the snapshot and confirm `main` is unchanged.
  - Review the realised figures in `docs/data/dataset.md` with the Project Owner. Ask the Project Owner if questions arise before the repository and service tasks start.
  - _Requirements: 19.7, 20.3, 20.6_

- [x] 12. P3-09 Metadata and customer repositories plus the Customer_Service (D5, D7, D10)
  - [x] 12.1 Objective, scope, files and dependencies
    - Objective: read-only, parameterised repositories that return internal Raw_Records, and one service that shapes them into contract-safe DTOs and owns masking. Function interfaces only: no MCP tool registration, no `/internal/v1` endpoint, no camelCase DTO, no RBAC, no ML, no frontend.
    - Depends on: P3-03, P3-04 and P3-08 (all Completed). Set P3-09 to In Progress when work starts.
    - Files expected to change: `server/app/repositories/errors.py`, `records.py`, `metadata.py`, `customers.py`; `server/app/services/__init__.py`, `errors.py`, `minimisation.py`, `dto.py`, `customers.py`; `server/app/domain/sql_fragments.py` (customer select fragment and numeric-id order, extended); tests listed below; `TASK_BREAKDOWN.md`, `PROGRESS_LOG.md`. `server/app/repositories/connections.py` (P3-08) is not changed.
    - Acceptance: Requirements 14, 22 and 24 pass.
    - _Requirements: 14.1, 22.1, 24.1, 3.7_
  - [x] 12.2 Errors, Raw_Records and the Metadata_Repository
    - `errors.py`: `RepositoryError` (category timeout or other, never SQL text, URL, password or credential) and `RepositoryValidationError` (names the offending key or bound). `records.py`: frozen Raw_Record dataclasses with a redacted `repr` (no email, name or other personal value), never serialised or logged.
    - `metadata.py`: reads `dataset_metadata` only through the P3-08 pool as the Analytics_Role and returns the As_Of_Date and dataset identifiers as a Raw_Record. No row raises a repository error "no dataset is loaded", with no wall-clock fallback.
    - _Requirements: 14.1, 14.2, 14.14, 14.16_
  - [x] 12.3 Customer_Repository
    - Connects only through the P3-08 pool as the Analytics_Role. Accepts the caller's `as_of_date` and never reads `dataset_metadata` or the wall clock. Every filter value, date bound and limit is a bound parameter, and no SQL text is built from a caller value (constants from `sql_fragments.py` only, joined by fixed fragments).
    - `filter_params`: zero to five keys from `industry`, `plan_tier`, `region`, `status`, `churn_risk`, each one string that matches case-sensitively a value in the contract's `CUSTOMER_FILTER_VALUES`. Any other key, non-string value or unlisted value raises a validation error naming the key, before SQL is sent. `churn_risk` filters the effective churn risk.
    - `date_range`: valid `YYYY-MM-DD` dates, `start <= end`, `end - start <= 365 days`, inclusive on both bounds, otherwise a validation error naming the bound. `limit` 1 to 50, default 20.
    - Order by numeric Id_Sequence. Page and summary in one `REPEATABLE READ` transaction: the summary covers every matching customer before the limit (`customers`, exact `total_monthly_spend`, `avg_monthly_spend` and `avg_usage_score` computed in Python from exact sums and counts and rounded once with ROUND_HALF_EVEN, `by_status` always with its three keys summing to `customers`; no match gives 0, null averages and zero counts). SQL does no `round`, `avg` or money division.
    - Raw_Record holds the 17 contract customer values within the contract ranges (`tenure_months` 0 to 600, `monthly_spend` 0 to 1,000,000, `support_tickets_90d` 0 to 1,000, `last_login_days` 0 to 3,650, `contract_months` 1 to 36, `usage_score` 0 to 100), time-relative values derived against the supplied As_Of_Date through `ACTIVE_ON_DATE_SQL` and the Data_Dictionary windows, the unmasked stored email and name, and the pair `churn_risk` and `churn_risk_source`. With `active_model_version=None` every customer is `rule`. With a string and a `churn_predictions` row for that version the source is `model`. No model artifact, registry or Phase 5 concept is introduced.
    - Connection errors, query errors and the Analytics_Role `statement_timeout` become a `RepositoryError` with no partial result and no SQL text, URL or credential.
    - _Requirements: 14.3, 14.4, 14.5, 14.6, 14.7, 14.8, 14.9, 14.10, 14.11, 14.12, 14.13, 14.14, 14.15, 14.16, 4.15, 4.25_
  - [x] 12.4 Services: minimisation, DTOs, Customer_Service
    - `minimisation.py`: `mask_email` (first character of the local part, `***@`, domain; matches `^[^\s@]\*\*\*@[^\s@]+\.[^\s@]+$`) and `shorten_contact_name` (trim and collapse whitespace, last token is the surname, `Given S.`; a single token returns the given name only; at most 200 characters).
    - `dto.py`: strict pydantic models (extra keys forbidden) whose fields equal exactly the 17 contract customer fields; result models for `filters`, `date_range`, `limit`, `summary`. `churn_risk_source` is returned beside the DTO and never inside it.
    - `customers.py` (Customer_Service): reads the As_Of_Date through the Metadata_Repository, passes it and `active_model_version=None` to the repository, builds the DTOs, converts a `Decimal` money value to a JSON number (`float` in the DTO) only at this output boundary from the already rounded two-decimal value. Echoes parsed filters (empty mapping when none), parsed `date_range` (null when none), applied limit and summary. No dataset loaded raises that repository error, never the wall clock. A repository error becomes a `ServiceError` carrying only category and field name (no SQL, URL, credential, email or name). Never serialises or logs a Raw_Record.
    - _Requirements: 22.1, 22.2, 22.3, 22.4, 22.5, 22.6, 22.7, 22.8, 22.10_
  - [x] 12.5 Unit tests (no database, fake repositories)
    - `test_metadata_repository_unit.py`, `test_customer_repository_unit.py`: validation tables (every filter key and value, non-string, `$`-prefixed, unknown key), `date_range` rules (365 days accepted, 366 days refused, start after end, invalid calendar dates), limit 1, 50 accepted and 0, 51, non-integer, boolean refused, filter dict shape, SQL constants contain only placeholders, no `round`/`avg` in SQL, summary arithmetic with half-way values, empty-result summary, error mapping (timeout vs other, no SQL text in message), redacted `repr` has no email or name.
    - `test_sql_construction.py`: AST walk over `app/repositories` and `scripts` that finds no f-string, `.format` or `%` formatting of SQL except the whitelisted module-level constants.
    - `test_minimisation.py` (masking pattern over many emails with `for_seeds`, single-word name, extra whitespace, three tokens, long name), `test_customer_service.py` (As_Of_Date passed, `active_model_version=None`, `churn_risk_source` beside the DTO, no-dataset error, error mapping, no `float` in any Raw_Record or repository or script path), `test_contract_dto_keys.py` (DTO field set equals the 17 fields of the `get_customer_metrics` customer object in `docs/contracts/mcp-tool-contract.json`, read only, extra keys forbidden, no `churn_risk_source` in any DTO).
    - _Requirements: 14.4, 14.6, 14.7, 14.8, 14.9, 14.10, 14.12, 14.14, 14.15, 14.16, 22.2, 22.3, 22.4, 22.5, 22.7, 22.9, 22.10, 20.1_
  - [x] 12.6 Import-boundary test (Requirement 24)
    - `tests/test_import_boundary.py`: parses every `*.py` under `server/app/` and `server/scripts/` with `ast`, resolves relative imports, treats `from app.repositories import customers` as `app.repositories.customers`. Rules: only `app/services/` imports the three query repositories; `app/main.py` and the health module may import `connections` only; `app/tools/`, `app/resources/`, `app/mcp/` and non-health `app/api/` import no `app.repositories.*`; `app` never imports `scripts`; `scripts` never import the services or the three repositories; `app/domain/` imports only the standard library and `app.domain`; repositories do not import services; any `importlib.import_module` or `__import__` call fails. A missing directory passes and is scanned once it exists. A failure names the file, line and import. No database is needed.
    - _Requirements: 24.1, 24.2, 24.3, 24.4, 24.5_
  - [x] 12.7 Integration smoke check (read-only, development stores)
    - **Done (2026-12-24):** `tests/test_dev_smoke.py` (opt-in, `DATAMIND_DEV_SMOKE=1`; reads only the runtime `BUSINESS_DB_URL` and `MONGODB_URI` from `server/.env`) passed 4 of 4 in 0.91 s against the loaded development stores: session is `datamind_business` / `datamind_analytics_ro` / read-only `on`; metadata matches the reset (as-of, seed, 2000, checksum, version); Customer_Service with no filter returns 20 customers, summary count 2000 equals the sum of `by_status`, every email masked, no `churn_risk_source` on the wire, every source `rule`, a `status=active` filter agrees with `by_status`; Activity_Service for one customer returns `min(50, total)` events, UTC `Z` timestamps in descending order, no `event_id`. Without the variable the 4 tests skip (unit gate 635 passed, 283 skipped).
    - With the development stores loaded in task 10, call the Customer_Service through a short script or test that uses only the runtime Analytics_Role and `activity_reader` (read-only): `get customers with no filter` returns 20 customers, summary count equals the total, no email appears in the DTO. Record the result. The full integration suite is task 14.
    - _Requirements: 14.1, 14.3, 22.1_
  - [x] 12.8 Security checks
    - No connection with the Owner_Role, Loader_Role or Scoring_Role credentials from any repository (AST and unit test). Injection strings never reach SQL as text. No secret, SQL text, email or name in any error. Raw_Records never serialised or logged (search for `logger` use on records). No new third-party dependency.
    - _Requirements: 14.3, 14.4, 14.14, 14.16, 18.1, 22.7, 22.8_
  - [x] 12.9 Quality_Gate and acceptance
    - Four commands from `server/`. Record exit statuses and real counts. Acceptance check of `TASK_BREAKDOWN.md` section 5 for P3-09.
    - _Requirements: 20.1, 20.2, 20.3, 20.4_
  - [x] 12.10 Documentation and progress updates
    - `TASK_BREAKDOWN.md`: P3-09 Completed with evidence; counts and progress recalculated. `PROGRESS_LOG.md`: commands, results, SHA. Add a note for Phase 4 that the MCP adapter emits the service output as is.
    - _Requirements: 3.8, 3.11, 20.5, 20.6, 20.8_
  - [x] 12.11 Commit locally on feat/phase3-data (no push, W-08)
    - Stage by name. Message `P3-09: ...`. Follow-up commit with the SHA. No push.
    - _Requirements: 19.1, 19.2, 19.4_

- [x] 13. P3-10 Validated MongoDB activity repository plus the Activity_Service (D5, D6)
  - [x] 13.1 Objective, scope, files and dependencies
    - Objective: a read-only activity repository that builds queries only from validated fields, and a service that owns the `user_id` to `customer_id` mapping. Function interfaces only.
    - Depends on: P3-06 and P3-08 (Completed). Set P3-10 to In Progress when work starts.
    - Files expected to change: `server/app/repositories/activity.py`, `server/app/services/activity.py`, `server/app/services/dto.py` (activity DTOs), tests listed below, `TASK_BREAKDOWN.md`, `PROGRESS_LOG.md`.
    - Acceptance: Requirements 15 and 23 pass.
    - _Requirements: 15.1, 23.1, 3.7_
  - [x] 13.2 Activity_Repository
    - One entry that takes a single mapping so unknown keys are detectable. Allowed keys: `customer_id`, `event_types`, `timestamp_range`, `limit`, `as_of_date`; allowed `timestamp_range` keys: `start`, `end`. Anything else raises a validation error naming the key, before any query.
    - `customer_id` must be a string matching `^[A-Za-z0-9_-]{1,64}$`. A mapping, list of mappings or `$`-prefixed string raises a validation error naming the field. `event_types`: one to nine values from the Contract_Event_Types. `limit`: integer 1 to 50 (not boolean), default 50.
    - `timestamp_range` bounds follow the contract ISO-8601 pattern; a bound without an offset is UTC, a bound with an offset is converted to UTC; both inclusive; `start` after `end` is refused. With no `timestamp_range` the filter matches only events at or before 23:59:59.999 UTC on the caller's `as_of_date`. With a range the repository applies only the supplied bounds and no implicit cap.
    - Reads only (find, count, aggregate) as the Activity_Reader_User through the P3-08 client. Never imports or queries PostgreSQL. Results are Raw_Records ordered by `timestamp` descending then `event_id` ascending, holding `customer_id`, `event_type`, UTC `timestamp`, `metadata`. Raw `event_counts` come from an aggregation over every matching event regardless of the limit, with one entry per type that has a match. `decimal128` `amount` comes back as `Decimal`. No match gives an empty list and an empty mapping. Database, authentication or timeout errors become a `RepositoryError` with no query text, filter values, URI or credential and no partial list. Redacted `repr`.
    - _Requirements: 15.1, 15.2, 15.3, 15.4, 15.5, 15.6, 15.7, 15.8, 15.9, 15.10, 15.11, 15.12, 15.13, 15.14, 15.15, 15.16_
  - [x] 13.3 Activity_Service
    - Reads the As_Of_Date through the Metadata_Repository and passes it on; passes a supplied `timestamp_range` through unchanged and adds no cap. Maps wire `user_id` to `customer_id` and back. No parameter for a token, `sub` or user context (signature test). Strict DTOs with exactly the contract `search_activity_logs` event fields. Timestamps as UTC ISO-8601 strings with milliseconds ending in `Z`. `event_counts` has one key per type with at least one match and counts of at least 1. `returned` equals the number of events and equals `min(limit, sum(event_counts))`. No match gives an empty list, `returned` 0, empty `event_counts`. A `Decimal` `amount` becomes a JSON number only at this boundary. Repository errors become a `ServiceError` with category and field only. Raw_Records are never serialised or logged. No dataset loaded raises that error, no wall clock.
    - _Requirements: 23.1, 23.2, 23.3, 23.4, 23.5, 23.6, 23.7, 23.8, 23.9, 22.10_
  - [x] 13.4 Unit tests (no database, fake collection and fake repositories)
    - `test_activity_repository_unit.py`: validation tables (bad id, `{"$ne": null}`, `{"$where": "1"}`, `{"$gt": ""}`, list of mappings, `$where`, empty and over-long event type lists, unknown key, unknown range key, limit 0, 51, `True`, `"5"`), timestamp parsing (no offset equals `Z`, offsets converted, `start` after `end`), as-of cap only when `timestamp_range` is absent, range without `end` has no upper cap, filter dict shape using only `$in`, `$gte`, `$lte` constants, ordering, projection, aggregation pipeline, empty result, error mapping, redacted `repr`.
    - `test_activity_service.py`: `user_id` mapping both ways, signature has no token parameter, `returned` invariant over many seeded cases, `event_counts` shape, timestamp format, no-dataset error, error mapping, `Decimal` amount to number. `test_contract_dto_keys.py` addition: event DTO field set equals the contract's, extra keys forbidden.
    - The import-boundary test of task 12 is re-run with the new modules present.
    - _Requirements: 15.3, 15.4, 15.5, 15.6, 15.7, 15.8, 15.9, 15.10, 15.11, 15.12, 15.14, 15.15, 15.16, 23.2, 23.3, 23.4, 23.5, 23.6, 23.7, 23.8, 23.10, 24.4, 20.1_
  - [x] 13.5 Security checks
    - No operator can reach MongoDB: only validated scalars and code constants build the filter. The repository opens no PostgreSQL connection and no write operation (AST check for insert, update, delete, drop). No token or `sub` flows into the service. No URI, filter value or query text in errors.
    - _Requirements: 15.1, 15.2, 15.4, 15.13, 23.2, 23.8, 18.1_
  - [x] 13.6 Quality_Gate and acceptance
    - Four commands from `server/`. Record exit statuses and real counts. Acceptance check of `TASK_BREAKDOWN.md` section 5 for P3-10.
    - _Requirements: 20.1, 20.2, 20.3, 20.4_
  - [x] 13.7 Documentation and progress updates
    - `TASK_BREAKDOWN.md`: P3-10 Completed with evidence; counts and progress recalculated. `PROGRESS_LOG.md`: commands, results, SHA.
    - _Requirements: 3.8, 3.11, 20.5, 20.6, 20.8_
  - [x] 13.8 Commit locally on feat/phase3-data (no push, W-08)
    - Stage by name. Message `P3-10: ...`. Follow-up commit with the SHA. No push.
    - _Requirements: 19.1, 19.2, 19.4_

- [x] 14. P3-11 PostgreSQL migration and repository integration tests
  - [x] 14.1 Objective, scope, files and dependencies
    - Objective: finish and consolidate the PostgreSQL integration tests so that migrations, constraints, foreign keys, privileges, the predicate, rounding and the Customer_Repository and Customer_Service are verified on a real server without risk to development data.
    - Depends on: P3-09 and P3-07 (both Completed; P3-07 is the correction of Requirement 3, because the tests run on a dataset built by the Reset_Command). Set P3-11 to In Progress when work starts.
    - Files expected to change: `server/tests/integration/conftest.py` (`schema_ready` and `built_dataset` session fixtures), `test_it_migrations.py`, `test_it_constraints.py`, `test_it_privileges.py` (completed in tasks 5 and 6, reviewed here), new `test_it_predicate_parity.py`, `test_it_numeric.py`, `test_it_customer_repository.py`, `TASK_BREAKDOWN.md`, `PROGRESS_LOG.md`.
    - Acceptance: Requirement 16 (all 17 criteria) passes with the destructive variables set. Tests skip, naming each missing variable, when a variable is absent.
    - _Requirements: 16.1, 16.11, 3.7_
  - [x] 14.2 Fixtures and criterion matrix
    - `schema_ready` (migrate then `mongo_setup` on the test targets, idempotent) and `built_dataset` (the Reset_Command run in-process once with `--seed 20261223 --as-of 2026-12-23 --customers 200`). Tests that change data restore it in `finally` or re-run the reset when restoration is not exact.
    - Build a table in `PROGRESS_LOG.md` that maps each criterion 16.1 to 16.17 to its test name, and add any case that earlier tasks did not cover (migration cases 16.1, 16.10, 16.12 to 16.14; constraint and foreign-key cases 16.2, 16.3; privilege cases 16.4 to 16.6).
    - _Requirements: 16.1, 16.2, 16.3, 16.4, 16.5, 16.6, 16.10, 16.11, 16.12, 16.13, 16.14, 25.1, 25.3, 25.4_
  - [x] 14.3 Customer_Repository and Customer_Service integration tests (`test_it_customer_repository.py`)
    - On the 200-customer dataset: each allowed filter returns only matching customers; a 365-day `date_range` is accepted and a 366-day and a start-after-end range raise a validation error; no limit returns at most 20; limits 1 and 50 accepted, 0 and 51 refused; order by numeric `customer_id`; the summary count equals all matching rows when it exceeds the limit; a non-matching filter gives an empty list, count 0, `total_monthly_spend` 0 and null averages; `repr` contains no email; `churn_risk_source` is `rule` for every customer with `active_model_version=None`, and `model` only for a customer with a `churn_predictions` row for a test-only version string that the test inserts as the Scoring_Role or Owner_Role on the Test_Target and removes afterwards.
    - SQL-injection literals `' OR '1'='1` and `'; DROP TABLE customers; --` either raise a validation error before SQL or return only rows equal to the literal; the tables and row counts are unchanged afterwards.
    - A database error or a statement timeout during a repository call gives an error text with no SQL text, URL, password or credential.
    - Subscription invariants on the dataset: every `subscriptions.status` agrees with the Active_Predicate at the As_Of_Date; each customer has at most one active subscription on every date from the earliest `start_date` to the As_Of_Date; `churned_at` follows the lifecycle rule; `monthly_spend` equals the `monthly_price` of the active subscription or 0; `contract_months` equals the `term_months` of the subscription with the highest (`start_date`, numeric `id`).
    - A non-target database is refused by the harness (skip with the database name).
    - _Requirements: 16.7, 16.8, 16.9, 16.15, 25.3, 25.4, 4.15, 4.16, 4.17_
  - [x] 14.4 Predicate parity and numeric policy (`test_it_predicate_parity.py`, `test_it_numeric.py`)
    - Parity: as the Owner_Role in a transaction that is rolled back, create a table of subscription edge cases covering `start_date` = D, `end_date` = D, `end_date` = D − 1, `cancelled_at` = D, `cancelled_at` = D + 1, `start_date` = D + 1, NULL `end_date` and NULL `cancelled_at` in every combination. Evaluate `ACTIVE_ON_DATE_SQL` with D bound and `is_active_on` on the same rows and assert identical results. Check the overlap formula against day-by-day activity.
    - Numeric: persisted money and rounded figures equal the Python ROUND_HALF_EVEN results for a table of half-way values (0.125, 0.135, 2.675, 1.005 at three decimals, rounded in Python before persistence); the repository summary averages equal the Python computation from the exact sums; a contrast test records that PostgreSQL `round(0.125, 2)` gives `0.13` while the code never uses it.
    - _Requirements: 16.16, 16.17, 4.15, 4.25_
  - [x] 14.5 Security checks
    - Test output, skip messages and tracebacks hold no Destructive_Test_Variable value (assert by scanning captured output for the marker). No destructive step ran against `datamind_host`, `datamind_business` or `datamind_activity` (connection recorder in the harness). The P3-08 health tests and the Health_Test_Variables are unchanged.
    - _Requirements: 16.9, 16.11, 25.1, 25.5, 25.7_
  - [x] 14.6 Quality_Gate and acceptance
    - Four commands from `server/`, then `pytest tests/integration` with the Destructive_Test_Variables set (record pass, fail, skip counts) and once without them (every destructive test skipped with named variables, exit 0). Acceptance check of `TASK_BREAKDOWN.md` section 5 for P3-11.
    - _Requirements: 20.1, 20.2, 20.3, 20.4, 25.4_
  - [x] 14.7 Documentation and progress updates
    - `TASK_BREAKDOWN.md`: P3-11 Completed with evidence; counts and progress recalculated. `PROGRESS_LOG.md`: commands, results, the criterion matrix, SHA.
    - _Requirements: 3.8, 3.11, 20.5, 20.6, 20.8_
  - [x] 14.8 Commit locally on feat/phase3-data (no push, W-08)
    - Stage by name. Message `P3-11: ...`. Follow-up commit with the SHA. No push.
    - _Requirements: 19.1, 19.2, 19.4_

- [x] 15. P3-12 MongoDB and cross-database integration tests
  - [x] 15.1 Objective, scope, files and dependencies
    - Objective: verify the validator, indexes, users, Activity_Repository, Activity_Service, Consistency_Checker and Reset_Command on real servers, using only the Test_Targets.
    - Depends on: P3-07 and P3-10 (both Completed). Set P3-12 to In Progress when work starts.
    - Files expected to change: `server/tests/integration/test_it_mongo_validator.py` (reviewed against Requirement 17.1 to 17.4, 17.15 to 17.17, completed in task 9), new `test_it_activity_repository.py`, `test_it_consistency.py`, `test_it_reset.py`, `test_it_isolation.py` (completed), `test_it_loaders.py` (reviewed), `TASK_BREAKDOWN.md`, `PROGRESS_LOG.md`.
    - Acceptance: Requirement 17 (all 18 criteria) and Requirements 25.8 and 25.10 pass. Tests skip, naming each missing variable, when a variable is absent.
    - _Requirements: 17.1, 17.12, 3.7_
  - [x] 15.2 Validator, indexes, users, decimal round trip
    - Map each of 17.1 to 17.4, 17.15 to 17.17 to a named test in a table in `PROGRESS_LOG.md`. Add any case missing from task 9, keeping the 17.16 cases as separate, named tests.
    - _Requirements: 17.1, 17.2, 17.3, 17.4, 17.15, 17.16, 17.17_
  - [x] 15.3 Activity_Repository and Activity_Service (`test_it_activity_repository.py`)
    - Injection values `{"$ne": null}`, `{"$where": "1"}`, `{"$gt": ""}`, a list of mappings and the string `$where` each raise a validation error and no query reaches the database (command monitor or a counting client wrapper).
    - On the 200-customer dataset: newest first; 50 events by default when the customer has more than 50; exactly N for limit N from 1 to 50; limits 0 and 51 refused; the sum of raw counts equals all matching events whatever the limit. A bound without an offset returns the same events as the bound with `Z`; an empty range gives an empty list and empty counts; through the Activity_Service every timestamp ends in `Z`.
    - With no `timestamp_range`, an event dated after the As_Of_Date that the test inserts as the Activity_Loader_User is not returned. With a range holding only a `start` before it, the event is returned. The test removes the event afterwards.
    - _Requirements: 17.5, 17.6, 17.7, 17.14, 15.8_
  - [x] 15.4 Consistency checker tests (`test_it_consistency.py`)
    - Clean run on a dataset built by the Reset_Command: exit 0 and every count 0. Separate tests, each restored by a reset or by deleting the inserted rows: an orphan event (an event with no `customers` row); a deleted `purchase` event; a changed `subscriptions.status` (status check); an extra overlapping subscription inserted by the Owner_Role (overlap check). Each exits 1 and lists the affected customer id.
    - Materialiser: 0 status changes on a fresh load; export after materialisation reproduces the business part of the checksum.
    - _Requirements: 17.8, 17.9, 17.11, 17.13_
  - [x] 15.5 Reset tests (`test_it_reset.py`) and role-set isolation
    - Two resets with identical parameters give the same Dataset_Checksum and the same Activity_Collection count. A wrong `--confirm-business-db` exits 1 with unchanged counts. A reset run with the read-only runtime Analytics login injected through a test-only `main` argument (never the environment) against `datamind_business` is refused by the guard before any generation, and the development row counts read through the same read-only login are unchanged. A `--profile test` run whose owner URL points at `datamind_host` or `postgres` fails at connection with exit 2. Host-table refusal: as the Owner_Role create `users` (and separately `_prisma_migrations`) in `datamind_business_test`, run the reset, expect exit 1 and unchanged counts, drop the table in `finally`.
    - Validation-failure test: the hook corrupts a staged file after step 1; the run exits non-zero; every Business_Table row count, the Activity_Collection count, the `dataset_metadata` checksum and the output directory are equal before and after.
    - `test_it_isolation.py` (completed): `activity_test_*` users refused on `datamind_activity`; `activity_*` development users refused on `datamind_activity_test`; catalog facts via `has_database_privilege` and `usersInfo`; no destructive connection opened.
    - _Requirements: 17.10, 17.18, 25.8, 25.10, 12.1, 12.2, 12.15, 12.16, 6.17_
  - [x] 15.6 Security checks
    - No destructive step against a non-target database; refusal tests use read-only connections only. Secret scan of test output with the marker. Every test that inserts, deletes, resets or drops goes through the harness guard, and a test with a missing variable is reported skipped, not passed or failed.
    - _Requirements: 17.12, 25.3, 25.4, 25.5, 25.7_
  - [x] 15.7 Quality_Gate and acceptance
    - Four commands from `server/`, then `pytest tests/integration` with the variables set (pass, fail, skip counts as printed) and without them (all destructive tests skipped with named variables). Acceptance check of `TASK_BREAKDOWN.md` section 5 for P3-12.
    - _Requirements: 20.1, 20.2, 20.3, 20.4, 17.12_
  - [x] 15.8 Documentation and progress updates
    - `TASK_BREAKDOWN.md`: P3-12 Completed with evidence; counts and progress recalculated. `PROGRESS_LOG.md`: commands, results, the Requirement 17 test table, SHA.
    - _Requirements: 3.8, 3.11, 20.5, 20.6, 20.8_
  - [x] 15.9 Commit locally on feat/phase3-data (no push, W-08)
    - Stage by name. Message `P3-12: ...`. Follow-up commit with the SHA. No push.
    - _Requirements: 19.1, 19.2, 19.4_

- [x] 16. Checkpoint D: all Phase 3 tasks implemented
  - Confirm that P3-02 to P3-07 and P3-09 to P3-12 are Completed or Blocked in `TASK_BREAKDOWN.md`, with evidence and commit SHAs in `PROGRESS_LOG.md`. Run the Quality_Gate once. Compare remote-tracking SHAs with the snapshot and confirm `main` is unchanged.
  - Ask the Project Owner if questions arise before the final gate.
  - _Requirements: 19.7, 20.3, 26.1_

- [x] 17. Final Phase 3 gate and report (stop afterwards)
  - [x] 17.1 Objective, scope and dependencies
    - Objective: prove Phase 3 end to end, review the whole diff, confirm the W-08 and secret rules, and report. Files expected to change: `PROGRESS_LOG.md`, `TASK_BREAKDOWN.md`, `server/README.md` (how to run the commands and the tests), this file's boxes. No source change unless a check fails.
    - Depends on: every Phase 3 task P3-01 to P3-12 Completed or Blocked.
    - _Requirements: 26.1, 20.8_
  - [x] 17.2 Full Quality_Gate and full integration suite
    - From `server/`: `black --check --diff .`, `flake8 .`, `mypy`, `pytest`, each exit status and pass, fail, skip counts as printed.
    - Full integration suite with every Destructive_Test_Variable set, and the final-gate test with `DATAMIND_FINAL_GATE=1`: one full 2,000-customer reset on the Test_Targets, `verify_dataset`, and a second reset with the same parameters whose Dataset_Checksum, row counts and event counts are compared with the first. Zero failures and zero skips are required.
    - Run the P3-08 health tests with the Health_Test_Variables, `status.ps1 -Verify`, and `GET /health/ready`. Record exit statuses and counts.
    - If a check fails or a test is skipped, set the affected task to In Progress, fix the cause, and repeat this sub-task before 17.4.
    - _Requirements: 26.1, 26.2, 25.6, 20.3, 20.7_
  - [x] 17.3 Secrets, tracked files and contract checks
    - Search the branch diff and all committable files for each development and test secret value (counts only). Run `git ls-files` and `git status` and confirm that no `.env` file, no `server/.env.scripts`, no secrets file, database data directory, log file or generated dataset file is tracked or staged. Record the commands and real output.
    - If a file of those kinds is tracked or staged: `git rm --cached` it (working copy kept), add an ignore rule, re-run the check, and report the file name. No history rewrite, no GitHub operation.
    - Confirm `git diff --exit-code d981059 -- docs/contracts/mcp-tool-contract.json` exits 0.
    - _Requirements: 18.1, 18.6, 18.7, 18.8, 26.4_
  - [x] 17.4 Diff review against the Phase 2 head
    - Run `git diff --name-status d981059..HEAD`. Record the command and every changed path with its change type (added, modified, deleted). Review for unintended files. If the diff contains `docs/contracts/mcp-tool-contract.json`, a `.env` file, `server/.env.scripts`, a secrets file, a data directory, a log file or a generated dataset file, record it, list it in the report as an unresolved issue, and do not mark Phase 3 complete.
    - _Requirements: 26.3, 26.4_
  - [x] 17.5 Git-state confirmation (W-08)
    - Confirm that the local `main` SHA equals the snapshot of task 1, that `feat/phase3-data` is only ahead of `origin/feat/phase3-data` (`git rev-list --left-right --count origin/feat/phase3-data...feat/phase3-data` shows 0 on the left), and that the remote-tracking SHAs equal the snapshot (otherwise record the reflog entry and report). Confirm that no commit message or log shows a GitHub operation. Record commands and real results.
    - _Requirements: 19.2, 19.4, 19.7, 19.8_
  - [x] 17.6 Progress recalculation, final log entry and report
    - Recalculate progress as the sum of points of Completed tasks divided by the sum of all points, to one decimal place. Update "Last updated", summary rows and counts. Write the final `PROGRESS_LOG.md` entry.
    - Report to the Project Owner: each Completed task id with its local commit SHAs, each Blocked task id with its blocker, the recalculated progress, the `PROGRESS_LOG.md` entries that hold the evidence, the Python 3.11 status (verified with authorisation, or pending), confirmation that no GitHub operation was performed and that `main` is at its pre-Phase 3 commit.
    - _Requirements: 26.5, 20.5, 20.6, 20.8_
  - [x] 17.7 Commit locally on feat/phase3-data (no push, W-08), then stop
    - Stage by name. Message `Phase 3 final gate: ...`. Follow-up commit with the SHA. No push.
    - Stop. Create no Phase 4 code or file. Leave every Phase 4 task Not Started until the Project Owner authorises Phase 4.
    - _Requirements: 19.1, 19.2, 26.6_

## Task Dependency Graph

The order is strictly sequential. Each task starts after the one before it is Completed and committed. Documented task ids in brackets.

```mermaid
flowchart TD
    T1["1 (P2-02)"] --> T2["2 (P3-02)"]
    T2 --> T3["3 (P3-01 extension)"]
    T3 --> T4["4 Checkpoint A"]
    T4 --> T5["5 (P3-03)"]
    T5 --> T6["6 (P3-04)"]
    T6 --> T7["7 Checkpoint B"]
    T7 --> T8["8 (P3-05)"]
    T8 --> T9["9 (P3-06)"]
    T9 --> T10["10 (P3-07)"]
    T10 --> T11["11 Checkpoint C"]
    T11 --> T12["12 (P3-09)"]
    T12 --> T13["13 (P3-10)"]
    T13 --> T14["14 (P3-11)"]
    T14 --> T15["15 (P3-12)"]
    T15 --> T16["16 Checkpoint D"]
    T16 --> T17["17 Final gate"]
```

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2"] },
    { "id": 2, "tasks": ["1.3"] },
    { "id": 3, "tasks": ["1.4"] },
    { "id": 4, "tasks": ["1.5"] },
    { "id": 5, "tasks": ["1.6"] },
    { "id": 6, "tasks": ["1.7"] },
    { "id": 7, "tasks": ["1.8"] },
    { "id": 8, "tasks": ["1.9"] },
    { "id": 9, "tasks": ["1.10"] },
    { "id": 10, "tasks": ["2.1"] },
    { "id": 11, "tasks": ["2.2"] },
    { "id": 12, "tasks": ["2.3"] },
    { "id": 13, "tasks": ["2.4"] },
    { "id": 14, "tasks": ["2.5"] },
    { "id": 15, "tasks": ["2.6"] },
    { "id": 16, "tasks": ["2.7"] },
    { "id": 17, "tasks": ["3.1"] },
    { "id": 18, "tasks": ["3.2"] },
    { "id": 19, "tasks": ["3.3"] },
    { "id": 20, "tasks": ["3.4"] },
    { "id": 21, "tasks": ["3.5"] },
    { "id": 22, "tasks": ["3.6"] },
    { "id": 23, "tasks": ["3.7"] },
    { "id": 24, "tasks": ["3.8"] },
    { "id": 25, "tasks": ["3.9"] },
    { "id": 26, "tasks": ["3.10"] },
    { "id": 27, "tasks": ["4"] },
    { "id": 28, "tasks": ["5.1"] },
    { "id": 29, "tasks": ["5.2"] },
    { "id": 30, "tasks": ["5.3"] },
    { "id": 31, "tasks": ["5.4"] },
    { "id": 32, "tasks": ["5.5"] },
    { "id": 33, "tasks": ["5.6"] },
    { "id": 34, "tasks": ["5.7"] },
    { "id": 35, "tasks": ["5.8"] },
    { "id": 36, "tasks": ["5.9"] },
    { "id": 37, "tasks": ["5.10"] },
    { "id": 38, "tasks": ["5.11"] },
    { "id": 39, "tasks": ["5.12"] },
    { "id": 40, "tasks": ["6.1"] },
    { "id": 41, "tasks": ["6.2"] },
    { "id": 42, "tasks": ["6.3"] },
    { "id": 43, "tasks": ["6.4"] },
    { "id": 44, "tasks": ["6.5"] },
    { "id": 45, "tasks": ["6.6"] },
    { "id": 46, "tasks": ["6.7"] },
    { "id": 47, "tasks": ["6.8"] },
    { "id": 48, "tasks": ["6.9"] },
    { "id": 49, "tasks": ["7"] },
    { "id": 50, "tasks": ["8.1"] },
    { "id": 51, "tasks": ["8.2"] },
    { "id": 52, "tasks": ["8.3"] },
    { "id": 53, "tasks": ["8.4"] },
    { "id": 54, "tasks": ["8.5"] },
    { "id": 55, "tasks": ["8.6"] },
    { "id": 56, "tasks": ["8.7"] },
    { "id": 57, "tasks": ["8.8"] },
    { "id": 58, "tasks": ["8.9"] },
    { "id": 59, "tasks": ["8.10"] },
    { "id": 60, "tasks": ["8.11"] },
    { "id": 61, "tasks": ["8.12"] },
    { "id": 62, "tasks": ["9.1"] },
    { "id": 63, "tasks": ["9.2"] },
    { "id": 64, "tasks": ["9.3"] },
    { "id": 65, "tasks": ["9.4"] },
    { "id": 66, "tasks": ["9.5"] },
    { "id": 67, "tasks": ["9.6"] },
    { "id": 68, "tasks": ["9.7"] },
    { "id": 69, "tasks": ["9.8"] },
    { "id": 70, "tasks": ["9.9"] },
    { "id": 71, "tasks": ["9.10"] },
    { "id": 72, "tasks": ["9.11"] },
    { "id": 73, "tasks": ["10.1"] },
    { "id": 74, "tasks": ["10.2"] },
    { "id": 75, "tasks": ["10.3"] },
    { "id": 76, "tasks": ["10.4"] },
    { "id": 77, "tasks": ["10.5"] },
    { "id": 78, "tasks": ["10.6"] },
    { "id": 79, "tasks": ["10.7"] },
    { "id": 80, "tasks": ["10.8"] },
    { "id": 81, "tasks": ["10.9"] },
    { "id": 82, "tasks": ["10.10"] },
    { "id": 83, "tasks": ["10.11"] },
    { "id": 84, "tasks": ["11"] },
    { "id": 85, "tasks": ["12.1"] },
    { "id": 86, "tasks": ["12.2"] },
    { "id": 87, "tasks": ["12.3"] },
    { "id": 88, "tasks": ["12.4"] },
    { "id": 89, "tasks": ["12.5"] },
    { "id": 90, "tasks": ["12.6"] },
    { "id": 91, "tasks": ["12.7"] },
    { "id": 92, "tasks": ["12.8"] },
    { "id": 93, "tasks": ["12.9"] },
    { "id": 94, "tasks": ["12.10"] },
    { "id": 95, "tasks": ["12.11"] },
    { "id": 96, "tasks": ["13.1"] },
    { "id": 97, "tasks": ["13.2"] },
    { "id": 98, "tasks": ["13.3"] },
    { "id": 99, "tasks": ["13.4"] },
    { "id": 100, "tasks": ["13.5"] },
    { "id": 101, "tasks": ["13.6"] },
    { "id": 102, "tasks": ["13.7"] },
    { "id": 103, "tasks": ["13.8"] },
    { "id": 104, "tasks": ["14.1"] },
    { "id": 105, "tasks": ["14.2"] },
    { "id": 106, "tasks": ["14.3"] },
    { "id": 107, "tasks": ["14.4"] },
    { "id": 108, "tasks": ["14.5"] },
    { "id": 109, "tasks": ["14.6"] },
    { "id": 110, "tasks": ["14.7"] },
    { "id": 111, "tasks": ["14.8"] },
    { "id": 112, "tasks": ["15.1"] },
    { "id": 113, "tasks": ["15.2"] },
    { "id": 114, "tasks": ["15.3"] },
    { "id": 115, "tasks": ["15.4"] },
    { "id": 116, "tasks": ["15.5"] },
    { "id": 117, "tasks": ["15.6"] },
    { "id": 118, "tasks": ["15.7"] },
    { "id": 119, "tasks": ["15.8"] },
    { "id": 120, "tasks": ["15.9"] },
    { "id": 121, "tasks": ["16"] },
    { "id": 122, "tasks": ["17.1"] },
    { "id": 123, "tasks": ["17.2"] },
    { "id": 124, "tasks": ["17.3"] },
    { "id": 125, "tasks": ["17.4"] },
    { "id": 126, "tasks": ["17.5"] },
    { "id": 127, "tasks": ["17.6"] },
    { "id": 128, "tasks": ["17.7"] }
  ]
}
```

Documented dependencies that this order respects: P3-03 after P3-01 and P3-02; P3-04 after P3-03; P3-05 after P3-02, P3-03 and P3-04; P3-06 after P3-01 and P3-05; P3-07 after P3-05 and P3-06; P3-09 after P3-03, P3-04 and P3-08; P3-10 after P3-06 and P3-08; P3-11 after P3-09 and P3-07; P3-12 after P3-07 and P3-10. P3-09 and P3-10 could run before P3-07 on paper, but the order above keeps one task at a time. P3-11 needs the dataset built by P3-07.

## Notes

- Test and checkpoint wording: "Ask the Project Owner" steps (PUBLIC `CONNECT` on `postgres` and `template1` in 3.1, answered 2026-12-23: no change; the check-count wording in 3.8, answered 2026-12-23; Python 3.11 in 8.7, the development-store reset in 10.7) are questions to answer before the step. They are not assumptions.
- A destructive test never runs against `datamind_host`, `datamind_business` or `datamind_activity`. The single development-store reset is in 10.7 and needs explicit confirmation.
- Work stops at the end of task 17. No deploy, no GitHub operation, no Phase 4 work.

## Coverage

Task numbers are the numbers of this file. The documented task ids are P2-02 (1), P3-02 (2), the P3-01 provisioning extension (3), P3-03 (5), P3-04 (6), P3-05 (8), P3-06 (9), P3-07 (10), P3-09 (12), P3-10 (13), P3-11 (14), P3-12 (15) and the final gate (17). Tasks 4, 7, 11 and 16 are checkpoints.

| Requirement | Subject | Tasks |
|---|---|---|
| 1 | Record approval of D1 to D10 | 1 |
| 2 | Propagate approval status | 1 |
| 3 | Re-status Phase 3 and correct two dependencies | 1; status updates in 2, 5, 6, 8, 9, 10, 12, 13, 14, 15 |
| 4 | Data dictionary and generator specification | 2; implemented by 5, 8, 12, 14 |
| 5 | Migrations and Migration_Runner | 5; 5.16 completes in 6 |
| 6 | Roles and table privileges | 3 (settings, isolation), 6, 15 |
| 7 | Deterministic generator | 8 |
| 8 | PostgreSQL loader | 8 |
| 9 | MongoDB validator, indexes and users | 3 (users), 9, 15 |
| 10 | MongoDB event loader | 9 |
| 11 | Materialised metrics | 10 |
| 12 | Reset command | 10, 15 |
| 13 | Consistency check | 10, 15 |
| 14 | Metadata and customer repositories | 12, 14 |
| 15 | Activity repository | 13, 15 |
| 16 | PostgreSQL integration tests | 5, 6, 14 |
| 17 | MongoDB and cross-database integration tests | 9, 15 |
| 18 | Credential and data-file handling | 3, 5 to 15 (security sub-tasks), 17 |
| 19 | Local-only Git workflow | 1, every commit sub-task, 4, 7, 11, 16, 17 |
| 20 | Quality gates and recorded evidence | 3, 5 to 15 (gate and documentation sub-tasks), 8 (20.9), 17 |
| 21 | Provisioning extension | 3 |
| 22 | Customer service layer | 12 |
| 23 | Activity service layer | 13 |
| 24 | Repository import boundary | 12, 13 |
| 25 | Destructive test targets | 5 (harness), 6, 8, 14, 15, 17 |
| 26 | Completion report and stop | 17 |
