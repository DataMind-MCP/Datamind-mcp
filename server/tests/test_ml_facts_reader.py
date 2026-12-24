"""P5-01 / P5-08: the Facts_Reader filters every source at the cut-off (D8).

No database: the SQL text, the MongoDB filter and the assembly are checked with
small fakes. The destructive post-``T`` mutation test is in
``tests/integration/test_it_ml_features.py``.
"""

from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from typing import Any, cast

import pytest

from app.domain.status_rules import Windows
from app.ml.facts import ActivityFacts
from app.repositories import features as reader
from app.repositories.errors import RepositoryError, RepositoryValidationError
from app.repositories.features import (
    CUSTOMERS_SQL,
    EVENT_PROJECTION,
    SUBSCRIPTIONS_SQL,
    TRANSACTIONS_SQL,
    FeatureFactsRepository,
    accumulate,
    end_of_day,
    event_filter,
    read_facts,
    validate_customer_ids,
)
from tests.ml_factories import T

FORBIDDEN = ("status", "churned_at", "customer_metrics", "churn_predictions", "rule_")


def test_sql_reads_only_allowlisted_columns_up_to_the_cutoff() -> None:
    for sql in (CUSTOMERS_SQL, SUBSCRIPTIONS_SQL, TRANSACTIONS_SQL):
        lowered = sql.lower().replace("transaction_status", "txn_state")
        assert not [w for w in FORBIDDEN if w in lowered], sql
        assert "%(ids)s::text[] is null" in lowered
    assert "c.created_at <= %(cutoff)s::date" in CUSTOMERS_SQL
    assert "s.start_date <= %(cutoff)s::date" in SUBSCRIPTIONS_SQL
    assert "CASE WHEN s.end_date < %(cutoff)s::date THEN s.end_date END" in (
        SUBSCRIPTIONS_SQL
    )
    assert "CASE WHEN s.cancelled_at <= %(cutoff)s::date THEN s.cancelled_at END" in (
        SUBSCRIPTIONS_SQL
    )
    assert "t.transaction_date < %(end)s" in TRANSACTIONS_SQL
    assert set(EVENT_PROJECTION) == {
        "_id",
        "customer_id",
        "event_type",
        "timestamp",
        "metadata.billing_action",
        "metadata.priority",
    }


def test_event_filter_and_end_of_day() -> None:
    end = datetime(2026, 9, 25, tzinfo=timezone.utc)
    assert end_of_day(T) == end
    assert event_filter(T, None) == {"timestamp": {"$lt": end}}
    assert event_filter(T, ["CUST-0001"]) == {
        "timestamp": {"$lt": end},
        "customer_id": {"$in": ["CUST-0001"]},
    }


def _doc(cid: str, kind: str, ts: datetime, **meta: str) -> dict[str, Any]:
    return {"customer_id": cid, "event_type": kind, "timestamp": ts, "metadata": meta}


def test_accumulate_skips_cancelled_and_later_events() -> None:
    day = datetime(2026, 9, 20, 10, tzinfo=timezone.utc)
    docs = [
        _doc("CUST-0001", "billing_update", day, billing_action="cancelled"),
        _doc("CUST-0001", "billing_update", day, billing_action="downgraded"),
        _doc("CUST-0001", "support_ticket", day, priority="high"),
        _doc("CUST-0001", "support_ticket", day, priority="low"),
        _doc("CUST-0001", "login", day.replace(tzinfo=None)),  # naive means UTC
        _doc("CUST-0001", "login", day + timedelta(days=5)),  # after the cut-off
        _doc("CUST-0002", "feature_usage", day, feature="alerts"),
    ]
    acc = accumulate(docs, Windows(T))
    one = acc["CUST-0001"]
    assert one.downgrades_90 == 1 and one.high_priority_tickets_90 == 1
    assert one.events.support_90 == 2 and one.events.login_30 == 1
    assert one.events.last_login == date(2026, 9, 20)
    assert one.events.last_activity == date(2026, 9, 20)
    assert acc["CUST-0002"].feature_usage_30 == 1


def test_cancelled_billing_event_never_counts_as_activity() -> None:
    acc = ActivityFacts(Windows(T))
    acc.add("billing_update", T, "cancelled")
    assert acc.events.last_activity is None


@pytest.mark.parametrize(
    "value",
    [[], "CUST-0001", ["CUST 1"], [1], ["x" * 65], [None]],
)
def test_customer_ids_are_validated(value: object) -> None:
    with pytest.raises(RepositoryValidationError):
        validate_customer_ids(value)


