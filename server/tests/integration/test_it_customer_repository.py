"""Customer_Repository and Customer_Service on a reset-built dataset (task 14.3).

The dataset (200 customers) is built by the Reset_Command on the Test_Targets.
Repositories use the P3-08 ``DatabaseConnections`` with the read-only test
analytics login only. Owner reads are used for independent expected values.
"""

from __future__ import annotations

from collections.abc import Iterator
from datetime import date, timedelta
from decimal import Decimal
from typing import Any

import pytest

from app.domain.constants import CUSTOMER_FILTER_VALUES
from app.domain.ids import customer_sort_key
from app.domain.status_rules import is_active_on, subscription_status
from app.repositories.customers import CustomerRepository
from app.repositories.errors import RepositoryError, RepositoryValidationError
from app.repositories.metadata import MetadataRepository
from app.services.customers import CustomerService
from tests.integration.conftest import Targets, connect_owner, table_counts

pytestmark = pytest.mark.destructive

A = date(2026, 12, 23)
COLUMN = {
    "industry": "industry",
    "plan_tier": "segment",
    "region": "region",
    "status": "status",
}


@pytest.fixture(scope="module")
def repo(runtime: Any) -> CustomerRepository:
    return CustomerRepository(runtime)


@pytest.fixture(scope="module")
def owner(built_dataset: Targets) -> Iterator[Any]:
    conn = connect_owner(built_dataset)
    try:
        yield conn
    finally:
        conn.close()


def _count(owner: Any, where: str = "TRUE", params: tuple[Any, ...] = ()) -> int:
    row = owner.execute(
        "SELECT count(*) FROM customers c "
        f"JOIN customer_metrics m ON m.customer_id = c.id WHERE {where}".encode(),
        params,
    ).fetchone()
    return int(row[0])


def test_metadata_gives_the_as_of_date(runtime: Any) -> None:
    info = MetadataRepository(runtime).get_dataset_info()
    assert info.as_of_date == A and info.customer_count == 200 and info.seed == 20261223


@pytest.mark.parametrize(
    ("key", "value"),
    [(k, v) for k, values in CUSTOMER_FILTER_VALUES.items() for v in values],
)
def test_each_filter_returns_only_matching_customers(
    repo: CustomerRepository, owner: Any, key: str, value: str
) -> None:
    page = repo.list_customers(as_of_date=A, filter_params={key: value}, limit=50)
    assert all(getattr(r, key) == value for r in page.customers)
    column = "m.rule_churn_risk" if key == "churn_risk" else f"c.{COLUMN[key]}"
    expected = _count(owner, f"{column} = %s", (value,))
    assert page.summary.customers == expected
    assert sum(page.summary.by_status.values()) == expected
    assert len(page.customers) == min(50, expected)
    assert all(r.churn_risk_source == "rule" for r in page.customers)


def test_defaults_order_limits_and_summary(repo: CustomerRepository) -> None:
    page = repo.list_customers(as_of_date=A)
    assert len(page.customers) == 20 and page.limit == 20
    ids = [r.customer_id for r in page.customers]
    assert (
        ids
        == sorted(ids, key=customer_sort_key)
        == [f"CUST-{i:04d}" for i in range(1, 21)]
    )
    assert page.summary.customers == 200 > len(page.customers)
    assert len(repo.list_customers(as_of_date=A, limit=1).customers) == 1
    assert len(repo.list_customers(as_of_date=A, limit=50).customers) == 50
    for bad in (0, 51):
        with pytest.raises(RepositoryValidationError):
            repo.list_customers(as_of_date=A, limit=bad)


def test_date_range_rules(repo: CustomerRepository, owner: Any) -> None:
    window = {"start": "2025-06-01", "end": "2026-06-01"}  # 365 days, inclusive
    page = repo.list_customers(as_of_date=A, date_range=window, limit=50)
    expected = _count(
        owner, "c.created_at BETWEEN %s AND %s", (date(2025, 6, 1), date(2026, 6, 1))
    )
    assert page.summary.customers == expected and page.date_range == (
        date(2025, 6, 1),
        date(2026, 6, 1),
    )
    for bad in (
        {"start": "2025-06-01", "end": "2026-06-02"},
        {"start": "2026-02-01", "end": "2026-01-01"},
    ):
        with pytest.raises(RepositoryValidationError):
            repo.list_customers(as_of_date=A, date_range=bad)


