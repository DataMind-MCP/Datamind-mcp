"""Migration_Runner on the real test database (task 5.7, Req 5 and 16).

Destructive: every test empties ``datamind_business_test`` through the guarded
``targets`` fixture first. The module teardown leaves the test database
migrated with the canonical files, so the later constraint tests and the
provisioning verify see the real schema. The Host database is never opened.
"""

from __future__ import annotations

import importlib.util
import os
import re
import shutil
import subprocess
import sys
import time
from collections.abc import Iterator
from pathlib import Path
from types import ModuleType
from typing import Any

import psycopg
import pytest
from psycopg import sql

from scripts import migrate
from scripts._config import SERVER_DIR
from tests.integration.conftest import Targets, connect_owner, empty_business_db

pytestmark = pytest.mark.destructive

REPO_ROOT = SERVER_DIR.parent
CANONICAL = migrate.DEFAULT_MIGRATIONS_DIR
SCHEMA_NAME = "0001_business_schema.sql"
CANONICAL_NAMES = ("0001_business_schema.sql", "0002_table_privileges.sql")
DICTIONARY = REPO_ROOT / "docs" / "data" / "data-dictionary.md"
DICTIONARY_TABLES = (
    "customers",
    "subscriptions",
    "transactions",
    "customer_metrics",
    "churn_predictions",
    "dataset_metadata",
    "migration_history",
)
TYPE_MAP = {
    "timestamptz": "timestamp with time zone",
    "timestamptz(3)": "timestamp(3) with time zone",
}


def _load_provision() -> ModuleType:
    path = REPO_ROOT / "scripts" / "dev-db" / "provision.py"
    spec = importlib.util.spec_from_file_location("dm_provision_it", path)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    sys.modules["dm_provision_it"] = module
    spec.loader.exec_module(module)
    return module


prov = _load_provision()


# --- helpers -------------------------------------------------------------------


def run(
    targets: Targets,
    capsys: pytest.CaptureFixture[str],
    directory: Path = CANONICAL,
    *,
    profile: str = "test",
    env: dict[str, str] | None = None,
) -> tuple[int, str, str]:
    code = migrate.main(
        ["--profile", profile, "--migrations-dir", str(directory)],
        env=targets.env if env is None else env,
    )
    out = capsys.readouterr()
    return code, out.out, out.err


def crafted(tmp_path: Path, files: dict[str, str], *, canonical: bool = True) -> Path:
    directory = tmp_path / "mig"
    directory.mkdir(parents=True, exist_ok=True)
    if canonical:
        shutil.copyfile(CANONICAL / SCHEMA_NAME, directory / SCHEMA_NAME)
    for name, text in files.items():
        (directory / name).write_bytes(text.encode("utf-8"))
    return directory


def history(conn: psycopg.Connection[Any]) -> list[tuple[Any, ...]]:
    exists = conn.execute("SELECT to_regclass('public.migration_history')").fetchone()
    if exists is None or exists[0] is None:
        return []
    return list(
        conn.execute(
            "SELECT version, filename, sha256, applied_at "
            "FROM public.migration_history ORDER BY version"
        ).fetchall()
    )


def schema_state(
    conn: psycopg.Connection[Any],
) -> tuple[list[Any], list[Any], list[Any]]:
    relations = conn.execute(
        "SELECT c.relname, c.relkind::text, pg_get_userbyid(c.relowner) "
        "FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace "
        "WHERE n.nspname = 'public' ORDER BY 1"
    ).fetchall()
    columns = conn.execute(
        "SELECT c.relname, a.attnum, a.attname, format_type(a.atttypid, a.atttypmod), "
        "a.attnotnull, a.attidentity::text "
        "FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid "
        "JOIN pg_namespace n ON n.oid = c.relnamespace "
        "WHERE n.nspname = 'public' AND c.relkind = 'r' AND a.attnum > 0 "
        "AND NOT a.attisdropped ORDER BY 1, 2"
    ).fetchall()
    constraints = conn.execute(
        "SELECT conname, pg_get_constraintdef(oid) FROM pg_constraint "
        "WHERE connamespace = 'public'::regnamespace ORDER BY 1"
    ).fetchall()
    return list(relations), list(columns), list(constraints)


def state(targets: Targets) -> tuple[Any, ...]:
    conn = connect_owner(targets)
    try:
        return (history(conn), schema_state(conn), role_settings(conn))
    finally:
        conn.close()


def role_settings(conn: psycopg.Connection[Any]) -> list[Any]:
    return list(
        conn.execute(
            "SELECT setdatabase, setrole, setconfig::text FROM pg_db_role_setting "
            "ORDER BY 1, 2"
        ).fetchall()
    )


