"""Structured settings for one external, read-only data source (Phase 6 library).

An administrator describes a source field by field. There is no URL or DSN
field anywhere: connection strings mix credentials into text that ends up in
logs, and they let a caller smuggle extra driver options. The password is never
part of a config; it is passed next to it as a ``pydantic.SecretStr`` and only
reaches the driver through :func:`postgres_connect_kwargs` or
:func:`mongo_client_kwargs`.

Host rules (checked on syntax only, no DNS lookup happens here):

* a host is a DNS name or an IP literal;
* ``0.0.0.0`` and ``::``, the link-local ranges ``169.254.0.0/16`` and
  ``fe80::/10`` and the cloud metadata addresses (``169.254.169.254``,
  ``fd00:ec2::254``) are refused, also when written as IPv4-mapped or NAT64
  IPv6 addresses;
* a name whose last label is numeric (``127.1``, ``0x7f000001``) is refused,
  because resolvers read it as an IPv4 address in shorthand;
* TLS may be off only when every host is a loopback host (``localhost``,
  ``127.0.0.0/8``, ``::1``).

A name written as DNS can still resolve to a refused address; whoever opens the
connection on the network side has to enforce egress rules as well.

Validation errors never repeat the offending value (``hide_input_in_errors``).
"""

from __future__ import annotations

import ipaddress
import math
import re
from typing import Annotated, Any, Literal

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    SecretStr,
    StrictBool,
    StrictInt,
    StrictStr,
    field_validator,
    model_validator,
)

APPLICATION_NAME = "datamind-mcp-source"
DEFAULT_POSTGRES_PORT = 5432
DEFAULT_MONGO_PORT = 27017
MAX_HOSTS = 5
MAX_PASSWORD_LENGTH = 1024

PostgresTlsMode = Literal["disable", "require", "verify-full"]
IPAddress = ipaddress.IPv4Address | ipaddress.IPv6Address

NAME_PATTERN = r"^[A-Za-z_][A-Za-z0-9_$-]{0,62}$"
REPLICA_SET_PATTERN = r"^[A-Za-z0-9_.-]{1,64}$"
_HOSTNAME = re.compile(
    r"^(?=.{1,253}$)[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?"
    r"(\.[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*$"
)
_NUMERIC_LABEL = re.compile(r"^(0x[0-9a-f]*|[0-9]+)$", re.IGNORECASE)
_METADATA_ADDRESSES = frozenset(
    {
        ipaddress.ip_address("169.254.169.254"),
        ipaddress.ip_address("fd00:ec2::254"),
    }
)
_NAT64 = ipaddress.IPv6Network("64:ff9b::/96")
_LOOPBACK_V4 = ipaddress.IPv4Network("127.0.0.0/8")
_LOOPBACK_V6 = ipaddress.IPv6Address("::1")

NameStr = Annotated[StrictStr, Field(pattern=NAME_PATTERN)]
ConnectTimeoutMs = Annotated[StrictInt, Field(ge=1000, le=60000)]
QueryTimeoutMs = Annotated[StrictInt, Field(ge=100, le=120000)]
PoolMaxSize = Annotated[StrictInt, Field(ge=1, le=5)]

_MODEL_CONFIG = ConfigDict(
    extra="forbid",
    frozen=True,
    hide_input_in_errors=True,
    str_strip_whitespace=False,
)


# --- host checks --------------------------------------------------------------


def _embedded_ipv4(address: IPAddress) -> ipaddress.IPv4Address | None:
    if isinstance(address, ipaddress.IPv4Address):
        return None
    if address.ipv4_mapped is not None:
        return address.ipv4_mapped
    if address in _NAT64:
        return ipaddress.IPv4Address(int(address) & 0xFFFFFFFF)
    return None


def _check_address(address: IPAddress) -> None:
    for candidate in (address, _embedded_ipv4(address)):
        if candidate is None:
            continue
        if candidate.is_unspecified:
            raise ValueError("must not be an unspecified address")
        if candidate in _METADATA_ADDRESSES:
            raise ValueError("must not be a cloud metadata address")
        if candidate.is_link_local:
            raise ValueError("must not be a link-local address")


