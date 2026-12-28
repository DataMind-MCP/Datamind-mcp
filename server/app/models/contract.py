"""Contract v1.1.0 models: the single definition of every tool shape (P4-01).

Arguments and results of the four contract tools, mirroring
``docs/contracts/mcp-tool-contract.json`` field by field (names, enums, lengths,
ranges, patterns). Every model is strict (no coercion), frozen and refuses
unknown keys. ``app.services.dto`` re-exports the result models, so the Phase 3
services and the advertised MCP ``outputSchema`` share one definition.

Conventions (design 3.2):

* An optional contract property is declared with :func:`omittable`. It may be
  absent; an explicit ``null`` is refused, and the JSON schema has no ``null``
  branch and no ``default``. Read optional values with
  ``model_dump(exclude_unset=True)``, never by attribute (an unset attribute
  holds ``None``).
* A required, nullable result property (``date_range``, the averages, the domain
  ``topic``) is ``T | None`` with no default, so it is always emitted.
* Models whose properties are all optional (:class:`CustomerFilters`,
  :class:`DateRange`, :class:`TimestampRange`) drop unset keys when dumped.

No model carries ``churn_risk_source`` (FC-01), ``event_id``, ``not_scorable``
(FC-04) or any other field outside the contract. The ``predict_churn`` models
exist for P5-09; nothing registers that tool before a trained model exists (D3).
"""

from __future__ import annotations

import re
from datetime import date, datetime, timedelta, timezone
from typing import Annotated, Any, Literal

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    SerializationInfo,
    SerializerFunctionWrapHandler,
    model_serializer,
    model_validator,
)

from app.domain.constants import (
    DATE_PATTERN,
    ENTITY_ID_PATTERN,
    MASKED_EMAIL_PATTERN,
    MAX_DATE_RANGE_DAYS,
    MAX_TOOL_LIMIT,
    METADATA_KEY_MAX,
    METADATA_STRING_MAX,
    TIMESTAMP_PATTERN,
)
from app.domain.semantic import (
    CAPABILITIES,
    CONCEPT_FIELD,
    CONCEPTS,
    DEFAULT_GROUPS,
    MAX_GROUPS,
    TIME_ZONE,
    Capability,
    Concept,
    GroupBy,
    Metric,
    Period,
    QualityCode,
    UnavailableReason,
)

STRICT = ConfigDict(extra="forbid", frozen=True, strict=True)

MAX_CHURN_BATCH_SIZE = 50
MAX_DOMAIN_MATCHES = 5
MAX_QUERY_CHARS = 500
MAX_TITLE_CHARS = 200
MAX_CONTENT_CHARS = 2000

# --- enumerations (contract constants) -------------------------------------------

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
DomainTopic = Literal["churn", "schema", "metrics", "guardrails"]
ErrorCode = Literal[
    "INVALID_TOOL_ARGUMENTS",
    "FORBIDDEN_ROLE",
    "UNKNOWN_TOOL",
    "UNAUTHORIZED",
    "TOOL_FAILED",
]

EntityId = Annotated[str, Field(pattern=ENTITY_ID_PATTERN)]
IsoDate = Annotated[str, Field(pattern=DATE_PATTERN)]
IsoTimestamp = Annotated[str, Field(pattern=TIMESTAMP_PATTERN)]
Limit = Annotated[int, Field(ge=1, le=MAX_TOOL_LIMIT)]
# JSON's largest exact integer (2**53 - 1), the contract's bound for counts.
MAX_SAFE_INTEGER = 9007199254740991
SafeCount = Annotated[int, Field(ge=0, le=MAX_SAFE_INTEGER)]
MetadataValue = (
    Annotated[str, Field(max_length=METADATA_STRING_MAX)] | int | float | bool | None
)


def _drop_default(schema: dict[str, Any]) -> None:
    schema.pop("default", None)


def omittable(description: str | None = None, **constraints: Any) -> Any:
    """An optional property: may be absent, never ``null`` (design 3.2).

    Returns ``Any`` on purpose: the ``None`` default only marks the property as
    not required; validation never accepts ``None`` as input.
    """
    return Field(
        default=None,
        description=description,
        json_schema_extra=_drop_default,
        **constraints,
    )


class _OmitUnset(BaseModel):
    """Base for models whose properties are all optional: unset keys are omitted."""

    model_config = STRICT

    @model_serializer(mode="wrap")
    def _omit_unset(
        self, handler: SerializerFunctionWrapHandler, info: SerializationInfo
    ) -> dict[str, Any]:
        data: dict[str, Any] = handler(self)
        return {k: v for k, v in data.items() if k in self.model_fields_set}


# --- shared objects ----------------------------------------------------------------


