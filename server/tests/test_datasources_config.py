"""Structured source configs and driver arguments (app.datasources.config)."""

from __future__ import annotations

from typing import Any

import pytest
from pydantic import SecretStr, ValidationError

from app.datasources.config import (
    APPLICATION_NAME,
    MongoSourceConfig,
    PostgresSourceConfig,
    describe,
    is_loopback_host,
    mongo_client_kwargs,
    postgres_connect_kwargs,
)

PASSWORD = SecretStr("s3cr3t-Pa55word!")
SECRET = PASSWORD.get_secret_value()


def pg(**overrides: Any) -> PostgresSourceConfig:
    values: dict[str, Any] = {
        "host": "db.example.com",
        "database": "analytics",
        "username": "reader",
    }
    values.update(overrides)
    return PostgresSourceConfig.model_validate(values)


def mongo(**overrides: Any) -> MongoSourceConfig:
    values: dict[str, Any] = {
        "hosts": ["mongo.example.com"],
        "database": "activity",
        "username": "reader",
    }
    values.update(overrides)
    return MongoSourceConfig.model_validate(values)


# --- defaults and shape ---------------------------------------------------------


def test_postgres_defaults() -> None:
    config = pg()
    assert config.port == 5432
    assert config.tls_mode == "verify-full"
    assert config.pool_max_size == 2


def test_mongo_defaults_and_normalised_hosts() -> None:
    config = mongo(hosts=["a.example.com", "b.example.com:27018", "[2001:db8::1]"])
    assert config.hosts == (
        "a.example.com:27017",
        "b.example.com:27018",
        "[2001:db8::1]:27017",
    )
    assert config.auth_source == "activity"
    assert config.tls is True
    assert mongo(auth_source="admin").auth_source == "admin"


def test_models_are_frozen() -> None:
    config = pg()
    with pytest.raises(ValidationError):
        config.host = "other.example.com"


@pytest.mark.parametrize("model", [PostgresSourceConfig, MongoSourceConfig])
def test_no_url_or_password_fields(model: type[Any]) -> None:
    names = set(model.model_fields)
    forbidden = {"url", "uri", "dsn", "conninfo", "password", "connection_string"}
    assert not names & forbidden


@pytest.mark.parametrize(
    "extra",
    [{"url": "postgresql://x"}, {"password": "x"}, {"dsn": "host=x"}, {"sslmode": "x"}],
)
def test_extra_keys_refused(extra: dict[str, str]) -> None:
    with pytest.raises(ValidationError):
        pg(**extra)
    with pytest.raises(ValidationError):
        mongo(**extra)


def test_strict_types() -> None:
    with pytest.raises(ValidationError):
        pg(port="5432")
    with pytest.raises(ValidationError):
        mongo(tls="true")


@pytest.mark.parametrize(
    "field,value",
    [
        ("port", 0),
        ("port", 65536),
        ("pool_max_size", 0),
        ("pool_max_size", 6),
        ("connect_timeout_ms", 10),
        ("query_timeout_ms", 10**7),
        ("tls_mode", "prefer"),
    ],
)
def test_postgres_bounds(field: str, value: Any) -> None:
    with pytest.raises(ValidationError):
        pg(**{field: value})


def test_mongo_host_count() -> None:
    with pytest.raises(ValidationError):
        mongo(hosts=[])
    with pytest.raises(ValidationError):
        mongo(hosts=[f"h{i}.example.com" for i in range(6)])
    with pytest.raises(ValidationError):
        mongo(hosts=["a.example.com", "a.example.com:27017"])


# --- names --------------------------------------------------------------------


@pytest.mark.parametrize(
    "name",
    ["", "1abc", "a b", "a;drop", "a/b", "a.b", "x" * 64, "a\nb", "ä", "a'b"],
)
def test_bad_database_and_user_names(name: str) -> None:
    with pytest.raises(ValidationError):
        pg(database=name)
    with pytest.raises(ValidationError):
        pg(username=name)
    with pytest.raises(ValidationError):
        mongo(database=name)
    with pytest.raises(ValidationError):
        mongo(auth_source=name or "1")


@pytest.mark.parametrize(
    "name", ["a", "_x", "datamind_business_test", "a$b-c", "x" * 63]
)
def test_good_names(name: str) -> None:
    assert pg(database=name, username=name).database == name


# --- hosts ----------------------------------------------------------------------


@pytest.mark.parametrize(
    "host",
    [
        "",
        "0.0.0.0",
        "::",
        "169.254.169.254",
        "169.254.10.1",
        "fe80::1",
        "fe80::1%eth0",
        "fd00:ec2::254",
        "::ffff:169.254.169.254",
        "::ffff:0.0.0.0",
        "64:ff9b::a9fe:a9fe",
        "127.1",
        "0x7f000001",
        "10.0.0.256",
        "host name",
        "-bad.example.com",
        "bad-.example.com",
        "a..b",
        "db.example.com.",
        "[::1]",
        "db.example.com:5432",
        "postgresql://db.example.com",
        "db.example.com/x",
        "a" * 254,
    ],
)
def test_refused_postgres_hosts(host: str) -> None:
    with pytest.raises(ValidationError):
        pg(host=host)


