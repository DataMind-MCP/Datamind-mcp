"""Source inspection logic with fake drivers (app.datasources.inspect)."""

from __future__ import annotations

import datetime as dt
import json
import re
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from psycopg import OperationalError
from pydantic import SecretStr
from pymongo.errors import OperationFailure, ServerSelectionTimeoutError

from app.datasources import inspect as ds
from app.datasources.config import MongoSourceConfig, PostgresSourceConfig
from app.datasources.errors import SourceError

SERVER_DIR = Path(__file__).resolve().parents[1]
MIGRATION_0001 = SERVER_DIR / "migrations" / "postgresql" / "0001_business_schema.sql"
VALIDATOR = SERVER_DIR / "migrations" / "mongodb" / "activity_events.validator.json"
PASSWORD = SecretStr("inspect-unit-pw-0123")
PG = PostgresSourceConfig(host="db.example.com", database="sales", username="ro")
MONGO = MongoSourceConfig(hosts=("m.example.com",), database="act", username="ro")

_TABLE = re.compile(r"CREATE TABLE (\w+) \((.*?)\n\);", re.S)
_COLUMN = re.compile(r"^\s{4}([a-z_][a-z0-9_]*)\s+\S")


def parse_migration_columns(text: str) -> dict[str, tuple[str, ...]]:
    tables: dict[str, tuple[str, ...]] = {}
    for name, body in _TABLE.findall(text):
        columns = []
        for line in body.splitlines():
            match = _COLUMN.match(line)
            if match and match.group(1) not in {"constraint", "primary"}:
                columns.append(match.group(1))
        tables[name] = tuple(columns)
    return tables


def test_required_columns_match_migration_0001() -> None:
    parsed = parse_migration_columns(MIGRATION_0001.read_text(encoding="utf-8"))
    assert len(parsed) == 6
    assert parsed == dict(ds.REQUIRED_COLUMNS)


def test_activity_required_fields_match_validator() -> None:
    validator = json.loads(VALIDATOR.read_text(encoding="utf-8"))
    required = validator["validator"]["$jsonSchema"]["required"]
    assert tuple(required) == ds.ACTIVITY_REQUIRED_FIELDS
    assert (
        ds.activity_conformance({"name": "activity_events", "options": validator})[0]
        == "conformant"
    )


# --- PostgreSQL fake ----------------------------------------------------------------


class FakeResult:
    def __init__(self, rows: list[tuple[Any, ...]]) -> None:
        self._rows = rows

    def fetchone(self) -> tuple[Any, ...] | None:
        return self._rows[0] if self._rows else None

    def fetchall(self) -> list[tuple[Any, ...]]:
        return list(self._rows)

    def __iter__(self) -> Iterator[tuple[Any, ...]]:
        return iter(self._rows)


class FakeConn:
    def __init__(self, answers: dict[str, Any]) -> None:
        self.answers = answers
        self.closed = False
        self.statements: list[str] = []

    def execute(self, query: str, params: Any = None) -> FakeResult:
        self.statements.append(query)
        if query == "SELECT 1":
            return FakeResult([(1,)])
        for key, sql_text in (
            ("identity", ds._IDENTITY_SQL),
            ("role", ds._ROLE_SQL),
            ("privilege", ds._PRIVILEGE_SQL),
            ("tables", ds._TABLES_SQL),
            ("columns", ds._COLUMNS_SQL),
            ("dataset", ds._DATASET_SQL),
        ):
            if query == sql_text:
                answer = self.answers.get(key, [])
                if isinstance(answer, BaseException):
                    raise answer
                return FakeResult(answer)
        raise AssertionError("unexpected statement")

    def close(self) -> None:
        self.closed = True


def full_columns() -> list[tuple[Any, ...]]:
    return [(t, c) for t, cols in ds.REQUIRED_COLUMNS.items() for c in cols]


def run_pg(answers: dict[str, Any]) -> tuple[ds.PostgresInspection, FakeConn]:
    conn = FakeConn(answers)
    seen: dict[str, Any] = {}

    def connect(**kwargs: Any) -> Any:
        seen.update(kwargs)
        return conn

    result = ds.inspect_postgres(PG, PASSWORD, connect=connect)
    assert seen["autocommit"] is True
    assert seen["options"].endswith("default_transaction_read_only=on")
    return result, conn


