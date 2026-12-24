"""Minimisation, Customer_Service and Activity_Service with fakes (tasks 12.5, 13.4)."""

from __future__ import annotations

import inspect
import re
from datetime import date, datetime, timezone
from decimal import Decimal
from typing import Any

import pytest

from app.repositories.errors import RepositoryError, RepositoryValidationError
from app.repositories.records import (
    ActivityPage,
    ActivityRecord,
    CustomerPage,
    CustomerRecord,
    CustomerSummaryRecord,
    DatasetInfo,
)
from app.services.activity import ActivityService
from app.services.customers import CustomerService
from app.services.errors import ServiceError
from app.services.minimisation import (
    MASKED_EMAIL,
    MinimisationError,
    mask_email,
    shorten_contact_name,
)
from tests.prop import for_seeds

A = date(2026, 12, 23)
INFO = DatasetInfo(
    A,
    "ds-0123456789ab",
    "gen",
    1,
    date(2026, 9, 24),
    1,
    "a" * 64,
    datetime(2026, 12, 23, tzinfo=timezone.utc),
)


# --- minimisation ---------------------------------------------------------------


def test_mask_email_examples_and_property() -> None:
    assert mask_email("priya.sharma@example.com") == "p***@example.com"
    assert mask_email("a@b.io") == "a***@b.io"
    assert mask_email('"x@y"@example.org') == '"***@example.org'
    for seed in for_seeds(200, "mask"):
        local = f"u{seed}.n{seed % 97}"
        assert MASKED_EMAIL.fullmatch(mask_email(f"{local}@example.net"))
    for bad in ("no-at", "@example.com", "a@nodot", " b@x.io"):
        with pytest.raises(MinimisationError) as info:
            mask_email(bad)
        assert info.value.field == "contact_email" and bad not in str(info.value)


def test_shorten_contact_name() -> None:
    assert shorten_contact_name("Priya Sharma") == "Priya S."
    assert shorten_contact_name("Mary Ann Lee") == "Mary L."
    assert shorten_contact_name("  Kofi \t  Mensah  ") == "Kofi M."
    assert shorten_contact_name("Cher") == "Cher"
    assert shorten_contact_name("x" * 300) == "x" * 200
    long = shorten_contact_name("g" * 300 + " Surname")
    assert len(long) == 199 and long == "g" * 196 + " S."  # within the 200 limit
    assert shorten_contact_name("élodie ünal") == "élodie ü."
    with pytest.raises(MinimisationError):
        shorten_contact_name("   ")


# --- Customer_Service -------------------------------------------------------------


def _record(**over: Any) -> CustomerRecord:
    base: dict[str, Any] = dict(
        customer_id="CUST-0001",
        company_name="Acme Labs",
        contact_name="Priya Sharma",
        contact_email="priya.sharma@example.com",
        industry="saas",
        plan_tier="growth",
        region="europe",
        status="active",
        churn_risk="low",
        churn_risk_source="rule",
        signup_date=date(2025, 1, 23),
        seats=12,
        tenure_months=23,
        monthly_spend=Decimal("199.00"),
        support_tickets_90d=2,
        last_login_days=3,
        contract_months=12,
        usage_score=Decimal("45.45"),
    )
    base.update(over)
    return CustomerRecord(**base)


class FakeMeta:
    def __init__(self, exc: Exception | None = None) -> None:
        self.exc = exc

    def get_dataset_info(self) -> DatasetInfo:
        if self.exc:
            raise self.exc
        return INFO


class FakeCustomers:
    def __init__(
        self, page: CustomerPage | None = None, exc: Exception | None = None
    ) -> None:
        self.page, self.exc = page, exc
        self.calls: list[dict[str, Any]] = []

    def list_customers(self, **kw: Any) -> CustomerPage:
        self.calls.append(kw)
        if self.exc:
            raise self.exc
        assert self.page is not None
        return self.page


SUMMARY = CustomerSummaryRecord(
    1,
    Decimal("199.00"),
    Decimal("199.00"),
    Decimal("45.45"),
    {"active": 1, "at_risk": 0, "churned": 0},
)


