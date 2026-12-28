"""Mapping documents (REST 1.2.0 ``MappingDocument``) and the semantic constants.

The two tool contracts (MCP 1.3.0 ``describe_data_source`` and
``analyze_metric``) are in :mod:`app.models.contract` with the other tools.

A mapping says where each DataMind business field lives in a source. Nothing
here touches a database. Physical names stay inside the mapping and the query
compilers; the tool results carry business names, aggregates and fixed codes
only.
"""

from __future__ import annotations

import re
from datetime import date
from typing import Annotated, Any, Final, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator


from app.domain.semantic import CAPABILITIES as CAPABILITIES  # noqa: F401
from app.domain.semantic import CONCEPT_FIELD as CONCEPT_FIELD  # noqa: F401
from app.domain.semantic import CONCEPTS as CONCEPTS  # noqa: F401
from app.domain.semantic import DEFAULT_GROUPS as DEFAULT_GROUPS  # noqa: F401
from app.domain.semantic import MAX_GROUPS as MAX_GROUPS  # noqa: F401
from app.domain.semantic import METRICS as METRICS  # noqa: F401
from app.domain.semantic import TIME_ZONE as TIME_ZONE  # noqa: F401
from app.domain.semantic import Capability as Capability  # noqa: F401
from app.domain.semantic import Concept as Concept  # noqa: F401
from app.domain.semantic import GroupBy as GroupBy  # noqa: F401
from app.domain.semantic import Metric as Metric  # noqa: F401
from app.domain.semantic import Period as Period  # noqa: F401
from app.domain.semantic import QualityCode as QualityCode  # noqa: F401
from app.domain.semantic import UnavailableReason as UnavailableReason  # noqa: F401

LOOSE: Final = ConfigDict(extra="forbid", frozen=True, populate_by_name=True)

CONCEPT_FIELDS: Final[dict[str, tuple[str, ...]]] = {
    "customer": (
        "company_name",
        "contact_name",
        "contact_email",
        "plan_tier",
        "industry",
        "region",
        "status",
        "signup_at",
        "seats",
        "churned_at",
        "last_login_at",
        "usage_score",
        "support_tickets_90d",
        "churn_risk",
    ),
    "subscription": (
        "start_at",
        "end_at",
        "monthly_price",
        "term_months",
        "status",
        "subscription_type",
    ),
    "transaction": ("amount", "occurred_at", "status", "subscription_id"),
    "payment": ("amount", "paid_at", "status", "method"),
    "activity_event": ("event_type", "occurred_at"),
}
SEMANTIC_TYPES = Literal[
    "id",
    "text",
    "email",
    "integer",
    "number",
    "money",
    "boolean",
    "date",
    "timestamp",
    "enum",
]
FIELD_PATH: Final = r"^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*){0,7}$"
VALUE: Final = re.compile(r"^[a-z][a-z0-9_]{0,47}$")
Path = Annotated[str, Field(min_length=1, max_length=128, pattern=FIELD_PATH)]

# DataMind values each enum field may map to (the value-map targets).
ENUM_TARGETS: Final[dict[str, frozenset[str]]] = {
    "customer.plan_tier": frozenset({"starter", "growth", "enterprise"}),
    "customer.industry": frozenset(
        {
            "fintech",
            "healthcare",
            "retail",
            "manufacturing",
            "logistics",
            "education",
            "saas",
        }
    ),
    "customer.region": frozenset({"north_america", "europe", "apac", "middle_east"}),
    "customer.status": frozenset({"active", "at_risk", "churned"}),
    "customer.churn_risk": frozenset({"low", "medium", "high"}),
    "subscription.status": frozenset({"active", "cancelled", "expired"}),
    "subscription.subscription_type": frozenset({"monthly", "annual", "multi_year"}),
    "transaction.status": frozenset({"completed", "refunded", "failed"}),
    "payment.status": frozenset({"completed", "refunded", "failed"}),
    "activity_event.event_type": frozenset(
        {
            "login",
            "logout",
            "page_view",
            "report_export",
            "dashboard_view",
            "api_call",
            "support_ticket",
            "billing_update",
            "feature_usage",
        }
    ),
}


