"""Content of the three D4 resources (P4-05, OD-4, OD-8).

* ``datamind://schema/postgresql``: the business fields the tools expose, with
  their source columns and rules (data dictionary 6.1, D7), the allowed filter
  values, the summary and ordering rules, and from ``dataset_metadata`` the
  As_Of_Date, Dataset_Version and customer count, plus the active ``churn_risk``
  source (``rule``, Rule_V1: no model is active in Phase 4).
* ``datamind://schema/mongodb``: the activity event fields the tool exposes, the
  nine event types with their metadata keys (D6), the timestamp rules and the
  ``user_id`` to ``customer_id`` mapping (D5).
* ``datamind://models/churn/metadata``: exactly ``{"status":"not_trained"}``
  while no verified model is active; with one (Phase 5, OD-P5-15) its public
  Model_Metadata plus ``"status": "active"``. No invented value.

With an active model the PostgreSQL text names the model as the ``churn_risk``
source for the customers it scored and Rule_V1 for the others.

No text holds a credential, host, port, internal role name or data row. The
source columns are checked against the committed migration and validator files
by tests, so the text cannot drift from the schema.
"""

from __future__ import annotations

import json
from collections.abc import Mapping
from typing import Any, Final

from app.domain.constants import (
    BILLING_ACTIONS,
    CHANNELS,
    CUSTOMER_FILTER_VALUES,
    DEFAULT_ACTIVITY_LIMIT,
    DEFAULT_CUSTOMER_LIMIT,
    EVENT_TYPES,
    MAX_DATE_RANGE_DAYS,
    MAX_TOOL_LIMIT,
    METADATA_KEY_MAX,
    METADATA_STRING_MAX,
    PRIORITIES,
)
from app.repositories.records import DatasetInfo

MODEL_METADATA_NOT_TRAINED: Final = json.dumps(
    {"status": "not_trained"}, separators=(",", ":")
)


def render_model_metadata(public: Mapping[str, Any] | None) -> str:
    """``{"status":"not_trained"}`` without a model, else its public metadata.

    The public view (``app.ml.artifact.public_metadata``) holds every metadata
    field plus ``"status": "active"`` and no file path (OD-P5-15).
    """
    if public is None:
        return MODEL_METADATA_NOT_TRAINED
    return json.dumps(public, sort_keys=True, separators=(",", ":"))


# (contract field, source column, rule); data dictionary 6.1 and D7 9.1.
CUSTOMER_FIELDS: Final[tuple[tuple[str, str, str], ...]] = (
    ("customer_id", "customers.id", "CUST- plus at least four digits"),
    ("company_name", "customers.name", "account or company name, 1 to 200 characters"),
    ("contact_name", "customers.contact_name", "given name and last initial"),
    ("contact_email", "customers.email", "masked: first character, ***@, domain"),
    ("industry", "customers.industry", "one of the industry filter values"),
    ("plan_tier", "customers.segment", "starter, growth or enterprise"),
    ("region", "customers.region", "one of the region filter values"),
    ("status", "customers.status", "active, at_risk or churned at the as-of date"),
    (
        "churn_risk",
        "customer_metrics.rule_churn_risk",
        "Rule_V1 business rule (low, medium, high); a model value from "
        "churn_predictions.churn_risk only once a trained model is active",
    ),
    ("signup_date", "customers.created_at", "UTC date"),
    ("seats", "customers.seats", "integer, 0 or more"),
    (
        "tenure_months",
        "customers.created_at",
        "whole months to the as-of date, 0 to 600",
    ),
    (
        "monthly_spend",
        "subscriptions.monthly_price",
        "price of the subscription active on the as-of date, 0 when none",
    ),
    (
        "support_tickets_90d",
        "customer_metrics.support_requests",
        "support tickets in the 90 days up to the as-of date",
    ),
    (
        "last_login_days",
        "customer_metrics.last_login_date",
        "days since the latest login (or signup), 0 to 3650",
    ),
    (
        "contract_months",
        "subscriptions.term_months",
        "term of the most recent subscription: 1, 12, 24 or 36",
    ),
    (
        "usage_score",
        "customer_metrics.usage_score",
        "engagement index 0 to 100 over 30 days",
    ),
)

# Metadata keys per event type (D6, data dictionary 12.2).
EVENT_METADATA: Final[dict[str, str]] = {
    "login": "channel",
    "logout": "channel",
    "page_view": "channel",
    "report_export": "channel",
    "dashboard_view": "channel",
    "api_call": "channel",
    "feature_usage": "feature, channel",
    "support_ticket": "ticket_category, priority",
    "billing_update": "billing_action; for purchase also transaction_id and amount",
}


