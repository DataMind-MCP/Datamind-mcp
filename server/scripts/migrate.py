"""Migration_Runner: forward-only PostgreSQL migrations (design 6, Req 5).

Usage::

    python -m scripts.migrate [--profile dev|test] [--migrations-dir PATH]
                              [--statement-timeout-ms N]

Order of a run:

1. Parse the statement timeout and load the profile's Owner_Role URL (exit 2).
2. Discover and validate every migration file before connecting: names,
   unique numbers (1 to 9999), UTF-8, no carriage return, not empty, and no
   statement that cannot run inside a transaction (exit 1, naming the file).
3. Connect, pin the session (UTC, ``search_path``, statement timeout), and
   check the target: the name ``current_database()`` reports must be the
   profile's business database, the login must be the database owner, and no
   Host table (``users``, ``_prisma_migrations``) may exist. Refused before any
   write (exit 1).
4. Take the advisory lock ``0x444D4D4947`` (``DMMIG``), waiting at most 10 s,
   otherwise print "another migration is running" (exit 1).
5. Bootstrap ``migration_history`` idempotently, verify the SHA-256 of every
   applied file and that none is missing, refuse a pending file numbered below
   the highest applied one (exit 1).
6. Apply each pending file in its own transaction together with its history
   row. A failure rolls that file back, names the file and the SQLSTATE class
   only, and exits 1. Earlier files stay applied.

There is no down-migration and no rollback command. No role-level setting is
changed. Output never contains SQL text, URLs or passwords.
"""

from __future__ import annotations

import argparse
import hashlib
import os
import re
import time
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import psycopg

from scripts._cli_core import CommandFailure, ConfigError, ExitCode, run_cli
from scripts._config import (
    PROFILES,
    SERVER_DIR,
    Credentials,
    assert_business_target,
    load_credentials,
    parse_statement_timeout,
)
from scripts._db import (
    BUSINESS_STORE,
    classify_pg_error,
    pg_connect,
    sqlstate_class,
    start_maintenance_session,
)
from scripts._report import Reporter

COMMAND = "migrate"
APPLICATION_NAME = "datamind-script-migrate"
DEFAULT_MIGRATIONS_DIR = SERVER_DIR / "migrations" / "postgresql"
# ASCII "DMMIG" (decimal 293354686791); recorded in docs/data/data-dictionary.md.
LOCK_KEY = 0x444D4D4947
LOCK_WAIT_S = 10.0
LOCK_POLL_S = 0.25
VERSION_MIN = 1
VERSION_MAX = 9999
FILENAME_PATTERN = re.compile(r"\A[0-9]{4}_[a-z0-9]+(_[a-z0-9]+)*\.sql\Z")
HOST_TABLES = ("users", "_prisma_migrations")

MIGRATION_HISTORY_DDL = """\
CREATE TABLE IF NOT EXISTS public.migration_history (
    version    integer     PRIMARY KEY CHECK (version BETWEEN 1 AND 9999),
    filename   text        NOT NULL UNIQUE,
    sha256     text        NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
    applied_at timestamptz NOT NULL DEFAULT now()
)"""
HISTORY_SELECT_SQL = (
    "SELECT version, filename, sha256 FROM public.migration_history ORDER BY version"
)
HISTORY_INSERT_SQL = (
    "INSERT INTO public.migration_history (version, filename, sha256) "
    "VALUES (%s, %s, %s)"
)
HOST_TABLES_SQL = (
    "SELECT count(*) FROM pg_catalog.pg_class "
    "WHERE relname = ANY(%s) AND relkind IN ('r', 'p')"
)
OWNER_CHECK_SQL = (
    "SELECT current_database(), current_user, pg_catalog.pg_get_userbyid(d.datdba) "
    "FROM pg_catalog.pg_database d WHERE d.datname = current_database()"
)


@dataclass(frozen=True)
class MigrationFile:
    version: int
    filename: str
    sha256: str
    text: str