def dictionary_columns() -> dict[str, list[tuple[str, str, bool, str]]]:
    """Data dictionary 4.1 to 4.7 columns: name, type, nullable, identity."""
    text = DICTIONARY.read_text(encoding="utf-8")
    result: dict[str, list[tuple[str, str, bool, str]]] = {}
    for table in DICTIONARY_TABLES:
        match = re.search(rf"^### 4\.\d `{table}`.*?$(.*?)(?=^### )", text, re.M | re.S)
        assert match, table
        rows = []
        for line in match.group(1).splitlines():
            cells = [c.strip() for c in line.strip().strip("|").split("|")]
            if len(cells) < 3 or not cells[0].startswith("`"):
                continue
            name = cells[0].strip("`")
            raw_type = re.match(r"`([^`]+)`", cells[1])
            assert raw_type, (table, name)
            declared = raw_type.group(1)
            identity = "a" if "GENERATED ALWAYS AS IDENTITY" in declared else ""
            base = declared.replace("GENERATED ALWAYS AS IDENTITY", "").strip()
            rows.append((name, TYPE_MAP.get(base, base), cells[2] == "yes", identity))
        result[table] = rows
    return result


@pytest.fixture(scope="module", autouse=True)
def canonical_end_state(targets: Targets) -> Iterator[None]:
    yield
    empty_business_db(targets)
    code = migrate.main(["--profile", "test"], env=targets.env)
    assert code == 0


@pytest.fixture
def empty_db(targets: Targets) -> Targets:
    empty_business_db(targets)
    return targets


def test_target_repr_holds_no_secret(targets: Targets) -> None:
    text = repr(targets)
    assert targets.database in text
    assert all(secret not in text for secret in targets.creds.secrets())


# --- fresh apply, idempotence, catalog ----------------------------------------------


def test_fresh_apply_creates_the_dictionary_schema(
    empty_db: Targets, capsys: pytest.CaptureFixture[str]
) -> None:
    before = state(empty_db)
    assert before[0] == [] and before[1][0] == []
    code, out, err = run(empty_db, capsys)
    applied = "".join(f"applied: {name}\n" for name in CANONICAL_NAMES)
    assert (code, out, err) == (0, applied, "")

    conn = connect_owner(empty_db)
    try:
        rows = history(conn)
        assert [(r[0], r[1]) for r in rows] == list(enumerate(CANONICAL_NAMES, 1))
        for row in rows:
            assert row[2] == migrate.sha256_hex((CANONICAL / row[1]).read_bytes())
        assert rows[0][3].utcoffset().total_seconds() == 0
        _, columns, _ = schema_state(conn)
        actual: dict[str, list[tuple[str, str, bool, str]]] = {}
        for relname, _num, name, typ, notnull, identity in columns:
            actual.setdefault(relname, []).append((name, typ, not notnull, identity))
        assert actual == dictionary_columns()
        owners = conn.execute(
            "SELECT DISTINCT pg_get_userbyid(c.relowner) FROM pg_class c "
            "WHERE c.relnamespace = 'public'::regnamespace"
        ).fetchall()
        assert owners == [(empty_db.owner,)]
    finally:
        conn.close()
    assert state(empty_db)[2] == before[2]  # no role-level setting changed


def test_second_run_is_up_to_date_and_changes_nothing(
    empty_db: Targets, capsys: pytest.CaptureFixture[str]
) -> None:
    assert run(empty_db, capsys)[0] == 0
    first = state(empty_db)
    assert run(empty_db, capsys) == (0, "up to date\n", "")
    assert state(empty_db) == first


def test_catalog_equals_expected_business_objects(
    empty_db: Targets, capsys: pytest.CaptureFixture[str]
) -> None:
    assert run(empty_db, capsys)[0] == 0
    conn = connect_owner(empty_db)
    try:
        catalog = prov.read_business_catalog(conn)
    finally:
        conn.close()
    assert catalog.schemas == ["public"]
    assert catalog.functions == [] and catalog.types == []
    groups: dict[str, set[str]] = {}
    for name, relkind, owner in catalog.relations:
        groups.setdefault(prov.RELKIND_GROUP[relkind], set()).add(name)
        assert owner == empty_db.owner
    expected = prov.EXPECTED_BUSINESS_OBJECTS
    for group in ("tables", "sequences", "indexes"):
        assert groups.get(group, set()) == set(expected[group]), group
    assert set(catalog.constraints) == set(expected["constraints"])
    assert len(catalog.constraints) == len(set(catalog.constraints))
    assert prov.business_allowlist_problems(catalog, empty_db.owner) == []


