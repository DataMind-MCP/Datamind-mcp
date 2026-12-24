"""Unit tests for the Migration_Runner (spec task 5.6). No database.

Covers file discovery (names, numbers, CR, UTF-8), the plan rules (missing
file, checksum, order), the non-transactional statement scanner, the failure
message of a failing file, and that every refusal happens before a connection.
"""

from __future__ import annotations

import hashlib
from collections.abc import Iterator
from contextlib import contextmanager
from functools import partial
from pathlib import Path
from typing import Any

import psycopg
import pytest

from scripts import migrate
from scripts._cli_core import CommandFailure, ConfigError
from scripts._config import load_credentials
from scripts.migrate import (
    DEFAULT_MIGRATIONS_DIR,
    AppliedRow,
    MigrationFile,
    discover_migrations,
    find_non_transactional,
    plan_pending,
)

GOOD_SQL = "CREATE TABLE t (id integer PRIMARY KEY);\n"


def _write(directory: Path, name: str, data: str | bytes = GOOD_SQL) -> Path:
    path = directory / name
    path.write_bytes(data.encode("utf-8") if isinstance(data, str) else data)
    return path


def _mf(version: int, name: str, text: str = GOOD_SQL) -> MigrationFile:
    digest = hashlib.sha256(text.encode("utf-8")).hexdigest()
    return MigrationFile(version, name, digest, text)


# --- file names and numbers --------------------------------------------------


@pytest.mark.parametrize(
    "name",
    ["0001_init.sql", "0002_table_privileges.sql", "0010_a1_b2.sql", "9999_x.sql"],
)
def test_valid_names_are_accepted(tmp_path: Path, name: str) -> None:
    _write(tmp_path, name)
    [found] = discover_migrations(tmp_path)
    assert found.filename == name
    assert found.version == int(name[:4])


@pytest.mark.parametrize(
    "name",
    [
        "001_init.sql",
        "00001_init.sql",
        "0001-init.sql",
        "0001_Init.sql",
        "0001_init.SQL",
        "0001__init.sql",
        "0001_init_.sql",
        "0001_.sql",
        "0001_in it.sql",
        "init.sql",
    ],
)
def test_invalid_names_are_refused_naming_the_file(tmp_path: Path, name: str) -> None:
    _write(tmp_path, name)
    with pytest.raises(CommandFailure) as info:
        discover_migrations(tmp_path)
    assert info.value.message == f"invalid migration file name: {name}"
    assert int(info.value.exit_code) == 1


def test_number_zero_is_refused(tmp_path: Path) -> None:
    _write(tmp_path, "0000_init.sql")
    with pytest.raises(CommandFailure, match="invalid migration number: 0000_init"):
        discover_migrations(tmp_path)


def test_duplicate_number_is_refused_naming_the_second_file(tmp_path: Path) -> None:
    _write(tmp_path, "0001_alpha.sql")
    _write(tmp_path, "0001_beta.sql")
    with pytest.raises(CommandFailure) as info:
        discover_migrations(tmp_path)
    assert info.value.message == "duplicate migration number: 0001_beta.sql"


def test_files_are_ordered_by_number_and_other_files_ignored(tmp_path: Path) -> None:
    _write(tmp_path, "0010_later.sql")
    _write(tmp_path, "0002_second.sql")
    _write(tmp_path, "0001_first.sql")
    _write(tmp_path, "README.md", "not a migration")
    (tmp_path / "0003_dir.sql").mkdir()
    names = [f.filename for f in discover_migrations(tmp_path)]
    assert names == ["0001_first.sql", "0002_second.sql", "0010_later.sql"]


def test_checksum_is_sha256_of_raw_bytes(tmp_path: Path) -> None:
    data = "-- caf\u00e9\nSELECT 1;\n".encode("utf-8")
    _write(tmp_path, "0001_x.sql", data)
    [found] = discover_migrations(tmp_path)
    assert found.sha256 == hashlib.sha256(data).hexdigest()


def test_carriage_return_is_refused(tmp_path: Path) -> None:
    _write(tmp_path, "0001_crlf.sql", b"SELECT 1;\r\n")
    with pytest.raises(CommandFailure, match="carriage return in migration: 0001_crlf"):
        discover_migrations(tmp_path)


def test_non_utf8_is_refused(tmp_path: Path) -> None:
    _write(tmp_path, "0001_bytes.sql", b"SELECT '\xff';\n")
    with pytest.raises(CommandFailure, match="not UTF-8: 0001_bytes.sql"):
        discover_migrations(tmp_path)


def test_empty_or_comment_only_file_is_refused(tmp_path: Path) -> None:
    _write(tmp_path, "0001_empty.sql", "-- nothing here\n;\n")
    with pytest.raises(CommandFailure, match="empty migration: 0001_empty.sql"):
        discover_migrations(tmp_path)