def _values(values: tuple[str, ...]) -> str:
    return ", ".join(f"`{v}`" for v in values)


RULE_SOURCE_LINE: Final = (
    "- Active `churn_risk` source: `rule` (Rule_V1, an operational business "
    "rule). No trained churn model is active."
)


def churn_source_line(model_version: str | None) -> str:
    if model_version is None:
        return RULE_SOURCE_LINE
    return (
        f"- Active `churn_risk` source: `model` (`{model_version}`, trained on "
        "synthetic data) for every customer it scored; Rule_V1, an operational "
        "business rule, for every other customer (for example customers who had "
        "already churned). Model bands are operational categories, not "
        "calibrated risk levels."
    )


def render_postgres_schema(info: DatasetInfo, model_version: str | None = None) -> str:
    lines = [
        "# DataMind business data (PostgreSQL)",
        "",
        "All data is synthetic. Every time-relative field is computed at the "
        "dataset as-of date, not the current date.",
        "",
        f"- As-of date: `{info.as_of_date.isoformat()}`",
        f"- Dataset version: `{info.dataset_version}`",
        f"- Customers: {info.customer_count}",
        churn_source_line(model_version),
        "",
        "## Customer fields (`get_customer_metrics`)",
        "",
        "| Field | Source column | Rule |",
        "|---|---|---|",
        *(f"| `{f}` | `{c}` | {r} |" for f, c, r in CUSTOMER_FIELDS),
        "",
        "## Filters (exact values only)",
        "",
        *(f"- `{key}`: {_values(v)}" for key, v in CUSTOMER_FILTER_VALUES.items()),
        "",
        "## Rules",
        "",
        "- Rows are ordered by customer id (numeric part ascending).",
        f"- `limit` is 1 to {MAX_TOOL_LIMIT}; the default is {DEFAULT_CUSTOMER_LIMIT}.",
        "- `summary` covers every matching customer before `limit`: count, total "
        "and average monthly spend, average usage score (null when nothing "
        "matches) and counts by status.",
        "- `date_range` filters the signup date. `start` and `end` are each "
        f"optional and inclusive; with both, at most {MAX_DATE_RANGE_DAYS} days.",
        "- Status: `churned` has no active subscription; `at_risk` has an active "
        "subscription plus a failed payment or downgrade in the last 30 days; "
        "`active` is every other customer. Inactive (not a status) means not "
        "churned and `last_login_days` above 30.",
        "- Rule_V1: high if `last_login_days` > 30 or `support_tickets_90d` >= 8; "
        "medium if `last_login_days` > 14 or `support_tickets_90d` >= 4 or "
        "`usage_score` < 40; otherwise low.",
        "- `contact_email` and `contact_name` are minimised before they leave the "
        "server.",
    ]
    return "\n".join(lines) + "\n"


def render_mongo_schema() -> str:
    lines = [
        "# DataMind activity data (MongoDB)",
        "",
        "Collection `activity_events`, read by `search_activity_logs`. All data is "
        "synthetic.",
        "",
        "## Event fields",
        "",
        "| Field | Rule |",
        "|---|---|",
        "| `user_id` | the business customer id, the same value as `customer_id` "
        "of `get_customer_metrics` (stored as `customer_id`) |",
        "| `event_type` | one of the nine event types below |",
        "| `timestamp` | UTC, ISO-8601 ending in `Z` |",
        f"| `metadata` | flat object: keys at most {METADATA_KEY_MAX} characters; "
        f"values are strings (at most {METADATA_STRING_MAX} characters), numbers, "
        "booleans or null |",
        "",
        "## Event types and metadata keys",
        "",
        "| Event type | Metadata |",
        "|---|---|",
        *(f"| `{t}` | {EVENT_METADATA[t]} |" for t in EVENT_TYPES),
        "",
        f"- `channel`: {_values(CHANNELS)}. `priority`: {_values(PRIORITIES)}.",
        f"- `billing_action`: {_values(BILLING_ACTIONS)}.",
        "",
        "## Rules",
        "",
        "- Events are ordered newest first.",
        "- `returned` is the number of events in the answer; `event_counts` counts "
        "every matching event by type.",
        f"- `limit` is 1 to {MAX_TOOL_LIMIT}; the default is {DEFAULT_ACTIVITY_LIMIT}.",
        "- Without `timestamp_range` (or with `{}`), history runs to the end of the "
        "as-of date. A given `start` or `end` applies on its own; a bound without "
        "an offset is UTC.",
        "- Internal event ids are never returned.",
    ]
    return "\n".join(lines) + "\n"
