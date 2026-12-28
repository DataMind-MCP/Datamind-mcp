"""Capability catalogue: which analyses a mapping supports and what is missing.

Every metric and dimension is gated by a capability whose required business
fields must be mapped. ``churn.prediction`` is never available for an
external source (D3 amendment): the internal model was trained on the internal
feature schema only.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Final

from app.semantic.model import CAPABILITIES, MappingDocument

# Capability -> alternatives; each alternative is a tuple of required fields.
REQUIREMENTS: Final[dict[str, tuple[tuple[str, ...], ...]]] = {
    "customer.list": ((),),
    "customer.segment_compare": (
        ("customer.plan_tier",),
        ("customer.region",),
        ("customer.industry",),
        ("customer.status",),
    ),
    "revenue.by_period": (
        ("transaction.amount", "transaction.occurred_at"),
        ("payment.amount", "payment.paid_at"),
    ),
    "transaction.analysis": (("transaction.amount", "transaction.occurred_at"),),
    "subscription.mrr": (("subscription.monthly_price", "subscription.start_at"),),
    "activity.trend": (("activity_event.event_type", "activity_event.occurred_at"),),
    "support.trend": (("activity_event.event_type", "activity_event.occurred_at"),),
    "churn.rule_bands": (
        ("customer.churn_risk",),
        (
            "customer.last_login_at",
            "customer.support_tickets_90d",
            "customer.usage_score",
        ),
    ),
    "data_quality": ((),),
}

METRIC_CAPABILITY: Final[dict[str, str]] = {
    "customer_count": "customer.list",
    "active_customers": "customer.list",
    "churned_customers": "customer.list",
    "revenue": "revenue.by_period",
    "transaction_count": "transaction.analysis",
    "transaction_amount": "transaction.analysis",
    "mrr": "subscription.mrr",
    "event_count": "activity.trend",
    "active_accounts": "activity.trend",
    "support_tickets": "support.trend",
}


@dataclass(frozen=True)
class CapabilityState:
    id: str
    available: bool
    missing: tuple[str, ...]


def _mapped(mapping: MappingDocument, ref: str) -> bool:
    return mapping.field(ref) is not None


def _support_values(mapping: MappingDocument) -> bool:
    found = mapping.field("activity_event.event_type")
    if not found:
        return False
    value_map = found[1].valueMap
    # Without a value map the source values are taken as DataMind values.
    return value_map is None or "support_ticket" in value_map.values()


def evaluate(
    mapping: MappingDocument | None, *, external: bool
) -> list[CapabilityState]:
    """Every capability exactly once, in the contract order."""
    out: list[CapabilityState] = []
    for cap in CAPABILITIES:
        if cap == "churn.prediction":
            out.append(CapabilityState(cap, False, ()))
            continue
        if mapping is None:
            out.append(CapabilityState(cap, False, ()))
            continue
        alternatives = REQUIREMENTS[cap]
        best: tuple[str, ...] | None = None
        for fields in alternatives:
            missing = tuple(f for f in fields if not _mapped(mapping, f))
            if not missing:
                best = ()
                break
            if best is None or len(missing) < len(best):
                best = missing
        available = best == ()
        if cap == "support.trend" and available and not _support_values(mapping):
            available, best = False, ("activity_event.event_type",)
        out.append(CapabilityState(cap, available, () if available else (best or ())))
    return out


def available_ids(states: list[CapabilityState]) -> list[str]:
    return [s.id for s in states if s.available]


def legacy_profile(mapping: MappingDocument) -> bool:
    """Complete enough for the four original tools (Legacy_Profile).

    The original tools require every customer field of their strict results,
    so external sources are served through the semantic tools only in this
    release; ``get_customer_metrics`` and ``search_activity_logs`` stay with the
    internal stores (decision record: Legacy_Profile backends not enabled).
    """
    return False
