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
from app.main import create_app
from app.repositories.activity import ActivityRepository
from app.repositories.connections import DatabaseConnections
from app.repositories.customers import CustomerRepository
from app.repositories.metadata import MetadataRepository
from app.services.activity import ActivityService
from app.services.customers import CustomerService
from tests.conftest import TEST_SECRET
from tests.contract_schema import contract_errors, contract_result
from tests.live_server import serve
from tests.mcp_client import McpTestClient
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
# Phase 5: model mode when the smoke run names the active model (process env).
MODEL_VERSION = os.environ.get("CHURN_MODEL_VERSION") or None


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


@pytest.fixture(scope="module")
def mcp() -> Iterator[McpTestClient]:
    """The real application (contract server) on the development stores."""
    values = dotenv_values(ENV_FILE)
    pg = values.get("BUSINESS_DB_URL") or ""
    mongo = values.get("MONGODB_URI") or ""
    if not pg or not mongo:
        pytest.fail("server/.env must set BUSINESS_DB_URL and MONGODB_URI")
    register_secrets([pg, mongo])
    settings = load_settings(
        _env_file=None,
        internal_service_secret=TEST_SECRET,  # local test server only
        business_db_url=pg,
        mongodb_uri=mongo,
        mongodb_db=values.get("MONGODB_DB") or "datamind_activity",
    )
    with serve(create_app(settings)) as url:
        client = McpTestClient(url)
        try:
            yield client
        finally:
            client.close()


def test_mcp_get_customer_metrics(mcp: McpTestClient) -> None:
    result = mcp.call("get_customer_metrics", {}, role="VIEWER")
    data = result["structuredContent"]
    assert contract_errors(contract_result("get_customer_metrics"), data) == []
    assert len(data["customers"]) == DEFAULT_CUSTOMER_LIMIT
    assert data["summary"]["customers"] == EXPECTED_CUSTOMERS
    assert data["filters"] == {} and data["date_range"] is None and data["limit"] == 20
    ids = [c["customer_id"] for c in data["customers"]]
    assert ids == sorted(ids, key=lambda i: int(i.split("-")[1]))
    assert all("***@" in c["contact_email"] for c in data["customers"])
    assert "churn_risk_source" not in json.dumps(result)
    start_only = mcp.call(
        "get_customer_metrics", {"date_range": {"start": "2026-01-01"}, "limit": 1}
    )["structuredContent"]
    end_only = mcp.call(
        "get_customer_metrics", {"date_range": {"end": "2025-12-31"}, "limit": 1}
    )["structuredContent"]
    assert start_only["date_range"] == {"start": "2026-01-01"}
    assert (
        start_only["summary"]["customers"] + end_only["summary"]["customers"]
        == EXPECTED_CUSTOMERS
    )
    at_risk = mcp.call(
        "get_customer_metrics", {"filter_params": {"status": "at_risk"}, "limit": 50}
    )["structuredContent"]
    assert {c["status"] for c in at_risk["customers"]} <= {"at_risk"}
    assert at_risk["summary"]["customers"] == data["summary"]["by_status"]["at_risk"]


def test_mcp_search_activity_logs(mcp: McpTestClient) -> None:
    first = mcp.call("get_customer_metrics", {"limit": 1})["structuredContent"]
    user_id = first["customers"][0]["customer_id"]
    full = mcp.call("search_activity_logs", {"user_id": user_id})["structuredContent"]
    assert contract_errors(contract_result("search_activity_logs"), full) == []
    total = sum(full["event_counts"].values())
    assert total > 0 and full["returned"] == min(DEFAULT_ACTIVITY_LIMIT, total)
    stamps = [e["timestamp"] for e in full["events"]]
    assert stamps == sorted(stamps, reverse=True) and all(
        s.endswith("Z") for s in stamps
    )
    assert "event_id" not in json.dumps(full)
    empty_range = mcp.call(
        "search_activity_logs", {"user_id": user_id, "timestamp_range": {}}
    )["structuredContent"]
    assert empty_range == full  # UI-2: {} is no range
    later = mcp.call(
        "search_activity_logs",
        {"user_id": user_id, "timestamp_range": {"start": "2026-12-01T00:00:00Z"}},
    )["structuredContent"]
    earlier = mcp.call(
        "search_activity_logs",
        {"user_id": user_id, "timestamp_range": {"end": "2026-11-30T23:59:59.999Z"}},
    )["structuredContent"]
    assert (
        sum(later["event_counts"].values()) + sum(earlier["event_counts"].values())
        == total
    )
    unknown = mcp.call("search_activity_logs", {"user_id": "CUST-99999"})
    assert unknown["structuredContent"] == {
        "user_id": "CUST-99999",
        "returned": 0,
        "event_counts": {},
        "events": [],
    }
    denied = mcp.call("search_activity_logs", {"user_id": user_id}, role="VIEWER")
    assert json.loads(denied["content"][0]["text"])["code"] == "FORBIDDEN_ROLE"