@dataclass(frozen=True)
class AppliedRow:
    version: int
    filename: str
    sha256: str


# --------------------------------------------------------------------------
# Non-transactional statement scanner (design 6.3)
# --------------------------------------------------------------------------

_DOLLAR_TAG = re.compile(r"\$(?:[A-Za-z_\x80-\uffff][A-Za-z0-9_\x80-\uffff]*)?\$")
_IDENT_CHAR = re.compile(r"[A-Za-z0-9_$\x80-\uffff]")
_FORBIDDEN = tuple(
    (label, re.compile(pattern))
    for label, pattern in (
        ("CREATE INDEX CONCURRENTLY", r"\ACREATE (UNIQUE )?INDEX CONCURRENTLY\b"),
        ("DROP INDEX CONCURRENTLY", r"\ADROP INDEX CONCURRENTLY\b"),
        ("REINDEX CONCURRENTLY", r"\AREINDEX\b.*\bCONCURRENTLY\b"),
        ("REINDEX DATABASE", r"\AREINDEX (DATABASE|SYSTEM)\b"),
        ("CREATE DATABASE", r"\ACREATE DATABASE\b"),
        ("DROP DATABASE", r"\ADROP DATABASE\b"),
        ("VACUUM", r"\AVACUUM\b"),
        ("ALTER SYSTEM", r"\AALTER SYSTEM\b"),
        ("CREATE TABLESPACE", r"\ACREATE TABLESPACE\b"),
        ("DROP TABLESPACE", r"\ADROP TABLESPACE\b"),
        ("BEGIN", r"\ABEGIN\b"),
        ("START TRANSACTION", r"\ASTART TRANSACTION\b"),
        ("COMMIT", r"\ACOMMIT\b"),
        ("END", r"\AEND\b"),
        ("ROLLBACK", r"\AROLLBACK\b"),
        ("ABORT", r"\AABORT\b"),
    )
)


def blank_sql(sql: str) -> str:
    """Replace comments, strings, quoted identifiers and dollar bodies by spaces.

    Statement separators inside those spans disappear, so splitting the result
    on ``;`` gives the top-level statements. Line breaks are kept.
    """
    out: list[str] = []
    i, n = 0, len(sql)

    def blank(segment: str) -> None:
        out.append("".join("\n" if ch == "\n" else " " for ch in segment))

    while i < n:
        ch = sql[i]
        nxt = sql[i + 1] if i + 1 < n else ""
        if ch == "-" and nxt == "-":
            end = sql.find("\n", i)
            end = n if end < 0 else end
            blank(sql[i:end])
            i = end
        elif ch == "/" and nxt == "*":
            depth, j = 1, i + 2
            while j < n and depth:
                if sql.startswith("/*", j):
                    depth, j = depth + 1, j + 2
                elif sql.startswith("*/", j):
                    depth, j = depth - 1, j + 2
                else:
                    j += 1
            blank(sql[i:j])
            i = j
        elif ch == "'":
            prev = sql[i - 1] if i else ""
            before = sql[i - 2] if i >= 2 else ""
            escapes = prev in "eE" and not (before and _IDENT_CHAR.match(before))
            j = i + 1
            while j < n:
                if escapes and sql[j] == "\\":
                    j += 2
                elif sql[j] == "'":
                    if j + 1 < n and sql[j + 1] == "'":
                        j += 2
                    else:
                        j += 1
                        break
                else:
                    j += 1
            j = min(j, n)
            blank(sql[i:j])
            i = j
        elif ch == '"':
            j = i + 1
            while j < n:
                if sql[j] == '"':
                    if j + 1 < n and sql[j + 1] == '"':
                        j += 2
                    else:
                        j += 1
                        break
                else:
                    j += 1
            blank(sql[i:j])
            i = j
        elif ch == "$" and not (i and _IDENT_CHAR.match(sql[i - 1])):
            match = _DOLLAR_TAG.match(sql, i)
            if match is None:
                out.append(ch)
                i += 1
                continue
            tag = match.group(0)
            close = sql.find(tag, match.end())
            end = n if close < 0 else close + len(tag)
            blank(sql[i:end])
            i = end
        else:
            out.append(ch)
            i += 1
    return "".join(out)


