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
from typing import Any

import psycopg
import pytest
from psycopg import sql

from scripts._cli_core import CommandFailure, ConfigError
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
