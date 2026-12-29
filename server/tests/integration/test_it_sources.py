"""External Data Sources Extension against the real local test stores:
sealing, pinned connections, inspection, discovery and the masked preview on
PostgreSQL (``datamind_business_test``) and MongoDB (``datamind_activity_test``).

Read-only: only catalogues are read, plus at most 10 preview rows. Skipped unless
the Destructive_Test_Variables are set. Loopback sources are allowed through the
test-only egress flag (``EgressPolicy(loopback_for_tests=True)``), as decided
for EDS-9. URLs are parsed into structured settings here only.
"""

from __future__ import annotations

import base64
from typing import Any
from urllib.parse import parse_qs, unquote, urlsplit

import pytest
from pydantic import SecretStr

from app.datasources.connection import (
    MongoSettings,
    PinnedPostgres,
    PostgresSettings,
    inspect_settings,
    mongo_client,
)
from app.datasources.discovery import (
    discover_mongo,
    discover_postgres,
    preview_mongo,
    preview_postgres,
)
from app.datasources.egress import EgressPolicy
from app.datasources.errors import SourceError
from app.datasources.sealing import parse_keyring
from scripts._config import TEST_PROFILE
from tests.integration.conftest import Targets

pytestmark = pytest.mark.destructive

LOOPBACK = EgressPolicy(loopback_for_tests=True)
KEYS = parse_keyring("v1:" + base64.b64encode(bytes(range(7, 39))).decode())
SOURCE = "3f2b8c1e-7a4d-4e9b-8c21-5d6e7f8a9b0c"


def _url(targets: Targets, role: str) -> str:
    name = TEST_PROFILE.variables[role]  # type: ignore[index]
    url = targets.env.get(name)
    if not url:
        pytest.skip(f"source tests need {name}")
    return url


def _host(host: str) -> str:
    return "127.0.0.1" if host == "localhost" else host


def pg_settings(
    targets: Targets, role: str = "analytics", **over: Any
) -> tuple[PostgresSettings, SecretStr]:
    return pg_settings_from_url(_url(targets, role), **over)


def mongo_settings(
    targets: Targets, role: str = "mongo_reader"
) -> tuple[MongoSettings, SecretStr]:
    return mongo_settings_from_url(_url(targets, role))


def pg_settings_from_url(url: str, **over: Any) -> tuple[PostgresSettings, SecretStr]:
    """Source settings and password for one PostgreSQL login URL."""
    if url.startswith("postgresql+psycopg://"):
        url = "postgresql://" + url[len("postgresql+psycopg://") :]
    parts = urlsplit(url)
    data: dict[str, Any] = {
        "engine": "postgresql",
        "host": _host(parts.hostname or ""),
        "port": parts.port or 5432,
        "database": parts.path.lstrip("/"),
        "username": unquote(parts.username or ""),
        "tlsMode": "disable",
        "caBundleId": None,
        "connectTimeoutMs": 5000,
        "queryTimeoutMs": 5000,
        "poolMaxSize": 2,
    }
    data.update(over)
    return PostgresSettings.model_validate(data), SecretStr(
        unquote(parts.password or "")
    )


def mongo_settings_from_url(uri: str) -> tuple[MongoSettings, SecretStr]:
    """Source settings and password for one MongoDB login URI."""
    rest = uri.split("://", 1)[1]
    netloc, _, tail = rest.partition("/")
    userinfo, _, hosts = netloc.rpartition("@")
    user, _, password = userinfo.partition(":")
    path, _, query_text = tail.partition("?")
    query = {k.lower(): v[0] for k, v in parse_qs(query_text).items()}
    host = hosts.split(",")[0]
    name, _, port = host.rpartition(":")
    data = {
        "engine": "mongodb",
        "hosts": [f"{_host(name or host)}:{port or 27017}"],
        "database": path,
        "username": unquote(user),
        "authSource": query.get("authsource", path),
        "tls": False,
        "replicaSet": None,
        "connectTimeoutMs": 5000,
        "queryTimeoutMs": 5000,
        "poolMaxSize": 2,
    }
    return MongoSettings.model_validate(data), SecretStr(unquote(password))


def test_read_only_login_passes_inspection_and_its_credential_is_sealed(
    targets: Targets,
) -> None:
    settings, password = pg_settings(targets)
    result = inspect_settings(settings, password, LOOPBACK)
    assert result["status"] == "ok" and result["readOnly"] is True
    sealed = KEYS.seal(password, SOURCE, 1, "postgresql")
    assert password.get_secret_value().encode() not in sealed.ciphertext
    assert (
        KEYS.open(sealed, SOURCE, 1, "postgresql").get_secret_value()
        == password.get_secret_value()
    )


