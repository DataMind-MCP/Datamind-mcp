"""Reset_Command: generate, validate, then replace both stores (design 10.2, Req 12).

Usage (from ``server/``)::

    python -m scripts.reset_dataset --confirm-business-db NAME
        --confirm-activity-db NAME
        --seed N --as-of YYYY-MM-DD [--customers N] [--profile dev|test]
        [--dataset-dir PATH] [--statement-timeout-ms N]

Pre-flight (read-only): parameters; both confirmations equal the names the
servers report; profile allowlists; owner identity; refusal of any database
holding a Host table. Steps 1 and 2 (generate into a staging directory and
validate it) change nothing in either store. The guards run again on the
destructive connection immediately before step 3. A failure from step 3 on
prints the observed state of each store; a re-run with the same parameters
replaces everything with the same outcome (docs/data/reset-runbook.md).
"""

from __future__ import annotations

import argparse
import os
import shutil
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Final

import psycopg
from psycopg import sql
from pymongo.errors import PyMongoError

from app.domain.constants import GENERATOR_VERSION, HISTORY_MONTHS
from app.domain.dataset_files import (
    CSV_FILES,
    EVENTS_FILE,
    DatasetFileError,
    VerifiedDataset,
    swap_into,
    verify_dataset_dir,
    write_atomically,
)
from app.domain.formats import fmt_date
from app.domain.ids import (
    CUSTOMER_PREFIX,
    EVENT_PREFIX,
    SUBSCRIPTION_PREFIX,
    TRANSACTION_PREFIX,
    id_sequence,
)
from scripts import load_mongo, load_postgres
from scripts._cli_core import CommandFailure, ConfigError, ExitCode, run_cli
from scripts._config import (
    PROFILES,
    Credentials,
    assert_activity_target,
    load_credentials,
    parse_statement_timeout,
)
from scripts._dataset_dir import resolve_dataset_dir
from scripts._db import (
    BUSINESS_STORE,
    classify_pg_error,
    pg_connect,
    start_maintenance_session,
)
from scripts._mongo import (
    ACTIVITY_STORE,
    COLLECTION,
    classify_mongo_error,
    mongo_connect,
)
from scripts._report import Reporter
from scripts.check_consistency import report_lines, run_checks
from scripts.gen.assemble import build_dataset, write_files
from scripts.gen.params import GeneratorParams, ParamError
from scripts.materialize_metrics import materialize
from scripts.migrate import check_target

COMMAND: Final = "reset_dataset"
TRUNCATE_SQL: Final = (
    "TRUNCATE TABLE customers, subscriptions, transactions, customer_metrics, "
    "churn_predictions, dataset_metadata RESTART IDENTITY"
)
COUNT_TABLES: Final = (
    "customers",
    "subscriptions",
    "transactions",
    "customer_metrics",
    "churn_predictions",
    "dataset_metadata",
)
ID_PREFIX: Final = {
    "customers.csv": CUSTOMER_PREFIX,
    "subscriptions.csv": SUBSCRIPTION_PREFIX,
    "transactions.csv": TRANSACTION_PREFIX,
}


@dataclass
class ResetHooks:
    """Test-only hooks (keyword argument of ``main``; never a flag or variable)."""

    after_generate: Callable[[Path], None] | None = None


class StoreState:
    def __init__(self) -> None:
        self.business = "unchanged"
        self.activity = "unchanged"

    def lines(self) -> list[str]:
        return [f"business store: {self.business}", f"activity store: {self.activity}"]


def generate_staged(params: GeneratorParams, staging: Path) -> None:
    dataset = build_dataset(params)
    write_atomically(staging, lambda tmp: write_files(dataset, tmp), command=COMMAND)


def _gap_free(path: Path, prefix: str, header: bool) -> bool:
    expected = 1
    with path.open("r", encoding="utf-8", newline="") as handle:
        if header:
            handle.readline()
        for line in handle:
            if prefix == EVENT_PREFIX:
                start = line.find('"event_id":"') + len('"event_id":"')
                value = line[start : line.find('"', start)]
            else:
                value = line.split(",", 1)[0]
            try:
                if id_sequence(prefix, value) != expected:
                    return False
            except ValueError:
                return False
            expected += 1
    return True


