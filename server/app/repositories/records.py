"""Raw_Records returned by the repositories (design 11.1). Internal only.

Frozen, slotted dataclasses. ``repr`` shows the class and the customer id (or
the event type) only, never an email, a name or metadata. They are never
serialised or logged; the services turn them into contract DTOs.
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass
from datetime import date, datetime
from decimal import Decimal
from typing import Literal

ChurnRiskSource = Literal["model", "rule"]


@dataclass(frozen=True, slots=True, repr=False)
class CustomerRecord:
    customer_id: str
    company_name: str
    contact_name: str
    contact_email: str
    industry: str
    plan_tier: str
    region: str
    status: str
    churn_risk: str
    churn_risk_source: ChurnRiskSource
    signup_date: date
    seats: int
    tenure_months: int
    monthly_spend: Decimal
    support_tickets_90d: int
    last_login_days: int
    contract_months: int
    usage_score: Decimal

    def __repr__(self) -> str:
        return f"CustomerRecord(customer_id={self.customer_id!r})"


@dataclass(frozen=True, slots=True)
class CustomerSummaryRecord:
    customers: int
    total_monthly_spend: Decimal
    avg_monthly_spend: Decimal | None
    avg_usage_score: Decimal | None
    by_status: Mapping[str, int]


# (start, end); either bound may be None (open-ended signup window).
DateWindow = tuple[date | None, date | None]


@dataclass(frozen=True, slots=True, repr=False)
class CustomerPage:
    customers: tuple[CustomerRecord, ...]
    summary: CustomerSummaryRecord
    filters: Mapping[str, str]
    date_range: DateWindow | None
    limit: int

    def __repr__(self) -> str:
        return f"CustomerPage(customers={len(self.customers)}, limit={self.limit})"


@dataclass(frozen=True, slots=True, repr=False)
class ActivityRecord:
    customer_id: str
    event_type: str
    timestamp: datetime
    metadata: Mapping[str, object]

    def __repr__(self) -> str:
        return f"ActivityRecord(event_type={self.event_type!r})"


@dataclass(frozen=True, slots=True, repr=False)
class ActivityPage:
    events: tuple[ActivityRecord, ...]
    event_counts: Mapping[str, int]
    limit: int

    def __repr__(self) -> str:
        return f"ActivityPage(events={len(self.events)}, limit={self.limit})"


@dataclass(frozen=True, slots=True)
class DatasetInfo:
    as_of_date: date
    dataset_version: str
    generator_version: str
    seed: int
    snapshot_date: date
    customer_count: int
    dataset_checksum: str
    generated_at: datetime
