"""Read-only smoke test against the loaded development stores (task 12.7).

Opt-in: runs only when ``DATAMIND_DEV_SMOKE=1``. It reads the runtime read-only
logins (``datamind_analytics_ro`` and ``activity_reader``) from ``server/.env``
and calls the Phase 3 services through the real repositories. It never writes:
the PostgreSQL session is ``default_transaction_read_only=on`` and the MongoDB
login has read access only. Expected values are those of the authorised
development reset (seed 20261223, as-of 2026-12-23, 2,000 customers).
"""

from __future__ import annotations

import json
import os
from collections.abc import Iterator
from datetime import date
from pathlib import Path

import pytest
from dotenv import dotenv_values

from app.config.settings import load_settings
from app.domain.constants import DEFAULT_ACTIVITY_LIMIT, DEFAULT_CUSTOMER_LIMIT
from app.repositories.activity import ActivityRepository
from app.repositories.connections import DatabaseConnections
from app.repositories.customers import CustomerRepository
from app.repositories.metadata import MetadataRepository
from app.services.activity import ActivityService
from app.services.customers import CustomerService
from tests.report_redaction import register_secrets

pytestmark = pytest.mark.skipif(
    os.environ.get("DATAMIND_DEV_SMOKE") != "1",
    reason="development smoke test; set DATAMIND_DEV_SMOKE=1 to run",
)

ENV_FILE = Path(__file__).resolve().parents[1] / ".env"
EXPECTED_CUSTOMERS = 2000
EXPECTED_AS_OF = date(2026, 12, 23)
EXPECTED_SEED = 20261223
EXPECTED_CHECKSUM = "6f4f387c95176fbcd383a77be7490ae77a7a9573ed5a5f48b63940b1673bbae5"


@pytest.fixture(scope="module")
def connections() -> Iterator[DatabaseConnections]:
    values = dotenv_values(ENV_FILE)
    pg = values.get("BUSINESS_DB_URL") or ""
    mongo = values.get("MONGODB_URI") or ""
    if not pg or not mongo:
        pytest.fail("server/.env must set BUSINESS_DB_URL and MONGODB_URI")
    register_secrets([pg, mongo])
    settings = load_settings(
        _env_file=None,
        internal_service_secret=values.get("INTERNAL_SERVICE_SECRET")
        or os.environ["INTERNAL_SERVICE_SECRET"],
        business_db_url=pg,
        mongodb_uri=mongo,
        mongodb_db=values.get("MONGODB_DB") or "datamind_activity",
    )
    conns = DatabaseConnections(settings)
    conns.open()
    try:
        yield conns
    finally:
        conns.close()


def test_session_is_read_only_runtime_login(
    connections: DatabaseConnections,
) -> None:
    assert connections.postgres is not None
    with connections.postgres.connection() as conn:
        row = conn.execute(
            "SELECT current_database(), current_user,"
            " current_setting('default_transaction_read_only')"
        ).fetchone()
    assert row == ("datamind_business", "datamind_analytics_ro", "on")
    assert connections.mongo_db_name == "datamind_activity"


def test_dataset_metadata(connections: DatabaseConnections) -> None:
    info = MetadataRepository(connections).get_dataset_info()
    assert info.as_of_date == EXPECTED_AS_OF
    assert info.seed == EXPECTED_SEED
    assert info.customer_count == EXPECTED_CUSTOMERS
    assert info.dataset_checksum == EXPECTED_CHECKSUM
    assert info.dataset_version == "ds-" + EXPECTED_CHECKSUM[:12]


def test_customer_service(connections: DatabaseConnections) -> None:
    service = CustomerService(
        MetadataRepository(connections), CustomerRepository(connections)
    )
    result = service.get_customer_metrics()
    out = result.output
    assert len(out.customers) == DEFAULT_CUSTOMER_LIMIT
    assert out.summary.customers == EXPECTED_CUSTOMERS
    assert sum(out.summary.by_status.values()) == EXPECTED_CUSTOMERS
    assert out.summary.total_monthly_spend > 0
    for customer in out.customers:
        assert "***@" in customer.contact_email
    wire = json.dumps(out.model_dump(mode="json"))
    assert "churn_risk_source" not in wire
    assert set(result.churn_risk_sources) == {c.customer_id for c in out.customers}
    assert set(result.churn_risk_sources.values()) == {"rule"}

    filtered = service.get_customer_metrics(
        filter_params={"status": "active"}, limit=5
    ).output
    assert len(filtered.customers) == 5
    assert {c.status for c in filtered.customers} == {"active"}
    assert filtered.summary.customers == out.summary.by_status.get("active")


def test_activity_service(connections: DatabaseConnections) -> None:
    customers = CustomerService(
        MetadataRepository(connections), CustomerRepository(connections)
    )
    user_id = customers.get_customer_metrics(limit=1).output.customers[0].customer_id
    service = ActivityService(
        MetadataRepository(connections), ActivityRepository(connections)
    )
    out = service.search_activity_logs(user_id=user_id)
    total = sum(out.event_counts.values())
    assert total > 0
    assert out.user_id == user_id
    assert out.returned == len(out.events) == min(DEFAULT_ACTIVITY_LIMIT, total)
    stamps = [e.timestamp for e in out.events]
    assert all(s.endswith("Z") for s in stamps)
    assert stamps == sorted(stamps, reverse=True)
    assert {e.user_id for e in out.events} == {user_id}
    assert "event_id" not in json.dumps(out.model_dump(mode="json"))
