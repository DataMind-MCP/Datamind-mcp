"""P3-08: connection lifecycle, settings-driven timeouts and dependency health.

The outage tests point the URLs at a closed local port, so they need no
database. The integration tests at the end run only when
``DATAMIND_TEST_BUSINESS_DB_URL`` and ``DATAMIND_TEST_MONGODB_URI`` are set (see
docs/data/local-setup.md); they use the read-only runtime logins.
"""

import os
import socket
import time

import psycopg
import pytest
from fastapi.testclient import TestClient
from pymongo.errors import InvalidOperation

from app.config.settings import ConfigurationError, load_settings
from app.main import create_app
from app.repositories.connections import (
    DatabaseConnections,
    libpq_url,
    mongo_client_options,
    postgres_session_options,
)

OUTAGE_PASSWORD = "Outage-S3cret-pw-9f2c"
TEST_PG_URL = os.environ.get("DATAMIND_TEST_BUSINESS_DB_URL", "")
TEST_MONGO_URL = os.environ.get("DATAMIND_TEST_MONGODB_URI", "")
needs_databases = pytest.mark.skipif(
    not (TEST_PG_URL and TEST_MONGO_URL),
    reason="set DATAMIND_TEST_BUSINESS_DB_URL and DATAMIND_TEST_MONGODB_URI",
)


def _closed_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


@pytest.fixture
def outage_env(valid_env: pytest.MonkeyPatch) -> pytest.MonkeyPatch:
    """Both stores configured, both unreachable, short timeouts."""
    port = _closed_port()
    valid_env.setenv(
        "BUSINESS_DB_URL",
        f"postgresql://outage_user:{OUTAGE_PASSWORD}@127.0.0.1:{port}"
        "/datamind_business",
    )
    valid_env.setenv(
        "MONGODB_URI",
        f"mongodb://outage_user:{OUTAGE_PASSWORD}@127.0.0.1:{port}/datamind_activity",
    )
    valid_env.setenv("DB_CONNECT_TIMEOUT_MS", "1000")
    valid_env.setenv("DB_POOL_TIMEOUT_MS", "500")
    valid_env.setenv("DB_POOL_MIN_SIZE", "1")
    valid_env.setenv("MONGODB_SERVER_SELECTION_TIMEOUT_MS", "300")
    return valid_env


# --- settings ------------------------------------------------------------------


def test_database_timeouts_and_pool_have_safe_defaults(
    valid_env: pytest.MonkeyPatch,
) -> None:
    s = load_settings(_env_file=None)
    assert s.db_connect_timeout_ms == 5000
    assert s.db_query_timeout_ms == 5000
    assert s.db_pool_timeout_ms == 5000
    assert (s.db_pool_min_size, s.db_pool_max_size) == (1, 5)
    assert s.mongodb_server_selection_timeout_ms == 5000


@pytest.mark.parametrize(
    ("name", "value"),
    [
        ("DB_CONNECT_TIMEOUT_MS", "999"),
        ("DB_QUERY_TIMEOUT_MS", "0"),
        ("DB_POOL_TIMEOUT_MS", "600000"),
        ("DB_POOL_MAX_SIZE", "0"),
        ("MONGODB_SERVER_SELECTION_TIMEOUT_MS", "-1"),
    ],
)
def test_out_of_range_database_settings_are_rejected(
    valid_env: pytest.MonkeyPatch, name: str, value: str
) -> None:
    valid_env.setenv(name, value)
    with pytest.raises(ConfigurationError, match=name) as info:
        load_settings(_env_file=None)
    assert f"'{value}'" not in str(info.value)


def test_pool_min_size_may_not_exceed_max(valid_env: pytest.MonkeyPatch) -> None:
    valid_env.setenv("DB_POOL_MIN_SIZE", "6")
    valid_env.setenv("DB_POOL_MAX_SIZE", "5")
    with pytest.raises(ConfigurationError, match="DB_POOL_MIN_SIZE"):
        load_settings(_env_file=None)


def test_driver_options_come_from_settings(valid_env: pytest.MonkeyPatch) -> None:
    valid_env.setenv("DB_CONNECT_TIMEOUT_MS", "5500")
    valid_env.setenv("DB_QUERY_TIMEOUT_MS", "1234")
    valid_env.setenv("DB_POOL_MAX_SIZE", "7")
    valid_env.setenv("MONGODB_SERVER_SELECTION_TIMEOUT_MS", "2500")
    s = load_settings(_env_file=None)
    pg = postgres_session_options(s)
    assert pg["connect_timeout"] == 6  # whole seconds, rounded up
    assert "-c statement_timeout=1234" in pg["options"]
    assert "-c default_transaction_read_only=on" in pg["options"]
    mongo = mongo_client_options(s)
    assert mongo["connectTimeoutMS"] == 5500
    assert mongo["serverSelectionTimeoutMS"] == 2500
    assert mongo["socketTimeoutMS"] == 1234
    assert "timeoutMS" not in mongo
    assert mongo["maxPoolSize"] == 7
    assert mongo["connect"] is False


@pytest.mark.parametrize(
    ("given", "expected"),
    [
        ("postgresql+psycopg://u:p@h:5432/d", "postgresql://u:p@h:5432/d"),
        ("postgresql://u:p@h:5432/d", "postgresql://u:p@h:5432/d"),
        ("postgres://u:p@h/d", "postgres://u:p@h/d"),
    ],
)
def test_libpq_url_accepts_every_allowed_scheme(given: str, expected: str) -> None:
    assert libpq_url(given) == expected


