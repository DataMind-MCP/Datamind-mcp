"""Connection settings and pinned, policy-checked connections (EDS-9).

The wire models mirror REST 1.2.0 ``ConnectionSettings`` (camelCase, strict, no
URL field). Every connection is opened here and nowhere else:

PostgreSQL and Supabase
    The host is resolved once and every address validated
    (:func:`app.datasources.egress.resolve_checked`). libpq gets ``hostaddr``
    = the first validated address and ``host`` = the name, so TLS
    (``sslmode=verify-full``) and SNI still check the name and a later DNS
    change cannot redirect the connection. After connecting, the connected peer
    (``conn.info.hostaddr``) must equal the pinned address and pass the policy
    again, or the connection is closed (fail closed).

MongoDB
    PyMongo resolves names itself and exposes no peer address, so validation
    cannot be guaranteed for names. Without the operator attestation
    ``DATA_SOURCE_MONGODB_EGRESS_ENFORCED`` only one IP-literal host is accepted,
    opened with ``directConnection=true``. With it, names and replica sets are
    allowed; every seed and every member the server reports is still resolved
    and validated, and a topology listener marks the client unusable when a
    discovered member falls outside the policy. ``mongodb+srv`` is never built.

TLS may be off only for loopback hosts under the test-only loopback flag.
"""

from __future__ import annotations

import ipaddress
import logging
import math
import re
import threading
import time
from collections.abc import Callable, Sequence
from datetime import datetime, timezone
from pathlib import Path
from typing import Annotated, Any, Final, Literal

import psycopg
from pydantic import BaseModel, ConfigDict, Field, SecretStr, field_validator
from pydantic import model_validator
from pymongo import MongoClient, monitoring

from app.datasources.config import (
    APPLICATION_NAME,
    is_loopback_host,
    split_host_port,
    validate_host,
)
from app.datasources.egress import EgressPolicy, Resolver, resolve_checked
from app.datasources.egress import literal_address, system_resolver
from app.datasources.errors import SourceError, classify_mongo, classify_postgres

logger = logging.getLogger(__name__)

STRICT: Final = ConfigDict(extra="forbid", frozen=True, strict=True)
_NAME63: Final = r"^[A-Za-z_][A-Za-z0-9_$-]{0,62}$"
_HOST: Final = r"^[A-Za-z0-9][A-Za-z0-9.:-]*$"
_CA_ID: Final = re.compile(r"^[a-z0-9-]{1,40}$")
# No look-ahead in pydantic-core regexes: "+srv" cannot match this pattern at
# all ('+' is not an allowed character), which is what the contract requires.
_MONGO_HOST: Final = r"^([A-Za-z0-9][A-Za-z0-9.-]*|\[[0-9A-Fa-f:.]+\])(:[0-9]{1,5})?$"
MAX_PASSWORD: Final = 1024

Timeout = Annotated[int, Field(ge=1000, le=60000)]
QueryTimeout = Annotated[int, Field(ge=100, le=120000)]
PoolSize = Annotated[int, Field(ge=1, le=5)]
Name63 = Annotated[str, Field(pattern=_NAME63)]


class PostgresSettings(BaseModel):
    model_config = STRICT

    engine: Literal["postgresql"]
    host: Annotated[str, Field(min_length=1, max_length=253, pattern=_HOST)]
    port: Annotated[int, Field(ge=1, le=65535)]
    database: Name63
    username: Name63
    tlsMode: Literal["verify-full", "disable"]
    caBundleId: Annotated[str, Field(pattern=r"^[a-z0-9-]{1,40}$")] | None
    connectTimeoutMs: Timeout
    queryTimeoutMs: QueryTimeout
    poolMaxSize: PoolSize

    @field_validator("host")
    @classmethod
    def _host(cls, value: str) -> str:
        return validate_host(value)

    @model_validator(mode="after")
    def _tls(self) -> PostgresSettings:
        if self.tlsMode == "disable" and not is_loopback_host(self.host):
            raise ValueError("TLS may be disabled only for a loopback host")
        return self