class CustomerFilters(_OmitUnset):
    """``filter_params`` (arguments) and the echoed ``filters`` (result)."""

    industry: Industry = omittable()
    plan_tier: PlanTier = omittable()
    region: Region = omittable()
    status: CustomerStatus = omittable()
    churn_risk: ChurnRisk = omittable()


class DateRange(_OmitUnset):
    """Signup window. Each bound is optional (UI-1); both inclusive."""

    start: IsoDate = omittable("First day, inclusive (YYYY-MM-DD)")
    end: IsoDate = omittable("Last day, inclusive (YYYY-MM-DD)")

    @model_validator(mode="after")
    def _window(self) -> DateRange:
        if {"start", "end"} <= self.model_fields_set:
            first = date.fromisoformat(self.start)
            last = date.fromisoformat(self.end)
            if last < first:
                raise ValueError("end must be on or after start")
            if (last - first).days > MAX_DATE_RANGE_DAYS:
                raise ValueError(f"a range may span at most {MAX_DATE_RANGE_DAYS} days")
        return self


_TS_PARTS = re.compile(
    r"(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?"
    r"(Z|[+-]\d{2}:\d{2})?"
)


def utc_sort_key(text: str) -> tuple[datetime, str]:
    """Order key of a contract timestamp; no offset means UTC (exact, no rounding)."""
    parts = _TS_PARTS.fullmatch(text)
    if parts is None:
        raise ValueError("invalid timestamp")
    year, month, day, hour, minute = (int(parts.group(i)) for i in range(1, 6))
    second = int(parts.group(6) or 0)
    moment = datetime(year, month, day, hour, minute, second, tzinfo=timezone.utc)
    offset = parts.group(8)
    if offset and offset != "Z":
        sign = 1 if offset[0] == "+" else -1
        moment -= sign * timedelta(hours=int(offset[1:3]), minutes=int(offset[4:6]))
    return moment, (parts.group(7) or "").ljust(32, "0")


class TimestampRange(_OmitUnset):
    """Activity window. Each bound is optional; ``{}`` means no range (UI-2)."""

    start: IsoTimestamp = omittable("ISO-8601 start; no offset means UTC")
    end: IsoTimestamp = omittable("ISO-8601 end; no offset means UTC")

    @model_validator(mode="after")
    def _window(self) -> TimestampRange:
        if {"start", "end"} <= self.model_fields_set and utc_sort_key(
            self.end
        ) < utc_sort_key(self.start):
            raise ValueError("end must be on or after start")
        return self


# --- get_customer_metrics -----------------------------------------------------------


class GetCustomerMetricsArgs(BaseModel):
    model_config = STRICT

    filter_params: CustomerFilters = omittable(
        "Exact-match filters; whitelisted values only"
    )
    date_range: DateRange = omittable("Signup-date window, at most 365 days")
    limit: Limit = omittable("Customers returned, 1-50 (default 20)")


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
    seats: SafeCount
    tenure_months: int = Field(ge=0, le=600)
    monthly_spend: float = Field(ge=0, le=1_000_000)
    support_tickets_90d: int = Field(ge=0, le=1000)
    last_login_days: int = Field(ge=0, le=3650)
    contract_months: int = Field(ge=1, le=36)
    usage_score: float = Field(ge=0, le=100)


class SummaryDTO(BaseModel):
    model_config = STRICT

    customers: SafeCount
    total_monthly_spend: float = Field(ge=0)
    avg_monthly_spend: float | None = Field(ge=0)
    avg_usage_score: float | None = Field(ge=0, le=100)
    by_status: dict[CustomerStatus, SafeCount]


DateRangeDTO = DateRange


class CustomerMetricsOutput(BaseModel):
    model_config = STRICT

    filters: CustomerFilters
    date_range: DateRange | None
    limit: Limit
    summary: SummaryDTO
    customers: list[CustomerDTO] = Field(max_length=MAX_TOOL_LIMIT)


# --- search_activity_logs -----------------------------------------------------------


class SearchActivityLogsArgs(BaseModel):
    model_config = STRICT

    user_id: EntityId = Field(description="Account id, for example CUST-0001")
    event_types: list[ActivityEventType] = omittable(min_length=1, max_length=9)
    timestamp_range: TimestampRange = omittable()
    limit: Limit = omittable("Events returned, 1-50 (default 50)")


class ActivityEventDTO(BaseModel):
    model_config = STRICT

    user_id: str = Field(pattern=ENTITY_ID_PATTERN)
    event_type: ActivityEventType
    timestamp: str = Field(pattern=TIMESTAMP_PATTERN)
    metadata: dict[
        Annotated[str, Field(max_length=METADATA_KEY_MAX)], MetadataValue
    ] = Field(default_factory=dict)


