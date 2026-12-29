"""Raw facts of one customer at a cut-off date (Phase 5, design 3).

The Facts_Reader (``app.repositories.features``) builds these from rows dated on
or before the cut-off ``d`` only. A subscription's ``end_date`` or
``cancelled_at`` later than ``d`` is hidden (``None``) before it gets here, so
the Active_Predicate at ``d`` is exact and no later date is visible (D8
controls 1 and 2). Nothing here knows ``status``, ``churned_at``,
``customer_metrics`` or a label.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date
from decimal import Decimal
from typing import Final

from app.domain.status_rules import EventAccumulator, Windows

EXCLUDED_BILLING_ACTION: Final = "cancelled"  # D8 control 2


@dataclass(frozen=True)
class SubscriptionFact:
    start_date: date
    end_date: date | None
    cancelled_at: date | None
    sequence: int
    term_months: int
    monthly_price: Decimal


@dataclass(frozen=True)
class TransactionFact:
    amount: Decimal
    day: date
    status: str


@dataclass
class ActivityFacts:
    """Event facts at the cut-off: the Status_Rules accumulator plus three counts.

    Events dated after the cut-off and ``billing_update`` events whose
    ``billing_action`` is ``cancelled`` are ignored.
    """

    windows: Windows
    events: EventAccumulator = field(init=False)
    downgrades_90: int = 0
    high_priority_tickets_90: int = 0
    feature_usage_30: int = 0

    def __post_init__(self) -> None:
        self.events = EventAccumulator(self.windows)

    def add(
        self,
        event_type: str,
        day: date,
        billing_action: str | None = None,
        priority: str | None = None,
    ) -> None:
        w = self.windows
        if day > w.as_of:
            return
        if event_type == "billing_update" and billing_action == EXCLUDED_BILLING_ACTION:
            return
        self.events.add(event_type, day, billing_action)
        if event_type == "billing_update" and billing_action == "downgraded":
            if w.in_90(day):
                self.downgrades_90 += 1
        elif event_type == "support_ticket" and priority == "high":
            if w.in_90(day):
                self.high_priority_tickets_90 += 1
        elif event_type == "feature_usage" and w.in_30(day):
            self.feature_usage_30 += 1


@dataclass(frozen=True)
class CustomerFacts:
    customer_id: str
    created_at: date
    segment: str
    industry: str
    region: str
    seats: int
    cutoff: date
    subscriptions: tuple[SubscriptionFact, ...]
    transactions: tuple[TransactionFact, ...]
    activity: ActivityFacts
