"""Customer and Metadata repositories without a database (task 12.5)."""

from __future__ import annotations

import re
from contextlib import contextmanager
from datetime import date, datetime, timezone
from decimal import Decimal
from typing import Any

import psycopg
import pytest
from psycopg_pool import PoolTimeout

from app.domain.constants import CUSTOMER_FILTER_VALUES
from app.repositories import customers as repo
from app.repositories.errors import RepositoryError, RepositoryValidationError, pg_error
from app.repositories.metadata import METADATA_SQL, MetadataRepository
from app.repositories.records import CustomerRecord

A = date(2026, 12, 23)


class FakeConn:
    def __init__(
        self, results: list[list[tuple[Any, ...]]], exc: Exception | None = None
    ) -> None:
        self.results = results
        self.exc = exc
        self.sent: list[tuple[str, Any]] = []

    def execute(self, query: str, params: Any = None) -> Any:
        self.sent.append((query, params))
        if self.exc is not None and not query.startswith("SET"):
            raise self.exc
        rows = [] if query.startswith("SET") else self.results.pop(0)

        class R:
            def fetchall(self) -> list[tuple[Any, ...]]:
                return rows

        return R()


class FakePool:
    def __init__(self, conn: FakeConn) -> None:
        self.conn = conn

    @contextmanager
    def connection(self) -> Any:
        yield self.conn


class FakeConnections:
    def __init__(self, conn: FakeConn | None) -> None:
        self.postgres = FakePool(conn) if conn else None


def _repo(conn: FakeConn | None) -> repo.CustomerRepository:
    return repo.CustomerRepository(FakeConnections(conn))  # type: ignore[arg-type]


ROW = (
    "CUST-0001",
    "Acme Labs",
    "Priya Sharma",
    "priya.sharma@example.com",
    "saas",
    "growth",
    "europe",
    "active",
    "low",
    "rule",
    date(2025, 1, 23),
    None,
    12,
    Decimal("199.00"),
    2,
    A,
    12,
    Decimal("45.45"),
)


@pytest.mark.parametrize(
    ("kwargs", "field"),
    [
        ({"as_of_date": datetime(2026, 1, 1)}, "as_of_date"),
        ({"as_of_date": "2026-12-23"}, "as_of_date"),
        ({"filter_params": {"industry": "mining"}}, "filter_params.industry"),
        ({"filter_params": {"industry": "SaaS"}}, "filter_params.industry"),
        ({"filter_params": {"industry": ["saas"]}}, "filter_params.industry"),
        ({"filter_params": {"industry": {"$ne": "x"}}}, "filter_params.industry"),
        ({"filter_params": {"$where": "1"}}, "filter_params"),
        ({"filter_params": {"segment": "growth"}}, "filter_params"),
        ({"filter_params": ["industry"]}, "filter_params"),
        # Phase 4 UI-1: a bound may be absent, never null.
        ({"date_range": {"start": "2026-01-01", "end": None}}, "date_range.end"),
        ({"date_range": {"start": None}}, "date_range.start"),
        ({"date_range": {"x": "2026-01-01"}}, "date_range"),
        ({"date_range": "2026-01-01"}, "date_range"),
        ({"date_range": {"start": "2026-01-01", "end": "2027-01-02"}}, "date_range"),
        ({"date_range": {"start": "2026-02-01", "end": "2026-01-01"}}, "date_range"),
        (
            {"date_range": {"start": "2026-02-30", "end": "2026-03-01"}},
            "date_range.start",
        ),
        (
            {"date_range": {"start": "2026-01-01", "end": "2026/03/01"}},
            "date_range.end",
        ),
        (
            {"date_range": {"start": "2026-01-01", "end": "2026-01-02", "x": 1}},
            "date_range",
        ),
        ({"limit": 0}, "limit"),
        ({"limit": 51}, "limit"),
        ({"limit": True}, "limit"),
        ({"limit": 5.0}, "limit"),
        ({"limit": "5"}, "limit"),
        ({"active_model_version": ""}, "active_model_version"),
        ({"active_model_version": "m" * 65}, "active_model_version"),
    ],
)
def test_validation_names_the_field_before_any_sql(
    kwargs: dict[str, Any], field: str
) -> None:
    conn = FakeConn([])
    args = {"as_of_date": A, **kwargs}
    with pytest.raises(RepositoryValidationError) as info:
        _repo(conn).list_customers(**args)
    assert info.value.field == field
    assert conn.sent == []
    assert "mining" not in str(info.value) and "$" not in str(info.value)