def test_open_ended_date_ranges(repo: CustomerRepository, owner: Any) -> None:
    """Phase 4 UI-1: each bound alone, and ``{}`` as no filter."""
    day = date(2025, 6, 1)
    start_only = repo.list_customers(as_of_date=A, date_range={"start": "2025-06-01"})
    assert start_only.summary.customers == _count(owner, "c.created_at >= %s", (day,))
    assert start_only.date_range == (day, None)
    end_only = repo.list_customers(as_of_date=A, date_range={"end": "2025-06-01"})
    assert end_only.summary.customers == _count(owner, "c.created_at <= %s", (day,))
    everything = repo.list_customers(as_of_date=A, date_range={})
    assert everything.summary.customers == _count(owner, "true", ())
    assert everything.date_range == (None, None)
    assert (
        start_only.summary.customers + end_only.summary.customers
        == everything.summary.customers + _count(owner, "c.created_at = %s", (day,))
    )
    # Far apart bounds are only refused when both are given (365-day cap).
    wide = repo.list_customers(as_of_date=A, date_range={"start": "2000-01-01"})
    assert wide.summary.customers == everything.summary.customers


def test_no_match_gives_an_empty_summary(repo: CustomerRepository) -> None:
    page = repo.list_customers(
        as_of_date=A, date_range={"start": "2001-01-01", "end": "2001-12-31"}
    )
    assert page.customers == ()
    s = page.summary
    assert (
        s.customers,
        s.total_monthly_spend,
        s.avg_monthly_spend,
        s.avg_usage_score,
    ) == (
        0,
        Decimal("0.00"),
        None,
        None,
    )
    assert s.by_status == {"active": 0, "at_risk": 0, "churned": 0}


def test_derived_fields_match_the_stored_facts(
    repo: CustomerRepository, owner: Any
) -> None:
    page = repo.list_customers(as_of_date=A, limit=50)
    for record in page.customers:
        subs = owner.execute(
            "SELECT id, start_date, end_date, cancelled_at, term_months, monthly_price "
            "FROM subscriptions WHERE customer_id = %s",
            (record.customer_id,),
        ).fetchall()

        class S:
            def __init__(self, row: Any) -> None:
                (
                    self.id,
                    self.start_date,
                    self.end_date,
                    self.cancelled_at,
                    self.term_months,
                    self.monthly_price,
                ) = row

        rows = [S(r) for r in subs]
        active = [s for s in rows if is_active_on(s, A)]
        assert len(active) <= 1
        assert record.monthly_spend == (
            active[0].monthly_price if active else Decimal("0.00")
        )
        latest = max(rows, key=lambda s: (s.start_date, int(s.id[4:])))
        assert record.contract_months == latest.term_months
        assert repr(record) == f"CustomerRecord(customer_id={record.customer_id!r})"
        assert "@" not in repr(record)


def test_subscription_invariants_on_the_dataset(owner: Any) -> None:
    rows = owner.execute(
        "SELECT customer_id, id, start_date, end_date, cancelled_at, status "
        "FROM subscriptions"
    ).fetchall()
    by_customer: dict[str, list[Any]] = {}

    class S:
        def __init__(self, row: Any) -> None:
            (
                self.customer_id,
                self.id,
                self.start_date,
                self.end_date,
                self.cancelled_at,
                self.status,
            ) = row

    for r in rows:
        s = S(r)
        assert s.status == subscription_status(s, A)
        by_customer.setdefault(s.customer_id, []).append(s)
    churned = dict(owner.execute("SELECT id, churned_at FROM customers").fetchall())
    for customer, subs in by_customer.items():
        day = min(s.start_date for s in subs)
        while day <= A:
            assert sum(is_active_on(s, day) for s in subs) <= 1
            day += timedelta(days=1)
        last = max(subs, key=lambda s: (s.start_date, int(s.id[4:])))
        expected = (
            last.cancelled_at if last.cancelled_at and last.cancelled_at <= A else None
        )
        assert churned[customer] == expected


