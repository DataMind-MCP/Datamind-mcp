"""Activity_Repository without a database (task 13.4)."""

from __future__ import annotations

from datetime import date, datetime, timezone
from decimal import Decimal
from typing import Any

import pytest
from bson.decimal128 import Decimal128
from pymongo.errors import (
    ExecutionTimeout,
    OperationFailure,
    ServerSelectionTimeoutError,
)

from app.repositories.activity import (
    ActivityRepository,
    build_filter,
    parse_bound,
    validate,
)
from app.repositories.errors import (
    RepositoryError,
    RepositoryValidationError,
    mongo_error,
)

A = date(2026, 12, 23)
UTC = timezone.utc


def _args(**over: object) -> dict[str, object]:
    base: dict[str, object] = {"customer_id": "CUST-0001", "as_of_date": A}
    base.update(over)
    return base


@pytest.mark.parametrize(
    ("arguments", "field"),
    [
        (_args(sub="user-1"), "sub"),
        (_args(user_id="CUST-0001"), "user_id"),
        (_args(customer_id={"$ne": None}), "customer_id"),
        (_args(customer_id=[{"$gt": ""}]), "customer_id"),
        (_args(customer_id="$where"), "customer_id"),
        (_args(customer_id="CUST-0001\n"), "customer_id"),
        (_args(customer_id="x" * 65), "customer_id"),
        (_args(event_types=[]), "event_types"),
        (_args(event_types=["login"] * 10), "event_types"),
        (_args(event_types=["purchase"]), "event_types"),
        (_args(event_types="login"), "event_types"),
        (_args(timestamp_range={"start": "2026-01-01"}), "timestamp_range.start"),
        (_args(timestamp_range={"from": "2026-01-01T00:00:00Z"}), "timestamp_range"),
        (
            _args(timestamp_range={"start": "2026-02-30T00:00:00Z"}),
            "timestamp_range.start",
        ),
        (
            _args(
                timestamp_range={
                    "start": "2026-02-02T00:00:00Z",
                    "end": "2026-02-01T00:00:00Z",
                }
            ),
            "timestamp_range",
        ),
        (_args(limit=0), "limit"),
        (_args(limit=51), "limit"),
        (_args(limit=True), "limit"),
        (_args(as_of_date="2026-12-23"), "as_of_date"),
    ],
)
def test_validation_names_the_field(arguments: dict[str, object], field: str) -> None:
    with pytest.raises(RepositoryValidationError) as info:
        validate(arguments)
    assert info.value.field == field


def test_timestamp_bounds_utc_offsets_and_sub_milliseconds() -> None:
    assert parse_bound("2026-03-01T10:00:00Z", "f", is_start=True) == datetime(
        2026, 3, 1, 10, tzinfo=UTC
    )
    assert parse_bound("2026-03-01T10:00:00", "f", is_start=True) == datetime(
        2026, 3, 1, 10, tzinfo=UTC
    )
    assert parse_bound("2026-03-01T10:00", "f", is_start=True) == datetime(
        2026, 3, 1, 10, tzinfo=UTC
    )
    assert parse_bound("2026-03-01T12:30:00+02:30", "f", is_start=True) == datetime(
        2026, 3, 1, 10, tzinfo=UTC
    )
    assert parse_bound("2026-03-01T00:00:00.1234Z", "f", is_start=True) == datetime(
        2026, 3, 1, 0, 0, 0, 124000, tzinfo=UTC
    )
    assert parse_bound("2026-03-01T00:00:00.1234Z", "f", is_start=False) == datetime(
        2026, 3, 1, 0, 0, 0, 123000, tzinfo=UTC
    )
    assert parse_bound("2026-03-01T00:00:00.1230Z", "f", is_start=True) == datetime(
        2026, 3, 1, 0, 0, 0, 123000, tzinfo=UTC
    )


def test_filter_shape_and_as_of_cap() -> None:
    v = validate(_args(event_types=["login", "login", "logout"]))
    assert v["event_types"] == ["login", "logout"]
    flt = build_filter(v)
    assert flt == {
        "customer_id": "CUST-0001",
        "event_type": {"$in": ["login", "logout"]},
        "timestamp": {"$lte": datetime(2026, 12, 23, 23, 59, 59, 999000, tzinfo=UTC)},
    }
    only_start = build_filter(
        validate(_args(timestamp_range={"start": "2027-01-01T00:00:00Z"}))
    )
    assert only_start["timestamp"] == {
        "$gte": datetime(2027, 1, 1, tzinfo=UTC)
    }  # no cap
    assert validate(_args())["limit"] == 50


