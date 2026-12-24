"""Guarded harness for destructive integration tests (Req 25, task 5.7).

The ``targets`` fixture reads the Destructive_Test_Variables from the process
environment only (never from a file, so a plain ``pytest`` run skips these
tests). Before any destructive helper runs it connects as the test Owner_Role
and checks, by the name the server reports, that the database ends in
``_test``, is listed in ``DATAMIND_DESTRUCTIVE_TEST_TARGETS``, and is owned by
the connected login. Skip and failure messages hold variable and database names
only. The Health_Test_Variables (``DATAMIND_TEST_*``) are not used here.
"""

from __future__ import annotations

import os
from collections.abc import Iterator
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import psycopg
import pytest
from psycopg import sql
from pymongo import MongoClient

from scripts._cli_core import CommandFailure, ConfigError
from tests.report_redaction import register_secrets
from scripts._config import (
    TARGETS_VARIABLE,
    TEST_PROFILE,
    TEST_SUFFIX,
    Credentials,
    assert_business_target,
    assert_test_logins,
)

OWNER_VARIABLE = TEST_PROFILE.variables["owner"]
REQUIRED = (OWNER_VARIABLE, TARGETS_VARIABLE)


@dataclass(frozen=True)
class Targets:
    """A verified destructive target. ``env`` holds only test variables.

    The URL and the environment are excluded from ``repr``, because pytest
    prints fixture values in failure reports.
    """

    creds: Credentials
    owner_url: str = field(repr=False)
    database: str
    owner: str
    env: dict[str, str] = field(repr=False)


def _environment_values() -> dict[str, str]:
    names = set(TEST_PROFILE.variables.values()) | {TARGETS_VARIABLE}
    return {name: os.environ[name] for name in names if os.environ.get(name)}


def connect_owner(targets: Targets) -> psycopg.Connection[Any]:
    conn = psycopg.connect(
        targets.owner_url,
        autocommit=True,
        connect_timeout=10,
        application_name="datamind-it-tests",
    )
    conn.execute("SET TIME ZONE 'UTC'")
    conn.execute("SET search_path = public, pg_catalog")
    _assert_guard(conn, targets.creds)
    return conn


def _assert_guard(conn: psycopg.Connection[Any], creds: Credentials) -> tuple[str, str]:
    row = conn.execute(
        "SELECT current_database(), current_user, pg_get_userbyid(d.datdba) "
        "FROM pg_database d WHERE d.datname = current_database()"
    ).fetchone()
    assert row is not None
    database, user, owner = str(row[0]), str(row[1]), str(row[2])
    if not database.endswith(TEST_SUFFIX) or database not in creds.allowlist():
        pytest.fail(
            f"refused destructive target {database} (not an allowlisted _test db)"
        )
    try:
        assert_business_target(creds, database)
    except CommandFailure:
        pytest.fail(f"refused destructive target {database}")
    if user != owner:
        pytest.fail(f"{OWNER_VARIABLE} is not the owner of {database}")
    return database, owner


@pytest.fixture(scope="session")
def targets() -> Targets:
    values = _environment_values()
    missing = [name for name in REQUIRED if name not in values]
    if missing:
        pytest.skip("destructive tests need " + ", ".join(missing))
    creds = Credentials(TEST_PROFILE, values)
    register_secrets(creds.secrets())
    try:
        assert_test_logins(creds)
    except ConfigError as exc:
        pytest.fail(str(exc))
    url = creds.require("owner")
    try:
        conn = psycopg.connect(url, autocommit=True, connect_timeout=10)
    except psycopg.Error:
        pytest.skip(f"cannot connect with {OWNER_VARIABLE}")
    try:
        database, owner = _assert_guard(conn, creds)
    finally:
        conn.close()
    return Targets(creds, url, database, owner, dict(values))


@pytest.fixture
def owner_conn(targets: Targets) -> Iterator[psycopg.Connection[Any]]:
    conn = connect_owner(targets)
    try:
        yield conn
    finally:
        conn.close()


ROLES = ("owner", "loader", "scoring", "analytics")


def connect_role(targets: Targets, role: str) -> psycopg.Connection[Any]:
    """Autocommit session as one test login; skips when its variable is unset.

    The session keeps the role's own settings (no SET is issued), so tests see
    exactly what the role-level configuration gives. The database name is
    checked against the allowlist before the connection is returned.
    """
    if role == "owner":
        return connect_owner(targets)
    name = TEST_PROFILE.variables[role]  # type: ignore[index]
    url = targets.env.get(name)
    if not url:
        pytest.skip(f"privilege tests need {name}")
    conn = psycopg.connect(
        url, autocommit=True, connect_timeout=10, application_name="datamind-it-tests"
    )
    row = conn.execute("SELECT current_database()").fetchone()
    database = str(row[0]) if row else ""
    if database != targets.database:
        conn.close()
        pytest.fail(f"{name} does not point at {targets.database}")
    return conn


def ensure_migrated(targets: Targets) -> None:
    """Bring the guarded test database to the canonical migrations."""
    from scripts import migrate

    if migrate.main(["--profile", "test"], env=targets.env) != 0:
        empty_business_db(targets)
        assert migrate.main(["--profile", "test"], env=targets.env) == 0