@pytest.mark.parametrize(
    "entry",
    [
        "0.0.0.0",
        "[::]:27017",
        "169.254.169.254:80",
        "[fd00:ec2::254]",
        "[fe80::1]:27017",
        "::1",
        "host:0",
        "host:65536",
        "host:x",
        "host:",
        "[::1",
        "[db.example.com]",
        "mongodb://h",
        "h/db",
        "h?x=1",
    ],
)
def test_refused_mongo_hosts(entry: str) -> None:
    with pytest.raises(ValidationError):
        mongo(hosts=[entry])


@pytest.mark.parametrize(
    "host", ["db.example.com", "localhost", "10.0.0.5", "2001:db8::5", "db-1"]
)
def test_allowed_postgres_hosts(host: str) -> None:
    assert pg(host=host).host == host


def test_validation_error_does_not_echo_input() -> None:
    with pytest.raises(ValidationError) as caught:
        pg(host="169.254.169.254", database="secret_db_name!")
    text = str(caught.value)
    assert "169.254.169.254" not in text
    assert "secret_db_name!" not in text


# --- TLS rule -------------------------------------------------------------------


@pytest.mark.parametrize("host", ["localhost", "127.0.0.1", "127.8.9.10", "::1"])
def test_postgres_tls_may_be_off_for_loopback(host: str) -> None:
    assert pg(host=host, tls_mode="disable").tls_mode == "disable"


@pytest.mark.parametrize("host", ["db.example.com", "10.0.0.5", "128.0.0.1"])
def test_postgres_tls_required_elsewhere(host: str) -> None:
    with pytest.raises(ValidationError):
        pg(host=host, tls_mode="disable")
    assert pg(host=host, tls_mode="require").tls_mode == "require"


def test_mongo_tls_rule() -> None:
    assert mongo(hosts=["localhost", "127.0.0.1:27018", "[::1]"], tls=False)
    with pytest.raises(ValidationError):
        mongo(hosts=["localhost", "db.example.com"], tls=False)
    with pytest.raises(ValidationError):
        mongo(hosts=["10.1.1.1"], tls=False)


def test_loopback_detection() -> None:
    assert is_loopback_host("LOCALHOST")
    assert is_loopback_host("::ffff:127.0.0.1")
    assert not is_loopback_host("localhost.example.com")
    assert not is_loopback_host("::2")


# --- driver arguments and describe ------------------------------------------------


def _no_url(values: Any) -> None:
    text = repr(values)
    assert "://" not in text
    for key in values:
        assert key.lower() not in {"url", "uri", "dsn", "conninfo"}


def test_postgres_connect_kwargs() -> None:
    config = pg(connect_timeout_ms=1500, query_timeout_ms=7000, tls_mode="require")
    kwargs = postgres_connect_kwargs(config, PASSWORD)
    _no_url(kwargs)
    assert kwargs == {
        "host": "db.example.com",
        "port": 5432,
        "dbname": "analytics",
        "user": "reader",
        "password": SECRET,
        "sslmode": "require",
        "connect_timeout": 2,
        "application_name": APPLICATION_NAME,
        "options": "-c statement_timeout=7000 -c default_transaction_read_only=on",
    }
    assert (
        postgres_connect_kwargs(pg(connect_timeout_ms=4001), PASSWORD)[
            "connect_timeout"
        ]
        == 5
    )


def test_mongo_client_kwargs() -> None:
    config = mongo(hosts=["a.example.com", "b.example.com:27018"], replica_set="rs0")
    kwargs = mongo_client_kwargs(config, PASSWORD)
    _no_url(kwargs)
    assert kwargs["host"] == ["a.example.com:27017", "b.example.com:27018"]
    assert kwargs["username"] == "reader"
    assert kwargs["password"] == SECRET
    assert kwargs["authSource"] == "activity"
    assert kwargs["tls"] is True
    assert kwargs["connect"] is False
    assert kwargs["minPoolSize"] == 0
    assert kwargs["maxPoolSize"] == 2
    assert kwargs["replicaSet"] == "rs0"
    assert kwargs["appname"] == APPLICATION_NAME
    assert {"connectTimeoutMS", "serverSelectionTimeoutMS", "socketTimeoutMS"} <= set(
        kwargs
    )
    assert "replicaSet" not in mongo_client_kwargs(mongo(), PASSWORD)


@pytest.mark.parametrize("bad", [SecretStr(""), SecretStr("a\x00b"), "plain"])
def test_password_must_be_non_empty_secret(bad: Any) -> None:
    with pytest.raises((ValueError, TypeError)):
        postgres_connect_kwargs(pg(), bad)
    with pytest.raises((ValueError, TypeError)):
        mongo_client_kwargs(mongo(), bad)


def test_describe_is_redacted() -> None:
    for config in (pg(), mongo()):
        summary = describe(config)
        assert SECRET not in repr(summary)
        assert "password" not in summary
        assert {"database", "username", "tls"} <= set(summary)
        assert "://" not in repr(summary)
    assert set(pg().describe()) == {
        "engine",
        "host",
        "port",
        "database",
        "username",
        "tls",
    }


def test_config_repr_has_no_secret() -> None:
    kwargs = postgres_connect_kwargs(pg(), PASSWORD)
    assert kwargs["password"] == SECRET
    assert SECRET not in repr(pg()) and SECRET not in repr(PASSWORD)