# Supabase connection presets (P9-20), from the Supabase "Connect to your
# database" guide: direct and dedicated-pooler connections use
# db.<ref>.supabase.co and the plain role name; the shared pooler (Supavisor)
# uses aws-<index>-<region>.pooler.supabase.com and "<role>.<ref>". The login
# must be a dedicated read-only role, never one of Supabase's built-in roles.
SUPABASE_POOLER_HOST: Final = re.compile(
    r"^aws-[0-9]{1,2}-[a-z0-9-]{3,30}\.pooler\.supabase\.com$"
)
SUPABASE_RESERVED_ROLES: Final = frozenset(
    {
        "postgres",
        "service_role",
        "authenticated",
        "anon",
        "supabase_admin",
        "supabase_auth_admin",
        "supabase_storage_admin",
        "authenticator",
        "dashboard_user",
        "pgbouncer",
    }
)


def supabase_profile_problem(
    mode: str, host: str, username: str, project_ref: str
) -> str | None:
    """Why host, username and mode do not fit one Supabase preset (None: they do)."""
    direct_host = f"db.{project_ref}.supabase.co"
    shared = SUPABASE_POOLER_HOST.fullmatch(host.lower()) is not None
    suffix = f".{project_ref}"
    if mode == "direct" or (mode == "transaction_pooler" and not shared):
        # Direct connection (5432) or the dedicated pooler (6543): plain role name.
        if host.lower() != direct_host:
            return f"use the host {direct_host} for this connection mode"
        role = username
        if username.endswith(suffix):
            return "direct and dedicated-pooler connections use the plain role name"
    else:
        if not shared:
            return "use the shared pooler host aws-<index>-<region>.pooler.supabase.com"
        if not username.endswith(suffix) or len(username) == len(suffix):
            return f"shared pooler connections use the username <role>{suffix}"
        role = username[: -len(suffix)]
    if role.lower() in SUPABASE_RESERVED_ROLES:
        return "use a dedicated read-only role, not a built-in Supabase role"
    return None


class SupabaseSettings(BaseModel):
    model_config = STRICT

    engine: Literal["supabase"]
    host: Annotated[str, Field(min_length=1, max_length=253, pattern=_HOST)]
    port: Literal[5432, 6543]
    database: Name63
    username: Annotated[str, Field(pattern=r"^[A-Za-z_][A-Za-z0-9_$.-]{0,90}$")]
    tlsMode: Literal["verify-full"]
    caBundleId: Annotated[str, Field(pattern=r"^[a-z0-9-]{1,40}$")] | None
    connectionMode: Literal["direct", "session_pooler", "transaction_pooler"]
    projectRef: Annotated[str, Field(pattern=r"^[a-z0-9]{20}$")]
    connectTimeoutMs: Timeout
    queryTimeoutMs: QueryTimeout
    poolMaxSize: PoolSize

    @field_validator("host")
    @classmethod
    def _host(cls, value: str) -> str:
        return validate_host(value)

    @model_validator(mode="after")
    def _mode(self) -> SupabaseSettings:
        if self.connectionMode == "transaction_pooler" and self.port != 6543:
            raise ValueError("the transaction pooler uses port 6543")
        if self.connectionMode != "transaction_pooler" and self.port != 5432:
            raise ValueError("direct and session pooler connections use port 5432")
        problem = supabase_profile_problem(
            self.connectionMode, self.host, self.username, self.projectRef
        )
        if problem:
            raise ValueError(problem)
        return self


class MongoSettings(BaseModel):
    model_config = STRICT

    engine: Literal["mongodb"]
    hosts: Annotated[
        tuple[Annotated[str, Field(max_length=260, pattern=_MONGO_HOST)], ...],
        Field(min_length=1, max_length=5),
    ]
    database: Name63
    username: Name63
    authSource: Name63
    tls: bool
    replicaSet: Annotated[str, Field(pattern=r"^[A-Za-z0-9_.-]{1,64}$")] | None
    connectTimeoutMs: Timeout
    queryTimeoutMs: QueryTimeout
    poolMaxSize: PoolSize

    @field_validator("hosts", mode="before")
    @classmethod
    def _as_tuple(cls, value: Any) -> Any:
        return tuple(value) if isinstance(value, list) else value

    @model_validator(mode="after")
    def _check(self) -> MongoSettings:
        parsed = [split_host_port(h, 27017) for h in self.hosts]
        if len({f"{h}:{p}" for h, p in parsed}) != len(parsed):
            raise ValueError("hosts must not repeat")
        if not self.tls and not all(is_loopback_host(h) for h, _ in parsed):
            raise ValueError("TLS may be disabled only when every host is loopback")
        return self

    def parsed_hosts(self) -> list[tuple[str, int]]:
        return [split_host_port(h, 27017) for h in self.hosts]


