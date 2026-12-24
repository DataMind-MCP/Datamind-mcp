"""Status_Rules: the single Python implementation of the business rules.

Data dictionary sections 7 to 11, design 10.1. Standard library only. The
Generator, the Metrics_Materializer, the Consistency_Checker and the
Customer_Service import these functions; no other module re-implements them
(Req 4.5, 7.17). ``is_active_on`` is the Python reference of the
Active_Predicate; its SQL twin is ``sql_fragments.ACTIVE_ON_DATE_SQL``.

Every window is evaluated on the UTC calendar date of a timestamp, and nothing
dated after the As_Of_Date ``A`` is counted (Req 4.18).
"""

from __future__ import annotations

from collections.abc import Iterable, Sequence
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from typing import Final, Protocol

from app.domain.formats import div_round_half_even, hundredths

USAGE_WEIGHTS: Final = {
    "page_view": 1,
    "dashboard_view": 2,
    "report_export": 5,
    "api_call": 1,
    "feature_usage": 3,
}
USAGE_K: Final = 60
LAST_LOGIN_DAYS_CAP: Final = 3650
TENURE_MONTHS_CAP: Final = 600
ZERO_MONEY: Final = Decimal("0.00")


class SubscriptionFacts(Protocol):
    @property
    def start_date(self) -> date: ...
    @property
    def end_date(self) -> date | None: ...
    @property
    def cancelled_at(self) -> date | None: ...


class PricedSubscription(SubscriptionFacts, Protocol):
    @property
    def sequence(self) -> int: ...
    @property
    def term_months(self) -> int: ...
    @property
    def monthly_price(self) -> Decimal: ...


class TransactionFacts(Protocol):
    @property
    def amount(self) -> Decimal: ...
    @property
    def day(self) -> date: ...
    @property
    def status(self) -> str: ...


@dataclass(frozen=True)
class Windows:
    """The 90-day and 30-day windows ending on (and including) ``as_of``."""

    as_of: date

    @property
    def first_90(self) -> date:
        return self.as_of - timedelta(days=89)

    @property
    def first_30(self) -> date:
        return self.as_of - timedelta(days=29)

    @property
    def utc_90_start(self) -> datetime:
        return datetime.combine(self.first_90, datetime.min.time(), timezone.utc)

    @property
    def utc_30_start(self) -> datetime:
        return datetime.combine(self.first_30, datetime.min.time(), timezone.utc)

    @property
    def utc_end_exclusive(self) -> datetime:
        return datetime.combine(
            self.as_of + timedelta(days=1), datetime.min.time(), timezone.utc
        )

    def in_90(self, day: date) -> bool:
        return self.first_90 <= day <= self.as_of

    def in_30(self, day: date) -> bool:
        return self.first_30 <= day <= self.as_of


def is_active_on(sub: SubscriptionFacts, day: date) -> bool:
    """Active_Predicate (data dictionary 7.1): end inclusive, cancel date excluded."""
    return (
        sub.start_date <= day
        and (sub.end_date is None or sub.end_date >= day)
        and (sub.cancelled_at is None or sub.cancelled_at > day)
    )


def subscription_status(sub: SubscriptionFacts, as_of: date) -> str:
    """``subscriptions.status`` at ``A`` (data dictionary 7.3)."""
    if is_active_on(sub, as_of):
        return "active"
    if sub.cancelled_at is not None and sub.cancelled_at <= as_of:
        return "cancelled"
    return "expired"


def whole_months(start: date, end: date) -> int:
    m = (end.year - start.year) * 12 + end.month - start.month
    return max(0, m - (1 if end.day < start.day else 0))


def usage_score(points: int) -> Decimal:
    """``100 * points / (points + 60)`` in hundredths, half to even, clamped."""
    return hundredths(min(10000, div_round_half_even(10000 * points, points + USAGE_K)))


def login_frequency(login_30: int) -> Decimal:
    """Logins per week over the 30-day window, two decimals, half to even."""
    return hundredths(div_round_half_even(login_30 * 7 * 100, 30))


def last_login_days(as_of: date, last_login: date | None, signup: date) -> int:
    reference = last_login if last_login is not None else signup
    return min(LAST_LOGIN_DAYS_CAP, max(0, (as_of - reference).days))


def tenure_months(created_at: date, churned_at: date | None, as_of: date) -> int:
    end = min(churned_at if churned_at is not None else as_of, as_of)
    return min(TENURE_MONTHS_CAP, max(0, whole_months(created_at, end)))


