"""P4-05: the three D4 resources (Req 7, OD-4, OD-8)."""

from __future__ import annotations

import asyncio
import json
import re
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import httpx
import pytest

from app.mcp.server import build_contract_server
from app.repositories.errors import RepositoryError
from app.resources import REGISTERED_RESOURCES
from app.services.resources import (
    CUSTOMER_FIELDS,
    EVENT_METADATA,
    MODEL_METADATA_NOT_TRAINED,
    render_mongo_schema,
    render_postgres_schema,
)
from app.services.errors import ServiceError
from tests.fake_services import SAMPLE_INFO, FakeToolServices
from tests.mcp_client import McpTestClient, live_mcp
from tests.test_mcp_transport import session_headers
from tests.test_tool_services import FakeMetadata, _services

REPO = Path(__file__).resolve().parents[2]
MIGRATION = (REPO / "server/migrations/postgresql/0001_business_schema.sql").read_text(
    encoding="utf-8"
)
VALIDATOR = json.loads(
    (REPO / "server/migrations/mongodb/activity_events.validator.json").read_text(
        encoding="utf-8"
    )
)
EXPECTED = {
    "datamind://schema/postgresql": "text/markdown",
    "datamind://schema/mongodb": "text/markdown",
    "datamind://models/churn/metadata": "application/json",
}
INTERNAL_WORDS = (
    "datamind_analytics_ro",
    "activity_reader",
    "datamind_owner",
    "datamind_loader",
    "datamind_scoring",
    "activity_owner",
    "activity_loader",
    "password",
    "postgresql://",
    "mongodb://",
    "localhost",
    "127.0.0.1",
    "event_id",
)


# --- content --------------------------------------------------------------------------


def _columns(table: str) -> set[str]:
    block = MIGRATION.split(f"CREATE TABLE {table} (", 1)[1].split(");", 1)[0]
    return {m.group(1) for m in re.finditer(r"^\s+([a-z_]+)\s+\w", block, re.M)}


def test_every_source_column_exists_in_the_migration() -> None:
    text = render_postgres_schema(SAMPLE_INFO)
    named = set(re.findall(r"`([a-z_]+)\.([a-z_]+)`", text))
    assert {c for _, c, _ in CUSTOMER_FIELDS} <= {f"{t}.{c}" for t, c in named}
    pairs = set(named)
    for _, source, _ in CUSTOMER_FIELDS:
        table, column = source.split(".")
        pairs.add((table, column))
    assert len(pairs) >= 15
    for table, column in sorted(pairs):
        assert column in _columns(table), f"{table}.{column}"


def test_postgres_schema_text() -> None:
    text = render_postgres_schema(SAMPLE_INFO)
    assert "As-of date: `2026-12-23`" in text
    assert "Dataset version: `ds-6f4f387c9517`" in text
    assert "Customers: 2000" in text
    assert "Active `churn_risk` source: `rule` (Rule_V1" in text
    assert "No trained churn model is active." in text
    assert len(CUSTOMER_FIELDS) == 17
    for field, _, _ in CUSTOMER_FIELDS:
        assert f"| `{field}` |" in text
    for word in INTERNAL_WORDS:
        assert word not in text, word
    assert "churn_risk_source" not in text


def test_mongo_schema_matches_the_validator() -> None:
    text = render_mongo_schema()
    validator_text = json.dumps(VALIDATOR)
    enum = VALIDATOR["validator"]["$jsonSchema"]["properties"]["event_type"]["enum"]
    assert set(EVENT_METADATA) == set(enum)
    for event_type, keys in EVENT_METADATA.items():
        assert f"| `{event_type}` |" in text
        for key in re.findall(r"[a-z_]+", keys.replace("for purchase also", "")):
            if key not in ("and",):
                assert f'"{key}"' in validator_text, key
    assert "user_id" in text and "customer_id" in text
    for word in INTERNAL_WORDS[:-1]:
        assert word not in text, word


