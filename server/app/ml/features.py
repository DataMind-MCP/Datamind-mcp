"""Feature_Schema ``fs-1`` and the one Feature_Builder (P5-02, OD-P5-2, OD-P5-3).

``build_row`` turns the facts of one customer at a cut-off ``d`` into a feature
row; training calls it at ``T`` and serving at ``A`` (Requirement 3.3). The
allowlist, with source, time boundary and leakage assessment per feature, is
``docs/ml/features.md``; a test keeps that table equal to :data:`FEATURES`.

Every value comes from facts dated on or before ``d`` (``app.ml.facts``) and the
Status_Rules functions; nothing reads ``status``, ``churned_at``,
``customer_metrics``, ``churn_predictions`` or a label. Categorical values are
encoded as their index in the fixed contract vocabulary, ``-1`` when unknown
(an all-zero one-hot vector after preprocessing). ``NaN`` marks the two values
that can be undefined. Rows are plain tuples of floats and :func:`matrix` makes
a ``float64`` array: no pandas at runtime (OD-P5-11).
"""

from __future__ import annotations

import calendar
import math
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date
from typing import Final, Literal

import numpy as np
import numpy.typing as npt

from app.domain.constants import INDUSTRIES, PLAN_TIERS, REGIONS
from app.domain.status_rules import (
    PricedSubscription,
    Windows,
    active_subscription,
    last_login_days,
    tenure_months,
    usage_score,
)
from app.ml.facts import CustomerFacts

FEATURE_SCHEMA_VERSION: Final = "fs-1"
SHORT_HISTORY_DAYS: Final = 90
FeatureKind = Literal["categorical", "numeric"]


@dataclass(frozen=True)
class Feature:
    name: str
    kind: FeatureKind
    vocabulary: tuple[str, ...] = ()


FEATURES: Final[tuple[Feature, ...]] = (
    Feature("segment", "categorical", PLAN_TIERS),
    Feature("industry", "categorical", INDUSTRIES),
    Feature("region", "categorical", REGIONS),
    Feature("seats", "numeric"),
    Feature("history_days", "numeric"),
    Feature("short_history", "numeric"),
    Feature("tenure_months", "numeric"),
    Feature("contract_months", "numeric"),
    Feature("monthly_price", "numeric"),
    Feature("days_to_renewal", "numeric"),
    Feature("purchase_count", "numeric"),
    Feature("total_spending", "numeric"),
    Feature("failed_payments_90d", "numeric"),
    Feature("failed_payment_share", "numeric"),
    Feature("downgrades_90d", "numeric"),
    Feature("support_tickets_90d", "numeric"),
    Feature("high_priority_tickets_90d", "numeric"),
    Feature("logins_30d", "numeric"),
    Feature("last_login_days", "numeric"),
    Feature("usage_score", "numeric"),
    Feature("feature_usage_30d", "numeric"),
    Feature("days_since_last_activity", "numeric"),
)
FEATURE_NAMES: Final = tuple(f.name for f in FEATURES)
CATEGORICAL_INDICES: Final = tuple(
    i for i, f in enumerate(FEATURES) if f.kind == "categorical"
)
NUMERIC_INDICES: Final = tuple(i for i, f in enumerate(FEATURES) if f.kind == "numeric")

FeatureRow = tuple[float, ...]


class NotScorableError(ValueError):
    """The customer has no subscription active on the cut-off date."""


def add_months(day: date, months: int) -> date:
    """``day`` plus whole calendar months; the day is clamped to the month length."""
    total = day.year * 12 + day.month - 1 + months
    year, month0 = divmod(total, 12)
    last = calendar.monthrange(year, month0 + 1)[1]
    return date(year, month0 + 1, min(day.day, last))


def _code(value: str, vocabulary: tuple[str, ...]) -> float:
    return float(vocabulary.index(value)) if value in vocabulary else -1.0


def scorable_subscription(facts: CustomerFacts) -> PricedSubscription | None:
    return active_subscription(facts.subscriptions, facts.cutoff)


def is_scorable(facts: CustomerFacts) -> bool:
    return scorable_subscription(facts) is not None


def build_row(facts: CustomerFacts) -> FeatureRow:
    """The ``fs-1`` row of one customer at ``facts.cutoff`` (schema order)."""
    d = facts.cutoff
    sub = scorable_subscription(facts)
    if sub is None:
        raise NotScorableError("no subscription is active on the cut-off date")
    w = Windows(d)
    txns = [t for t in facts.transactions if t.day <= d]
    completed = [t for t in txns if t.status == "completed"]
    failed_all = sum(1 for t in txns if t.status == "failed")
    acc = facts.activity.events
    history = max(0, (d - facts.created_at).days)
    renewal = add_months(sub.start_date, sub.term_months)
    row = (
        _code(facts.segment, PLAN_TIERS),
        _code(facts.industry, INDUSTRIES),
        _code(facts.region, REGIONS),
        float(facts.seats),
        float(history),
        1.0 if history < SHORT_HISTORY_DAYS else 0.0,
        float(tenure_months(facts.created_at, None, d)),
        float(sub.term_months),
        float(sub.monthly_price),
        float(max(0, (renewal - d).days)),
        float(len(completed)),
        float(sum(t.amount for t in completed)),
        float(sum(1 for t in txns if t.status == "failed" and w.in_90(t.day))),
        failed_all / len(txns) if txns else math.nan,
        float(facts.activity.downgrades_90),
        float(acc.support_90),
        float(facts.activity.high_priority_tickets_90),
        float(acc.login_30),
        float(last_login_days(d, acc.last_login, facts.created_at)),
        float(usage_score(acc.usage_points)),
        float(facts.activity.feature_usage_30),
        float((d - acc.last_activity).days) if acc.last_activity else math.nan,
    )
    assert len(row) == len(FEATURES)
    return row


def matrix(rows: Sequence[FeatureRow]) -> npt.NDArray[np.float64]:
    """Rows as a ``float64`` array, shape ``(len(rows), len(FEATURES))``."""
    data = np.asarray(rows, dtype=np.float64)
    return data.reshape(len(rows), len(FEATURES))