ConnectionSettings = PostgresSettings | SupabaseSettings | MongoSettings
PgSettings = PostgresSettings | SupabaseSettings


def parse_settings(data: Any) -> ConnectionSettings:
    """Strict parse of a ``ConnectionSettings`` object (raises ``ValueError``)."""
    if not isinstance(data, dict):
        raise ValueError("settings must be an object")
    engine = data.get("engine")
    model: type[BaseModel]
    if engine == "postgresql":
        model = PostgresSettings
    elif engine == "supabase":
        model = SupabaseSettings
    elif engine == "mongodb":
        model = MongoSettings
    else:
        raise ValueError("unknown engine")
    parsed = model.model_validate(data, strict=False)
    assert isinstance(parsed, (PostgresSettings, SupabaseSettings, MongoSettings))
    return parsed


def to_wire(settings: ConnectionSettings) -> dict[str, Any]:
    data = settings.model_dump(mode="json")
    if isinstance(settings, MongoSettings):
        data["hosts"] = list(settings.hosts)
    return data


def _password(password: SecretStr) -> str:
    text = password.get_secret_value()
    if not text or len(text) > MAX_PASSWORD or "\x00" in text:
        raise SourceError("auth_failed")
    return text


def _root_cert(settings: PgSettings, ca_dir: Path | None) -> str:
    if settings.caBundleId is None:
        return "system"
    if ca_dir is None or not _CA_ID.match(settings.caBundleId):
        raise SourceError("tls_failed")
    path = (ca_dir / f"{settings.caBundleId}.pem").resolve()
    if path.parent != ca_dir.resolve() or not path.is_file():
        raise SourceError("tls_failed")
    return str(path)


def uses_transaction_pooler(settings: ConnectionSettings) -> bool:
    return (
        isinstance(settings, SupabaseSettings)
        and settings.connectionMode == "transaction_pooler"
    )


class PinnedPostgres:
    """libpq arguments pinned to one validated address of ``settings.host``."""

    def __init__(
        self,
        settings: PgSettings,
        password: SecretStr,
        policy: EgressPolicy,
        *,
        ca_dir: Path | None = None,
        resolver: Resolver = system_resolver,
    ) -> None:
        self.settings = settings
        self.policy = policy
        addresses = resolve_checked(
            policy, settings.host, settings.port, resolver=resolver
        )
        self.address = str(addresses[0])
        kwargs: dict[str, Any] = {
            "host": settings.host,
            "hostaddr": self.address,
            "port": settings.port,
            "dbname": settings.database,
            "user": settings.username,
            "password": _password(password),
            "connect_timeout": max(2, math.ceil(settings.connectTimeoutMs / 1000)),
            "application_name": APPLICATION_NAME,
        }
        if settings.tlsMode == "disable":
            if not policy.loopback_for_tests or not all(
                policy.is_loopback(a) for a in addresses
            ):
                raise SourceError("tls_required")
            kwargs["sslmode"] = "disable"
        else:
            kwargs["sslmode"] = "verify-full"
            kwargs["sslrootcert"] = _root_cert(settings, ca_dir)
        if not uses_transaction_pooler(settings):
            # Session settings back up the read-only role. The transaction
            # pooler does not keep session state, so every query there sets
            # them per transaction instead (SET LOCAL, see app.semantic.pg).
            kwargs["options"] = (
                f"-c statement_timeout={settings.queryTimeoutMs} "
                "-c default_transaction_read_only=on"
            )
        self._kwargs = kwargs

    @property
    def prepare_threshold(self) -> int | None:
        # No server-side prepared statements through the transaction pooler.
        return None if uses_transaction_pooler(self.settings) else 5

    def kwargs(self) -> dict[str, Any]:
        """Driver keyword arguments. Holds the password: never log the result."""
        return dict(self._kwargs)

    def check_peer(self, conn: psycopg.Connection[Any]) -> None:
        """Fail closed unless the connected peer is the pinned, allowed address."""
        try:
            peer = conn.info.hostaddr
        except Exception:
            peer = ""
        try:
            address = ipaddress.ip_address(peer) if peer else None
        except ValueError:
            address = None
        if address is None or str(address) != self.address:
            raise SourceError("egress_refused")
        self.policy.check_address(address)

    def connect(
        self,
        *,
        autocommit: bool = True,
        connect: Callable[..., psycopg.Connection[Any]] = psycopg.connect,
    ) -> psycopg.Connection[Any]:
        try:
            conn = connect(
                **self.kwargs(),
                autocommit=autocommit,
                prepare_threshold=self.prepare_threshold,
            )
        except SourceError:
            raise
        except Exception as exc:
            raise SourceError(classify_postgres(exc)) from None
        try:
            self.check_peer(conn)
        except SourceError:
            conn.close()
            raise
        return conn