def test_model_metadata_is_exactly_not_trained() -> None:
    assert json.loads(MODEL_METADATA_NOT_TRAINED) == {"status": "not_trained"}
    assert MODEL_METADATA_NOT_TRAINED == '{"status":"not_trained"}'


def test_postgres_schema_reads_metadata_through_the_bridge() -> None:
    services = _services(metadata=FakeMetadata())
    text = asyncio.run(services.read_postgres_schema())
    assert "2026-12-23" in text
    failing = _services(metadata=FakeMetadata(error=RepositoryError("no_dataset")))
    with pytest.raises(ServiceError) as info:
        asyncio.run(failing.read_postgres_schema())
    assert info.value.category == "no_dataset"
    slow = _services(metadata=FakeMetadata(delay=0.5), budget=0.05)
    with pytest.raises(ServiceError) as timeout:
        asyncio.run(slow.read_postgres_schema())
    assert timeout.value.category == "timeout"


# --- over MCP -------------------------------------------------------------------------


@pytest.fixture(scope="module")
def fake() -> FakeToolServices:
    return FakeToolServices()


@pytest.fixture(scope="module")
def mcp(fake: FakeToolServices) -> Iterator[McpTestClient]:
    with live_mcp(build_contract_server(fake)) as client:
        yield client


@pytest.fixture(autouse=True)
def _reset(fake: FakeToolServices) -> None:
    fake.error = None
    fake.calls.clear()


def test_exactly_three_resources_with_d4_mime_types(mcp: McpTestClient) -> None:
    listed = mcp.resources()["result"]["resources"]
    assert {r["uri"]: r["mimeType"] for r in listed} == EXPECTED
    assert set(REGISTERED_RESOURCES) == set(EXPECTED)


@pytest.mark.parametrize("role", ["ADMIN", "DATA_ANALYST", "VIEWER"])
@pytest.mark.parametrize("uri", list(EXPECTED))
def test_every_role_may_read_every_resource(
    mcp: McpTestClient, role: str, uri: str
) -> None:
    contents = mcp.read(uri, role=role)["result"]["contents"]
    assert len(contents) == 1 and contents[0]["uri"] == uri
    assert contents[0]["mimeType"] == EXPECTED[uri] and contents[0]["text"]


def test_the_host_connection_identity_may_read(mcp: McpTestClient) -> None:
    contents = mcp.read(
        "datamind://models/churn/metadata", role="VIEWER", sub="datamind-host"
    )["result"]["contents"]
    assert json.loads(contents[0]["text"]) == {"status": "not_trained"}


def test_resources_need_a_valid_token(mcp: McpTestClient) -> None:
    for method, params in (
        ("resources/list", None),
        ("resources/read", {"uri": "datamind://schema/mongodb"}),
    ):
        body: dict[str, Any] = {"jsonrpc": "2.0", "id": 1, "method": method}
        if params:
            body["params"] = params
        response = httpx.post(
            mcp.url, headers=session_headers(mcp.session_id), json=body, timeout=10
        )
        assert response.status_code == 401
        assert "schema" not in response.text.lower()


def test_unknown_and_unapproved_uris_are_refused(mcp: McpTestClient) -> None:
    for uri in ("datamind://business/rules", "file:///etc/passwd", "datamind://x"):
        message = mcp.read(uri)
        assert "error" in message and "result" not in message


def test_a_failing_read_returns_no_partial_content(
    mcp: McpTestClient, fake: FakeToolServices
) -> None:
    fake.error = ServiceError("unavailable")
    message = mcp.read("datamind://schema/postgresql")
    assert "result" not in message
    assert message["error"]["message"].endswith("Resource unavailable")
    fake.error = RuntimeError("postgresql://user:zz-secret@localhost/db")
    message = mcp.read("datamind://schema/postgresql")
    assert "zz-secret" not in json.dumps(message) and "result" not in message
