"""Hand-built churn facts for tests without a database."""

from __future__ import annotations

from collections.abc import Iterable
from datetime import date
from decimal import Decimal

from app.domain.status_rules import Windows
from app.ml.facts import ActivityFacts, CustomerFacts, SubscriptionFact, TransactionFact

T = date(2026, 9, 24)
A = date(2026, 12, 23)


def sub(
    start: date,
    term: int = 1,
    price: str = "49.00",
    *,
    end: date | None = None,
    cancelled: date | None = None,
    seq: int = 1,
) -> SubscriptionFact:
    return SubscriptionFact(start, end, cancelled, seq, term, Decimal(price))


def txn(day: date, status: str = "completed", amount: str = "49.00") -> TransactionFact:
    return TransactionFact(Decimal(amount), day, status)


Event = (
    tuple[str, date]
    | tuple[str, date, str | None]
    | tuple[str, date, str | None, str | None]
)


def activity(cutoff: date, events: Iterable[Event] = ()) -> ActivityFacts:
    acc = ActivityFacts(Windows(cutoff))
    for event in events:
        acc.add(*event)
    return acc


def facts(
    cutoff: date = T,
    *,
    customer_id: str = "CUST-0001",
    created_at: date = date(2025, 1, 10),
    segment: str = "starter",
    industry: str = "retail",
    region: str = "europe",
    seats: int = 5,
    subscriptions: Iterable[SubscriptionFact] | None = None,
    transactions: Iterable[TransactionFact] = (),
    events: Iterable[Event] = (),
) -> CustomerFacts:
    subs = (
        tuple(subscriptions)
        if subscriptions is not None
        else (sub(date(2026, 9, 10), 1),)
    )
    return CustomerFacts(
        customer_id=customer_id,
        created_at=created_at,
        segment=segment,
        industry=industry,
        region=region,
        seats=seats,
        cutoff=cutoff,
        subscriptions=subs,
        transactions=tuple(transactions),
        activity=activity(cutoff, events),
    )
