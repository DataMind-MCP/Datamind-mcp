"""PG_Loader: load the business rows as the Loader_Role (design 9.1, Req 8).

Usage (from ``server/``)::

    python -m scripts.load_postgres [--profile dev|test] [--dataset-dir PATH]
                                    [--statement-timeout-ms N]

1. Verify the five files before any connection (digests, checksum, counts).
2. Connect as the Loader_Role, pin the session, check the target database.
3. One transaction: lock, refuse unless the four loaded tables are empty (no
   override flag exists), ``COPY`` customers, subscriptions and transactions
   with fixed column lists, insert one ``dataset_metadata`` row with
   ``generated_at = now()``, compare counts, commit.

It writes no ``customer_metrics`` and no ``churn_predictions`` row. Errors name
the table, constraint and row id only; driver detail text (which can hold row
values) is never printed.
"""

from __future__ import annotations

import argparse
import os
import re
from collections.abc import Mapping, Sequence
from pathlib import Path
from typing import Any, Final

import psycopg
from psycopg import sql

from app.domain.dataset_files import (
    DatasetFileError,
    VerifiedDataset,
    verify_dataset_dir,
)
from app.domain.formats import csv_row
from app.domain.ids import (
    CUSTOMER_PREFIX,
    SUBSCRIPTION_PREFIX,
    TRANSACTION_PREFIX,
    is_valid_id,
)
from scripts._cli_core import CommandFailure, ExitCode, run_cli
from scripts._config import (
    PROFILES,
    assert_business_target,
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
from scripts._report import Reporter
from scripts.gen.assemble import (
    CUSTOMER_COLUMNS,
    SUBSCRIPTION_COLUMNS,
    TRANSACTION_COLUMNS,
)

COMMAND: Final = "load_postgres"
APPLICATION_NAME: Final = "datamind-script-load-postgres"
COPY_BLOCK: Final = 64 * 1024
# Allowlist: file -> (table, columns, id prefix). Nothing else reaches SQL text.
COPY_PLAN: Final = (
    ("customers.csv", "customers", CUSTOMER_COLUMNS, CUSTOMER_PREFIX),
    ("subscriptions.csv", "subscriptions", SUBSCRIPTION_COLUMNS, SUBSCRIPTION_PREFIX),
    ("transactions.csv", "transactions", TRANSACTION_COLUMNS, TRANSACTION_PREFIX),
)
EMPTY_TABLES: Final = ("customers", "subscriptions", "transactions", "dataset_metadata")
METADATA_INSERT: Final = (
    "INSERT INTO dataset_metadata (dataset_version, generator_version, seed, "
    "as_of_date, snapshot_date, generated_at, customer_count, subscription_count, "
    "transaction_count, dataset_checksum) "
    "VALUES (%s, %s, %s, %s, %s, now(), %s, %s, %s, %s)"
)
LINE_IN_CONTEXT: Final = re.compile(r"\bline (\d+)\b")


def row_id_from_context(context: str | None, path: Path, prefix: str) -> str:
    """The id of the failing COPY row: line N of the file, first field, if valid."""
    match = LINE_IN_CONTEXT.search(context or "")
    if not match:
        return "unknown"
    wanted = int(match.group(1))
    try:
        with path.open("r", encoding="utf-8", newline="") as handle:
            for number, line in enumerate(handle, 1):
                if number == wanted:
                    first = line.split(",", 1)[0]
                    return first if is_valid_id(prefix, first) else "unknown"
    except OSError:
        return "unknown"
    return "unknown"


def _copy_table(
    conn: psycopg.Connection[Any], path: Path, table: str, columns: Sequence[str]
) -> None:
    with path.open("rb") as handle:
        header = handle.readline()
        if header.decode("utf-8") != csv_row(columns):
            raise CommandFailure(f"unexpected header: {path.name}")
        statement = sql.SQL("COPY {} ({}) FROM STDIN (FORMAT csv, HEADER true)").format(
            sql.Identifier(table),
            sql.SQL(", ").join(sql.Identifier(c) for c in columns),
        )
        with conn.cursor() as cur, cur.copy(statement) as copy:
            copy.write(header)
            for block in iter(lambda: handle.read(COPY_BLOCK), b""):
                copy.write(block)


def _count(conn: psycopg.Connection[Any], table: str) -> int:
    row = conn.execute(
        sql.SQL("SELECT count(*) FROM {}").format(sql.Identifier(table))
    ).fetchone()
    return int(row[0]) if row else -1


def load(conn: psycopg.Connection[Any], dataset: VerifiedDataset) -> dict[str, int]:
    """The load transaction. Raises ``CommandFailure`` with a fixed message."""
    manifest = dataset.manifest
    counts = manifest["row_counts"]
    assert isinstance(counts, dict)
    current_table = "customers"
    current_prefix = CUSTOMER_PREFIX
    current_path = dataset.directory / "customers.csv"
    try:
        with conn.transaction():
            conn.execute("LOCK TABLE customers IN SHARE ROW EXCLUSIVE MODE")
            for table in EMPTY_TABLES:
                row = conn.execute(
                    sql.SQL("SELECT EXISTS (SELECT 1 FROM {})").format(
                        sql.Identifier(table)
                    )
                ).fetchone()
                if row and row[0]:
                    raise CommandFailure(
                        f"refused: table {table} is not empty (no override exists)"
                    )
            for name, table, columns, prefix in COPY_PLAN:
                current_table, current_prefix = table, prefix
                current_path = dataset.directory / name
                _copy_table(conn, current_path, table, columns)
            current_table = "dataset_metadata"
            loaded = {table: _count(conn, table) for _, table, _, _ in COPY_PLAN}
            for table, value in loaded.items():
                if value != counts[table]:
                    raise CommandFailure(f"row count mismatch after load: {table}")
            conn.execute(
                METADATA_INSERT,
                (
                    manifest["dataset_version"],
                    manifest["generator_version"],
                    manifest["seed"],
                    manifest["as_of_date"],
                    manifest["snapshot_date"],
                    loaded["customers"],
                    loaded["subscriptions"],
                    loaded["transactions"],
                    manifest["dataset_checksum"],
                ),
            )
            loaded["dataset_metadata"] = _count(conn, "dataset_metadata")
    except (psycopg.IntegrityError, psycopg.DataError) as exc:
        diag = exc.diag
        table = diag.table_name or current_table
        constraint = diag.constraint_name or "unknown"
        row_id = (
            row_id_from_context(diag.context, current_path, current_prefix)
            if table == current_table and table != "dataset_metadata"
            else "unknown"
        )
        raise CommandFailure(
            f"table {table}, constraint {constraint}, row id {row_id}"
        ) from None
    return loaded


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="python -m scripts.load_postgres")
    parser.add_argument("--profile", choices=sorted(PROFILES), default="dev")
    parser.add_argument("--dataset-dir")
    parser.add_argument("--statement-timeout-ms", default=None)
    return parser


