"""P5-01: snapshot, eligibility and label rules (``ml.dataset``), no database."""

from __future__ import annotations

from datetime import date, timedelta
from typing import Any, cast

import pytest

from ml.dataset import (
    DatasetError,
    Snapshot,
    build_training_set,
    churn_label,
    is_eligible,
    read_snapshot,
)
from tests.ml_factories import A, T, facts, sub

SNAPSHOT = Snapshot(A, T, "ds-x", "c" * 64, 1, "gen", 4)


class _Rows:
    def __init__(self, rows: list[tuple[Any, ...]]) -> None:
        self._rows = rows

    def fetchall(self) -> list[tuple[Any, ...]]:
        return self._rows


class _Conn:
    def __init__(self, rows: list[tuple[Any, ...]]) -> None:
        self.rows = rows

    def execute(self, sql: str) -> _Rows:
        assert sql.startswith("SELECT") and "dataset_metadata" in sql
        return _Rows(self.rows)


def test_read_snapshot_checks_t_is_a_minus_90_days() -> None:
    row = (A, T, "ds-x", "c" * 64, 7, "gen", 2000)
    assert read_snapshot(cast(Any, _Conn([row]))).snapshot_date == T
    bad = (A, T - timedelta(days=1), "ds-x", "c" * 64, 7, "gen", 2000)
    with pytest.raises(DatasetError):
        read_snapshot(cast(Any, _Conn([bad])))
    with pytest.raises(DatasetError):
        read_snapshot(cast(Any, _Conn([row, row])))


@pytest.mark.parametrize(
    ("churned_at", "label"),
    [
        (None, 0),
        (T, 0),
        (T + timedelta(days=1), 1),
        (T + timedelta(days=90), 1),
        (T + timedelta(days=91), 0),
    ],
)
def test_label_window_is_t_exclusive_to_t_plus_90_inclusive(
    churned_at: date | None, label: int
) -> None:
    assert churn_label(churned_at, T) == label


def test_eligibility_needs_30_days_of_history_and_an_active_subscription() -> None:
    edge = T - timedelta(days=30)
    assert is_eligible(facts(created_at=edge, subscriptions=[sub(edge)]), T)
    late = edge + timedelta(days=1)
    assert not is_eligible(facts(created_at=late, subscriptions=[sub(late)]), T)
    ended = sub(date(2026, 1, 1), 12, end=T - timedelta(days=1))
    assert not is_eligible(facts(subscriptions=[ended]), T)
    cancelled = sub(date(2026, 1, 1), 12, cancelled=T)
    assert not is_eligible(facts(subscriptions=[cancelled]), T)
    with pytest.raises(DatasetError):
        is_eligible(facts(A), T)


def test_training_set_counts_and_labels() -> None:
    at_t = {
        "CUST-0001": facts(customer_id="CUST-0001"),
        "CUST-0002": facts(customer_id="CUST-0002"),
        "CUST-0003": facts(
            customer_id="CUST-0003",
            created_at=T - timedelta(days=5),
            subscriptions=[sub(T - timedelta(days=5))],
        ),
        "CUST-0004": facts(
            customer_id="CUST-0004",
            subscriptions=[sub(date(2026, 8, 10), cancelled=date(2026, 9, 10))],
        ),
    }
    churn = {
        "CUST-0001": None,
        "CUST-0002": T + timedelta(days=30),
        "CUST-0003": None,
        "CUST-0004": date(2026, 9, 10),
        "CUST-0005": None,  # signed up after T: not in the facts
    }
    data = build_training_set(SNAPSHOT, at_t, churn)
    assert [f.customer_id for f in data.facts] == ["CUST-0001", "CUST-0002"]
    assert data.labels == (0, 1) and data.positives == 1
    assert (data.too_recent, data.churned_by_t, data.signed_up_after_t) == (1, 1, 1)
    assert data.customers_total == 5


def test_training_set_refuses_inconsistent_label_facts() -> None:
    active = {"CUST-0001": facts()}
    with pytest.raises(DatasetError):
        build_training_set(SNAPSHOT, active, {"CUST-0001": T - timedelta(days=3)})
    inactive = {
        "CUST-0001": facts(
            subscriptions=[sub(date(2026, 8, 1), end=T - timedelta(days=2))]
        )
    }
    with pytest.raises(DatasetError):
        build_training_set(SNAPSHOT, inactive, {"CUST-0001": None})
    with pytest.raises(DatasetError):
        build_training_set(SNAPSHOT, active, {})
