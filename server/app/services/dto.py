"""Contract v1.1.0 output DTOs (design 12.2). Strict, frozen, extra keys forbidden.

Field sets equal the contract objects exactly (``tests/test_contract_dto_keys.py``
reads the frozen contract JSON). There is no ``churn_risk_source`` field: the
source is returned beside the DTO (FC-01 is not approved).
"""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from app.domain.constants import (
    DATE_PATTERN,
    ENTITY_ID_PATTERN,
    MASKED_EMAIL_PATTERN,
    TIMESTAMP_PATTERN,
)

Industry = Literal[
    "fintech", "healthcare", "retail", "manufacturing", "logistics", "education", "saas"
]
PlanTier = Literal["starter", "growth", "enterprise"]
Region = Literal["north_america", "europe", "apac", "middle_east"]
CustomerStatus = Literal["active", "at_risk", "churned"]
ChurnRisk = Literal["low", "medium", "high"]
ActivityEventType = Literal[
    "login",
    "logout",
    "page_view",
    "report_export",
    "dashboard_view",
    "api_call",
    "support_ticket",
    "billing_update",
    "feature_usage",
]
MetadataValue = str | int | float | bool | None

STRICT = ConfigDict(extra="forbid", frozen=True, strict=True)


class CustomerDTO(BaseModel):
    model_config = STRICT

    customer_id: str = Field(pattern=ENTITY_ID_PATTERN)
    company_name: str = Field(min_length=1, max_length=200)
    contact_name: str = Field(max_length=200)
    contact_email: str = Field(max_length=254, pattern=MASKED_EMAIL_PATTERN)
    industry: Industry
    plan_tier: PlanTier
    region: Region
    status: CustomerStatus
    churn_risk: ChurnRisk
    signup_date: str = Field(pattern=DATE_PATTERN)
    seats: int = Field(ge=0)
    tenure_months: int = Field(ge=0, le=600)
    monthly_spend: float = Field(ge=0, le=1_000_000)
    support_tickets_90d: int = Field(ge=0, le=1000)
    last_login_days: int = Field(ge=0, le=3650)
    contract_months: int = Field(ge=1, le=36)
    usage_score: float = Field(ge=0, le=100)


class SummaryDTO(BaseModel):
    model_config = STRICT

    customers: int = Field(ge=0)
    total_monthly_spend: float = Field(ge=0)
    avg_monthly_spend: float | None = Field(ge=0)
    avg_usage_score: float | None = Field(ge=0, le=100)
    by_status: dict[CustomerStatus, int]


class DateRangeDTO(BaseModel):
    model_config = STRICT

    start: str = Field(pattern=DATE_PATTERN)
    end: str = Field(pattern=DATE_PATTERN)


class CustomerMetricsOutput(BaseModel):
    model_config = STRICT

    filters: dict[str, str]
    date_range: DateRangeDTO | None
    limit: int = Field(ge=1, le=50)
    summary: SummaryDTO
    customers: list[CustomerDTO] = Field(max_length=50)


class ActivityEventDTO(BaseModel):
    model_config = STRICT

    user_id: str = Field(pattern=ENTITY_ID_PATTERN)
    event_type: ActivityEventType
    timestamp: str = Field(pattern=TIMESTAMP_PATTERN)
    metadata: dict[str, MetadataValue]


class ActivityLogsOutput(BaseModel):
    model_config = STRICT

    user_id: str = Field(pattern=ENTITY_ID_PATTERN)
    returned: int = Field(ge=0, le=50)
    event_counts: dict[ActivityEventType, int]
    events: list[ActivityEventDTO] = Field(max_length=50)