def test_mcp_resources(mcp: McpTestClient) -> None:
    listed = mcp.resources(role="VIEWER")["result"]["resources"]
    assert sorted(r["uri"] for r in listed) == [
        "datamind://models/churn/metadata",
        "datamind://schema/mongodb",
        "datamind://schema/postgresql",
    ]
    pg = mcp.read("datamind://schema/postgresql", role="VIEWER")["result"]["contents"]
    assert pg[0]["mimeType"] == "text/markdown"
    assert "As-of date: `2026-12-23`" in pg[0]["text"]
    assert "Dataset version: `ds-" + EXPECTED_CHECKSUM[:12] + "`" in pg[0]["text"]
    assert "Customers: 2000" in pg[0]["text"]
    mongo = mcp.read("datamind://schema/mongodb")["result"]["contents"]
    assert (
        mongo[0]["mimeType"] == "text/markdown"
        and "activity_events" in mongo[0]["text"]
    )
    model = mcp.read("datamind://models/churn/metadata", role="ADMIN")["result"]
    assert model["contents"][0]["mimeType"] == "application/json"
    doc = json.loads(model["contents"][0]["text"])
    if MODEL_VERSION is None:
        assert doc == {"status": "not_trained"}
    else:
        assert doc["status"] == "active" and doc["model_version"] == MODEL_VERSION
        assert doc["synthetic_data"] is True
        assert doc["dataset"]["dataset_version"] == "ds-" + EXPECTED_CHECKSUM[:12]
    domain = mcp.call(
        "retrieve_domain_context",
        {"query": "what does high churn risk mean", "topic": "churn"},
        role="VIEWER",
    )["structuredContent"]
    assert domain["matches"][0]["id"] == "CTX-CHURN-01"
    assert contract_errors(contract_result("retrieve_domain_context"), domain) == []
    names = sorted(t["name"] for t in mcp.tools())
    expected = [
        "get_customer_metrics",
        "retrieve_domain_context",
        "search_activity_logs",
    ]
    if MODEL_VERSION is not None:
        expected = sorted([*expected, "predict_churn"])
    assert names == expected


@pytest.mark.skipif(
    os.environ.get("CHURN_MODEL_VERSION") in (None, ""),
    reason="model mode only; set CHURN_MODEL_VERSION to the active model",
)
def test_mcp_predict_churn(mcp: McpTestClient) -> None:
    """Phase 5: scores at A, unknown and churned ids in not_found, RBAC."""
    page = mcp.call("get_customer_metrics", {"limit": 50})["structuredContent"]
    live = [c["customer_id"] for c in page["customers"] if c["status"] != "churned"]
    churned = mcp.call(
        "get_customer_metrics", {"filter_params": {"status": "churned"}, "limit": 2}
    )["structuredContent"]["customers"]
    gone = [c["customer_id"] for c in churned]
    ids = [*live[:10], *gone, "CUST-DOES-NOT-EXIST"]
    data = mcp.call("predict_churn", {"customer_ids": ids}, role="DATA_ANALYST")[
        "structuredContent"
    ]
    assert contract_errors(contract_result("predict_churn"), data) == []
    assert data["model_version"] == MODEL_VERSION
    assert [p["customer_id"] for p in data["predictions"]] == live[:10]
    assert data["not_found"] == [*gone, "CUST-DOES-NOT-EXIST"]
    again = mcp.call("predict_churn", {"customer_ids": ids}, role="ADMIN")
    assert again["structuredContent"] == data
    denied = mcp.call("predict_churn", {"customer_ids": ids[:1]}, role="VIEWER")
    assert json.loads(denied["content"][0]["text"])["code"] == "FORBIDDEN_ROLE"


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