def test_non_transactional_file_is_refused_at_discovery(tmp_path: Path) -> None:
    _write(tmp_path, "0001_ok.sql")
    _write(tmp_path, "0002_vac.sql", "VACUUM;\n")
    with pytest.raises(CommandFailure) as info:
        discover_migrations(tmp_path)
    assert (
        info.value.message == "non-transactional statement in migration: 0002_vac.sql"
    )


def test_missing_directory_is_a_configuration_error(tmp_path: Path) -> None:
    with pytest.raises(ConfigError, match="migrations directory not found"):
        discover_migrations(tmp_path / "absent")


def test_shipped_migrations_pass_discovery() -> None:
    files = discover_migrations(DEFAULT_MIGRATIONS_DIR)
    assert [f.filename for f in files] == [
        "0001_business_schema.sql",
        "0002_table_privileges.sql",
    ]


# --- plan rules ---------------------------------------------------------------


def test_plan_returns_only_pending_files_in_order() -> None:
    one, two, three = _mf(1, "0001_a.sql"), _mf(2, "0002_b.sql"), _mf(3, "0003_c.sql")
    applied = [AppliedRow(1, one.filename, one.sha256)]
    assert plan_pending([one, two, three], applied) == [two, three]
    assert plan_pending([one], applied) == []
    assert plan_pending([one, two], []) == [one, two]


def test_plan_refuses_checksum_mismatch() -> None:
    one = _mf(1, "0001_a.sql")
    with pytest.raises(CommandFailure) as info:
        plan_pending([one], [AppliedRow(1, one.filename, "0" * 64)])
    assert info.value.message == "checksum mismatch: 0001_a.sql"


def test_plan_refuses_missing_applied_file() -> None:
    two = _mf(2, "0002_b.sql")
    applied = [
        AppliedRow(1, "0001_a.sql", "a" * 64),
        AppliedRow(2, two.filename, two.sha256),
    ]
    with pytest.raises(CommandFailure) as info:
        plan_pending([two], applied)
    assert info.value.message == "applied migration missing: 0001_a.sql"


def test_plan_refuses_renamed_applied_file() -> None:
    renamed = _mf(1, "0001_renamed.sql")
    with pytest.raises(CommandFailure, match="applied migration missing: 0001_a.sql"):
        plan_pending([renamed], [AppliedRow(1, "0001_a.sql", renamed.sha256)])


def test_plan_refuses_pending_file_below_highest_applied() -> None:
    one, three = _mf(1, "0001_a.sql"), _mf(3, "0003_c.sql")
    late = _mf(2, "0002_late.sql")
    applied = [
        AppliedRow(1, one.filename, one.sha256),
        AppliedRow(3, three.filename, three.sha256),
    ]
    with pytest.raises(CommandFailure) as info:
        plan_pending([one, late, three], applied)
    assert info.value.message == "migration numbered below applied: 0002_late.sql"


# --- scanner --------------------------------------------------------------------


@pytest.mark.parametrize(
    ("sql", "label"),
    [
        ("CREATE INDEX CONCURRENTLY i ON t (a);", "CREATE INDEX CONCURRENTLY"),
        ("create unique index concurrently i on t (a);", "CREATE INDEX CONCURRENTLY"),
        ("DROP INDEX CONCURRENTLY i;", "DROP INDEX CONCURRENTLY"),
        ("REINDEX TABLE CONCURRENTLY t;", "REINDEX CONCURRENTLY"),
        ("REINDEX (VERBOSE) INDEX CONCURRENTLY i;", "REINDEX CONCURRENTLY"),
        ("REINDEX DATABASE d;", "REINDEX DATABASE"),
        ("CREATE DATABASE d;", "CREATE DATABASE"),
        ("DROP DATABASE d;", "DROP DATABASE"),
        ("VACUUM;", "VACUUM"),
        ("vacuum (analyze) t;", "VACUUM"),
        ("ALTER SYSTEM SET work_mem = '4MB';", "ALTER SYSTEM"),
        ("CREATE TABLESPACE s LOCATION '/x';", "CREATE TABLESPACE"),
        ("DROP TABLESPACE s;", "DROP TABLESPACE"),
        ("BEGIN;", "BEGIN"),
        ("START TRANSACTION;", "START TRANSACTION"),
        ("COMMIT;", "COMMIT"),
        ("END;", "END"),
        ("ROLLBACK;", "ROLLBACK"),
        ("ABORT;", "ABORT"),
        ("SELECT 1;\n  vacuum\n   full t", "VACUUM"),
        ("CREATE\n\tINDEX\n  CONCURRENTLY i ON t (a)", "CREATE INDEX CONCURRENTLY"),
    ],
)
def test_scanner_finds_each_forbidden_statement(sql: str, label: str) -> None:
    assert find_non_transactional(sql) == label


