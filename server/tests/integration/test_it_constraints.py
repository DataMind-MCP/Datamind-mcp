"""Constraints of 0001 on the real test database (task 5.7, Req 5.6 to 5.11).

Destructive marker: the module makes sure the test database holds the canonical
schema (running the Migration_Runner, which is a no-op when it is up to date).
Every case runs inside one transaction that is always rolled back, so no row is
ever left behind. Each violating statement runs in its own savepoint and must
fail with the expected SQLSTATE and constraint name, and the row count of the
table must not change.
"""

from __future__ import annotations

from collections.abc import Iterator
from datetime import date, datetime, timezone
from decimal import Decimal
from typing import Any

import psycopg
import pytest
from psycopg import sql

from scripts import migrate
from tests.integration.conftest import Targets, connect_owner, empty_business_db

pytestmark = pytest.mark.destructive

CHECK, UNIQUE, FK, NOT_NULL, IDENTITY = "23514", "23505", "23503", "23502", "428C9"

BASE: dict[str, dict[str, Any]] = {
    "customers": {
        "id": "CUST-0100",
        "name": "Probe Ltd",
        "contact_name": "Pat Probe",
        "email": "pat@probe.example",
        "segment": "growth",
        "industry": "saas",
        "region": "europe",
        "seats": 5,
        "status": "active",
        "created_at": date(2025, 1, 1),
        "churned_at": None,
    },
    "subscriptions": {
        "id": "SUB-000100",
        "customer_id": "CUST-0001",
        "subscription_type": "annual",
        "term_months": 12,
        "monthly_price": Decimal("99.00"),
        "start_date": date(2025, 1, 1),
        "end_date": None,
        "status": "active",
        "cancelled_at": None,
    },
    "transactions": {
        "id": "TXN-000100",
        "customer_id": "CUST-0001",
        "subscription_id": "SUB-000001",
        "amount": Decimal("99.00"),
        "transaction_date": datetime(2025, 1, 1, tzinfo=timezone.utc),
        "transaction_status": "completed",
    },
    "customer_metrics": {
        "customer_id": "CUST-0002",
        "as_of_date": date(2025, 6, 30),
        "purchase_count": 1,
        "total_spending": Decimal("10.00"),
        "last_activity_date": None,
        "last_login_date": None,
        "login_frequency": Decimal("1.00"),
        "support_requests": 0,
        "usage_score": Decimal("50.00"),
        "rule_churn_risk": "low",
    },
    "churn_predictions": {
        "customer_id": "CUST-0002",
        "model_version": "m-probe",
        "churn_probability": Decimal("0.5000"),
        "churn_risk": "medium",
        "will_churn": False,
        "scored_at": datetime(2025, 6, 30, tzinfo=timezone.utc),
    },
    "dataset_metadata": {
        "id": 1,
        "dataset_version": "ds-0123456789ab",
        "generator_version": "probe-gen",
        "seed": 42,
        "as_of_date": date(2025, 6, 30),
        "snapshot_date": date(2025, 4, 1),
        "generated_at": datetime(2025, 6, 30, tzinfo=timezone.utc),
        "customer_count": 2,
        "subscription_count": 1,
        "transaction_count": 1,
        "dataset_checksum": "a" * 64,
    },
}

C = "customers"
S = "subscriptions"
T = "transactions"
M = "customer_metrics"
P = "churn_predictions"
D = "dataset_metadata"