def test_customer_ids_keep_first_seen_order_without_duplicates() -> None:
    assert validate_customer_ids(["CUST-0002", "X-1", "CUST-0002"]) == [
        "CUST-0002",
        "X-1",
    ]
    assert validate_customer_ids(None) is None


class FakeConn:
    def __init__(self, tables: dict[str, list[tuple[Any, ...]]]) -> None:
        self.tables = tables
        self.statements: list[tuple[str, Any]] = []
        self.in_transaction = False

    @contextmanager
    def transaction(self) -> Iterator[None]:
        self.in_transaction = True
        yield
        self.in_transaction = False

    def execute(self, sql: str, params: Any = None) -> Any:
        assert self.in_transaction
        self.statements.append((sql, params))
        for name, rows in self.tables.items():
            if sql.startswith(f"SELECT {name}"):
                return _Result(rows)
        return _Result([])


class _Result(list[tuple[Any, ...]]):
    def fetchall(self) -> list[tuple[Any, ...]]:
        return list(self)


class FakeCollection:
    def __init__(self, docs: list[dict[str, Any]]) -> None:
        self.docs = docs
        self.calls: list[dict[str, Any]] = []

    def find(self, flt: dict[str, Any], projection: Any, max_time_ms: int) -> Any:
        self.calls.append({"filter": flt, "max_time_ms": max_time_ms})
        return self

    def sort(self, keys: Any) -> Any:
        assert keys == [("customer_id", 1), ("timestamp", 1)]
        return self

    def batch_size(self, n: int) -> Any:
        return iter(self.docs)


def _stores() -> tuple[FakeConn, dict[str, FakeCollection]]:
    conn = FakeConn(
        {
            "c.id": [
                ("CUST-0001", date(2025, 1, 1), "growth", "saas", "apac", 20),
                ("CUST-0002", date(2026, 9, 1), "starter", "retail", "europe", 3),
            ],
            "s.customer_id": [
                (
                    "CUST-0001",
                    "SUB-000002",
                    date(2026, 9, 1),
                    None,
                    None,
                    12,
                    Decimal("199.00"),
                )
            ],
            "t.customer_id": [
                (
                    "CUST-0001",
                    Decimal("199.00"),
                    datetime(2026, 9, 1, 3, tzinfo=timezone.utc),
                    "failed",
                )
            ],
        }
    )
    docs = [_doc("CUST-0001", "login", datetime(2026, 9, 23, tzinfo=timezone.utc))]
    return conn, {"activity_events": FakeCollection(docs)}


def test_read_facts_assembles_in_order_with_bound_parameters() -> None:
    conn, db = _stores()
    result = read_facts(cast(Any, conn), cast(Any, db), T, ["CUST-0001", "CUST-0002"])
    assert list(result) == ["CUST-0001", "CUST-0002"]
    one = result["CUST-0001"]
    assert one.cutoff == T and one.segment == "growth" and one.seats == 20
    assert one.subscriptions[0].sequence == 2 and one.subscriptions[0].term_months == 12
    assert one.transactions[0].status == "failed"
    assert one.activity.events.last_login == date(2026, 9, 23)
    assert result["CUST-0002"].subscriptions == ()
    assert result["CUST-0002"].activity.events.last_activity is None
    first = conn.statements[0][0]
    assert first == reader.TRANSACTION_SQL
    for _, params in conn.statements[1:]:
        assert params == {
            "cutoff": T,
            "end": end_of_day(T),
            "ids": ["CUST-0001", "CUST-0002"],
        }
    assert db["activity_events"].calls[0]["filter"]["customer_id"] == {
        "$in": ["CUST-0001", "CUST-0002"]
    }


def test_read_facts_with_no_match_skips_mongodb() -> None:
    conn = FakeConn({})
    db = {"activity_events": FakeCollection([])}
    assert read_facts(cast(Any, conn), cast(Any, db), T, ["CUST-9999"]) == {}
    assert db["activity_events"].calls == []


def test_repository_requires_ids_and_configured_stores() -> None:
    class Unconfigured:
        postgres = None
        mongo = None
        mongo_db_name = "x"

    repo = FeatureFactsRepository(cast(Any, Unconfigured()))
    with pytest.raises(RepositoryValidationError):
        repo.load(T, None)
    with pytest.raises(RepositoryValidationError):
        repo.load(datetime(2026, 9, 24), ["CUST-0001"])
    with pytest.raises(RepositoryError) as caught:
        repo.load(T, ["CUST-0001"])
    assert caught.value.kind == "not_configured"