def test_model_source_only_for_the_inserted_prediction(
    repo: CustomerRepository, built_dataset: Targets
) -> None:
    owner = connect_owner(built_dataset)
    version = "it-test-model-v0"
    try:
        owner.execute(
            "INSERT INTO churn_predictions "
            "VALUES ('CUST-0001', %s, 0.9100, 'high', true, now())",
            (version,),
        )
        page = repo.list_customers(as_of_date=A, limit=3, active_model_version=version)
        sources = {
            r.customer_id: (r.churn_risk_source, r.churn_risk) for r in page.customers
        }
        assert sources["CUST-0001"] == ("model", "high")
        assert sources["CUST-0002"][0] == "rule" and sources["CUST-0003"][0] == "rule"
        plain = repo.list_customers(as_of_date=A, limit=3)
        assert all(r.churn_risk_source == "rule" for r in plain.customers)
    finally:
        owner.execute(
            "DELETE FROM churn_predictions WHERE model_version = %s", (version,)
        )
        owner.close()


@pytest.mark.parametrize(
    "kwargs",
    [
        {"filter_params": {"industry": "' OR '1'='1"}},
        {"filter_params": {"region": "'; DROP TABLE customers; --"}},
        {"date_range": {"start": "'; DROP TABLE customers; --", "end": "2026-01-01"}},
        {"filter_params": {"status": {"$ne": None}}},
    ],
)
def test_injection_literals_never_reach_sql(
    repo: CustomerRepository, built_dataset: Targets, kwargs: dict[str, Any]
) -> None:
    before = table_counts(built_dataset)
    with pytest.raises(RepositoryValidationError) as info:
        repo.list_customers(as_of_date=A, **kwargs)
    assert "DROP" not in str(info.value) and "OR" not in str(info.value)
    assert table_counts(built_dataset) == before


def test_store_errors_carry_no_sql_or_secret(built_dataset: Targets) -> None:
    from app.config.settings import load_settings
    from app.repositories.connections import DatabaseConnections

    marker = "RepoMarker3Vq"
    url = (
        f"postgresql://datamind_test_analytics_ro:{marker}"
        "@127.0.0.1:5432/datamind_business_test"
    )
    with pytest.MonkeyPatch.context() as mp:
        mp.setenv("BUSINESS_DB_URL", url)
        mp.setenv("DB_POOL_TIMEOUT_MS", "1000")
        mp.setenv(
            "INTERNAL_SERVICE_SECRET", "unit-test-only-secret-0123456789-abcdefghij"
        )
        connections = DatabaseConnections(load_settings(_env_file=None))
    connections.open()
    try:
        with pytest.raises(RepositoryError) as info:
            CustomerRepository(connections).list_customers(as_of_date=A)
    finally:
        connections.close()
    text = str(info.value)
    assert info.value.kind in ("timeout", "unavailable")
    assert marker not in text and "SELECT" not in text and "postgresql://" not in text


def test_customer_service_end_to_end(runtime: Any) -> None:
    service = CustomerService(MetadataRepository(runtime), CustomerRepository(runtime))
    result = service.get_customer_metrics(
        filter_params={"plan_tier": "growth"}, limit=5
    )
    out = result.output.model_dump()
    assert len(out["customers"]) <= 5 and out["filters"] == {"plan_tier": "growth"}
    for customer in out["customers"]:
        assert customer["contact_email"].count("***@") == 1
        assert customer["contact_name"].endswith(".")
        assert "churn_risk_source" not in customer
    assert set(result.churn_risk_sources.values()) == {"rule"}
    assert sum(out["summary"]["by_status"].values()) == out["summary"]["customers"]
