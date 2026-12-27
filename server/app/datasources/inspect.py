"""One-shot inspection of an external source before an administrator enables it.

:func:`inspect_postgres` opens one short-lived connection (no pool) and
:func:`inspect_mongo` one short-lived client; both are closed in ``finally``.
Every statement is a catalog read in a read-only session. Results hold fixed
violation strings and names read from the catalog, never a password, a URL or a
driver message. Failures raise :class:`SourceError` with a fixed code.

Read-only rules for PostgreSQL. The login and every role it is a member of
(``pg_has_role(..., 'MEMBER')``, so roles it can ``SET ROLE`` to count as well)
must have none of ``rolsuper``, ``rolcreaterole``, ``rolcreatedb``,
``rolreplication``, ``rolbypassrls``; and none of these roles may hold
INSERT/UPDATE/DELETE/TRUNCATE/REFERENCES/TRIGGER on a relation (table- or
column-level), USAGE/UPDATE on a sequence, CREATE on a non-system schema or
CREATE on the database. Grants to ``PUBLIC`` and predefined roles such as
``pg_write_all_data`` show up through the ``has_*_privilege`` functions.

Conformance with the DataMind schema compares schema ``public`` with
:data:`REQUIRED_COLUMNS`, which mirrors migration 0001 (a unit test re-parses
the migration to keep the two equal).
"""

from __future__ import annotations

import datetime as dt
import logging
import re
import time
from collections.abc import Callable, Iterable, Mapping
from dataclasses import dataclass, field
from typing import Any, Final, Literal

import psycopg
from pydantic import SecretStr
from pymongo import MongoClient
from pymongo.database import Database
from pymongo.errors import OperationFailure

from app.datasources.config import (
    MongoSourceConfig,
    PostgresSourceConfig,
    mongo_client_kwargs,
    postgres_connect_kwargs,
)
from app.datasources.errors import SourceError, classify_mongo, classify_postgres

logger = logging.getLogger(__name__)

MAX_TABLES: Final = 200
MAX_COLLECTIONS: Final = 200
MAX_VIOLATIONS: Final = 50
MAX_DATASET_TEXT: Final = 64
CONFORMANCE_SCHEMA: Final = "public"

# The six business tables of migration 0001 and their columns, in file order.
REQUIRED_COLUMNS: Final[Mapping[str, tuple[str, ...]]] = {
    "customers": (
        "id",
        "name",
        "contact_name",
        "email",
        "segment",
        "industry",
        "region",
        "seats",
        "status",
        "created_at",
        "churned_at",
    ),
    "subscriptions": (
        "id",
        "customer_id",
        "subscription_type",
        "term_months",
        "monthly_price",
        "start_date",
        "end_date",
        "status",
        "cancelled_at",
    ),
    "transactions": (
        "id",
        "customer_id",
        "subscription_id",
        "amount",
        "transaction_date",
        "transaction_status",
    ),
    "customer_metrics": (
        "id",
        "customer_id",
        "as_of_date",
        "purchase_count",
        "total_spending",
        "last_activity_date",
        "last_login_date",
        "login_frequency",
        "support_requests",
        "usage_score",
        "rule_churn_risk",
    ),
    "churn_predictions": (
        "customer_id",
        "model_version",
        "churn_probability",
        "churn_risk",
        "will_churn",
        "scored_at",
    ),
    "dataset_metadata": (
        "id",
        "dataset_version",
        "generator_version",
        "seed",
        "as_of_date",
        "snapshot_date",
        "generated_at",
        "customer_count",
        "subscription_count",
        "transaction_count",
        "dataset_checksum",
    ),
}

ROLE_ATTRIBUTES: Final = (
    "rolsuper",
    "rolcreaterole",
    "rolcreatedb",
    "rolreplication",
    "rolbypassrls",
)

# MongoDB actions that only read. Beyond the base list, listSearchIndexes
# (built-in ``read`` role since 7.0) and planCacheRead (granted to the test
# reader; it only shows cached query plans) are also read-only.
MONGO_READ_ACTIONS: Final = frozenset(
    {
        "find",
        "listCollections",
        "listIndexes",
        "listSearchIndexes",
        "planCacheRead",
        "collStats",
        "dbStats",
        "killCursors",
        "listDatabases",
        "dbHash",
        "changeStream",
    }
)
ACTIVITY_COLLECTION: Final = "activity_events"
ACTIVITY_REQUIRED_FIELDS: Final = (
    "event_id",
    "customer_id",
    "event_type",
    "timestamp",
    "metadata",
)
MongoConformance = Literal["conformant", "not_conformant", "missing", "unverified"]