def find_non_transactional(sql: str) -> str | None:
    """Label of the first statement that cannot run in a transaction, or None."""
    for statement in blank_sql(sql).split(";"):
        normalised = " ".join(statement.upper().split())
        if not normalised:
            continue
        for label, pattern in _FORBIDDEN:
            if pattern.search(normalised):
                return label
    return None


# --------------------------------------------------------------------------
# File discovery and validation (no database)
# --------------------------------------------------------------------------


def sha256_hex(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def discover_migrations(directory: Path) -> list[MigrationFile]:
    """Every migration file in ascending order, or a refusal naming one file."""
    if not directory.is_dir():
        raise ConfigError("migrations directory not found")
    candidates = sorted(
        p
        for p in directory.iterdir()
        if p.is_file() and p.name.lower().endswith(".sql")
    )
    files: list[MigrationFile] = []
    seen: dict[int, str] = {}
    for path in candidates:
        name = path.name
        if not FILENAME_PATTERN.match(name):
            raise CommandFailure(f"invalid migration file name: {name}")
        version = int(name[:4])
        if not VERSION_MIN <= version <= VERSION_MAX:
            raise CommandFailure(f"invalid migration number: {name}")
        if version in seen:
            raise CommandFailure(f"duplicate migration number: {name}")
        seen[version] = name
        data = path.read_bytes()
        if b"\r" in data:
            raise CommandFailure(f"carriage return in migration: {name}")
        try:
            text = data.decode("utf-8")
        except UnicodeDecodeError:
            raise CommandFailure(f"migration is not UTF-8: {name}") from None
        if not blank_sql(text).replace(";", "").strip():
            raise CommandFailure(f"empty migration: {name}")
        if find_non_transactional(text) is not None:
            raise CommandFailure(f"non-transactional statement in migration: {name}")
        files.append(MigrationFile(version, name, sha256_hex(data), text))
    files.sort(key=lambda f: f.version)
    return files


def plan_pending(
    files: Sequence[MigrationFile], applied: Sequence[AppliedRow]
) -> list[MigrationFile]:
    """Verify the applied rows against the files; return the pending files.

    Refuses (naming the file) when an applied file is missing or changed, or
    when a pending file is numbered below the highest applied file.
    """
    by_name = {f.filename: f for f in files}
    for row in applied:
        current = by_name.get(row.filename)
        if current is None or current.version != row.version:
            raise CommandFailure(f"applied migration missing: {row.filename}")
        if current.sha256 != row.sha256:
            raise CommandFailure(f"checksum mismatch: {row.filename}")
    done = {row.filename for row in applied}
    highest = max((row.version for row in applied), default=0)
    pending = [f for f in files if f.filename not in done]
    for f in pending:
        if f.version < highest:
            raise CommandFailure(f"migration numbered below applied: {f.filename}")
    return pending


# --------------------------------------------------------------------------
# Database steps
# --------------------------------------------------------------------------


def check_target(conn: psycopg.Connection[Any], creds: Credentials) -> str:
    """Database name, owner identity and Host-table refusal, before any write."""
    row = conn.execute(OWNER_CHECK_SQL).fetchone()
    if row is None:
        raise CommandFailure("refused database (not found)")
    database, user, owner = str(row[0]), str(row[1]), str(row[2])
    assert_business_target(creds, database)
    if user != owner:
        raise CommandFailure(f"refused database {database} (login is not the owner)")
    host = conn.execute(HOST_TABLES_SQL, (list(HOST_TABLES),)).fetchone()
    if host is None or int(host[0]) != 0:
        raise CommandFailure(f"refused database {database} (host tables present)")
    return database


def acquire_lock(
    conn: psycopg.Connection[Any],
    *,
    wait_s: float = LOCK_WAIT_S,
    poll_s: float = LOCK_POLL_S,
) -> None:
    deadline = time.monotonic() + wait_s
    while True:
        row = conn.execute("SELECT pg_try_advisory_lock(%s)", (LOCK_KEY,)).fetchone()
        if row is not None and row[0] is True:
            return
        if time.monotonic() >= deadline:
            raise CommandFailure("another migration is running", ExitCode.REFUSED)
        time.sleep(poll_s)


def release_lock(conn: psycopg.Connection[Any]) -> None:
    try:
        conn.execute("SELECT pg_advisory_unlock(%s)", (LOCK_KEY,))
    except psycopg.Error:
        pass  # closing the connection releases the session lock anyway


def read_history(conn: psycopg.Connection[Any]) -> list[AppliedRow]:
    return [
        AppliedRow(int(r[0]), str(r[1]), str(r[2]))
        for r in conn.execute(HISTORY_SELECT_SQL).fetchall()
    ]


def apply_file(conn: psycopg.Connection[Any], migration: MigrationFile) -> None:
    """One transaction: the file text (simple query) and its history row."""
    try:
        with conn.transaction():
            conn.execute(migration.text.encode("utf-8"))
            conn.execute(
                HISTORY_INSERT_SQL,
                (migration.version, migration.filename, migration.sha256),
            )
    except psycopg.Error as exc:
        raise CommandFailure(
            f"migration {migration.filename}: sqlstate class {sqlstate_class(exc)}"
        ) from None


def run_migrations(
    conn: psycopg.Connection[Any],
    creds: Credentials,
    files: Sequence[MigrationFile],
    statement_timeout_ms: int,
    reporter: Reporter,
    *,
    lock_wait_s: float = LOCK_WAIT_S,
) -> int:
    try:
        start_maintenance_session(conn, statement_timeout_ms)
        check_target(conn, creds)
        acquire_lock(conn, wait_s=lock_wait_s)
        try:
            with conn.transaction():
                conn.execute(MIGRATION_HISTORY_DDL)
            pending = plan_pending(files, read_history(conn))
            for migration in pending:
                apply_file(conn, migration)
                reporter.info(f"applied: {migration.filename}")
            if not pending:
                reporter.info("up to date")
        finally:
            release_lock(conn)
    except psycopg.Error as exc:
        raise CommandFailure(
            f"{BUSINESS_STORE}: {classify_pg_error(exc)}", ExitCode.FAILURE
        ) from None
    return int(ExitCode.OK)


# --------------------------------------------------------------------------
# CLI
# --------------------------------------------------------------------------


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="python -m scripts.migrate",
        description="Apply forward-only PostgreSQL migrations as the Owner_Role.",
    )
    parser.add_argument("--profile", choices=sorted(PROFILES), default="dev")
    parser.add_argument("--migrations-dir", type=Path, default=DEFAULT_MIGRATIONS_DIR)
    parser.add_argument("--statement-timeout-ms", default=None)
    return parser


def main(
    argv: Sequence[str] | None = None, *, env: Mapping[str, str] | None = None
) -> int:
    args = build_parser().parse_args(argv)
    environment = dict(os.environ) if env is None else dict(env)
    state = {"reporter": Reporter()}

    def emit_error(line: str) -> None:
        state["reporter"].error(line)

    def body() -> int:
        timeout_ms = parse_statement_timeout(args.statement_timeout_ms, environment)
        creds = load_credentials(PROFILES[args.profile], env=environment)
        state["reporter"] = Reporter(creds.secrets())
        url = creds.require("owner")
        files = discover_migrations(Path(args.migrations_dir))
        conn = pg_connect(url, application_name=APPLICATION_NAME)
        try:
            return run_migrations(conn, creds, files, timeout_ms, state["reporter"])
        finally:
            conn.close()

    return run_cli(COMMAND, body, emit_error)


if __name__ == "__main__":
    raise SystemExit(main())