def test_customer_service_shapes_contract_output() -> None:
    page = CustomerPage(
        (_record(),),
        SUMMARY,
        {"industry": "saas"},
        (date(2025, 1, 1), date(2025, 12, 31)),
        5,
    )
    repo = FakeCustomers(page)
    result = CustomerService(FakeMeta(), repo).get_customer_metrics(
        filter_params={"industry": "saas"}, limit=5
    )
    assert (
        repo.calls[0]["as_of_date"] == A
        and repo.calls[0]["active_model_version"] is None
    )
    out = result.output.model_dump()
    customer = out["customers"][0]
    assert (
        customer["contact_email"] == "p***@example.com"
        and customer["contact_name"] == "Priya S."
    )
    assert customer["monthly_spend"] == 199.0 and isinstance(
        customer["usage_score"], float
    )
    assert customer["signup_date"] == "2025-01-23"
    assert "churn_risk_source" not in customer and result.churn_risk_sources == {
        "CUST-0001": "rule"
    }
    assert out["date_range"] == {"start": "2025-01-01", "end": "2025-12-31"}
    assert out["filters"] == {"industry": "saas"} and out["limit"] == 5
    assert out["summary"]["by_status"] == {"active": 1, "at_risk": 0, "churned": 0}
    text = result.output.model_dump_json()
    assert "priya.sharma" not in text and "Sharma" not in text


@pytest.mark.parametrize(
    ("exc", "category", "field"),
    [
        (RepositoryError("no_dataset"), "no_dataset", None),
        (RepositoryError("timeout"), "timeout", None),
        (
            RepositoryValidationError("filter_params.industry"),
            "validation",
            "filter_params.industry",
        ),
    ],
)
def test_customer_service_error_mapping(
    exc: Exception, category: str, field: str | None
) -> None:
    for meta, repo in (
        (FakeMeta(exc), FakeCustomers()),
        (FakeMeta(), FakeCustomers(exc=exc)),
    ):
        with pytest.raises(ServiceError) as info:
            CustomerService(meta, repo).get_customer_metrics()
        assert info.value.category == category and info.value.field == field


def test_corrupt_record_becomes_internal_without_values() -> None:
    page = CustomerPage((_record(contact_email="broken"),), SUMMARY, {}, None, 20)
    with pytest.raises(ServiceError) as info:
        CustomerService(FakeMeta(), FakeCustomers(page)).get_customer_metrics()
    assert str(info.value) == "internal" and "broken" not in str(info.value)


# --- Activity_Service -----------------------------------------------------------------


class FakeActivity:
    def __init__(self, page: ActivityPage) -> None:
        self.page = page
        self.calls: list[dict[str, object]] = []

    def search(self, arguments: Any) -> ActivityPage:
        self.calls.append(dict(arguments))
        return self.page


def test_activity_service_maps_user_id_and_numbers() -> None:
    ts = datetime(2026, 12, 1, 3, 4, 5, 6000, tzinfo=timezone.utc)
    records = (
        ActivityRecord(
            "CUST-0001",
            "billing_update",
            ts,
            {"billing_action": "purchase", "amount": Decimal("49.50")},
        ),
    )
    fake = FakeActivity(ActivityPage(records, {"billing_update": 3, "login": 4}, 1))
    out = ActivityService(FakeMeta(), fake).search_activity_logs(
        user_id="CUST-0001", limit=1
    )
    assert fake.calls == [{"customer_id": "CUST-0001", "as_of_date": A, "limit": 1}]
    dumped = out.model_dump()
    assert dumped["user_id"] == "CUST-0001" and dumped["returned"] == 1
    assert dumped["events"][0]["timestamp"] == "2026-12-01T03:04:05.006Z"
    assert dumped["events"][0]["metadata"]["amount"] == 49.5
    assert dumped["event_counts"] == {"billing_update": 3, "login": 4}
    assert dumped["returned"] == min(1, sum(dumped["event_counts"].values()))
    assert "event_id" not in out.model_dump_json()


def test_activity_service_takes_no_token_or_identity() -> None:
    params = set(inspect.signature(ActivityService.search_activity_logs).parameters)
    assert params == {"self", "user_id", "event_types", "timestamp_range", "limit"}
    for word in ("sub", "token", "role", "principal", "user_context"):
        assert word not in params
    source = inspect.getsource(ActivityService)
    assert not re.search(r"\bsub\b|jwt|principal", source, re.I)


def test_activity_service_validation_and_no_dataset() -> None:
    fake = FakeActivity(ActivityPage((), {}, 50))
    with pytest.raises(ServiceError) as info:
        ActivityService(
            FakeMeta(RepositoryError("no_dataset")), fake
        ).search_activity_logs(user_id="CUST-0001")
    assert info.value.category == "no_dataset" and fake.calls == []

    class Refusing:
        def search(self, arguments: Any) -> ActivityPage:
            raise RepositoryValidationError("customer_id")

    with pytest.raises(ServiceError) as bad:
        ActivityService(FakeMeta(), Refusing()).search_activity_logs(user_id={"$ne": 1})
    assert str(bad.value) == "validation: customer_id"
    empty = ActivityService(FakeMeta(), fake).search_activity_logs(user_id="CUST-0009")
    assert empty.model_dump() == {
        "user_id": "CUST-0009",
        "returned": 0,
        "event_counts": {},
        "events": [],
    }