def main(
    argv: Sequence[str] | None = None, *, env: Mapping[str, str] | None = None
) -> int:
    args = build_parser().parse_args(argv)
    environment = dict(os.environ) if env is None else dict(env)
    state = {"reporter": Reporter()}

    def body() -> int:
        timeout_ms = parse_statement_timeout(args.statement_timeout_ms, environment)
        directory = resolve_dataset_dir(args.dataset_dir, environment)
        try:
            dataset = verify_dataset_dir(directory)
        except DatasetFileError as exc:
            raise CommandFailure(str(exc)) from None
        creds = load_credentials(PROFILES[args.profile], env=environment)
        state["reporter"] = Reporter(creds.secrets())
        url = creds.require("loader")
        conn = pg_connect(url, application_name=APPLICATION_NAME)
        try:
            try:
                start_maintenance_session(conn, timeout_ms)
                row = conn.execute("SELECT current_database()").fetchone()
                assert_business_target(creds, str(row[0]) if row else "")
                loaded = load(conn, dataset)
            except psycopg.Error as exc:
                raise CommandFailure(
                    f"{BUSINESS_STORE}: {classify_pg_error(exc)}", ExitCode.FAILURE
                ) from None
        finally:
            conn.close()
        for table in (*(t for _, t, _, _ in COPY_PLAN), "dataset_metadata"):
            state["reporter"].info(f"loaded {table}: {loaded[table]}")
        return int(ExitCode.OK)

    return run_cli(COMMAND, body, lambda line: state["reporter"].error(line))


if __name__ == "__main__":
    raise SystemExit(main())