def validate_host(host: str) -> str:
    """Return ``host`` if it is an allowed DNS name or IP literal (no brackets)."""
    if not isinstance(host, str) or not host or "%" in host:
        raise ValueError("must be a DNS name or an IP address")
    try:
        address = ipaddress.ip_address(host)
    except ValueError:
        address = None
    if address is not None:
        _check_address(address)
        return host
    if not _HOSTNAME.match(host):
        raise ValueError("must be a DNS name or an IP address")
    if _NUMERIC_LABEL.match(host.rsplit(".", 1)[-1]):
        raise ValueError("must be a DNS name or a complete IP address")
    return host


def is_loopback_host(host: str) -> bool:
    """``localhost``, ``127.0.0.0/8`` or ``::1`` (also IPv4-mapped)."""
    if host.lower() == "localhost":
        return True
    try:
        address = ipaddress.ip_address(host)
    except ValueError:
        return False
    if isinstance(address, ipaddress.IPv6Address):
        if address == _LOOPBACK_V6:
            return True
        mapped = address.ipv4_mapped
        return mapped is not None and mapped in _LOOPBACK_V4
    return address in _LOOPBACK_V4


def split_host_port(entry: str, default_port: int) -> tuple[str, int]:
    """Parse ``host``, ``host:port``, ``[v6]`` or ``[v6]:port``."""
    if not isinstance(entry, str) or not entry:
        raise ValueError("hosts must look like host or host:port")
    port_text: str | None = None
    if entry.startswith("["):
        end = entry.find("]")
        if end == -1:
            raise ValueError("hosts must look like host or host:port")
        host, rest = entry[1:end], entry[end + 1 :]
        if rest:
            if not rest.startswith(":"):
                raise ValueError("hosts must look like host or host:port")
            port_text = rest[1:]
        try:
            ipaddress.IPv6Address(host)
        except ValueError:
            raise ValueError("bracketed hosts must be IPv6 addresses") from None
    elif entry.count(":") > 1:
        raise ValueError("IPv6 hosts must be written in brackets")
    elif ":" in entry:
        host, _, port_text = entry.partition(":")
    else:
        host = entry
    port = default_port
    if port_text is not None:
        if not port_text.isascii() or not port_text.isdigit() or len(port_text) > 5:
            raise ValueError("hosts have an invalid port")
        port = int(port_text)
        if not 1 <= port <= 65535:
            raise ValueError("hosts have an invalid port")
    validate_host(host)
    return host, port


def _join_host_port(host: str, port: int) -> str:
    return f"[{host}]:{port}" if ":" in host else f"{host}:{port}"


# --- models -------------------------------------------------------------------


class PostgresSourceConfig(BaseModel):
    """One read-only PostgreSQL source. The password is kept elsewhere."""

    model_config = _MODEL_CONFIG

    host: StrictStr
    port: Annotated[StrictInt, Field(ge=1, le=65535)] = DEFAULT_POSTGRES_PORT
    database: NameStr
    username: NameStr
    tls_mode: PostgresTlsMode = "verify-full"
    connect_timeout_ms: ConnectTimeoutMs = 5000
    query_timeout_ms: QueryTimeoutMs = 5000
    pool_max_size: PoolMaxSize = 2

    @field_validator("host")
    @classmethod
    def _check_host(cls, value: str) -> str:
        return validate_host(value)

    @model_validator(mode="after")
    def _check_tls(self) -> PostgresSourceConfig:
        if self.tls_mode == "disable" and not is_loopback_host(self.host):
            raise ValueError("TLS may be disabled only for a loopback host")
        return self

    def describe(self) -> dict[str, Any]:
        """Safe summary for logs and admin screens: no password, no URL."""
        return {
            "engine": "postgresql",
            "host": self.host,
            "port": self.port,
            "database": self.database,
            "username": self.username,
            "tls": self.tls_mode,
        }