# (table, overrides, SQLSTATE, accepted constraint names)
CASES: list[tuple[str, dict[str, Any], str, set[str]]] = [
    (C, {"id": "CUST-12"}, CHECK, {"customers_id_format"}),
    (C, {"id": "cust-0100"}, CHECK, {"customers_id_format"}),
    (C, {"id": "CUST-" + "1" * 60}, CHECK, {"customers_id_format"}),
    (C, {"id": "CUST-0001"}, UNIQUE, {"customers_pkey"}),
    (C, {"name": "   "}, CHECK, {"customers_name_ck"}),
    (C, {"name": "x" * 201}, CHECK, {"customers_name_ck"}),
    (C, {"name": "Bad\x01Name"}, CHECK, {"customers_name_ck"}),
    (C, {"name": None}, NOT_NULL, set()),
    (C, {"contact_name": ""}, CHECK, {"customers_contact_name_ck"}),
    (C, {"contact_name": " \t "}, CHECK, {"customers_contact_name_ck"}),
    (C, {"email": "no-at-sign"}, CHECK, {"customers_email_ck"}),
    (C, {"email": "a b@c.io"}, CHECK, {"customers_email_ck"}),
    (C, {"email": "a@" + "b" * 250 + ".io"}, CHECK, {"customers_email_ck"}),
    (C, {"segment": "free"}, CHECK, {"customers_segment_ck"}),
    (C, {"industry": "mining"}, CHECK, {"customers_industry_ck"}),
    (C, {"region": "africa"}, CHECK, {"customers_region_ck"}),
    (C, {"status": "inactive"}, CHECK, {"customers_status_ck"}),
    (C, {"seats": -1}, CHECK, {"customers_seats_ck"}),
    (C, {"churned_at": date(2024, 12, 31)}, CHECK, {"customers_churn_after_signup_ck"}),
    (S, {"id": "SUB-1"}, CHECK, {"subscriptions_id_format"}),
    (S, {"id": "SUB-000001"}, UNIQUE, {"subscriptions_pkey"}),
    (S, {"customer_id": "CUST-1"}, CHECK, {"subscriptions_customer_id_format"}),
    (S, {"customer_id": "CUST-9999"}, FK, {"subscriptions_customer_id_fkey"}),
    (
        S,
        {"subscription_type": "weekly"},
        CHECK,
        {"subscriptions_type_ck", "subscriptions_type_term_ck"},
    ),
    (
        S,
        {"term_months": 6},
        CHECK,
        {"subscriptions_term_ck", "subscriptions_type_term_ck"},
    ),
    (S, {"term_months": 1}, CHECK, {"subscriptions_type_term_ck"}),
    (
        S,
        {"subscription_type": "multi_year", "term_months": 12},
        CHECK,
        {"subscriptions_type_term_ck"},
    ),
    (S, {"monthly_price": Decimal("-0.01")}, CHECK, {"subscriptions_price_ck"}),
    (S, {"monthly_price": Decimal("1000000.01")}, CHECK, {"subscriptions_price_ck"}),
    (S, {"status": "paused"}, CHECK, {"subscriptions_status_ck"}),
    (S, {"end_date": date(2024, 12, 31)}, CHECK, {"subscriptions_end_after_start_ck"}),
    (
        S,
        {"cancelled_at": date(2024, 12, 31)},
        CHECK,
        {"subscriptions_cancel_after_start_ck"},
    ),
    (S, {"status": "cancelled"}, CHECK, {"subscriptions_cancelled_status_ck"}),
    (T, {"id": "TXN-12345"}, CHECK, {"transactions_id_format"}),
    (T, {"id": "TXN-000001"}, UNIQUE, {"transactions_pkey"}),
    (T, {"customer_id": "CUST-ab"}, CHECK, {"transactions_customer_id_format"}),
    (T, {"subscription_id": "SUB-ab"}, CHECK, {"transactions_subscription_id_format"}),
    (T, {"customer_id": "CUST-9999"}, FK, {"transactions_customer_id_fkey"}),
    (T, {"subscription_id": "SUB-999999"}, FK, {"transactions_subscription_id_fkey"}),
    (T, {"amount": Decimal("-0.01")}, CHECK, {"transactions_amount_ck"}),
    (T, {"amount": Decimal("1000000.01")}, CHECK, {"transactions_amount_ck"}),
    (T, {"transaction_status": "pending"}, CHECK, {"transactions_status_ck"}),
    (M, {"customer_id": "C-1"}, CHECK, {"customer_metrics_customer_id_format"}),
    (M, {"customer_id": "CUST-9999"}, FK, {"customer_metrics_customer_id_fkey"}),
    (M, {"customer_id": "CUST-0001"}, UNIQUE, {"customer_metrics_customer_id_key"}),
    (M, {"purchase_count": -1}, CHECK, {"customer_metrics_counts_ck"}),
    (M, {"total_spending": Decimal("-0.01")}, CHECK, {"customer_metrics_counts_ck"}),
    (M, {"login_frequency": Decimal("-0.01")}, CHECK, {"customer_metrics_counts_ck"}),
    (M, {"support_requests": -1}, CHECK, {"customer_metrics_counts_ck"}),
    (M, {"usage_score": Decimal("100.01")}, CHECK, {"customer_metrics_usage_ck"}),
    (M, {"usage_score": Decimal("-0.01")}, CHECK, {"customer_metrics_usage_ck"}),
    (M, {"rule_churn_risk": "extreme"}, CHECK, {"customer_metrics_risk_ck"}),
    (M, {"id": 999}, IDENTITY, set()),
    (P, {"customer_id": "C-1"}, CHECK, {"churn_predictions_customer_id_format"}),
    (P, {"customer_id": "CUST-9999"}, FK, {"churn_predictions_customer_id_fkey"}),
    (
        P,
        {"customer_id": "CUST-0001", "model_version": "m1"},
        UNIQUE,
        {"churn_predictions_pkey"},
    ),
    (P, {"model_version": "  "}, CHECK, {"churn_predictions_model_version_ck"}),
    (P, {"model_version": "m" * 65}, CHECK, {"churn_predictions_model_version_ck"}),
    (
        P,
        {"churn_probability": Decimal("1.0001")},
        CHECK,
        {"churn_predictions_probability_ck"},
    ),
    (
        P,
        {"churn_probability": Decimal("-0.0001")},
        CHECK,
        {"churn_predictions_probability_ck"},
    ),
    (P, {"churn_risk": "none"}, CHECK, {"churn_predictions_risk_ck"}),
    (D, {"id": 2}, CHECK, {"dataset_metadata_single_row_ck"}),
    (D, {"dataset_version": "ds-XYZ"}, CHECK, {"dataset_metadata_version_ck"}),
    (D, {"generator_version": " "}, CHECK, {"dataset_metadata_generator_ck"}),
    (D, {"seed": -1}, CHECK, {"dataset_metadata_seed_ck"}),
    (D, {"seed": 4294967296}, CHECK, {"dataset_metadata_seed_ck"}),
    (D, {"snapshot_date": date(2025, 4, 2)}, CHECK, {"dataset_metadata_snapshot_ck"}),
    (D, {"customer_count": -1}, CHECK, {"dataset_metadata_counts_ck"}),
    (D, {"transaction_count": -1}, CHECK, {"dataset_metadata_counts_ck"}),
    (D, {"dataset_checksum": "G" * 64}, CHECK, {"dataset_metadata_checksum_ck"}),
]