class ActivityLogsOutput(BaseModel):
    model_config = STRICT

    user_id: str = Field(pattern=ENTITY_ID_PATTERN)
    returned: SafeCount
    event_counts: dict[ActivityEventType, SafeCount]
    events: list[ActivityEventDTO] = Field(max_length=MAX_TOOL_LIMIT)

    @model_validator(mode="after")
    def _returned_matches(self) -> ActivityLogsOutput:
        if self.returned != len(self.events):
            raise ValueError("returned must equal the number of events")
        return self


# --- predict_churn (models only; not registered before P5-09, D3) -------------------


class PredictChurnArgs(BaseModel):
    model_config = STRICT

    customer_ids: list[EntityId] = Field(
        min_length=1,
        max_length=MAX_CHURN_BATCH_SIZE,
        description="1-50 customer ids, for example from get_customer_metrics",
    )


class ChurnPredictionDTO(BaseModel):
    model_config = STRICT

    customer_id: str = Field(pattern=ENTITY_ID_PATTERN)
    churn_probability: float = Field(ge=0, le=1)
    churn_risk: ChurnRisk
    will_churn: bool


class PredictChurnOutput(BaseModel):
    model_config = STRICT

    model_version: str = Field(min_length=1, max_length=64)
    predictions: list[ChurnPredictionDTO] = Field(max_length=MAX_CHURN_BATCH_SIZE)
    not_found: list[EntityId] = Field(max_length=MAX_CHURN_BATCH_SIZE)


# --- retrieve_domain_context --------------------------------------------------------


class RetrieveDomainContextArgs(BaseModel):
    model_config = STRICT

    query: str = Field(
        min_length=1,
        max_length=MAX_QUERY_CHARS,
        description="What to look up, in plain words",
    )
    topic: DomainTopic = omittable()


class DomainMatchDTO(BaseModel):
    model_config = STRICT

    id: str = Field(pattern=ENTITY_ID_PATTERN)
    topic: DomainTopic
    title: str = Field(min_length=1, max_length=MAX_TITLE_CHARS)
    content: str = Field(min_length=1, max_length=MAX_CONTENT_CHARS)


class DomainContextOutput(BaseModel):
    model_config = STRICT

    query: str = Field(max_length=MAX_QUERY_CHARS)
    topic: DomainTopic | None
    matches: list[DomainMatchDTO] = Field(max_length=MAX_DOMAIN_MATCHES)


# --- describe_data_source and analyze_metric (MCP 1.3.0) -----------------------------

MAX_VERSION = 2_147_483_647
SourceLabel = Annotated[
    str, Field(min_length=1, max_length=80, pattern=r"^[^\u0000-\u001f]+$")
]
ConceptFieldRef = Annotated[str, Field(pattern=CONCEPT_FIELD)]
BusinessName = Annotated[str, Field(pattern=r"^[a-z][a-z0-9_]{0,47}$")]
MappingVersionNumber = Annotated[int, Field(ge=1, le=MAX_VERSION)]


class DescribeDataSourceArgs(BaseModel):
    """No arguments: the Host fixes the source for the conversation (D1 ``dms``)."""

    model_config = STRICT


class HistoryOut(BaseModel):
    model_config = STRICT

    earliest: IsoDate | None
    latest: IsoDate | None
    max_range_days: int = Field(ge=1, le=MAX_DATE_RANGE_DAYS)


class SourceOut(BaseModel):
    model_config = STRICT

    kind: Literal["internal", "external"]
    label: SourceLabel
    as_of: IsoTimestamp
    as_of_policy: Literal["dataset", "request_time", "mapped_field"]
    time_zone: str = Field(min_length=1, max_length=64, pattern=TIME_ZONE)
    history: HistoryOut
    mapping_version: MappingVersionNumber | None


class CapabilityOut(BaseModel):
    model_config = STRICT

    id: Capability
    available: bool
    missing: list[ConceptFieldRef] = Field(max_length=20)


class ConceptOut(BaseModel):
    model_config = STRICT

    concept: Concept
    mapped: bool
    missing_optional: list[BusinessName] = Field(max_length=30)


class QualityOut(BaseModel):
    model_config = STRICT

    code: QualityCode
    concept: Concept
    field: BusinessName | None
    count: SafeCount | None
    share: Annotated[float, Field(ge=0, le=1)] | None


class DescribeDataSourceOutput(BaseModel):
    model_config = STRICT

    source: SourceOut
    capabilities: list[CapabilityOut] = Field(
        min_length=len(CAPABILITIES), max_length=len(CAPABILITIES)
    )
    concepts: list[ConceptOut] = Field(max_length=len(CONCEPTS))
    data_quality: list[QualityOut] = Field(max_length=50)