def test_accepted_bounds() -> None:
    for key, values in CUSTOMER_FILTER_VALUES.items():
        for value in values:
            assert repo.validate_filters({key: value}) == {key: value}
    assert repo.validate_date_range({"start": "2026-01-01", "end": "2027-01-01"}) == (
        date(2026, 1, 1),
        date(2027, 1, 1),
    )
    assert repo.validate_date_range({"start": "2028-02-29", "end": "2028-02-29"})
    # Phase 4 UI-1: open-ended and empty windows; the cap needs both bounds.
    assert repo.validate_date_range({"start": "2026-01-01"}) == (date(2026, 1, 1), None)
    assert repo.validate_date_range({"end": "2026-01-01"}) == (None, date(2026, 1, 1))
    assert repo.validate_date_range({}) == (None, None)
    assert repo.validate_date_range(None) is None
    assert repo.validate_date_range({"start": "2000-01-01"}) == (date(2000, 1, 1), None)
    assert repo.validate_limit(1) == 1 and repo.validate_limit(50) == 50
    assert repo.validate_limit(None) == 20


def test_bound_parameters_and_one_snapshot() -> None:
    conn = FakeConn([[ROW], [("active", 1, Decimal("199.00"), Decimal("45.45"))]])
    page = _repo(conn).list_customers(
        as_of_date=A,
        filter_params={"industry": "saas"},
        date_range={"start": "2025-01-01", "end": "2025-12-31"},
        limit=5,
    )
    assert conn.sent[0][0] == "SET TRANSACTION ISOLATION LEVEL REPEATABLE READ"
    page_sql, params = conn.sent[1]
    assert page_sql == repo.PAGE_SQL and conn.sent[2][0] == repo.SUMMARY_SQL
    assert params["industry"] == "saas" and params["limit"] == 5
    assert params["as_of"] == params["day"] == A and params["model_version"] is None
    assert params["date_start"] == date(2025, 1, 1) and params["region"] is None
    record = page.customers[0]
    assert record.tenure_months == 23 and record.last_login_days == 0
    assert record.churn_risk_source == "rule"
    assert page.filters == {"industry": "saas"} and page.limit == 5


@pytest.mark.parametrize(
    ("window", "start", "end"),
    [
        ({"start": "2025-01-01"}, date(2025, 1, 1), None),
        ({"end": "2025-12-31"}, None, date(2025, 12, 31)),
        ({}, None, None),
    ],
)
def test_open_ended_windows_bind_each_bound_alone(
    window: dict[str, str], start: date | None, end: date | None
) -> None:
    conn = FakeConn([[], []])
    page = _repo(conn).list_customers(as_of_date=A, date_range=window)
    params = conn.sent[1][1]
    assert params["date_start"] == start and params["date_end"] == end
    assert page.date_range == (start, end)
    assert "BETWEEN" not in repo.WHERE_SQL
    assert ">= %(date_start)s::date" in repo.WHERE_SQL
    assert "<= %(date_end)s::date" in repo.WHERE_SQL


def test_sql_constants_hold_only_named_placeholders() -> None:
    for text in (repo.PAGE_SQL, repo.SUMMARY_SQL, METADATA_SQL):
        placeholders = set(re.findall(r"%\((\w+)\)s", text))
        assert not re.search(r"%[^(%]", text.replace("%(", "")), text
        assert placeholders <= {
            "as_of",
            "day",
            "model_version",
            "industry",
            "plan_tier",
            "region",
            "status",
            "churn_risk",
            "date_start",
            "date_end",
            "limit",
        }
        assert not re.search(r"\b(round|avg|trunc)\s*\(", text, re.I)
        assert "{" not in text