def validate_staged(staging: Path, params: GeneratorParams) -> VerifiedDataset:
    """Step 2: digests, checksum, manifest against parameters, ids gap-free."""
    try:
        verified = verify_dataset_dir(staging)
    except DatasetFileError as exc:
        raise CommandFailure(f"step 2 (validate) failed: {exc}") from None
    m = verified.manifest
    expected = {
        "seed": params.seed,
        "as_of_date": fmt_date(params.as_of_date),
        "customer_count": params.customer_count,
        "history_months": HISTORY_MONTHS,
        "generator_version": GENERATOR_VERSION,
    }
    for key, value in expected.items():
        if m[key] != value:
            raise CommandFailure(f"step 2 (validate) failed: manifest {key} differs")
    for name in (*CSV_FILES, EVENTS_FILE):
        prefix = ID_PREFIX.get(name, EVENT_PREFIX)
        if not _gap_free(staging / name, prefix, name in CSV_FILES):
            raise CommandFailure(f"step 2 (validate) failed: id sequence: {name}")
    return verified


def guard_business(
    conn: psycopg.Connection[Any], creds: Credentials, confirm: str
) -> None:
    database = check_target(conn, creds)  # allowlist, owner identity, Host tables
    if database != confirm:
        raise CommandFailure(f"refused database {database} (confirmation differs)")


def guard_activity(
    db: Any, creds: Credentials, confirm: str, configured: str | None
) -> None:
    assert_activity_target(creds, db.name, configured)
    if db.name != confirm:
        raise CommandFailure(f"refused database {db.name} (confirmation differs)")


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="python -m scripts.reset_dataset")
    parser.add_argument("--confirm-business-db", required=True)
    parser.add_argument("--confirm-activity-db", required=True)
    parser.add_argument("--seed", required=True)
    parser.add_argument("--as-of", dest="as_of", required=True)
    parser.add_argument("--customers")
    parser.add_argument("--profile", choices=sorted(PROFILES), default="dev")
    parser.add_argument("--dataset-dir")
    parser.add_argument("--statement-timeout-ms", default=None)
    return parser


