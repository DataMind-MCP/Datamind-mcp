"""External-source data plane against the real test stores (app.datasources).

Read-only: every session here only reads catalogs or runs ``SET`` on its own
session; nothing is written, migrated or reset. Skipped unless the
Destructive_Test_Variables are set (the ``targets`` fixture guards the test
database). The test URLs are parsed into structured configs inside this file
only; the library itself never sees a URL. Messages hold no URL or password.
"""

from __future__ import annotations

import socket
import threading
import time
from typing import Any, cast
from urllib.parse import parse_qs, unquote, urlsplit

import psycopg
import pytest
from psycopg_pool import ConnectionPool
from pydantic import SecretStr

from app.datasources.binding import bind, current_binding
from app.datasources.config import (
    MongoSourceConfig,
    PostgresSourceConfig,
    is_loopback_host,
)
from app.datasources.errors import SourceError
from app.datasources.inspect import inspect_mongo, inspect_postgres
from app.datasources.registry import SourcePools
from scripts._config import TEST_PROFILE, TEST_SUFFIX
from tests.integration.conftest import Targets

ITERATIONS = 50


# --- URL → structured config (test only) ---------------------------------------


def _pg_config(url: str, **overrides: Any) -> tuple[PostgresSourceConfig, SecretStr]:
    if url.startswith("postgresql+psycopg://"):
        url = "postgresql://" + url[len("postgresql+psycopg://") :]
    parts = urlsplit(url)
    host = parts.hostname or ""
    sslmode = parse_qs(parts.query).get("sslmode", [""])[0]
    if sslmode in ("require", "verify-full"):
        tls_mode = sslmode
    else:
        tls_mode = "disable" if is_loopback_host(host) else "require"
    values: dict[str, Any] = {
        "host": host,
        "port": parts.port or 5432,
        "database": parts.path.lstrip("/"),
        "username": unquote(parts.username or ""),
        "tls_mode": tls_mode,
        "connect_timeout_ms": 5000,
    }
    values.update(overrides)
    password = SecretStr(unquote(parts.password or ""))
    return PostgresSourceConfig.model_validate(values), password


def _mongo_config(uri: str) -> tuple[MongoSourceConfig, SecretStr]:
    rest = uri.split("://", 1)[1]
    netloc, _, tail = rest.partition("/")
    userinfo, _, hosts = netloc.rpartition("@")
    user, _, password = userinfo.partition(":")
    path, _, query_text = tail.partition("?")
    query = {k.lower(): v[0] for k, v in parse_qs(query_text).items()}
    host_list = hosts.split(",")
    tls_text = query.get("tls", query.get("ssl", "")).lower()
    loopback = all(is_loopback_host(h.rsplit(":", 1)[0].strip("[]")) for h in host_list)
    values: dict[str, Any] = {
        "hosts": host_list,
        "database": path,
        "username": unquote(user),
        "tls": tls_text == "true" or not loopback,
        "connect_timeout_ms": 5000,
    }
    if query.get("authsource"):
        values["auth_source"] = query["authsource"]
    if query.get("replicaset"):
        values["replica_set"] = query["replicaset"]
    return MongoSourceConfig.model_validate(values), SecretStr(unquote(password))


def _role_url(targets: Targets, role: str) -> str:
    name = TEST_PROFILE.variables[role]  # type: ignore[index]
    url = targets.env.get(name)
    if not url:
        pytest.skip(f"datasource tests need {name}")
    return url


def _analytics(
    targets: Targets, **overrides: Any
) -> tuple[PostgresSourceConfig, SecretStr]:
    config, password = _pg_config(_role_url(targets, "analytics"), **overrides)
    assert config.database == targets.database
    return config, password


# --- inspect_postgres -----------------------------------------------------------


def test_inspect_postgres_read_only_analytics_role(targets: Targets) -> None:
    config, password = _analytics(targets)
    result = inspect_postgres(config, password)
    assert result.reachable
    assert result.database == targets.database
    assert result.violations == ()
    assert result.read_only is True
    assert result.missing_tables == () and result.missing_columns == {}
    assert result.conformant
    assert "dataset_metadata" in result.schemas.get("public", ())
    assert result.latency_ms >= 0 and result.server_version_num >= 140000


def test_inspect_postgres_reports_dataset_version(targets: Targets) -> None:
    config, password = _analytics(targets)
    url = _role_url(targets, "analytics")
    with psycopg.connect(url, autocommit=True, connect_timeout=10) as conn:
        row = conn.execute(
            "SELECT dataset_version, as_of_date FROM public.dataset_metadata LIMIT 1"
        ).fetchone()
    if row is None:
        pytest.skip("dataset_metadata is empty in the test database (not reset here)")
    result = inspect_postgres(config, password)
    assert result.dataset_version == row[0]
    assert result.dataset_version is not None
    assert result.as_of_date == row[1]


@pytest.mark.parametrize("role", ["loader", "owner"])
def test_inspect_postgres_write_roles_are_not_read_only(
    targets: Targets, role: str
) -> None:
    config, password = _pg_config(_role_url(targets, role))
    assert config.database == targets.database
    result = inspect_postgres(config, password)
    assert result.read_only is False
    assert "table_privilege:INSERT" in result.violations
    if role == "owner":
        assert "table_privilege:TRUNCATE" in result.violations