def test_foreign_keys_restrict_and_identity_is_always(
    empty_db: Targets, capsys: pytest.CaptureFixture[str]
) -> None:
    assert run(empty_db, capsys)[0] == 0
    conn = connect_owner(empty_db)
    try:
        fks = conn.execute(
            "SELECT conname, confdeltype::text, confupdtype::text FROM pg_constraint "
            "WHERE contype = 'f' AND connamespace = 'public'::regnamespace ORDER BY 1"
        ).fetchall()
    finally:
        conn.close()
    assert fks == [
        ("churn_predictions_customer_id_fkey", "r", "a"),
        ("customer_metrics_customer_id_fkey", "r", "a"),
        ("subscriptions_customer_id_fkey", "r", "a"),
        ("transactions_customer_id_fkey", "r", "a"),
        ("transactions_subscription_id_fkey", "r", "a"),
    ]


# --- failure and refusal paths ---------------------------------------------------


def test_failing_file_rolls_back_and_adds_no_history_row(
    empty_db: Targets, capsys: pytest.CaptureFixture[str], tmp_path: Path
) -> None:
    directory = crafted(
        tmp_path,
        {"0002_bad.sql": "CREATE TABLE probe_bad (x int);\nSELECT 1 / 0;\n"},
    )
    code, out, err = run(empty_db, capsys, directory)
    assert code == 1
    assert out == f"applied: {SCHEMA_NAME}\n"
    assert err == "error: migrate: migration 0002_bad.sql: sqlstate class 22\n"
    assert "SELECT" not in err and "probe_bad" not in err
    conn = connect_owner(empty_db)
    try:
        assert [r[1] for r in history(conn)] == [SCHEMA_NAME]
        assert conn.execute("SELECT to_regclass('public.probe_bad')").fetchone() == (
            None,
        )
    finally:
        conn.close()


def test_failing_first_file_leaves_only_the_empty_history(
    empty_db: Targets, capsys: pytest.CaptureFixture[str], tmp_path: Path
) -> None:
    directory = crafted(
        tmp_path,
        {"0001_bad.sql": "CREATE TABLE probe_bad (x int);\nSELECT * FROM no_such;\n"},
        canonical=False,
    )
    code, out, err = run(empty_db, capsys, directory)
    assert (code, out) == (1, "")
    assert err == "error: migrate: migration 0001_bad.sql: sqlstate class 42\n"
    relations, _, _ = state(empty_db)[1]
    assert [r[0] for r in relations] == [
        "migration_history",
        "migration_history_filename_key",
        "migration_history_pkey",
    ]
    assert state(empty_db)[0] == []


def test_checksum_mismatch_is_refused_and_changes_nothing(
    empty_db: Targets, capsys: pytest.CaptureFixture[str], tmp_path: Path
) -> None:
    assert run(empty_db, capsys)[0] == 0
    before = state(empty_db)
    directory = crafted(tmp_path, {"0002_new.sql": "CREATE TABLE probe_new (x int);\n"})
    tampered = directory / SCHEMA_NAME
    tampered.write_bytes(tampered.read_bytes() + b"-- edited after apply\n")
    code, out, err = run(empty_db, capsys, directory)
    assert (code, out) == (1, "")
    assert err == f"error: migrate: checksum mismatch: {SCHEMA_NAME}\n"
    assert state(empty_db) == before


def test_missing_applied_file_is_refused(
    empty_db: Targets, capsys: pytest.CaptureFixture[str], tmp_path: Path
) -> None:
    full = crafted(
        tmp_path / "a", {"0002_extra.sql": "CREATE TABLE probe_extra (x int);\n"}
    )
    assert run(empty_db, capsys, full)[0] == 0
    before = state(empty_db)
    code, out, err = run(empty_db, capsys, CANONICAL)
    assert (code, out) == (1, "")
    assert err == "error: migrate: applied migration missing: 0002_extra.sql\n"
    assert state(empty_db) == before


def test_lower_numbered_new_file_is_refused(
    empty_db: Targets, capsys: pytest.CaptureFixture[str], tmp_path: Path
) -> None:
    first = crafted(tmp_path / "a", {"0003_c.sql": "CREATE TABLE probe_c (x int);\n"})
    assert run(empty_db, capsys, first)[0] == 0
    before = state(empty_db)
    second = crafted(
        tmp_path / "b",
        {
            "0002_b.sql": "CREATE TABLE probe_b (x int);\n",
            "0003_c.sql": "CREATE TABLE probe_c (x int);\n",
        },
    )
    code, out, err = run(empty_db, capsys, second)
    assert (code, out) == (1, "")
    assert err == "error: migrate: migration numbered below applied: 0002_b.sql\n"
    assert state(empty_db) == before