@pytest.mark.parametrize("role", ["owner", "loader"])
def test_a_writing_login_is_refused_as_not_read_only(
    targets: Targets, role: str
) -> None:
    settings, password = pg_settings(targets, role)
    result = inspect_settings(settings, password, LOOPBACK)
    assert result["status"] == "not_read_only"
    assert result["violations"]


def test_loopback_is_refused_without_the_test_flag(targets: Targets) -> None:
    settings, password = pg_settings(targets)
    assert inspect_settings(settings, password, EgressPolicy())["status"] in {
        "egress_refused",
        "tls_required",
    }


def test_wrong_password_and_closed_port(targets: Targets) -> None:
    settings, _ = pg_settings(targets)
    assert (
        inspect_settings(settings, SecretStr("wrong-password-x"), LOOPBACK)["status"]
        == "auth_failed"
    )
    closed, password = pg_settings(targets, port=1)
    assert inspect_settings(closed, password, LOOPBACK)["status"] in {
        "unreachable",
        "timeout",
    }


def test_the_pinned_connection_reports_the_pinned_peer(targets: Targets) -> None:
    settings, password = pg_settings(targets)
    pinned = PinnedPostgres(settings, password, LOOPBACK)
    conn = pinned.connect()
    try:
        assert conn.info.hostaddr == pinned.address
        assert conn.execute("SHOW default_transaction_read_only").fetchone() == ("on",)
    finally:
        conn.close()


def test_postgres_discovery_reads_the_catalogue_only(built_dataset: Targets) -> None:
    settings, password = pg_settings(built_dataset)
    conn = PinnedPostgres(settings, password, LOOPBACK).connect()
    try:
        snapshot = discover_postgres(conn)
    finally:
        conn.close()
    names = {i["relation"]["name"]: i for i in snapshot["items"]}
    assert {"customers", "subscriptions", "transactions", "dataset_metadata"} <= set(
        names
    )
    customers = names["customers"]
    assert customers["kind"] == "table"
    fields = {f["path"]: f for f in customers["fields"]}
    assert fields["id"]["primaryKey"] is True
    assert "email" in fields and fields["email"]["presence"] is None
    tx = names["transactions"]
    assert any(fk["target"]["name"] == "customers" for fk in tx["foreignKeys"])
    assert customers["estimatedRows"] is None or customers["estimatedRows"] >= 0
    # Metadata only: no value of any row appears in the snapshot.
    assert "@" not in str(snapshot)


def test_postgres_preview_is_bounded_and_masked(built_dataset: Targets) -> None:
    settings, password = pg_settings(built_dataset)
    conn = PinnedPostgres(settings, password, LOOPBACK).connect()
    try:
        data = preview_postgres(
            conn,
            "public",
            "customers",
            ["id", "name", "contact_name", "email", "segment"],
            50,
            5000,
        )
    finally:
        conn.close()
    assert len(data["rows"]) == 10
    assert set(data["masked"]) == {"contact_name", "email"}
    for row in data["rows"]:
        assert row["email"].count("***@") == 1
        assert row["contact_name"].endswith("***")


def test_postgres_preview_refuses_an_unknown_relation(built_dataset: Targets) -> None:
    settings, password = pg_settings(built_dataset)
    conn = PinnedPostgres(settings, password, LOOPBACK).connect()
    try:
        with pytest.raises(SourceError):
            preview_postgres(conn, "public", "no_such_table", ["id"], 5, 5000)
    finally:
        conn.close()


def test_mongo_discovery_and_preview(built_dataset: Targets) -> None:
    settings, password = mongo_settings(built_dataset)
    client, _ = mongo_client(settings, password, LOOPBACK)
    try:
        inspection = inspect_settings(settings, password, LOOPBACK)
        assert inspection["status"] == "ok", inspection
        snapshot = discover_mongo(client, settings.database, 5000)
        events = next(
            i for i in snapshot["items"] if i["relation"]["name"] == "activity_events"
        )
        paths = {f["path"]: f for f in events["fields"]}
        assert {"_id", "customer_id", "event_type", "timestamp"} <= set(paths)
        assert paths["_id"]["primaryKey"] is True
        assert 0 < paths["customer_id"]["presence"] <= 1
        assert any(ix["fields"][:1] == ["customer_id"] for ix in events["indexes"])
        data = preview_mongo(
            client, settings.database, "activity_events", list(paths), 99, 5000
        )
        assert 0 < len(data["rows"]) <= 10
    finally:
        client.close()


def test_mongo_writer_login_is_not_read_only(targets: Targets) -> None:
    settings, password = mongo_settings(targets, "mongo_loader")
    assert inspect_settings(settings, password, LOOPBACK)["status"] == "not_read_only"