def main(
    argv: Sequence[str] | None = None,
    *,
    env: Mapping[str, str] | None = None,
    hooks: ResetHooks | None = None,
    credentials: Credentials | None = None,
) -> int:
    """``hooks`` and ``credentials`` are test-only keyword arguments (no flag)."""
    args = build_parser().parse_args(argv)
    environment = dict(os.environ) if env is None else dict(env)
    hooks = hooks or ResetHooks()
    state = {"reporter": Reporter()}

    def body() -> int:
        try:
            params = GeneratorParams.parse(args.seed, args.as_of, args.customers)
        except ParamError as exc:
            raise ConfigError(str(exc)) from None
        timeout_ms = parse_statement_timeout(args.statement_timeout_ms, environment)
        output = resolve_dataset_dir(args.dataset_dir, environment)
        creds = credentials or load_credentials(PROFILES[args.profile], env=environment)
        if creds.profile.name != args.profile:
            raise ConfigError("credentials do not match the profile")
        report = Reporter(creds.secrets())
        state["reporter"] = report
        configured = creds.get("MONGODB_DB") if args.profile == "dev" else None
        for role in ("owner", "loader", "analytics", "mongo_loader", "mongo_reader"):
            creds.require(role)

        owner = pg_connect(creds.require("owner"), application_name=COMMAND)
        loader = pg_connect(creds.require("loader"), application_name=COMMAND)
        analytics = pg_connect(creds.require("analytics"), application_name=COMMAND)
        clients: list[Any] = []
        staging = output.parent / f"reset-staging-{os.getpid()}"
        stores = StoreState()
        step = "pre-flight"
        try:
            try:
                for conn in (owner, loader, analytics):
                    start_maintenance_session(conn, timeout_ms)
                guard_business(owner, creds, args.confirm_business_db)
                for conn in (loader, analytics):
                    row = conn.execute("SELECT current_database()").fetchone()
                    if not row or row[0] != args.confirm_business_db:
                        raise CommandFailure(
                            "refused: logins point at different databases"
                        )
                m_client, m_db = mongo_connect(
                    creds.require("mongo_loader"),
                    creds,
                    configured_db=configured,
                    app_name=COMMAND,
                )
                clients.append(m_client)
                r_client, r_db = mongo_connect(
                    creds.require("mongo_reader"),
                    creds,
                    configured_db=configured,
                    app_name=COMMAND,
                )
                clients.append(r_client)
                guard_activity(m_db, creds, args.confirm_activity_db, configured)
                guard_activity(r_db, creds, args.confirm_activity_db, configured)
            except psycopg.Error as exc:
                raise CommandFailure(
                    f"{BUSINESS_STORE}: {classify_pg_error(exc)}", ExitCode.FAILURE
                ) from None

            # Steps 1 and 2 change nothing in either store.
            step = "1 (generate)"
            try:
                generate_staged(params, staging)
                if hooks.after_generate:
                    hooks.after_generate(staging)
            except CommandFailure:
                raise
            except Exception as exc:
                shutil.rmtree(staging, ignore_errors=True)
                raise CommandFailure(
                    f"step 1 (generate) failed ({type(exc).__name__})"
                ) from None
            step = "2 (validate)"
            try:
                verified = validate_staged(staging, params)
            except CommandFailure:
                shutil.rmtree(staging, ignore_errors=True)
                raise

            # Destructive part: repeat the guards on the same connections first.
            step = "3 (empty stores)"
            try:
                guard_business(owner, creds, args.confirm_business_db)
                guard_activity(m_db, creds, args.confirm_activity_db, configured)
                with owner.transaction():
                    owner.execute(TRUNCATE_SQL)
                stores.business = "empty"
                m_db[COLLECTION].delete_many({})
                if m_db[COLLECTION].find_one({}, projection={"_id": 1}) is not None:
                    raise CommandFailure("activity store not empty after delete")
                stores.activity = "empty"
                step = "4 (load business store)"
                load_postgres.load(loader, verified)
                stores.business = "loaded"
                step = "5 (load activity store)"
                load_mongo.insert_all(m_db[COLLECTION], staging / EVENTS_FILE, 5000)
                stores.activity = "loaded"
                step = "6 (materialise)"
                materialize(loader, r_db)
                stores.business = "materialised"
                step = "7 (consistency check)"
                lines, ok = report_lines(run_checks(analytics, r_db))
                if not ok:
                    for line in lines:
                        report.error(line)
                    raise CommandFailure("consistency check failed")
                step = "8 (promote output directory)"
                swap_into(staging, output, command=COMMAND, keep_source_on_failure=True)
            except (CommandFailure, psycopg.Error, PyMongoError, OSError) as exc:
                if isinstance(exc, psycopg.Error):
                    detail = f"{BUSINESS_STORE}: {classify_pg_error(exc)}"
                elif isinstance(exc, PyMongoError):
                    detail = f"{ACTIVITY_STORE}: {classify_mongo_error(exc)}"
                elif isinstance(exc, CommandFailure):
                    detail = exc.message
                else:
                    detail = type(exc).__name__
                report.error(f"error: {COMMAND}: step {step} failed: {detail}")
                for line in stores.lines():
                    report.error(line)
                report.error(
                    "recovery: re-run with the same parameters, then verify_dataset"
                )
                if not step.startswith("8"):
                    shutil.rmtree(staging, ignore_errors=True)
                return int(ExitCode.REFUSED)

            counts = {}
            for table in COUNT_TABLES:
                query = sql.SQL("SELECT count(*) FROM {}").format(sql.Identifier(table))
                row = analytics.execute(query).fetchone()
                counts[table] = int(row[0]) if row else -1
            events = int(r_db[COLLECTION].count_documents({}))
        finally:
            for conn in (owner, loader, analytics):
                conn.close()
            for client in clients:
                client.close()
        for table, value in counts.items():
            report.info(f"rows {table}: {value}")
        report.info(f"events activity_events: {events}")
        report.info(f"dataset_checksum: {verified.manifest['dataset_checksum']}")
        return int(ExitCode.OK)

    return run_cli(COMMAND, body, lambda line: state["reporter"].error(line))


if __name__ == "__main__":
    raise SystemExit(main())