class MongoSourceConfig(BaseModel):
    """One read-only MongoDB source. The password is kept elsewhere.

    ``hosts`` is normalised to ``host:port`` (``[v6]:port`` for IPv6).
    ``auth_source`` defaults to ``database``.
    """

    model_config = _MODEL_CONFIG

    hosts: Annotated[tuple[StrictStr, ...], Field(min_length=1, max_length=MAX_HOSTS)]
    database: NameStr
    username: NameStr
    auth_source: NameStr | None = None
    tls: StrictBool = True
    replica_set: Annotated[StrictStr, Field(pattern=REPLICA_SET_PATTERN)] | None = None
    connect_timeout_ms: ConnectTimeoutMs = 5000
    query_timeout_ms: QueryTimeoutMs = 5000
    pool_max_size: PoolMaxSize = 2

    @model_validator(mode="before")
    @classmethod
    def _default_auth_source(cls, data: Any) -> Any:
        if isinstance(data, dict) and data.get("auth_source") is None:
            return {**data, "auth_source": data.get("database")}
        return data

    @field_validator("hosts")
    @classmethod
    def _check_hosts(cls, value: tuple[str, ...]) -> tuple[str, ...]:
        normal = tuple(
            _join_host_port(*split_host_port(entry, DEFAULT_MONGO_PORT))
            for entry in value
        )
        if len(set(normal)) != len(normal):
            raise ValueError("hosts must not repeat")
        return normal

    @model_validator(mode="after")
    def _check_tls(self) -> MongoSourceConfig:
        if not self.tls and not all(
            is_loopback_host(split_host_port(entry, DEFAULT_MONGO_PORT)[0])
            for entry in self.hosts
        ):
            raise ValueError("TLS may be disabled only when every host is loopback")
        return self

    def describe(self) -> dict[str, Any]:
        """Safe summary for logs and admin screens: no password, no URL."""
        return {
            "engine": "mongodb",
            "hosts": list(self.hosts),
            "database": self.database,
            "username": self.username,
            "tls": self.tls,
        }


SourceConfig = PostgresSourceConfig | MongoSourceConfig


def describe(config: SourceConfig) -> dict[str, Any]:
    return config.describe()


# --- driver arguments ---------------------------------------------------------


def _password_text(password: SecretStr) -> str:
    if not isinstance(password, SecretStr):
        raise TypeError("password must be a pydantic.SecretStr")
    text = password.get_secret_value()
    if not text or len(text) > MAX_PASSWORD_LENGTH or "\x00" in text:
        raise ValueError("password must be 1-1024 characters without NUL")
    return text


def postgres_connect_kwargs(
    config: PostgresSourceConfig, password: SecretStr
) -> dict[str, Any]:
    """libpq keyword arguments; never a connection string.

    The result holds the password in plain text: pass it straight to the driver
    and never log it. ``default_transaction_read_only`` backs up the read-only
    role, and ``statement_timeout`` bounds every query.
    """
    return {
        "host": config.host,
        "port": config.port,
        "dbname": config.database,
        "user": config.username,
        "password": _password_text(password),
        "sslmode": config.tls_mode,
        "connect_timeout": max(2, math.ceil(config.connect_timeout_ms / 1000)),
        "application_name": APPLICATION_NAME,
        "options": (
            f"-c statement_timeout={config.query_timeout_ms} "
            "-c default_transaction_read_only=on"
        ),
    }


def mongo_client_kwargs(
    config: MongoSourceConfig, password: SecretStr
) -> dict[str, Any]:
    """``MongoClient`` keyword arguments; never a ``mongodb://`` URL.

    The result holds the password in plain text: pass it straight to the driver
    and never log it. ``connect=False`` means no network I/O until first use.
    """
    kwargs: dict[str, Any] = {
        "host": list(config.hosts),
        "username": config.username,
        "password": _password_text(password),
        "authSource": config.auth_source or config.database,
        "tls": config.tls,
        "connectTimeoutMS": config.connect_timeout_ms,
        "serverSelectionTimeoutMS": config.connect_timeout_ms,
        "socketTimeoutMS": config.query_timeout_ms,
        "maxPoolSize": config.pool_max_size,
        "minPoolSize": 0,
        "connect": False,
        "appname": APPLICATION_NAME,
    }
    if config.replica_set is not None:
        kwargs["replicaSet"] = config.replica_set
    return kwargs
