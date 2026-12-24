"""Role-set isolation by CONNECT (task 6.4 PostgreSQL part, task 9 MongoDB part).

Only connection attempts and catalog reads: no destructive statement runs.
Test logins come from the Destructive_Test_Variables; development logins are
read from ``server/.env.scripts`` through the dev profile, only to prove that
they are refused by the test database. Every URL is registered for report
redaction before use.
"""

from __future__ import annotations

from typing import Any

import psycopg
import pytest

from scripts._config import DEV_PROFILE, TEST_PROFILE, load_credentials
from tests.integration.conftest import Targets, connect_owner
from tests.report_redaction import register_secrets

pytestmark = pytest.mark.destructive

PG_ROLES = ("owner", "loader", "scoring", "analytics")
DEV_ROLES = (
    "datamind_owner",
    "datamind_loader",
    "datamind_scoring",
    "datamind_analytics_ro",
)
TEST_ROLES = (
    "datamind_test_owner",
    "datamind_test_loader",
    "datamind_test_scoring",
    "datamind_test_analytics_ro",
)


def _refused(url: str, database: str) -> bool:
    try:
        psycopg.connect(url, dbname=database, connect_timeout=5).close()
    except psycopg.OperationalError as exc:
        return "permission denied for database" in str(exc)
    return False


@pytest.mark.parametrize("role", PG_ROLES)
@pytest.mark.parametrize("database", ["datamind_business", "datamind_host", "postgres"])
def test_test_login_is_refused_outside_the_test_database(
    targets: Targets, role: str, database: str
) -> None:
    name = TEST_PROFILE.variables[role]  # type: ignore[index]
    url = targets.env.get(name)
    if not url:
        pytest.skip(f"needs {name}")
    assert _refused(url, database)


@pytest.mark.parametrize("role", PG_ROLES)
def test_development_login_is_refused_by_the_test_database(
    targets: Targets, role: str
) -> None:
    creds = load_credentials(DEV_PROFILE)
    register_secrets(creds.secrets())
    name = DEV_PROFILE.variables[role]  # type: ignore[index]
    if not creds.has(name):
        pytest.skip(f"needs {name}")
    assert _refused(creds.require(role), targets.database)  # type: ignore[arg-type]


def test_connect_privileges_in_the_catalog(targets: Targets) -> None:
    conn = connect_owner(targets)
    try:

        def can(role: str, database: str) -> Any:
            row = conn.execute(
                "SELECT has_database_privilege(%s, %s, 'CONNECT')", (role, database)
            ).fetchone()
            assert row is not None
            return row[0]

        for role in TEST_ROLES:
            assert can(role, "datamind_business_test")
            for database in ("datamind_business", "datamind_host", "postgres"):
                assert not can(role, database), (role, database)
        for role in DEV_ROLES:
            assert can(role, "datamind_business")
            assert not can(role, "datamind_business_test"), role
            assert not can(role, "datamind_host"), role
        # Recorded, not claimed as isolation: template1 keeps PostgreSQL's
        # default PUBLIC CONNECT (no cluster-wide change is authorised).
        assert can("datamind_test_loader", "template1")
    finally:
        conn.close()


# --- MongoDB role-set isolation (Req 17.18, 25.8) -------------------------------------

MONGO_ROLES = ("mongo_owner", "mongo_loader", "mongo_reader")


def _mongo_refused(uri: str) -> bool:
    from pymongo import MongoClient
    from pymongo.errors import OperationFailure, PyMongoError

    client: MongoClient[dict[str, Any]] = MongoClient(
        uri, serverSelectionTimeoutMS=5000
    )
    try:
        client.get_default_database().command("ping")
    except OperationFailure as exc:
        return exc.code == 18  # AuthenticationFailed
    except PyMongoError:
        return False
    finally:
        client.close()
    return False


def _retarget(uri: str, source: str, target: str) -> str:
    return uri.replace(f"/{source}?", f"/{target}?").replace(
        f"authSource={source}", f"authSource={target}"
    )


@pytest.mark.parametrize("role", MONGO_ROLES)
def test_test_mongo_users_are_refused_by_the_development_database(
    targets: Targets, role: str
) -> None:
    name = TEST_PROFILE.variables[role]  # type: ignore[index]
    uri = targets.env.get(name)
    if not uri:
        pytest.skip(f"needs {name}")
    other = _retarget(uri, "datamind_activity_test", "datamind_activity")
    assert "datamind_activity_test" not in other
    assert _mongo_refused(other)


@pytest.mark.parametrize("role", MONGO_ROLES)
def test_development_mongo_users_are_refused_by_the_test_database(
    targets: Targets, role: str
) -> None:
    creds = load_credentials(DEV_PROFILE)
    register_secrets(creds.secrets())
    name = DEV_PROFILE.variables[role]  # type: ignore[index]
    if not creds.has(name):
        pytest.skip(f"needs {name}")
    uri = creds.require(role)  # type: ignore[arg-type]
    other = _retarget(uri, "datamind_activity", "datamind_activity_test")
    assert "datamind_activity_test" in other
    assert _mongo_refused(other)