def test_short_connect_timeout_respects_the_libpq_minimum(
    valid_env: pytest.MonkeyPatch,
) -> None:
    valid_env.setenv("DB_CONNECT_TIMEOUT_MS", "1000")
    assert (
        postgres_session_options(load_settings(_env_file=None))["connect_timeout"] == 2
    )


def test_url_passwords_are_redaction_secrets(valid_env: pytest.MonkeyPatch) -> None:
    valid_env.setenv(
        "BUSINESS_DB_URL", "postgresql://u:p%40ss-W0rd@127.0.0.1:5432/datamind_business"
    )
    secrets = load_settings(_env_file=None).secret_values()
    assert "p%40ss-W0rd" in secrets
    assert "p@ss-W0rd" in secrets


# --- lifecycle -----------------------------------------------------------------


def test_not_configured_stores_are_reported_and_ready_in_development(
    valid_env: pytest.MonkeyPatch,
) -> None:
    app = create_app(load_settings(_env_file=None))
    with TestClient(app) as client:
        response = client.get("/health/ready")
    assert response.status_code == 200
    assert response.json() == {
        "status": "ready",
        "components": {
            "postgres": {"status": "not_configured"},
            "mongodb": {"status": "not_configured"},
        },
    }


def test_production_is_not_ready_without_the_databases(
    valid_env: pytest.MonkeyPatch,
) -> None:
    valid_env.setenv("APP_ENV", "production")
    app = create_app(load_settings(_env_file=None))
    with TestClient(app) as client:
        response = client.get("/health/ready")
    assert response.status_code == 503
    assert response.json()["status"] == "not_ready"


def test_connections_open_once_and_close_on_shutdown(
    outage_env: pytest.MonkeyPatch,
) -> None:
    app = create_app(load_settings(_env_file=None))
    connections: DatabaseConnections = app.state.connections
    # Compared as a tuple so the type checker does not narrow the properties.
    assert (connections.is_open, connections.postgres) == (False, None)

    started = time.monotonic()
    with TestClient(app):
        # Start-up does not wait for an unreachable database.
        assert time.monotonic() - started < 3
        assert connections.is_open
        pool, client = connections.postgres, connections.mongo
        assert pool is not None and client is not None
        assert not pool.closed
        connections.open()  # a second open is a no-op
        assert connections.postgres is pool and connections.mongo is client

    assert (connections.is_open, pool.closed) == (False, True)
    with pytest.raises(InvalidOperation):
        client.admin.command("ping")
    connections.close()  # a second close is a no-op
    with pytest.raises(RuntimeError):
        connections.open()


def test_database_outage_is_a_controlled_unhealthy_state(
    outage_env: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    app = create_app(load_settings(_env_file=None))
    with TestClient(app) as client:
        assert client.get("/health").status_code == 200  # liveness is unaffected
        started = time.monotonic()
        response = client.get("/health/ready")
        elapsed = time.monotonic() - started

    assert response.status_code == 503
    body = response.json()
    assert body["status"] == "not_ready"
    for name in ("postgres", "mongodb"):
        component = body["components"][name]
        assert component["status"] == "down"
        assert component["error"] in ("timeout", "unavailable")
        assert set(component) == {"status", "latency_ms", "error"}
    # Bounded by the configured timeouts (0.5 s pool wait, 0.3 s selection).
    assert elapsed < 5

    # The body names no URL, host, port or user.
    for leaked in (OUTAGE_PASSWORD, "outage_user", "://", "127.0.0.1"):
        assert leaked not in response.text
    # Logs carry no credentials (the start-up summary shows only scheme://host/db).
    logs = capsys.readouterr().err
    assert "health check failed" in logs
    assert OUTAGE_PASSWORD not in logs and "outage_user" not in logs


# --- integration (local databases, opt-in) -----------------------------------------


@pytest.fixture
def live_env(valid_env: pytest.MonkeyPatch) -> pytest.MonkeyPatch:
    valid_env.setenv("BUSINESS_DB_URL", TEST_PG_URL)
    valid_env.setenv("MONGODB_URI", TEST_MONGO_URL)
    valid_env.setenv("DB_QUERY_TIMEOUT_MS", "300")
    return valid_env


@needs_databases
def test_live_databases_are_ready(live_env: pytest.MonkeyPatch) -> None:
    app = create_app(load_settings(_env_file=None))
    with TestClient(app) as client:
        response = client.get("/health/ready")
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["status"] == "ready"
    assert body["components"]["postgres"]["status"] == "up"
    assert body["components"]["mongodb"]["status"] == "up"


@needs_databases
def test_live_postgres_session_is_read_only_with_a_query_timeout(
    live_env: pytest.MonkeyPatch,
) -> None:
    connections = DatabaseConnections(load_settings(_env_file=None))
    connections.open()
    try:
        assert connections.postgres is not None
        with connections.postgres.connection() as conn:
            assert conn.execute("SHOW statement_timeout").fetchone() == ("300ms",)
            row = conn.execute("SHOW default_transaction_read_only").fetchone()
            assert row == ("on",)
        with connections.postgres.connection() as conn:
            with pytest.raises(psycopg.errors.QueryCanceled):
                conn.execute("SELECT pg_sleep(2)")
        with connections.postgres.connection() as conn:
            with pytest.raises(psycopg.errors.ReadOnlySqlTransaction):
                conn.execute("CREATE TABLE p3_08_probe (x int)")
    finally:
        connections.close()