def _insert(conn: psycopg.Connection[Any], table: str, row: dict[str, Any]) -> None:
    columns = list(row)
    statement = sql.SQL("INSERT INTO {} ({}) VALUES ({})").format(
        sql.Identifier(table),
        sql.SQL(", ").join(sql.Identifier(c) for c in columns),
        sql.SQL(", ").join(sql.Placeholder() for _ in columns),
    )
    conn.execute(statement, [row[c] for c in columns])


def _count(conn: psycopg.Connection[Any], table: str) -> int:
    row = conn.execute(
        sql.SQL("SELECT count(*) FROM {}").format(sql.Identifier(table))
    ).fetchone()
    assert row is not None
    return int(row[0])


def _seed(conn: psycopg.Connection[Any]) -> None:
    """Base rows, inside the caller's always-rolled-back transaction."""
    for cid in ("CUST-0001", "CUST-0002"):
        _insert(conn, C, dict(BASE[C], id=cid))
    _insert(
        conn,
        S,
        dict(BASE[S], id="SUB-000001", subscription_type="monthly", term_months=1),
    )
    _insert(conn, T, dict(BASE[T], id="TXN-000001"))
    _insert(conn, M, dict(BASE[M], customer_id="CUST-0001"))
    _insert(conn, P, dict(BASE[P], customer_id="CUST-0001", model_version="m1"))


@pytest.fixture(scope="module")
def migrated(targets: Targets) -> Targets:
    if migrate.main(["--profile", "test"], env=targets.env) != 0:
        empty_business_db(targets)
        assert migrate.main(["--profile", "test"], env=targets.env) == 0
    return targets


