"""Semantic-layer constants of MCP contract 1.3.0 (standard library only).

Shared by the contract models (``app.models.contract``) and the semantic layer
(``app.semantic``), so the contract models keep depending on the domain only.
"""

from __future__ import annotations

from typing import Final, Literal

CONCEPTS: Final = (
    "customer",
    "subscription",
    "transaction",
    "payment",
    "activity_event",
)
Concept = Literal[
    "customer", "subscription", "transaction", "payment", "activity_event"
]
CAPABILITIES: Final = (
    "customer.list",
    "customer.segment_compare",
    "revenue.by_period",
    "transaction.analysis",
    "subscription.mrr",
    "activity.trend",
    "support.trend",
    "churn.rule_bands",
    "churn.prediction",
    "data_quality",
)
Capability = Literal[
    "customer.list",
    "customer.segment_compare",
    "revenue.by_period",
    "transaction.analysis",
    "subscription.mrr",
    "activity.trend",
    "support.trend",
    "churn.rule_bands",
    "churn.prediction",
    "data_quality",
]
METRICS: Final = (
    "customer_count",
    "active_customers",
    "churned_customers",
    "revenue",
    "transaction_count",
    "transaction_amount",
    "mrr",
    "event_count",
    "active_accounts",
    "support_tickets",
)
Metric = Literal[
    "customer_count",
    "active_customers",
    "churned_customers",
    "revenue",
    "transaction_count",
    "transaction_amount",
    "mrr",
    "event_count",
    "active_accounts",
    "support_tickets",
]
GroupBy = Literal["period", "plan_tier", "region", "industry", "status", "event_type"]
Period = Literal["day", "week", "month", "quarter"]
QualityCode = Literal[
    "unmapped_values",
    "null_values",
    "orphan_rows",
    "excluded_rows",
    "duplicate_keys",
    "unverified_check",
    "partial_discovery",
    "outside_history",
]
UnavailableReason = Literal[
    "capability_unavailable",
    "unsupported_grouping",
    "unsupported_filter",
    "outside_history",
]
MAX_GROUPS: Final = 50
DEFAULT_GROUPS: Final = 24
CONCEPT_FIELD: Final = (
    r"^(customer|subscription|transaction|payment|activity_event)"
    r"\.[a-z][a-z0-9_]{0,47}$"
)
TIME_ZONE: Final = r"^(UTC|[A-Za-z]+(/[A-Za-z0-9_+-]+){1,2})$"