_ACTION_NAME = re.compile(r"^[A-Za-z]{1,64}$")

# --- results ------------------------------------------------------------------


@dataclass(frozen=True)
class PostgresInspection:
    reachable: bool
    latency_ms: int
    database: str
    server_version_num: int
    read_only: bool
    violations: tuple[str, ...]
    schemas: Mapping[str, tuple[str, ...]]
    tables_truncated: bool
    missing_tables: tuple[str, ...]
    missing_columns: Mapping[str, tuple[str, ...]]
    conformant: bool
    dataset_version: str | None = None
    as_of_date: dt.date | None = None


@dataclass(frozen=True)
class MongoInspection:
    reachable: bool
    latency_ms: int
    database: str
    read_only: bool
    violations: tuple[str, ...]
    collections: tuple[str, ...]
    collections_truncated: bool
    conformance: MongoConformance
    missing_fields: tuple[str, ...] = field(default=())


# --- PostgreSQL ---------------------------------------------------------------

_USER_SCHEMA = (
    "n.nspname NOT IN ('pg_catalog', 'information_schema') "
    "AND n.nspname !~ '^pg_(toast|temp_)'"
)
_MEMBER_ROLES = (
    "SELECT r.oid FROM pg_catalog.pg_roles r "
    "WHERE pg_catalog.pg_has_role(current_user, r.oid, 'MEMBER')"
)

_IDENTITY_SQL = (
    "SELECT pg_catalog.current_database(), "
    "pg_catalog.current_setting('server_version_num')::int"
)
_ROLE_SQL = (
    "SELECT "
    + ", ".join(f"coalesce(bool_or(r.{name}), false)" for name in ROLE_ATTRIBUTES)
    + " FROM pg_catalog.pg_roles r "
    "WHERE pg_catalog.pg_has_role(current_user, r.oid, 'MEMBER')"
)
_PRIVILEGE_SQL = f"""
WITH member AS ({_MEMBER_ROLES}),
rel AS (
    SELECT c.oid, c.relkind
    FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE c.relkind IN ('r', 'p', 'v', 'm', 'f', 'S') AND {_USER_SCHEMA}
)
SELECT DISTINCT 'table_privilege:' || p.priv
FROM member m CROSS JOIN rel
CROSS JOIN unnest(ARRAY['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE',
                        'REFERENCES', 'TRIGGER']) AS p(priv)
WHERE rel.relkind <> 'S' AND CASE
    WHEN p.priv IN ('INSERT', 'UPDATE', 'REFERENCES')
    THEN pg_catalog.has_any_column_privilege(m.oid, rel.oid, p.priv)
    ELSE pg_catalog.has_table_privilege(m.oid, rel.oid, p.priv) END
UNION
SELECT DISTINCT 'sequence_privilege:' || p.priv
FROM member m CROSS JOIN rel
CROSS JOIN unnest(ARRAY['USAGE', 'UPDATE']) AS p(priv)
WHERE rel.relkind = 'S'
  AND pg_catalog.has_sequence_privilege(m.oid, rel.oid, p.priv)
UNION
SELECT 'schema_privilege:CREATE'
FROM member m CROSS JOIN pg_catalog.pg_namespace n
WHERE {_USER_SCHEMA}
  AND pg_catalog.has_schema_privilege(m.oid, n.oid, 'CREATE')
UNION
SELECT 'database_privilege:CREATE'
FROM member m
WHERE pg_catalog.has_database_privilege(
    m.oid, pg_catalog.current_database(), 'CREATE')
"""
_TABLES_SQL = f"""
SELECT n.nspname::text, c.relname::text
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
WHERE c.relkind IN ('r', 'p', 'v', 'm', 'f') AND NOT c.relispartition
  AND {_USER_SCHEMA}
  AND pg_catalog.has_schema_privilege(n.oid, 'USAGE')
  AND pg_catalog.has_any_column_privilege(c.oid, 'SELECT')
ORDER BY 1, 2
LIMIT {MAX_TABLES + 1}
"""
_COLUMNS_SQL = """
SELECT c.relname::text, a.attname::text
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
JOIN pg_catalog.pg_attribute a ON a.attrelid = c.oid
WHERE n.nspname = %s AND c.relname::text = ANY(%s::text[])
  AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
  AND pg_catalog.has_schema_privilege(n.oid, 'USAGE')
  AND a.attnum > 0 AND NOT a.attisdropped
  AND pg_catalog.has_column_privilege(c.oid, a.attnum, 'SELECT')
"""
_DATASET_SQL = "SELECT dataset_version, as_of_date FROM public.dataset_metadata LIMIT 1"