@pytest.fixture
def seeded(migrated: Targets) -> Iterator[psycopg.Connection[Any]]:
    conn = connect_owner(migrated)
    try:
        counts = {t: _count(conn, t) for t in BASE}
        assert counts == dict.fromkeys(BASE, 0), "test database is not empty"
        with conn.transaction(force_rollback=True):
            _seed(conn)
            yield conn
        assert {t: _count(conn, t) for t in BASE} == counts
    finally:
        conn.close()


def test_base_rows_are_valid(seeded: psycopg.Connection[Any]) -> None:
    for table, row in BASE.items():
        with seeded.transaction():
            _insert(seeded, table, row)


@pytest.mark.parametrize(
    ("table", "overrides", "sqlstate", "names"),
    CASES,
    ids=[f"{t}-{'-'.join(o)}-{i}" for i, (t, o, _, _) in enumerate(CASES)],
)
def test_violating_insert_is_refused(
    seeded: psycopg.Connection[Any],
    table: str,
    overrides: dict[str, Any],
    sqlstate: str,
    names: set[str],
) -> None:
    before = _count(seeded, table)
    with pytest.raises(psycopg.Error) as info:
        with seeded.transaction():
            _insert(seeded, table, dict(BASE[table], **overrides))
    assert info.value.sqlstate == sqlstate
    if names:
        assert info.value.diag.constraint_name in names
    assert _count(seeded, table) == before


CUSTOMER_FKS = {
    "subscriptions_customer_id_fkey",
    "transactions_customer_id_fkey",
    "customer_metrics_customer_id_fkey",
    "churn_predictions_customer_id_fkey",
}


@pytest.mark.parametrize(
    ("statement", "sqlstate", "names"),
    [
        # PostgreSQL 16 reports an ON DELETE RESTRICT refusal as 23503; the
        # RESTRICT action itself is checked in the catalog (confdeltype 'r').
        ("DELETE FROM customers WHERE id = 'CUST-0001'", FK, CUSTOMER_FKS),
        (
            "DELETE FROM subscriptions WHERE id = 'SUB-000001'",
            FK,
            {"transactions_subscription_id_fkey"},
        ),
        (
            "UPDATE customers SET id = 'CUST-0009' WHERE id = 'CUST-0001'",
            FK,
            CUSTOMER_FKS,
        ),
    ],
)
def test_referenced_rows_cannot_be_deleted_or_rekeyed(
    seeded: psycopg.Connection[Any], statement: str, sqlstate: str, names: set[str]
) -> None:
    before = _count(seeded, C), _count(seeded, S)
    with pytest.raises(psycopg.Error) as info:
        with seeded.transaction():
            seeded.execute(statement.encode())
    assert info.value.sqlstate == sqlstate
    assert info.value.diag.constraint_name in names
    assert (_count(seeded, C), _count(seeded, S)) == before


def test_money_is_exact_and_timestamps_are_utc_milliseconds(
    seeded: psycopg.Connection[Any],
) -> None:
    row = seeded.execute(
        "INSERT INTO transactions (id, customer_id, subscription_id, amount, "
        "transaction_date, transaction_status) VALUES "
        "('TXN-000200', 'CUST-0001', 'SUB-000001', %s, %s, 'completed') "
        "RETURNING amount, transaction_date",
        (Decimal("0.10") + Decimal("0.20"), "2025-03-04T05:06:07.123456+02:00"),
    ).fetchone()
    assert row is not None
    assert row[0] == Decimal("0.30") and isinstance(row[0], Decimal)
    assert row[1] == datetime(2025, 3, 4, 3, 6, 7, 123000, tzinfo=timezone.utc)
    assert row[1].utcoffset().total_seconds() == 0


def test_identity_is_generated_and_single_metadata_row(
    seeded: psycopg.Connection[Any],
) -> None:
    row = seeded.execute(
        "SELECT attidentity::text FROM pg_attribute "
        "WHERE attrelid = 'customer_metrics'::regclass AND attname = 'id'"
    ).fetchone()
    assert row == ("a",)
    with seeded.transaction():
        _insert(seeded, D, BASE[D])
        with pytest.raises(psycopg.Error) as info:
            with seeded.transaction():
                _insert(seeded, D, BASE[D])
        assert info.value.sqlstate == UNIQUE
        assert info.value.diag.constraint_name == "dataset_metadata_pkey"