def base_answers() -> dict[str, Any]:
    return {
        "identity": [("sales", 160004)],
        "role": [(False, False, False, False, False)],
        "privilege": [],
        "tables": [("public", t) for t in sorted(ds.REQUIRED_COLUMNS)],
        "columns": full_columns(),
        "dataset": [("ds-0123456789ab", dt.date(2026, 12, 23))],
    }


def test_inspect_postgres_read_only_and_conformant() -> None:
    result, conn = run_pg(base_answers())
    assert conn.closed
    assert result.reachable and result.read_only and result.conformant
    assert result.violations == ()
    assert result.database == "sales" and result.server_version_num == 160004
    assert result.schemas == {"public": tuple(sorted(ds.REQUIRED_COLUMNS))}
    assert not result.tables_truncated
    assert result.dataset_version == "ds-0123456789ab"
    assert result.as_of_date == dt.date(2026, 12, 23)
    assert not any("INSERT" in s and "INTO" in s for s in conn.statements)


def test_inspect_postgres_violations() -> None:
    answers = base_answers()
    answers["role"] = [(True, False, True, False, False)]
    answers["privilege"] = [
        ("table_privilege:INSERT",),
        ("schema_privilege:CREATE",),
    ]
    result, _ = run_pg(answers)
    assert not result.read_only
    assert result.violations == (
        "role:rolcreatedb",
        "role:rolsuper",
        "schema_privilege:CREATE",
        "table_privilege:INSERT",
    )


def test_inspect_postgres_missing_tables_and_columns() -> None:
    answers = base_answers()
    answers["columns"] = [
        (t, c)
        for t, c in full_columns()
        if t != "churn_predictions"
        and (t, c) != ("customers", "email")
        and t != "dataset_metadata"
    ]
    result, _ = run_pg(answers)
    assert not result.conformant
    assert result.missing_tables == ("churn_predictions", "dataset_metadata")
    assert result.missing_columns == {"customers": ("email",)}
    assert result.dataset_version is None
    assert ds._DATASET_SQL not in run_pg(answers)[1].statements


def test_inspect_postgres_truncates_tables() -> None:
    answers = base_answers()
    answers["tables"] = [("s", f"t{i:04d}") for i in range(ds.MAX_TABLES + 1)]
    result, _ = run_pg(answers)
    assert result.tables_truncated
    assert len(result.schemas["s"]) == ds.MAX_TABLES


def test_inspect_postgres_ignores_odd_dataset_values() -> None:
    answers = base_answers()
    answers["dataset"] = [("x" * 500, "2026-01-01")]
    result, _ = run_pg(answers)
    assert result.dataset_version is None and result.as_of_date is None


def test_inspect_postgres_connect_failure_is_classified() -> None:
    def connect(**_: Any) -> Any:
        raise OperationalError('server at "h" failed: password authentication failed')

    with pytest.raises(SourceError) as caught:
        ds.inspect_postgres(PG, PASSWORD, connect=connect)
    assert caught.value.code == "auth_failed"
    assert caught.value.__cause__ is None


def test_inspect_postgres_query_failure_closes_connection() -> None:
    answers = base_answers()
    answers["privilege"] = OperationalError("canceling statement")
    conn = FakeConn(answers)

    def connect(**_: Any) -> Any:
        return conn

    with pytest.raises(SourceError):
        ds.inspect_postgres(PG, PASSWORD, connect=connect)
    assert conn.closed


# --- MongoDB -------------------------------------------------------------------


def status(actions: list[Any], users: bool = True) -> dict[str, Any]:
    return {
        "authInfo": {
            "authenticatedUsers": [{"user": "ro", "db": "act"}] if users else [],
            "authenticatedUserPrivileges": [
                {"resource": {"db": "act", "collection": ""}, "actions": actions}
            ],
        },
        "ok": 1.0,
    }


def test_mongo_privilege_violations() -> None:
    assert ds.mongo_privilege_violations(status(["find", "listCollections"])) == ()
    assert ds.mongo_privilege_violations(
        status(["find", "insert", "dropDatabase", "x y", 5])
    ) == ("privilege:dropDatabase", "privilege:insert", "privilege:other")
    assert ds.mongo_privilege_violations(status(["find"], users=False)) == (
        "auth:not_authenticated",
    )
    assert ds.mongo_privilege_violations({}) == ("auth:unverified",)


def test_activity_conformance_cases() -> None:
    assert ds.activity_conformance(None) == ("unverified", ())
    assert ds.activity_conformance({"options": {}}) == ("unverified", ())
    partial = {"options": {"validator": {"$jsonSchema": {"required": ["event_id"]}}}}
    verdict, missing = ds.activity_conformance(partial)
    assert verdict == "not_conformant"
    assert missing == ("customer_id", "event_type", "timestamp", "metadata")