def test_summary_arithmetic_rounds_half_even_once() -> None:
    s = repo.summarise(
        [
            ("active", 2, Decimal("0.25"), Decimal("0.25")),  # 0.125 average -> 0.12
            ("churned", 0, Decimal("0.00"), Decimal("0.00")),
        ]
    )
    assert s.customers == 2 and s.total_monthly_spend == Decimal("0.25")
    assert s.avg_monthly_spend == Decimal("0.12") and s.avg_usage_score == Decimal(
        "0.12"
    )
    assert s.by_status == {"active": 2, "at_risk": 0, "churned": 0}
    t = repo.summarise([("at_risk", 2, Decimal("0.35"), Decimal("1.00"))])
    assert t.avg_monthly_spend == Decimal("0.18")  # 0.175 -> 0.18 (8 is even)
    empty = repo.summarise([])
    assert (empty.customers, empty.avg_monthly_spend, empty.avg_usage_score) == (
        0,
        None,
        None,
    )
    assert empty.by_status == {"active": 0, "at_risk": 0, "churned": 0}
    with pytest.raises(RepositoryError):
        repo.summarise([("inactive", 1, Decimal("1.00"), Decimal("1.00"))])


def test_out_of_range_values_are_a_database_error() -> None:
    bad = list(ROW)
    bad[17] = Decimal("100.01")
    with pytest.raises(RepositoryError) as info:
        repo.to_record(tuple(bad), A)
    assert info.value.kind == "database_error"


def test_error_mapping_has_no_driver_text() -> None:
    secret = "SELECT * FROM customers WHERE email = 'p@x.io'"
    assert pg_error(psycopg.errors.QueryCanceled(secret)).kind == "timeout"
    assert pg_error(PoolTimeout(secret)).kind == "timeout"
    assert pg_error(psycopg.OperationalError(secret)).kind == "unavailable"
    assert pg_error(psycopg.errors.SyntaxError(secret)).kind == "database_error"
    conn = FakeConn([], exc=psycopg.errors.QueryCanceled(secret))
    with pytest.raises(RepositoryError) as info:
        _repo(conn).list_customers(as_of_date=A)
    assert info.value.kind == "timeout" and "SELECT" not in str(info.value)
    assert info.value.__cause__ is None
    with pytest.raises(RepositoryError) as missing:
        _repo(None).list_customers(as_of_date=A)
    assert missing.value.kind == "not_configured"


def test_record_repr_hides_personal_values() -> None:
    record = repo.to_record(ROW, A)
    text = repr(record)
    assert text == "CustomerRecord(customer_id='CUST-0001')"
    assert "Priya" not in text and "example.com" not in text
    assert isinstance(record, CustomerRecord)


def _meta(conn: FakeConn) -> MetadataRepository:
    return MetadataRepository(FakeConnections(conn))  # type: ignore[arg-type]


def test_metadata_repository_no_dataset_and_values() -> None:
    gen = datetime(2026, 12, 23, tzinfo=timezone.utc)
    row = (A, "ds-0123456789ab", "gen", 42, date(2026, 9, 24), 2000, "a" * 64, gen)
    conn = FakeConn([[row]])
    info = _meta(conn).get_dataset_info()
    assert info.as_of_date == A and info.seed == 42
    empty = FakeConn([[]])
    with pytest.raises(RepositoryError) as no_data:
        _meta(empty).get_dataset_info()
    assert (
        no_data.value.kind == "no_dataset"
        and str(no_data.value) == "no dataset is loaded"
    )
    two = FakeConn([[row, row]])
    with pytest.raises(RepositoryError) as many:
        _meta(two).get_dataset_info()
    assert many.value.kind == "database_error"