@pytest.fixture(scope="module")
def migrated(targets: Targets) -> Targets:
    """Canonical schema and empty business tables (guarded owner TRUNCATE)."""
    ensure_migrated(targets)
    truncate_business(targets)
    return targets


BUSINESS_TABLES = (
    "customers",
    "subscriptions",
    "transactions",
    "customer_metrics",
    "churn_predictions",
    "dataset_metadata",
)


def truncate_business(targets: Targets) -> None:
    """Empty the six business tables of the guarded test database (owner only).

    Destructive: the guard runs again on this connection first. The schema,
    ``migration_history`` and every privilege stay.
    """
    conn = connect_owner(targets)
    try:
        conn.execute(
            "TRUNCATE TABLE customers, subscriptions, transactions, customer_metrics, "
            "churn_predictions, dataset_metadata RESTART IDENTITY"
        )
    finally:
        conn.close()


def table_counts(targets: Targets) -> dict[str, int]:
    conn = connect_owner(targets)
    try:
        counts: dict[str, int] = {}
        for table in BUSINESS_TABLES:
            row = conn.execute(
                sql.SQL("SELECT count(*) FROM {}").format(sql.Identifier(table))
            ).fetchone()
            counts[table] = int(row[0]) if row else -1
        return counts
    finally:
        conn.close()


MONGO_ROLES = ("mongo_owner", "mongo_loader", "mongo_reader")


def mongo_db(targets: Targets, role: str) -> tuple[MongoClient[dict[str, Any]], Any]:
    """Client and default database for one test MongoDB user, after the guard."""
    name = TEST_PROFILE.variables[role]  # type: ignore[index]
    uri = targets.env.get(name)
    if not uri:
        pytest.skip(f"MongoDB tests need {name}")
    client: MongoClient[dict[str, Any]] = MongoClient(
        uri, serverSelectionTimeoutMS=10_000, tz_aware=True, appname="datamind-it-tests"
    )
    db = client.get_default_database()
    if not db.name.endswith(TEST_SUFFIX) or db.name not in targets.creds.allowlist():
        client.close()
        pytest.fail(
            f"refused destructive target {db.name} (not an allowlisted _test db)"
        )
    return client, db


def empty_activity(targets: Targets) -> None:
    """Delete every event of the guarded test collection (loader, deletes only)."""
    client, db = mongo_db(targets, "mongo_loader")
    try:
        db["activity_events"].delete_many({})
        assert db["activity_events"].find_one({}, projection={"_id": 1}) is None
    finally:
        client.close()


def ensure_mongo_setup(targets: Targets) -> None:
    from scripts import mongo_setup

    assert mongo_setup.main(["--profile", "test"], env=targets.env) == 0


BUILD_ARGS = ("--seed", "20261223", "--as-of", "2026-12-23", "--customers", "200")


def build_dataset_with_reset(targets: Targets, out: Path) -> None:
    """The Reset_Command, in-process, on both Test_Targets (200 customers)."""
    from scripts import reset_dataset

    ensure_migrated(targets)
    ensure_mongo_setup(targets)
    argv = ["--profile", "test", "--confirm-business-db", targets.database]
    argv += [
        "--confirm-activity-db",
        "datamind_activity_test",
        "--dataset-dir",
        str(out),
    ]
    assert reset_dataset.main([*argv, *BUILD_ARGS], env=targets.env) == 0


@pytest.fixture(scope="module")
def built_dataset(
    targets: Targets, tmp_path_factory: pytest.TempPathFactory
) -> Iterator[Targets]:
    build_dataset_with_reset(targets, tmp_path_factory.mktemp("built") / "generated")
    yield targets


@pytest.fixture(scope="module")
def runtime(built_dataset: Targets) -> Iterator[Any]:
    """P3-08 ``DatabaseConnections`` with the read-only test logins only."""
    from app.config.settings import load_settings
    from app.repositories.connections import DatabaseConnections

    analytics = built_dataset.env.get(TEST_PROFILE.variables["analytics"])
    reader = built_dataset.env.get(TEST_PROFILE.variables["mongo_reader"])
    if not analytics or not reader:
        pytest.skip("runtime tests need the analytics and reader test variables")
    with pytest.MonkeyPatch.context() as mp:
        mp.setenv("BUSINESS_DB_URL", analytics)
        mp.setenv("MONGODB_URI", reader)
        mp.setenv("MONGODB_DB", "datamind_activity_test")
        mp.setenv(
            "INTERNAL_SERVICE_SECRET", "unit-test-only-secret-0123456789-abcdefghij"
        )
        settings = load_settings(_env_file=None)
    connections = DatabaseConnections(settings)
    connections.open()
    try:
        yield connections
    finally:
        connections.close()


def empty_business_db(targets: Targets) -> None:
    """Drop every table in schema ``public`` of the guarded test database.

    Destructive: only ever called with a verified ``targets`` fixture; the guard
    runs again on this connection before the first statement.
    """
    conn = connect_owner(targets)
    try:
        with conn.transaction():
            rows = conn.execute(
                "SELECT c.relname FROM pg_class c "
                "JOIN pg_namespace n ON n.oid = c.relnamespace "
                "WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')"
            ).fetchall()
            for (name,) in rows:
                conn.execute(
                    sql.SQL("DROP TABLE IF EXISTS public.{} CASCADE").format(
                        sql.Identifier(str(name))
                    )
                )
    finally:
        conn.close()