def test_empty_timestamp_range_is_no_range() -> None:
    """Phase 4 UI-2: ``{}`` means full history up to the As_Of_Date."""
    cap = {"$lte": datetime(2026, 12, 23, 23, 59, 59, 999000, tzinfo=UTC)}
    empty = validate(_args(timestamp_range={}))
    assert empty["has_range"] is False and build_filter(empty)["timestamp"] == cap
    assert build_filter(validate(_args()))["timestamp"] == cap
    only_end = build_filter(
        validate(_args(timestamp_range={"end": "2026-06-01T00:00:00Z"}))
    )
    assert only_end["timestamp"] == {"$lte": datetime(2026, 6, 1, tzinfo=UTC)}
    both = build_filter(
        validate(
            _args(
                timestamp_range={
                    "start": "2026-05-01T00:00:00+02:00",
                    "end": "2026-06-01T00:00:00",
                }
            )
        )
    )
    assert both["timestamp"] == {
        "$gte": datetime(2026, 4, 30, 22, tzinfo=UTC),
        "$lte": datetime(2026, 6, 1, tzinfo=UTC),
    }
    for bad in ("2026-01-01", ["start"], 5):
        with pytest.raises(RepositoryValidationError):
            validate(_args(timestamp_range=bad))


class FakeCursor:
    def __init__(self, docs: list[dict[str, Any]]) -> None:
        self.docs = docs

    def sort(self, *_a: Any) -> FakeCursor:
        return self

    def limit(self, n: int) -> list[dict[str, Any]]:
        return self.docs[:n]


class FakeCollection:
    def __init__(
        self, docs: list[dict[str, Any]], exc: Exception | None = None
    ) -> None:
        self.docs, self.exc = docs, exc
        self.queries: list[Any] = []

    def find(self, flt: Any, projection: Any, max_time_ms: int) -> FakeCursor:
        if self.exc:
            raise self.exc
        self.queries.append(("find", flt, projection, max_time_ms))
        return FakeCursor(self.docs)

    def aggregate(
        self, pipeline: Any, maxTimeMS: int
    ) -> list[dict[str, Any]]:  # noqa: N803
        self.queries.append(("aggregate", pipeline))
        counts: dict[str, int] = {}
        for d in self.docs:
            counts[d["event_type"]] = counts.get(d["event_type"], 0) + 1
        return [{"_id": k, "n": v} for k, v in counts.items()]


class FakeConnections:
    mongo_db_name = "datamind_activity_test"

    def __init__(self, collection: FakeCollection) -> None:
        self.mongo = {"datamind_activity_test": {"activity_events": collection}}


def _activity(col: FakeCollection) -> ActivityRepository:
    return ActivityRepository(FakeConnections(col))  # type: ignore[arg-type]


DOCS = [
    {
        "customer_id": "CUST-0001",
        "event_type": "billing_update",
        "timestamp": datetime(2026, 12, 1, 3, 4, 5, 6000),
        "metadata": {
            "billing_action": "purchase",
            "transaction_id": "TXN-000001",
            "amount": Decimal128("49.00"),
        },
    },
    {
        "customer_id": "CUST-0001",
        "event_type": "login",
        "timestamp": datetime(2026, 11, 1, tzinfo=UTC),
        "metadata": {"channel": "web"},
    },
]


def test_search_returns_plain_records_and_counts() -> None:
    col = FakeCollection(DOCS)
    page = _activity(col).search(_args(limit=1))
    assert len(page.events) == 1 and page.event_counts == {
        "billing_update": 1,
        "login": 1,
    }
    record = page.events[0]
    assert record.metadata["amount"] == Decimal("49.00")
    assert isinstance(record.metadata["amount"], Decimal)
    assert record.timestamp.tzinfo is not None
    assert repr(record) == "ActivityRecord(event_type='billing_update')"
    projection = col.queries[0][2]
    assert "event_id" not in projection and projection["_id"] == 0


@pytest.mark.parametrize(
    ("exc", "kind"),
    [
        (ExecutionTimeout("q"), "timeout"),
        (ServerSelectionTimeoutError("mongodb://u:pw@h"), "unavailable"),
        (OperationFailure("auth", code=18), "unavailable"),
        (OperationFailure("other", code=2), "database_error"),
    ],
)
def test_errors_map_without_driver_text(exc: Exception, kind: str) -> None:
    assert mongo_error(exc).kind == kind
    col = FakeCollection([], exc=exc)
    with pytest.raises(RepositoryError) as info:
        _activity(col).search(_args())
    assert info.value.kind == kind and "mongodb://" not in str(info.value)
