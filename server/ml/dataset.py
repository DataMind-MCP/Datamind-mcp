"""Snapshot, eligibility and labels (P5-01, D8, ``docs/data/dataset.md`` 7).

* Snapshot_Date ``T`` comes from ``dataset_metadata`` and must equal
  ``as_of_date - 90 days``.
* Eligible: signed up on or before ``T - 30 days`` and a subscription active on
  ``T`` (Active_Predicate, judged on facts read at ``T``).
* ``churned_within_90d`` = 1 when ``churned_at`` is in ``(T, T + 90 days]``.
* Customers churned on or before ``T`` are excluded.

This module is the only reader of ``customers.churned_at``; the dates go into
labels and never into the Feature_Builder (Requirement 4.4).
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass
from datetime import date, timedelta
from typing import Any, Final

import psycopg

from app.domain.constants import (
    ELIGIBILITY_MIN_TENURE_DAYS,
    LABEL_HORIZON_DAYS,
    SNAPSHOT_OFFSET_DAYS,
)
from app.domain.status_rules import active_subscription
from app.ml.facts import CustomerFacts

SNAPSHOT_SQL: Final = (
    "SELECT as_of_date, snapshot_date, dataset_version, dataset_checksum, seed, "
    "generator_version, customer_count FROM dataset_metadata"
)
CHURN_DATES_SQL: Final = "SELECT id, churned_at FROM customers"


class DatasetError(Exception):
    """A snapshot or label rule does not hold. Fixed text, no data values."""


@dataclass(frozen=True)
class Snapshot:
    as_of_date: date
    snapshot_date: date
    dataset_version: str
    dataset_checksum: str
    seed: int
    generator_version: str
    customer_count: int


@dataclass(frozen=True)
class TrainingSet:
    snapshot: Snapshot
    facts: tuple[CustomerFacts, ...]  # eligible customers, numeric id order
    labels: tuple[int, ...]
    signed_up_after_t: int
    too_recent: int  # signed up after T - 30 days, on or before T
    churned_by_t: int
    customers_total: int

    @property
    def positives(self) -> int:
        return sum(self.labels)


def read_snapshot(conn: psycopg.Connection[Any]) -> Snapshot:
    rows = conn.execute(SNAPSHOT_SQL).fetchall()
    if len(rows) != 1:
        raise DatasetError("dataset_metadata must hold exactly one row")
    a, t, version, checksum, seed, generator, count = rows[0]
    if t != a - timedelta(days=SNAPSHOT_OFFSET_DAYS):
        raise DatasetError("snapshot_date is not as_of_date - 90 days")
    return Snapshot(
        a, t, str(version), str(checksum), int(seed), str(generator), int(count)
    )


def read_churn_dates(conn: psycopg.Connection[Any]) -> dict[str, date | None]:
    return {str(cid): churned for cid, churned in conn.execute(CHURN_DATES_SQL)}


def is_eligible(facts: CustomerFacts, snapshot_date: date) -> bool:
    if facts.cutoff != snapshot_date:
        raise DatasetError("facts were not read at the snapshot date")
    if facts.created_at > snapshot_date - timedelta(days=ELIGIBILITY_MIN_TENURE_DAYS):
        return False
    return active_subscription(facts.subscriptions, snapshot_date) is not None


def churn_label(churned_at: date | None, snapshot_date: date) -> int:
    if churned_at is None:
        return 0
    horizon_end = snapshot_date + timedelta(days=LABEL_HORIZON_DAYS)
    return 1 if snapshot_date < churned_at <= horizon_end else 0


def build_training_set(
    snapshot: Snapshot,
    facts_at_t: Mapping[str, CustomerFacts],
    churn_dates: Mapping[str, date | None],
) -> TrainingSet:
    """Eligible customers and labels; checks the label rules against the facts."""
    t = snapshot.snapshot_date
    eligible: list[CustomerFacts] = []
    labels: list[int] = []
    too_recent = churned_by_t = 0
    for cid, facts in facts_at_t.items():
        churned = churn_dates.get(cid)
        if cid not in churn_dates:
            raise DatasetError("a customer in the facts has no customers row")
        active = active_subscription(facts.subscriptions, t) is not None
        if churned is not None and churned <= t:
            if active:
                raise DatasetError("a customer churned on or before T is active on T")
            churned_by_t += 1
            continue
        if not active:
            raise DatasetError("a customer not churned by T has no subscription on T")
        if not is_eligible(facts, t):
            too_recent += 1
            continue
        eligible.append(facts)
        labels.append(churn_label(churned, t))
    return TrainingSet(
        snapshot=snapshot,
        facts=tuple(eligible),
        labels=tuple(labels),
        signed_up_after_t=len(churn_dates) - len(facts_at_t),
        too_recent=too_recent,
        churned_by_t=churned_by_t,
        customers_total=len(churn_dates),
    )