@pytest.mark.parametrize(
    "sql",
    [
        "CREATE INDEX i ON t (a);",
        "CREATE UNIQUE INDEX i ON t (a);",
        "REINDEX TABLE t;",
        "-- VACUUM;\nSELECT 1;",
        "/* COMMIT; */ SELECT 1;",
        "/* outer /* COMMIT; */ still comment; VACUUM */ SELECT 1;",
        "SELECT 'x; VACUUM';",
        "SELECT 'it''s; COMMIT';",
        "SELECT E'a\\'; COMMIT;';",
        'SELECT 1 AS "x; VACUUM";',
        'SELECT 1 AS "a""; COMMIT";',
        "DO $$ BEGIN PERFORM 1; COMMIT; END $$;",
        "CREATE FUNCTION f() RETURNS int LANGUAGE sql AS $b$ SELECT 1; VACUUM; $b$;",
        "SELECT $1;",
        "COMMENT ON TABLE t IS 'BEGIN; END;';",
        "SELECT 1 AS begin_date;",
        "",
    ],
)
def test_scanner_ignores_comments_strings_identifiers_and_dollar_bodies(
    sql: str,
) -> None:
    assert find_non_transactional(sql) is None


def test_scanner_accepts_the_shipped_schema() -> None:
    text = (DEFAULT_MIGRATIONS_DIR / "0001_business_schema.sql").read_text("utf-8")
    assert find_non_transactional(text) is None


def test_lock_key_is_dmmig() -> None:
    assert migrate.LOCK_KEY == 0x444D4D4947 == 293354686791
    assert migrate.LOCK_KEY.to_bytes(5, "big") == b"DMMIG"
    assert migrate.LOCK_WAIT_S == 10.0


# --- failing file message ---------------------------------------------------------


class _FakeConn:
    def __init__(self, exc: Exception) -> None:
        self.exc = exc
        self.rolled_back = False

    @contextmanager
    def transaction(self) -> Iterator[None]:
        try:
            yield
        except Exception:
            self.rolled_back = True
            raise

    def execute(self, *_args: Any) -> None:
        raise self.exc


def test_failing_file_reports_file_and_sqlstate_class_only() -> None:
    secret_sql = "INSERT INTO t VALUES ('SECRET-ROW-VALUE')"
    exc = psycopg.errors.UniqueViolation(f"duplicate key: {secret_sql}")
    conn = _FakeConn(exc)
    with pytest.raises(CommandFailure) as info:
        migrate.apply_file(
            conn, _mf(7, "0007_x.sql", secret_sql)  # type: ignore[arg-type]
        )
    assert info.value.message == "migration 0007_x.sql: sqlstate class 23"
    assert int(info.value.exit_code) == 1
    assert conn.rolled_back
    assert "SECRET" not in info.value.message
    assert info.value.__cause__ is None and info.value.__suppress_context__


# --- CLI: refusals happen before any connection ---------------------------------


@pytest.fixture
def no_connect(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> Path:
    """Isolated credential files and a pg_connect that fails the test if called."""
    (tmp_path / "secrets").mkdir()
    monkeypatch.setattr(
        migrate,
        "load_credentials",
        partial(load_credentials, server_dir=tmp_path, devtools=tmp_path),
    )

    def _forbidden(*_a: object, **_k: object) -> None:
        raise AssertionError("pg_connect must not be called")

    monkeypatch.setattr(migrate, "pg_connect", _forbidden)
    return tmp_path


OWNER_ENV = {"BUSINESS_DB_OWNER_URL": "postgresql://datamind_owner:pw@127.0.0.1:1/x"}


def test_cli_bad_timeout_exits_2(
    no_connect: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    code = migrate.main(["--statement-timeout-ms", "999"], env=OWNER_ENV)
    assert code == 2
    assert (
        capsys.readouterr().err.strip() == "error: migrate: invalid statement timeout"
    )


def test_cli_missing_owner_variable_exits_2(
    no_connect: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    assert migrate.main([], env={}) == 2
    assert capsys.readouterr().err.strip() == (
        "error: migrate: missing setting BUSINESS_DB_OWNER_URL"
    )


def test_cli_test_profile_reads_only_destructive_variables(
    no_connect: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    assert migrate.main(["--profile", "test"], env=OWNER_ENV) == 2
    assert "DATAMIND_DESTRUCTIVE_TEST_BUSINESS_OWNER_URL" in capsys.readouterr().err


def test_cli_bad_file_is_refused_before_connecting(
    no_connect: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    mig = no_connect / "mig"
    mig.mkdir()
    _write(mig, "0001_ok.sql")
    _write(mig, "0002_Bad.sql")
    code = migrate.main(["--migrations-dir", str(mig)], env=OWNER_ENV)
    assert code == 1
    err = capsys.readouterr().err
    assert err.strip() == "error: migrate: invalid migration file name: 0002_Bad.sql"
    assert "pw" not in err