@pytest.mark.parametrize(
    ("name", "message"),
    [
        ("0002_Bad.sql", "invalid migration file name: 0002_Bad.sql"),
        ("0002-bad.sql", "invalid migration file name: 0002-bad.sql"),
        ("0001_other.sql", "duplicate migration number: 0001_other.sql"),
    ],
)
def test_misnamed_or_duplicate_file_is_refused(
    empty_db: Targets,
    capsys: pytest.CaptureFixture[str],
    tmp_path: Path,
    name: str,
    message: str,
) -> None:
    assert run(empty_db, capsys)[0] == 0
    before = state(empty_db)
    directory = crafted(tmp_path, {name: "CREATE TABLE probe_named (x int);\n"})
    code, out, err = run(empty_db, capsys, directory)
    assert (code, out, err) == (1, "", f"error: migrate: {message}\n")
    assert state(empty_db) == before


@pytest.mark.parametrize(
    "statement",
    [
        "CREATE INDEX CONCURRENTLY probe_idx ON customers (name);",
        "VACUUM customers;",
        "CREATE DATABASE probe_db;",
        "ALTER SYSTEM SET work_mem = '8MB';",
    ],
)
def test_non_transactional_statement_is_refused_before_any_pending_file(
    empty_db: Targets,
    capsys: pytest.CaptureFixture[str],
    tmp_path: Path,
    statement: str,
) -> None:
    assert run(empty_db, capsys)[0] == 0
    before = state(empty_db)
    directory = crafted(
        tmp_path,
        {
            "0002_ok.sql": "CREATE TABLE probe_ok (x int);\n",
            "0003_bad.sql": f"-- refused\n{statement}\n",
        },
    )
    code, out, err = run(empty_db, capsys, directory)
    assert (code, out) == (1, "")
    assert (
        err
        == "error: migrate: non-transactional statement in migration: 0003_bad.sql\n"
    )
    assert state(empty_db) == before  # 0002_ok did not run either


@pytest.mark.parametrize("table", ["users", "_prisma_migrations"])
def test_database_holding_a_host_table_is_refused(
    empty_db: Targets, capsys: pytest.CaptureFixture[str], table: str
) -> None:
    conn = connect_owner(empty_db)
    try:
        conn.execute(
            sql.SQL("CREATE TABLE public.{} (id int)").format(sql.Identifier(table))
        )
        before = state(empty_db)
        code, out, err = run(empty_db, capsys)
        assert (code, out) == (1, "")
        assert err == (
            f"error: migrate: refused database {empty_db.database}"
            " (host tables present)\n"
        )
        assert state(empty_db) == before
        assert history(conn) == []
    finally:
        conn.execute(
            sql.SQL("DROP TABLE IF EXISTS public.{}").format(sql.Identifier(table))
        )
        conn.close()


def test_database_not_in_the_allowlist_is_refused(
    empty_db: Targets, capsys: pytest.CaptureFixture[str]
) -> None:
    env = dict(empty_db.env, DATAMIND_DESTRUCTIVE_TEST_TARGETS="some_other_test")
    code, out, err = run(empty_db, capsys, env=env)
    assert (code, out) == (1, "")
    assert err == f"error: migrate: refused database {empty_db.database}\n"
    assert state(empty_db)[0] == [] and state(empty_db)[1][0] == []


def test_dev_profile_pointed_at_the_test_database_is_refused(
    empty_db: Targets, capsys: pytest.CaptureFixture[str]
) -> None:
    env = {"BUSINESS_DB_OWNER_URL": empty_db.owner_url}
    code, out, err = run(empty_db, capsys, profile="dev", env=env)
    assert (code, out) == (1, "")
    assert err == f"error: migrate: refused database {empty_db.database}\n"
    assert state(empty_db)[1][0] == []


def test_second_runner_waits_for_the_lock_then_refuses(
    empty_db: Targets, capsys: pytest.CaptureFixture[str]
) -> None:
    holder = connect_owner(empty_db)
    try:
        holder.execute("SELECT pg_advisory_lock(%s)", (migrate.LOCK_KEY,))
        before = state(empty_db)
        env = {
            k: v
            for k, v in os.environ.items()
            if not k.startswith(("DATAMIND_", "BUSINESS_DB_", "MONGODB_"))
        }
        env.update(empty_db.env)
        env["PYTHONIOENCODING"] = "utf-8"
        started = time.monotonic()
        proc = subprocess.run(
            [sys.executable, "-m", "scripts.migrate", "--profile", "test"],
            cwd=SERVER_DIR,
            env=env,
            capture_output=True,
            text=True,
            timeout=60,
            check=False,
        )
        elapsed = time.monotonic() - started
        assert proc.returncode == 1
        assert proc.stderr == "another migration is running\n"
        assert proc.stdout == ""
        assert 9.5 <= elapsed < 15
        assert state(empty_db) == before
    finally:
        holder.close()
    # With the holder gone the lock is free again.
    assert run(empty_db, capsys)[0] == 0