class AnalyzeMetricArgs(BaseModel):
    model_config = STRICT

    metric: Metric = Field(description="The aggregate to compute")
    group_by: GroupBy = omittable(
        "Group the metric by period or by a customer attribute"
    )
    period: Period = omittable(
        "Bucket size; required when group_by is period, refused otherwise"
    )
    date_range: DateRange = omittable(
        "Metric window (inclusive dates), at most 365 days"
    )
    filters: CustomerFilters = omittable(
        "Exact-match customer filters; whitelisted values only"
    )
    limit: int = omittable("Groups returned, 1-50 (default 24)", ge=1, le=MAX_GROUPS)

    @model_validator(mode="after")
    def _period(self) -> AnalyzeMetricArgs:
        if (self.group_by == "period") != (self.period is not None):
            raise ValueError(
                "period is required with group_by period and refused otherwise"
            )
        return self

    @property
    def groups(self) -> int:
        """Groups to return (``limit`` or the default)."""
        return self.limit if self.limit is not None else DEFAULT_GROUPS


class RowOut(BaseModel):
    model_config = STRICT

    key: str = Field(min_length=1, max_length=64)
    value: float
    count: SafeCount


class TotalOut(BaseModel):
    model_config = STRICT

    value: float
    count: SafeCount


class ReasonOut(BaseModel):
    model_config = STRICT

    code: QualityCode
    count: SafeCount


class CoverageOut(BaseModel):
    model_config = STRICT

    considered: SafeCount
    excluded: SafeCount
    reasons: list[ReasonOut] = Field(max_length=8)


class RangeOut(BaseModel):
    model_config = STRICT

    start: IsoDate
    end: IsoDate


class AnalyzeMetricOutput(BaseModel):
    model_config = STRICT

    metric: Metric
    unit: Literal["count", "currency", "events"]
    currency: Annotated[str, Field(pattern=r"^[A-Z]{3}$")] | None
    group_by: GroupBy | None
    period: Period | None
    date_range: RangeOut | None
    available: bool
    unavailable_reason: UnavailableReason | None
    missing: list[ConceptFieldRef] = Field(max_length=20)
    rows: list[RowOut] = Field(max_length=MAX_GROUPS)
    total: TotalOut | None
    coverage: CoverageOut
    as_of: IsoTimestamp
    capability: Capability | None

    @model_validator(mode="after")
    def _availability(self) -> AnalyzeMetricOutput:
        if not self.available:
            if self.rows or self.total is not None or self.unavailable_reason is None:
                raise ValueError(
                    "an unavailable result has a reason, no rows, no total"
                )
        elif self.unavailable_reason is not None or self.total is None or self.missing:
            raise ValueError("an available result has a total and no reason")
        return self


# --- errors ---------------------------------------------------------------------------


class ContractErrorBody(BaseModel):
    """The JSON text of an ``isError`` tool result (contract README section 4)."""

    model_config = STRICT

    code: ErrorCode
    message: str = Field(min_length=1, max_length=500)


def json_schema(model: type[BaseModel]) -> dict[str, Any]:
    """The model's validation JSON schema with every local ``$ref`` inlined.

    Used as the advertised MCP ``outputSchema`` (OD-7): no ``$defs`` for the
    Host's validator to resolve.
    """
    raw = model.model_json_schema(mode="validation")
    defs: dict[str, Any] = raw.get("$defs", {})

    def walk(node: Any) -> Any:
        if isinstance(node, dict):
            if "$ref" in node:
                target = defs[node["$ref"].rsplit("/", 1)[-1]]
                rest = {k: v for k, v in node.items() if k != "$ref"}
                return walk({**target, **rest})
            return {k: walk(v) for k, v in node.items() if k != "$defs"}
        if isinstance(node, list):
            return [walk(v) for v in node]
        return node

    schema: dict[str, Any] = walk(raw)
    return schema


ARGUMENT_MODELS: dict[str, type[BaseModel]] = {
    "get_customer_metrics": GetCustomerMetricsArgs,
    "search_activity_logs": SearchActivityLogsArgs,
    "predict_churn": PredictChurnArgs,
    "retrieve_domain_context": RetrieveDomainContextArgs,
    "describe_data_source": DescribeDataSourceArgs,
    "analyze_metric": AnalyzeMetricArgs,
}
RESULT_MODELS: dict[str, type[BaseModel]] = {
    "get_customer_metrics": CustomerMetricsOutput,
    "search_activity_logs": ActivityLogsOutput,
    "predict_churn": PredictChurnOutput,
    "retrieve_domain_context": DomainContextOutput,
    "describe_data_source": DescribeDataSourceOutput,
    "analyze_metric": AnalyzeMetricOutput,
}
