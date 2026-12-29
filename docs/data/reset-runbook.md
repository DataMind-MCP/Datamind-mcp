# DataMind MCP: dataset reset runbook

How to rebuild the business data in PostgreSQL and MongoDB from a seeded synthetic dataset, and how to recover from a failed run. Implements Requirement 12 of `.kiro/specs/phase3-business-data` (P3-07). All data is synthetic.

## 1. Commands

Run from `server/` with the server virtual environment.

| Command | Purpose | Roles used |
|---|---|---|
| `python -m scripts.migrate --profile dev\|test` | Forward-only schema and privilege migrations | Owner_Role |
| `python -m scripts.mongo_setup --profile dev\|test` | `activity_events` validator and indexes | `activity_owner` (`dbAdmin`) |
| `python -m scripts.generate_dataset --seed N --as-of YYYY-MM-DD [--customers N] [--output-dir PATH]` | Write the five Dataset_Files | none |
| `python -m scripts.load_postgres --profile dev\|test [--dataset-dir PATH]` | Load business rows into empty tables | Loader_Role |
| `python -m scripts.load_mongo --profile dev\|test [--dataset-dir PATH]` | Load events into an empty collection | `activity_loader` (`activityEventWriter`) |
| `python -m scripts.materialize_metrics --profile dev\|test` | `customer_metrics` and `customers.status` | Loader_Role, `activity_reader` |
| `python -m scripts.check_consistency --profile dev\|test` | Seven cross-store checks (read-only) | Analytics_Role, `activity_reader` |
| `python -m scripts.verify_dataset --profile dev\|test` | Export, checksum and regeneration compare (read-only) | Analytics_Role, `activity_reader` |
| `python -m scripts.reset_dataset ...` | The only command that empties the stores | all of the above, as listed per step |

`--profile dev` reads the development script variables and may reach only `datamind_business` and `datamind_activity`. `--profile test` reads only the `DATAMIND_DESTRUCTIVE_TEST_*` variables and may reach only a `_test` database listed in `DATAMIND_DESTRUCTIVE_TEST_TARGETS`.

No ordinary loader can empty a store: both loaders refuse a non-empty table or collection and have no force, overwrite, truncate or replace flag. The Loader_Role has no `DELETE` or `TRUNCATE` privilege, and `activityEventWriter` has no drop or index action.

## 2. The Reset_Command

```text
python -m scripts.reset_dataset --profile dev|test \
    --confirm-business-db <name> --confirm-activity-db <name> \
    --seed N --as-of YYYY-MM-DD [--customers N] [--dataset-dir PATH] [--statement-timeout-ms N]
```

`--seed` and `--as-of` are required, so a reset can be repeated exactly. `--customers` defaults to 2,000 (1 to 100,000).

### 2.1 Refusals (read-only, before anything is generated)

- Parameter errors exit 2 and name the parameter.
- `--confirm-business-db` must equal the `current_database()` that the Owner_Role connection reports, and `--confirm-activity-db` must equal the database of both MongoDB connections.
- The business database must pass the profile allowlist; the Owner_Role login must be its owner; a database holding a `users` or `_prisma_migrations` table (the Host) is refused.
- The loader and analytics connections must report the same business database.
- Every refusal prints the database name and exits 1. Nothing is written.

### 2.2 Steps

| Step | Action | Credentials | State after a failure in this step |
|---|---|---|---|
| 1 | Generate into `<dataset-dir parent>/reset-staging-<pid>/` (atomic write) | none | stores unchanged, output unchanged, staging removed |
| 2 | Validate the staged files: digests against the manifest, `dataset_checksum`, manifest against the parameters (`seed`, `as_of_date`, `customer_count`, `history_months`, `generator_version`), row and event counts, gap-free id sequences | none | stores unchanged, output unchanged, staging removed |
| 3 | Repeat the guards on the same connections; `TRUNCATE` of the six business tables in one transaction (Owner_Role, `RESTART IDENTITY`; `migration_history` stays); delete every event (`delete_many`, loader) | Owner_Role, `activity_loader` | business `unchanged` or `empty`, activity `unchanged` or `empty` |
| 4 | PG_Loader (one transaction) | Loader_Role | business `empty`, activity `empty` |
| 5 | Event_Loader (removes its own partial insert) | `activity_loader` | business `loaded`, activity `empty` |
| 6 | Metrics_Materializer (one transaction) | Loader_Role, `activity_reader` | business `loaded`, activity `loaded` |
| 7 | Consistency_Checker | Analytics_Role, `activity_reader` | business `materialised`, activity `loaded`; the failing checks are printed |
| 8 | Swap the staging directory into the dataset directory | none | stores complete; output old or absent; staging kept |

The collection, the validator and the indexes are never dropped. The command opens no connection to any other database.

## 3. Failure and recovery

PostgreSQL and MongoDB cannot form one atomic transaction. Each PostgreSQL step (3, 4, 6) is its own transaction and is all-or-nothing; the Event_Loader deletes its own partial insert. After a failure from step 3 on the command prints:

```text
error: reset_dataset: step <n> (<name>) failed: <fixed reason>
business store: unchanged | empty | loaded | materialised
activity store: unchanged | empty | loaded
recovery: re-run with the same parameters, then verify_dataset
```

Recovery is always the same:

1. Fix the cause named in the message (a stopped server, a wrong password, a locked folder).
2. Re-run the Reset_Command with the same parameters. Generation is deterministic, so the run produces the same bytes, empties both stores again and reloads them; the outcome does not depend on where the earlier run stopped.
3. Run `python -m scripts.check_consistency` (all seven counts 0, exit 0) and `python -m scripts.verify_dataset` (every line `PASS`).

If step 8 failed, the stores are already correct; re-run the command or move the kept staging directory by hand.

The schema migrations use the advisory lock key `0x444D4D4947` (`DMMIG`); do not run `migrate` while a reset runs.

## 4. Safety rules

- A development reset is a deliberate act. It needs the Project Owner's explicit confirmation for the named databases; in Phase 3 the resets ran on `datamind_business_test` and `datamind_activity_test`, plus one development reset of `datamind_business` and `datamind_activity` that the Project Owner authorised on 2026-12-24 (`docs/data/dataset.md` section 12.2).
- Never point `--profile dev` variables at a test database or the reverse: the profile guard refuses it.
- The Host database (`datamind_host`) is never a target. Any database holding the Host tables is refused.
- Output never contains a password or a connection URL.