class FieldMap(BaseModel):
    model_config = LOOSE
    path: Path
    type: SEMANTIC_TYPES
    optional: bool = False
    pii: bool = False
    valueMap: dict[Annotated[str, Field(max_length=200)], str] | None = None
    scale: Literal[1, 10, 100, 1000] | None = None
    timeZone: (
        Annotated[str, Field(min_length=1, max_length=64, pattern=TIME_ZONE)] | None
    ) = None

    @field_validator("valueMap")
    @classmethod
    def _values(cls, value: dict[str, str] | None) -> dict[str, str] | None:
        if value is not None:
            if len(value) > 500 or not all(VALUE.match(v) for v in value.values()):
                raise ValueError(
                    "value maps hold at most 500 lowercase DataMind values"
                )
        return value


class Derive(BaseModel):
    model_config = LOOSE
    derive: Literal[
        "status_rules",
        "rule_v1_churn_risk",
        "tenure_months",
        "last_login_days",
        "support_tickets_90d",
        "usage_score",
    ]


class RelationRef(BaseModel):
    model_config = LOOSE
    schema_: (
        Annotated[str, Field(pattern=r"^[A-Za-z_][A-Za-z0-9_$-]{0,62}$")] | None
    ) = Field(alias="schema")
    name: Annotated[str, Field(min_length=1, max_length=128)]

    @field_validator("name")
    @classmethod
    def _name(cls, value: str) -> str:
        if any(ord(ch) < 0x20 for ch in value) or "." in value or "$" in value:
            raise ValueError("invalid relation name")
        return value

    def key(self) -> tuple[str | None, str]:
        return (self.schema_, self.name)


class CustomerLink(BaseModel):
    model_config = LOOSE
    path: Path


class Relationships(BaseModel):
    model_config = LOOSE
    customer: CustomerLink | None = None


class ConceptMap(BaseModel):
    model_config = LOOSE
    relation: RelationRef
    primaryKey: Path
    relationships: Relationships | None = None
    fields: dict[str, FieldMap | Derive] = Field(min_length=1)

    def field(self, name: str) -> FieldMap | None:
        found = self.fields.get(name)
        return found if isinstance(found, FieldMap) else None

    @property
    def customer_link(self) -> str | None:
        rel = self.relationships
        return rel.customer.path if rel and rel.customer else None


class History(BaseModel):
    model_config = LOOSE
    earliest: date | None
    latest: date | None
    maxRangeDays: Annotated[int, Field(ge=1, le=365)]


class AsOf(BaseModel):
    model_config = LOOSE
    policy: Literal["request_time", "mapped_field"]
    field: Annotated[str, Field(pattern=CONCEPT_FIELD)] | None
    timeZone: Annotated[str, Field(min_length=1, max_length=64, pattern=TIME_ZONE)]
    timestampFields: Annotated[
        list[Annotated[str, Field(pattern=CONCEPT_FIELD)]],
        Field(min_length=1, max_length=20),
    ]
    history: History

    @model_validator(mode="after")
    def _field(self) -> AsOf:
        if (self.policy == "mapped_field") != (self.field is not None):
            raise ValueError("mapped_field needs a field; request_time takes none")
        return self


class Concepts(BaseModel):
    model_config = LOOSE
    customer: ConceptMap
    subscription: ConceptMap | None = None
    transaction: ConceptMap | None = None
    payment: ConceptMap | None = None
    activity_event: ConceptMap | None = None

    def get(self, concept: str) -> ConceptMap | None:
        found = getattr(self, concept, None)
        return found if isinstance(found, ConceptMap) else None


class MappingDocument(BaseModel):
    model_config = LOOSE
    mappingSchema: Literal[1]
    asOf: AsOf
    currency: Annotated[str, Field(pattern=r"^[A-Z]{3}$")]
    concepts: Concepts

    @model_validator(mode="after")
    def _fields(self) -> MappingDocument:
        for concept in CONCEPTS:
            mapped = self.concepts.get(concept)
            if mapped is None:
                continue
            unknown = set(mapped.fields) - set(CONCEPT_FIELDS[concept])
            if unknown:
                raise ValueError(f"unknown {concept} field")
        return self

    def field(self, ref: str) -> tuple[ConceptMap, FieldMap] | None:
        concept, _, name = ref.partition(".")
        mapped = self.concepts.get(concept)
        if mapped is None:
            return None
        found = mapped.field(name)
        return (mapped, found) if found else None


def parse_mapping(data: Any) -> MappingDocument:
    return MappingDocument.model_validate(data)