class MemberGuard(monitoring.TopologyListener):
    """Marks a client unusable when the server reports a member outside policy."""

    def __init__(self, policy: EgressPolicy, resolver: Resolver) -> None:
        self.policy = policy
        self.resolver = resolver
        self.violated = False
        self._lock = threading.Lock()

    def check_member(self, host: str, port: int) -> None:
        literal = literal_address(host)
        if literal is None and not self.policy.mongodb_hostnames:
            raise SourceError("egress_refused")
        resolve_checked(self.policy, host, port, resolver=self.resolver)

    def opened(self, event: monitoring.TopologyOpenedEvent) -> None:
        return None

    def closed(self, event: monitoring.TopologyClosedEvent) -> None:
        return None

    def description_changed(
        self, event: monitoring.TopologyDescriptionChangedEvent
    ) -> None:
        for address in event.new_description.server_descriptions():
            try:
                self.check_member(str(address[0]), int(address[1] or 27017))
            except SourceError:
                with self._lock:
                    self.violated = True


def mongo_client(
    settings: MongoSettings,
    password: SecretStr,
    policy: EgressPolicy,
    *,
    resolver: Resolver = system_resolver,
    factory: Callable[..., MongoClient[dict[str, Any]]] = MongoClient,
    max_pool: int | None = None,
) -> tuple[MongoClient[dict[str, Any]], MemberGuard]:
    """A policy-checked client; ``connect=False`` (no I/O until first use)."""
    hosts = settings.parsed_hosts()
    literal_only = not policy.mongodb_hostnames
    if literal_only:
        if len(hosts) != 1 or literal_address(hosts[0][0]) is None:
            raise SourceError("egress_refused")
        if settings.replicaSet is not None:
            raise SourceError("egress_refused")
    loopback = True
    for host, port in hosts:
        addresses = resolve_checked(policy, host, port, resolver=resolver)
        loopback = loopback and all(policy.is_loopback(a) for a in addresses)
    if not settings.tls and not (loopback and policy.loopback_for_tests):
        raise SourceError("tls_required")
    guard = MemberGuard(policy, resolver)
    kwargs: dict[str, Any] = {
        "host": [f"[{h}]:{p}" if ":" in h else f"{h}:{p}" for h, p in hosts],
        "username": settings.username,
        "password": _password(password),
        "authSource": settings.authSource,
        "tls": settings.tls,
        "connectTimeoutMS": settings.connectTimeoutMs,
        "serverSelectionTimeoutMS": settings.connectTimeoutMs,
        "socketTimeoutMS": settings.queryTimeoutMs,
        "maxPoolSize": max_pool or settings.poolMaxSize,
        "minPoolSize": 0,
        "connect": False,
        "appname": APPLICATION_NAME,
        "event_listeners": [guard],
        "readPreference": "primaryPreferred",
    }
    if literal_only:
        kwargs["directConnection"] = True
    elif settings.replicaSet is not None:
        kwargs["replicaSet"] = settings.replicaSet
    try:
        client = factory(**kwargs)
    except SourceError:
        raise
    except Exception as exc:
        raise SourceError(classify_mongo(exc)) from None
    return client, guard


