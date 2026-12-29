"""Status_Rules (data dictionary 7 to 11, task 8.5)."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date, timedelta
from decimal import Decimal

import pytest

from app.domain.status_rules import (
    EventAccumulator,
    Windows,
    contract_months,
    customer_status,
    derive_customer,
    is_active_on,
    last_login_days,
    login_frequency,
    monthly_spend,
    rule_v1,
    subscription_status,
    tenure_months,
    usage_score,
    whole_months,
)

A = date(2026, 12, 23)
D = date(2026, 6, 15)


@dataclass(frozen=True)
class Sub:
    start_date: date
    end_date: date | None = None
    cancelled_at: date | None = None
    sequence: int = 1
    term_months: int = 1
    monthly_price: Decimal = Decimal("49.00")


@dataclass(frozen=True)
class Txn:
    amount: Decimal
    day: date
    status: str


BOUNDARY = [
    (Sub(D), True),
    (Sub(D + timedelta(days=1)), False),
    (Sub(D - timedelta(days=9), end_date=D), True),
    (Sub(D - timedelta(days=9), end_date=D - timedelta(days=1)), False),
    (Sub(D - timedelta(days=9), cancelled_at=D), False),
    (Sub(D - timedelta(days=9), cancelled_at=D + timedelta(days=1)), True),
    (Sub(D - timedelta(days=9), end_date=D, cancelled_at=D), False),
    (
        Sub(
            D - timedelta(days=9),
            end_date=D + timedelta(days=5),
            cancelled_at=D + timedelta(days=1),
        ),
        True,
    ),
]


@pytest.mark.parametrize(("sub", "expected"), BOUNDARY)
def test_active_predicate_boundaries(sub: Sub, expected: bool) -> None:
    assert is_active_on(sub, D) is expected


def test_subscription_status_at_as_of() -> None:
    assert subscription_status(Sub(A - timedelta(days=5)), A) == "active"
    assert (
        subscription_status(Sub(A - timedelta(days=5), cancelled_at=A), A)
        == "cancelled"
    )
    assert (
        subscription_status(
            Sub(A - timedelta(days=5), end_date=A - timedelta(days=1)), A
        )
        == "expired"
    )
    # A future cancellation date is not "cancelled" yet: the row is active.
    assert (
        subscription_status(
            Sub(A - timedelta(days=5), cancelled_at=A + timedelta(days=3)), A
        )
        == "active"
    )


def test_windows_include_a_minus_89_and_exclude_a_minus_90() -> None:
    w = Windows(A)
    assert w.in_90(A - timedelta(days=89)) and not w.in_90(A - timedelta(days=90))
    assert w.in_30(A - timedelta(days=29)) and not w.in_30(A - timedelta(days=30))
    assert w.in_90(A) and not w.in_90(A + timedelta(days=1))
    assert w.utc_end_exclusive.isoformat() == "2026-12-24T00:00:00+00:00"
    assert w.utc_90_start.date() == A - timedelta(days=89)


@pytest.mark.parametrize(
    ("start", "end", "months"),
    [
        (date(2026, 1, 31), date(2026, 2, 28), 0),
        (date(2026, 1, 31), date(2026, 3, 31), 2),
        (date(2026, 1, 15), date(2026, 2, 15), 1),
        (date(2026, 1, 15), date(2026, 2, 14), 0),
        (date(2024, 2, 29), date(2025, 2, 28), 11),
        (date(2026, 5, 1), date(2026, 4, 1), 0),
    ],
)
def test_whole_months(start: date, end: date, months: int) -> None:
    assert whole_months(start, end) == months


def test_usage_score_and_login_frequency() -> None:
    assert usage_score(0) == Decimal("0.00")
    assert usage_score(60) == Decimal("50.00")
    assert usage_score(50) == Decimal("45.45")
    assert usage_score(10**9) <= Decimal("100.00")
    assert str(usage_score(7)) == "10.45"
    assert login_frequency(0) == Decimal("0.00")
    assert login_frequency(30) == Decimal("7.00")
    assert login_frequency(1) == Decimal("0.23")


def test_rule_v1_thresholds_and_precedence() -> None:
    assert rule_v1(31, 0, Decimal("90")) == "high"
    assert rule_v1(0, 8, Decimal("90")) == "high"
    assert rule_v1(30, 7, Decimal("90")) == "medium"
    assert rule_v1(15, 0, Decimal("90")) == "medium"
    assert rule_v1(0, 4, Decimal("90")) == "medium"
    assert rule_v1(0, 0, Decimal("39.99")) == "medium"
    assert rule_v1(14, 3, Decimal("40.00")) == "low"


def test_last_login_days_and_tenure() -> None:
    assert last_login_days(A, A - timedelta(days=3), date(2025, 1, 1)) == 3
    assert last_login_days(A, None, A - timedelta(days=40)) == 40
    assert last_login_days(A, None, date(1990, 1, 1)) == 3650
    assert tenure_months(date(2025, 1, 23), None, A) == 23
    assert tenure_months(date(2025, 1, 23), date(2025, 6, 23), A) == 5


def test_events_after_as_of_are_ignored() -> None:
    acc = EventAccumulator(Windows(A))
    acc.add("login", A + timedelta(days=1))
    acc.add("support_ticket", A + timedelta(days=1))
    acc.add("page_view", A + timedelta(days=1))
    assert acc.last_login is None and acc.last_activity is None
    assert acc.support_90 == 0 and acc.usage_points == 0
    acc.add("login", A)
    acc.add("dashboard_view", A - timedelta(days=29))
    acc.add("report_export", A - timedelta(days=30))
    assert acc.login_30 == 1 and acc.usage_points == 2


def test_status_precedence() -> None:
    w = Windows(A)
    active = [Sub(A - timedelta(days=100))]
    churned = [Sub(A - timedelta(days=100), cancelled_at=A)]
    calm = EventAccumulator(w)
    assert (
        customer_status(churned, [Txn(Decimal("1.00"), A, "failed")], calm) == "churned"
    )
    assert customer_status(active, [], calm) == "active"
    assert (
        customer_status(
            active, [Txn(Decimal("1.00"), A - timedelta(days=29), "failed")], calm
        )
        == "at_risk"
    )
    assert (
        customer_status(
            active, [Txn(Decimal("1.00"), A - timedelta(days=30), "failed")], calm
        )
        == "active"
    )
    down = EventAccumulator(w)
    down.add("billing_update", A - timedelta(days=2), "downgraded")
    assert customer_status(active, [], down) == "at_risk"


def test_derive_customer_and_service_derivations() -> None:
    w = Windows(A)
    acc = EventAccumulator(w)
    for _ in range(60):
        acc.add("page_view", A - timedelta(days=1))
    acc.add("login", A - timedelta(days=20))
    subs = [
        Sub(date(2025, 1, 1), end_date=date(2025, 12, 31), sequence=1, term_months=12),
        Sub(date(2026, 1, 1), sequence=2, monthly_price=Decimal("199.00")),
    ]
    txns = [
        Txn(Decimal("49.00"), date(2025, 1, 1), "completed"),
        Txn(Decimal("199.00"), date(2026, 1, 1), "completed"),
        Txn(Decimal("199.00"), date(2026, 2, 1), "refunded"),
        Txn(Decimal("199.00"), A + timedelta(days=1), "completed"),
    ]
    d = derive_customer(date(2025, 1, 1), subs, txns, acc)
    assert d.purchase_count == 2 and d.total_spending == Decimal("248.00")
    assert d.usage_score == Decimal("50.00") and d.rule_churn_risk == "medium"
    assert d.status == "active" and d.last_login_date == A - timedelta(days=20)
    assert monthly_spend(subs, A) == Decimal("199.00")
    assert contract_months(subs) == 1
    assert monthly_spend([Sub(date(2025, 1, 1), cancelled_at=A)], A) == Decimal("0.00")