PostgresConnect = Callable[..., psycopg.Connection[Any]]


def _elapsed_ms(started: float) -> int:
    return round((time.perf_counter() - started) * 1000)


def role_violations(flags: Iterable[Any]) -> list[str]:
    """``role:<attribute>`` for each attribute in :data:`ROLE_ATTRIBUTES` set."""
    return [f"role:{name}" for name, on in zip(ROLE_ATTRIBUTES, flags) if on is True]


def conformance_gaps(
    present: Mapping[str, Iterable[str]],
) -> tuple[tuple[str, ...], dict[str, tuple[str, ...]]]:
    """Missing tables and, for present tables, missing columns."""
    missing_tables = tuple(t for t in REQUIRED_COLUMNS if t not in present)
    missing_columns: dict[str, tuple[str, ...]] = {}
    for table, required in REQUIRED_COLUMNS.items():
        if table not in present:
            continue
        have = set(present[table])
        gaps = tuple(col for col in required if col not in have)
        if gaps:
            missing_columns[table] = gaps
    return missing_tables, missing_columns


def _dataset_row(row: tuple[Any, ...] | None) -> tuple[str | None, dt.date | None]:
    if row is None:
        return None, None
    version, as_of = row[0], row[1]
    if not isinstance(version, str) or len(version) > MAX_DATASET_TEXT:
        version = None
    if not isinstance(as_of, dt.date) or isinstance(as_of, dt.datetime):
        as_of = None
    return version, as_of


def _inspect_postgres_session(
    conn: psycopg.Connection[Any], latency_ms: int
) -> PostgresInspection:
    identity = conn.execute(_IDENTITY_SQL).fetchone()
    if identity is None:
        raise SourceError("internal")
    database, version_num = str(identity[0]), int(identity[1])

    violations = set(role_violations(conn.execute(_ROLE_SQL).fetchone() or ()))
    violations.update(str(row[0]) for row in conn.execute(_PRIVILEGE_SQL))

    schemas: dict[str, list[str]] = {}
    rows = conn.execute(_TABLES_SQL).fetchall()
    for schema, table in rows[:MAX_TABLES]:
        schemas.setdefault(str(schema), []).append(str(table))

    present: dict[str, list[str]] = {}
    for table, column in conn.execute(
        _COLUMNS_SQL, (CONFORMANCE_SCHEMA, list(REQUIRED_COLUMNS))
    ):
        present.setdefault(str(table), []).append(str(column))
    missing_tables, missing_columns = conformance_gaps(present)

    dataset_version: str | None = None
    as_of_date: dt.date | None = None
    if "dataset_metadata" not in missing_tables and not {
        "dataset_version",
        "as_of_date",
    } & set(missing_columns.get("dataset_metadata", ())):
        dataset_version, as_of_date = _dataset_row(
            conn.execute(_DATASET_SQL).fetchone()
        )

    ordered = tuple(sorted(violations)[:MAX_VIOLATIONS])
    return PostgresInspection(
        reachable=True,
        latency_ms=latency_ms,
        database=database,
        server_version_num=version_num,
        read_only=not ordered,
        violations=ordered,
        schemas={name: tuple(tables) for name, tables in schemas.items()},
        tables_truncated=len(rows) > MAX_TABLES,
        missing_tables=missing_tables,
        missing_columns=missing_columns,
        conformant=not missing_tables and not missing_columns,
        dataset_version=dataset_version,
        as_of_date=as_of_date,
    )


def inspect_postgres(
    config: PostgresSourceConfig,
    password: SecretStr,
    *,
    connect: PostgresConnect = psycopg.connect,
) -> PostgresInspection:
    """Inspect a PostgreSQL source over one short-lived read-only session."""
    kwargs = postgres_connect_kwargs(config, password)
    started = time.perf_counter()
    try:
        conn = connect(**kwargs, autocommit=True)
    except Exception as exc:
        code = classify_postgres(exc)
        logger.info("PostgreSQL source inspection failed: %s", code)
        raise SourceError(code) from None
    try:
        conn.execute("SELECT 1")
        latency_ms = _elapsed_ms(started)
        return _inspect_postgres_session(conn, latency_ms)
    except Exception as exc:
        code = classify_postgres(exc)
        logger.info("PostgreSQL source inspection failed: %s", code)
        raise SourceError(code) from None
    finally:
        try:
            conn.close()
        except Exception as exc:  # the result or error above matters more
            logger.warning("PostgreSQL inspection close failed: %s", type(exc).__name__)


# --- MongoDB ------------------------------------------------------------------

MongoFactory = Callable[..., MongoClient[dict[str, Any]]]