def check_mongo_members(
    client: MongoClient[dict[str, Any]], guard: MemberGuard, database: str
) -> None:
    """Validate every member the server reports (``hello``), fail closed."""
    reply = client[database].command("hello")
    for key in ("hosts", "passives", "arbiters"):
        for entry in reply.get(key) or ():
            host, port = split_host_port(str(entry), 27017)
            guard.check_member(host, port)
    if guard.violated:
        raise SourceError("egress_refused")


# --- inspection (REST 1.2.0 ``Inspection``) ---------------------------------

CHECK_STATUSES: Final = frozenset(
    {
        "ok",
        "unreachable",
        "timeout",
        "auth_failed",
        "tls_required",
        "tls_failed",
        "permission_denied",
        "not_read_only",
        "egress_refused",
        "capacity",
    }
)


def check_status(code: str) -> str:
    return code if code in CHECK_STATUSES else "error"


def _now() -> str:
    now = datetime.now(timezone.utc)
    return (
        now.replace(microsecond=now.microsecond // 1000 * 1000)
        .isoformat(timespec="milliseconds")
        .replace("+00:00", "Z")
    )


def tls_label(settings: ConnectionSettings) -> str:
    if isinstance(settings, MongoSettings):
        return "tls" if settings.tls else "disable"
    return settings.tlsMode


def failed_inspection(settings: ConnectionSettings, code: str) -> dict[str, Any]:
    return {
        "status": check_status(code),
        "reachable": False,
        "readOnly": None,
        "violations": [],
        "tls": tls_label(settings),
        "latencyMs": None,
        "checkedAt": _now(),
    }


def inspect_settings(
    settings: ConnectionSettings,
    password: SecretStr,
    policy: EgressPolicy,
    *,
    ca_dir: Path | None = None,
    resolver: Resolver = system_resolver,
) -> dict[str, Any]:
    """Egress, TLS and read-only inspection; never raises for a source problem."""
    from app.datasources.inspect import (  # local: inspect imports config only
        _inspect_postgres_session,
        mongo_privilege_violations,
    )

    started = time.perf_counter()
    try:
        if isinstance(settings, MongoSettings):
            client, guard = mongo_client(settings, password, policy, resolver=resolver)
            try:
                db = client[settings.database]
                db.command("ping")
                latency = round((time.perf_counter() - started) * 1000)
                check_mongo_members(client, guard, settings.database)
                status = db.command("connectionStatus", showPrivileges=True)
                violations = list(mongo_privilege_violations(status))
            except SourceError:
                raise
            except Exception as exc:
                raise SourceError(classify_mongo(exc)) from None
            finally:
                client.close()
        else:
            pinned = PinnedPostgres(
                settings, password, policy, ca_dir=ca_dir, resolver=resolver
            )
            conn = pinned.connect(autocommit=True)
            try:
                conn.execute("SELECT 1")
                latency = round((time.perf_counter() - started) * 1000)
                result = _inspect_postgres_session(conn, latency)
                violations = list(result.violations)
            except SourceError:
                raise
            except Exception as exc:
                raise SourceError(classify_postgres(exc)) from None
            finally:
                conn.close()
    except SourceError as exc:
        logger.info("Source inspection failed: %s", exc.code)
        return failed_inspection(settings, exc.code)
    read_only = not violations
    return {
        "status": "ok" if read_only else "not_read_only",
        "reachable": True,
        "readOnly": read_only,
        "violations": violations[:50],
        "tls": tls_label(settings),
        "latencyMs": latency,
        "checkedAt": _now(),
    }


def pg_hosts(settings: Sequence[ConnectionSettings]) -> list[str]:  # pragma: no cover
    return [s.host for s in settings if not isinstance(s, MongoSettings)]
