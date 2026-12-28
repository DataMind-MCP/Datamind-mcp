"""Customer_Service (design 12.3, Req 22).

Reads the As_Of_Date through the Metadata_Repository and passes it, with
``active_model_version=None`` in Phase 3, to the Customer_Repository. Shapes
the records into contract DTOs: masks the email, shortens the contact name,
formats dates, and turns the already rounded ``Decimal`` values into JSON
numbers here and only here. ``churn_risk_source`` is returned beside the DTO.
Never logs or serialises a Raw_Record. Registers no tool, route or RBAC check.
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass
from typing import Literal, Protocol

from pydantic import ValidationError

from app.domain.formats import fmt_date
from app.repositories.errors import RepositoryError, RepositoryValidationError
from app.repositories.records import (
    CustomerPage,
    CustomerRecord,
    DatasetInfo,
    DateWindow,
)
from app.services.dto import (
    CustomerDTO,
    CustomerFilters,
    CustomerMetricsOutput,
    DateRangeDTO,
    SummaryDTO,
)
from app.services.errors import ServiceError, from_repository
from app.services.minimisation import (
    MinimisationError,
    mask_email,
    shorten_contact_name,
)


class MetadataReader(Protocol):
    def get_dataset_info(self) -> DatasetInfo: ...


class CustomerReader(Protocol):
    def list_customers(
        self,
        *,
        as_of_date: object,
        filter_params: object = None,
        date_range: object = None,
        limit: object = None,
        active_model_version: object = None,
    ) -> CustomerPage: ...


@dataclass(frozen=True)
class CustomerMetricsResult:
    output: CustomerMetricsOutput
    churn_risk_sources: Mapping[str, Literal["model", "rule"]]


def to_dto(record: CustomerRecord) -> CustomerDTO:
    return CustomerDTO(
        customer_id=record.customer_id,
        company_name=record.company_name,
        contact_name=shorten_contact_name(record.contact_name),
        contact_email=mask_email(record.contact_email),
        industry=record.industry,  # type: ignore[arg-type]
        plan_tier=record.plan_tier,  # type: ignore[arg-type]
        region=record.region,  # type: ignore[arg-type]
        status=record.status,  # type: ignore[arg-type]
        churn_risk=record.churn_risk,  # type: ignore[arg-type]
        signup_date=fmt_date(record.signup_date),
        seats=record.seats,
        tenure_months=record.tenure_months,
        monthly_spend=float(record.monthly_spend),
        support_tickets_90d=record.support_tickets_90d,
        last_login_days=record.last_login_days,
        contract_months=record.contract_months,
        usage_score=float(record.usage_score),
    )


def _range(window: DateWindow | None) -> DateRangeDTO | None:
    """Echo exactly the supplied bounds; ``None`` when no range was supplied."""
    if window is None:
        return None
    bounds = {
        key: fmt_date(value)
        for key, value in zip(("start", "end"), window)
        if value is not None
    }
    return DateRangeDTO.model_validate(bounds)


class CustomerService:
    def __init__(
        self,
        metadata: MetadataReader,
        customers: CustomerReader,
        active_model_version: str | None = None,
    ) -> None:
        self._metadata = metadata
        self._customers = customers
        self._active_model_version = active_model_version

    def get_customer_metrics(
        self,
        *,
        filter_params: Mapping[str, object] | None = None,
        date_range: Mapping[str, object] | None = None,
        limit: object = None,
    ) -> CustomerMetricsResult:
        try:
            info = self._metadata.get_dataset_info()
            page = self._customers.list_customers(
                as_of_date=info.as_of_date,
                filter_params=filter_params,
                date_range=date_range,
                limit=limit,
                active_model_version=self._active_model_version,
            )
        except (RepositoryError, RepositoryValidationError) as exc:
            raise from_repository(exc) from None
        return metrics_result(page)


def metrics_result(page: CustomerPage) -> CustomerMetricsResult:
    """Shape one repository page into the contract result (also Legacy_Profile)."""
    try:
        s = page.summary
        output = CustomerMetricsOutput(
            filters=CustomerFilters.model_validate(dict(page.filters)),
            date_range=_range(page.date_range),
            limit=page.limit,
            summary=SummaryDTO(
                customers=s.customers,
                total_monthly_spend=float(s.total_monthly_spend),
                avg_monthly_spend=(
                    None if s.avg_monthly_spend is None else float(s.avg_monthly_spend)
                ),
                avg_usage_score=(
                    None if s.avg_usage_score is None else float(s.avg_usage_score)
                ),
                by_status=dict(s.by_status),  # type: ignore[arg-type]
            ),
            customers=[to_dto(r) for r in page.customers],
        )
    except (MinimisationError, ValidationError):
        raise ServiceError("internal") from None
    sources = {r.customer_id: r.churn_risk_source for r in page.customers}
    return CustomerMetricsResult(output, sources)