def _action_label(action: Any) -> str:
    if isinstance(action, str) and _ACTION_NAME.match(action):
        return f"privilege:{action}"
    return "privilege:other"


def mongo_privilege_violations(status: Mapping[str, Any]) -> tuple[str, ...]:
    """Violations in a ``connectionStatus`` reply (``showPrivileges: true``)."""
    auth = status.get("authInfo")
    if not isinstance(auth, Mapping):
        return ("auth:unverified",)
    found: set[str] = set()
    if not auth.get("authenticatedUsers"):
        found.add("auth:not_authenticated")
    privileges = auth.get("authenticatedUserPrivileges")
    if not isinstance(privileges, list):
        found.add("privilege:unverified")
        privileges = []
    for privilege in privileges:
        actions = privilege.get("actions") if isinstance(privilege, Mapping) else None
        if not isinstance(actions, list):
            found.add("privilege:unverified")
            continue
        for action in actions:
            if action not in MONGO_READ_ACTIONS:
                found.add(_action_label(action))
    return tuple(sorted(found)[:MAX_VIOLATIONS])


def activity_conformance(
    info: Mapping[str, Any] | None,
) -> tuple[MongoConformance, tuple[str, ...]]:
    """Check a ``listCollections`` entry for ``activity_events``.

    ``None`` means the options could not be read. A collection without a
    ``$jsonSchema`` validator cannot be verified.
    """
    if info is None:
        return "unverified", ()
    options = info.get("options")
    validator = options.get("validator") if isinstance(options, Mapping) else None
    schema = validator.get("$jsonSchema") if isinstance(validator, Mapping) else None
    if not isinstance(schema, Mapping):
        return "unverified", ()
    required = schema.get("required")
    have = (
        {item for item in required if isinstance(item, str)}
        if isinstance(required, list)
        else set()
    )
    missing = tuple(name for name in ACTIVITY_REQUIRED_FIELDS if name not in have)
    return ("not_conformant", missing) if missing else ("conformant", ())


def _collection_names(db: Database[dict[str, Any]]) -> tuple[list[str], bool]:
    names: list[str] = []
    truncated = False
    with db.list_collections(nameOnly=True, authorizedCollections=True) as cursor:
        for info in cursor:
            if len(names) == MAX_COLLECTIONS:
                truncated = True
                break
            name = info.get("name")
            if isinstance(name, str):
                names.append(name)
    return sorted(names), truncated


def _activity_present(db: Database[dict[str, Any]]) -> bool:
    with db.list_collections(
        filter={"name": ACTIVITY_COLLECTION}, nameOnly=True, authorizedCollections=True
    ) as cursor:
        return any(info.get("name") == ACTIVITY_COLLECTION for info in cursor)


def _activity_options(db: Database[dict[str, Any]]) -> Mapping[str, Any] | None:
    try:
        with db.list_collections(filter={"name": ACTIVITY_COLLECTION}) as cursor:
            for info in cursor:
                if info.get("name") == ACTIVITY_COLLECTION:
                    return info
    except OperationFailure as exc:
        if exc.code == 13:  # Unauthorized: options are not readable
            return None
        raise
    return None


def inspect_mongo(
    config: MongoSourceConfig,
    password: SecretStr,
    *,
    client_factory: MongoFactory = MongoClient,
) -> MongoInspection:
    """Inspect a MongoDB source with one short-lived client."""
    kwargs = mongo_client_kwargs(config, password)
    try:
        client = client_factory(**kwargs)
    except Exception as exc:
        code = classify_mongo(exc)
        logger.info("MongoDB source inspection failed: %s", code)
        raise SourceError(code) from None
    try:
        db = client[config.database]
        started = time.perf_counter()
        db.command("ping")
        latency_ms = _elapsed_ms(started)
        status = db.command("connectionStatus", showPrivileges=True)
        violations = mongo_privilege_violations(status)
        names, truncated = _collection_names(db)
        if ACTIVITY_COLLECTION in names or _activity_present(db):
            conformance, missing = activity_conformance(_activity_options(db))
        else:
            conformance, missing = "missing", ()
        return MongoInspection(
            reachable=True,
            latency_ms=latency_ms,
            database=config.database,
            read_only=not violations,
            violations=violations,
            collections=tuple(names),
            collections_truncated=truncated,
            conformance=conformance,
            missing_fields=missing,
        )
    except Exception as exc:
        code = classify_mongo(exc)
        logger.info("MongoDB source inspection failed: %s", code)
        raise SourceError(code) from None
    finally:
        try:
            client.close()
        except Exception as exc:  # the result or error above matters more
            logger.warning("MongoDB inspection close failed: %s", type(exc).__name__)