def rule_v1(last_login: int, support_90: int, usage: Decimal) -> str:
    """Rule_V1 (``rule-v1``, D7 9.3): high is tested first, then medium."""
    if last_login > 30 or support_90 >= 8:
        return "high"
    if last_login > 14 or support_90 >= 4 or usage < 40:
        return "medium"
    return "low"


def latest_subscription(
    subs: Iterable[PricedSubscription],
) -> PricedSubscription | None:
    """Highest (``start_date``, numeric id)."""
    best: PricedSubscription | None = None
    for sub in subs:
        if best is None or (sub.start_date, sub.sequence) > (
            best.start_date,
            best.sequence,
        ):
            best = sub
    return best


def active_subscription(
    subs: Iterable[PricedSubscription], as_of: date
) -> PricedSubscription | None:
    """The row active on ``A``, by (``start_date`` DESC, numeric id DESC), or None."""
    return latest_subscription(s for s in subs if is_active_on(s, as_of))


def monthly_spend(subs: Sequence[PricedSubscription], as_of: date) -> Decimal:
    sub = active_subscription(subs, as_of)
    return sub.monthly_price if sub is not None else ZERO_MONEY


def contract_months(subs: Sequence[PricedSubscription]) -> int | None:
    sub = latest_subscription(subs)
    return sub.term_months if sub is not None else None


@dataclass
class EventAccumulator:
    """Per-customer event facts at ``A``; events dated after ``A`` are ignored."""

    windows: Windows
    last_login: date | None = None
    last_activity: date | None = None
    login_30: int = 0
    support_90: int = 0
    downgraded_30: int = 0
    weighted_30: dict[str, int] = field(default_factory=dict)

    def add(
        self, event_type: str, day: date, billing_action: str | None = None
    ) -> None:
        w = self.windows
        if day > w.as_of:
            return
        if self.last_activity is None or day > self.last_activity:
            self.last_activity = day
        if event_type == "login":
            if self.last_login is None or day > self.last_login:
                self.last_login = day
            if w.in_30(day):
                self.login_30 += 1
        elif event_type == "support_ticket":
            if w.in_90(day):
                self.support_90 += 1
        elif event_type == "billing_update":
            if billing_action == "downgraded" and w.in_30(day):
                self.downgraded_30 += 1
        if event_type in USAGE_WEIGHTS and w.in_30(day):
            self.weighted_30[event_type] = self.weighted_30.get(event_type, 0) + 1

    @property
    def usage_points(self) -> int:
        return sum(USAGE_WEIGHTS[t] * n for t, n in self.weighted_30.items())


@dataclass(frozen=True)
class DerivedCustomer:
    """The ``customer_metrics`` values and ``customers.status`` of one customer."""

    purchase_count: int
    total_spending: Decimal
    last_activity_date: date | None
    last_login_date: date | None
    login_frequency: Decimal
    support_requests: int
    usage_score: Decimal
    rule_churn_risk: str
    status: str


def customer_status(
    subs: Iterable[SubscriptionFacts],
    transactions: Iterable[TransactionFacts],
    events: EventAccumulator,
) -> str:
    """churned, at_risk or active at ``A`` (data dictionary 11.1)."""
    w = events.windows
    if not any(is_active_on(s, w.as_of) for s in subs):
        return "churned"
    failed = any(t.status == "failed" and w.in_30(t.day) for t in transactions)
    if failed or events.downgraded_30 > 0:
        return "at_risk"
    return "active"


def derive_customer(
    signup: date,
    subs: Sequence[SubscriptionFacts],
    transactions: Sequence[TransactionFacts],
    events: EventAccumulator,
) -> DerivedCustomer:
    """The only place that turns stored facts into metrics and status."""
    as_of = events.windows.as_of
    completed = [t for t in transactions if t.status == "completed" and t.day <= as_of]
    total = sum((t.amount for t in completed), ZERO_MONEY)
    usage = usage_score(events.usage_points)
    lld = last_login_days(as_of, events.last_login, signup)
    return DerivedCustomer(
        purchase_count=len(completed),
        total_spending=total,
        last_activity_date=events.last_activity,
        last_login_date=events.last_login,
        login_frequency=login_frequency(events.login_30),
        support_requests=events.support_90,
        usage_score=usage,
        rule_churn_risk=rule_v1(lld, events.support_90, usage),
        status=customer_status(subs, transactions, events),
    )