def test_inspect_postgres_wrong_password(targets: Targets) -> None:
    config, _ = _analytics(targets)
    with pytest.raises(SourceError) as caught:
        inspect_postgres(config, SecretStr("definitely-not-the-password-0"))
    assert caught.value.code == "auth_failed"


def test_inspect_postgres_unreachable_port(targets: Targets) -> None:
    probe = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    probe.bind(("127.0.0.1", 0))
    port = int(probe.getsockname()[1])
    probe.close()
    config = PostgresSourceConfig(
        host="127.0.0.1",
        port=port,
        database="nowhere",
        username="nobody",
        tls_mode="disable",
        connect_timeout_ms=2000,
    )
    started = time.monotonic()
    with pytest.raises(SourceError) as caught:
        inspect_postgres(config, SecretStr("unused-password"))
    assert caught.value.code == "unreachable"
    assert time.monotonic() - started < 2 + 5  # connect timeout plus slack


# --- inspect_mongo --------------------------------------------------------------


def test_inspect_mongo_reader(targets: Targets) -> None:
    config, password = _mongo_config(_role_url(targets, "mongo_reader"))
    assert config.database.endswith(TEST_SUFFIX)
    result = inspect_mongo(config, password)
    assert result.reachable
    assert result.violations == ()
    assert result.read_only is True
    assert "activity_events" in result.collections
    assert result.conformance in ("conformant", "unverified")


# --- registry ---------------------------------------------------------------------


def test_registry_two_sources_from_two_threads(targets: Targets) -> None:
    # Two configs for the same read-only login, told apart by statement_timeout.
    marks = {"src_a": ("4s", 4000), "src_b": ("6s", 6000)}
    pools = SourcePools()
    try:
        for source_id, (_, timeout_ms) in marks.items():
            config, password = _analytics(targets, query_timeout_ms=timeout_ms)
            pools.register(source_id, 1, config, password)
        barrier = threading.Barrier(2)
        errors: list[str] = []
        served: dict[str, set[int]] = {"src_a": set(), "src_b": set()}

        def worker(source_id: str) -> None:
            try:
                with bind(source_id, 1):
                    barrier.wait(timeout=30)
                    for _ in range(ITERATIONS):
                        _one_lease(pools, source_id, marks, served, targets.database)
            except Exception as exc:  # reported by the main thread, no message
                errors.append(f"{source_id}: {type(exc).__name__}")

        threads = [threading.Thread(target=worker, args=(s,)) for s in marks]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join(timeout=120)
        assert not errors
        assert served["src_a"] and served["src_b"]
        assert not served["src_a"] & served["src_b"]  # no backend shared
    finally:
        pools.close_all()


def _one_lease(
    pools: SourcePools,
    expected: str,
    marks: dict[str, tuple[str, int]],
    served: dict[str, set[int]],
    database: str,
) -> None:
    binding = current_binding()
    assert binding is not None and binding.source_id == expected
    with pools.acquire(binding.source_id) as lease:
        assert lease.source_id == expected
        pool = cast(ConnectionPool, lease.handle)
        with pool.connection() as conn:
            row = conn.execute(
                "SELECT pg_catalog.current_database(), "
                "pg_catalog.current_setting('statement_timeout'), "
                "pg_catalog.current_setting('application_name'), "
                "pg_catalog.pg_backend_pid()"
            ).fetchone()
            assert row is not None
            assert row[0] == database
            assert row[1] == marks[expected][0]
            assert row[2] in ("datamind-mcp-source", f"dm-{expected}")
            conn.execute(
                "SELECT pg_catalog.set_config('application_name', %s, false)",
                (f"dm-{expected}",),
            )
            conn.commit()
            served[expected].add(int(row[3]))


def _is_closed(pool: ConnectionPool) -> bool:
    return pool.closed


def test_registry_disable_closes_pool_after_release(targets: Targets) -> None:
    config, password = _analytics(targets)
    pools = SourcePools()
    try:
        pools.register("src_c", 1, config, password)
        lease = pools.acquire("src_c")
        pool = cast(ConnectionPool, lease.handle)
        with pool.connection() as conn:
            row = conn.execute("SELECT pg_catalog.current_database()").fetchone()
            assert row is not None and row[0] == targets.database
        pools.disable("src_c")
        with pytest.raises(SourceError) as caught:
            pools.acquire("src_c")
        assert caught.value.code == "disabled"
        assert _is_closed(pool) is False
        lease.release()
        assert _is_closed(pool) is True
    finally:
        pools.close_all()


def test_registry_mongo_handle(targets: Targets) -> None:
    config, password = _mongo_config(_role_url(targets, "mongo_reader"))
    pools = SourcePools()
    try:
        pools.register("src_m", 1, config, password)
        with pools.acquire("src_m") as lease:
            client = cast(Any, lease.handle)
            assert client[config.database].command("ping")["ok"] == 1.0
    finally:
        pools.close_all()