class FakeCursor:
    def __init__(self, items: list[dict[str, Any]]) -> None:
        self.items = items

    def __enter__(self) -> FakeCursor:
        return self

    def __exit__(self, *_: object) -> None:
        return None

    def __iter__(self) -> Iterator[dict[str, Any]]:
        return iter(self.items)


class FakeDb:
    def __init__(self, client: FakeClient) -> None:
        self.client = client

    def command(self, name: str, **kwargs: Any) -> dict[str, Any]:
        self.client.commands.append(name)
        if self.client.fail is not None:
            raise self.client.fail
        if name == "ping":
            return {"ok": 1.0}
        assert name == "connectionStatus" and kwargs == {"showPrivileges": True}
        return status(self.client.actions)

    def list_collections(
        self, filter: dict[str, Any] | None = None, **kwargs: Any
    ) -> FakeCursor:
        names = self.client.collections
        if filter is not None:
            names = [n for n in names if n == filter["name"]]
        if not kwargs.get("nameOnly"):
            if self.client.options_denied:
                raise OperationFailure("not authorized", code=13)
            return FakeCursor(
                [{"name": n, "options": self.client.options} for n in names]
            )
        return FakeCursor([{"name": n} for n in names])


class FakeClient:
    def __init__(self, **kwargs: Any) -> None:
        self.kwargs = kwargs
        self.closed = False
        self.commands: list[str] = []
        self.fail: BaseException | None = None
        self.actions: list[Any] = ["find", "listCollections"]
        self.collections = ["activity_events", "other"]
        self.options: dict[str, Any] = json.loads(VALIDATOR.read_text("utf-8"))
        self.options_denied = False

    def __getitem__(self, name: str) -> FakeDb:
        assert name == "act"
        return FakeDb(self)

    def close(self) -> None:
        self.closed = True


def run_mongo(setup: Any = None) -> tuple[ds.MongoInspection, FakeClient]:
    holder: list[FakeClient] = []

    def factory(**kwargs: Any) -> Any:
        client = FakeClient(**kwargs)
        if setup is not None:
            setup(client)
        holder.append(client)
        return client

    result = ds.inspect_mongo(MONGO, PASSWORD, client_factory=factory)
    return result, holder[0]


def test_inspect_mongo_read_only_conformant() -> None:
    result, client = run_mongo()
    assert client.closed
    assert client.kwargs["connect"] is False
    assert result.read_only and result.violations == ()
    assert result.collections == ("activity_events", "other")
    assert result.conformance == "conformant"


def test_inspect_mongo_write_privilege_and_unverified() -> None:
    def setup(client: FakeClient) -> None:
        client.actions = ["find", "update", "remove"]
        client.options_denied = True

    result, _ = run_mongo(setup)
    assert not result.read_only
    assert result.violations == ("privilege:remove", "privilege:update")
    assert result.conformance == "unverified"


def test_inspect_mongo_missing_collection() -> None:
    def setup(client: FakeClient) -> None:
        client.collections = ["x"]

    result, _ = run_mongo(setup)
    assert result.conformance == "missing"


def test_inspect_mongo_truncates_collections() -> None:
    def setup(client: FakeClient) -> None:
        client.collections = [f"c{i:04d}" for i in range(300)] + ["activity_events"]

    result, _ = run_mongo(setup)
    assert result.collections_truncated
    assert len(result.collections) == ds.MAX_COLLECTIONS
    assert result.conformance == "conformant"  # found by the filtered lookup


@pytest.mark.parametrize(
    "exc,code",
    [
        (OperationFailure("Authentication failed.", code=18), "auth_failed"),
        (ServerSelectionTimeoutError("h:27017: connection refused"), "unreachable"),
    ],
)
def test_inspect_mongo_errors_close_client(exc: BaseException, code: str) -> None:
    def setup(client: FakeClient) -> None:
        client.fail = exc

    holder: list[FakeClient] = []

    def factory(**kwargs: Any) -> Any:
        client = FakeClient(**kwargs)
        setup(client)
        holder.append(client)
        return client

    with pytest.raises(SourceError) as caught:
        ds.inspect_mongo(MONGO, PASSWORD, client_factory=factory)
    assert caught.value.code == code
    assert holder[0].closed
