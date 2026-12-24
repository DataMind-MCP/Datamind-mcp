"""P4-03: ``search_activity_logs`` over Streamable HTTP with fake services (Req 5)."""

from __future__ import annotations

import json
from collections.abc import Iterator
from typing import Any, get_args

import pytest

from app.mcp.server import build_contract_server
from app.models.contract import ActivityEventType
from app.services.errors import ServiceError
from tests.contract_schema import (
    compare,
    contract_arguments,
    contract_errors,
    contract_result,
)
from tests.fake_services import FakeToolServices
from tests.mcp_client import McpTestClient, error_body, live_mcp

TOOL = "search_activity_logs"
MARKER = "zz-marker-41bd"
EVENT_TYPES = list(get_args(ActivityEventType))


@pytest.fixture(scope="module")
def fake() -> FakeToolServices:
    return FakeToolServices()


@pytest.fixture(scope="module")
def mcp(fake: FakeToolServices) -> Iterator[McpTestClient]:
    with live_mcp(build_contract_server(fake)) as client:
        yield client


@pytest.fixture(autouse=True)
def _reset(fake: FakeToolServices) -> None:
    fake.calls.clear()
    fake.error = None


def test_advertised_with_contract_schemas_and_read_only_hint(
    mcp: McpTestClient,
) -> None:
    tool = next(t for t in mcp.tools() if t["name"] == TOOL)
    assert tool["annotations"]["readOnlyHint"] is True
    assert tool["description"] == (
        "Recent activity events (logins, page views, exports, support tickets...) "
        "for one account, from MongoDB."
    )
    assert compare(tool["inputSchema"], contract_arguments(TOOL), result=False) == []
    assert compare(tool["outputSchema"], contract_result(TOOL), result=True) == []
    assert tool["inputSchema"]["required"] == ["user_id"]


@pytest.mark.parametrize("role", ["ADMIN", "DATA_ANALYST"])
def test_analysts_and_admins_get_the_contract_result(
    mcp: McpTestClient, fake: FakeToolServices, role: str
) -> None:
    result = mcp.call(TOOL, {"user_id": "CUST-0001"}, role=role)
    data = result["structuredContent"]
    assert data == fake.results[TOOL]
    assert contract_errors(contract_result(TOOL), data) == []
    assert data["returned"] == len(data["events"])
    assert all(e["timestamp"].endswith("Z") for e in data["events"])
    assert "event_id" not in json.dumps(result)
    assert fake.calls == [(TOOL, {"user_id": "CUST-0001"})]


def test_viewer_is_refused_before_any_data_is_read(
    mcp: McpTestClient, fake: FakeToolServices
) -> None:
    body = error_body(mcp.call(TOOL, {"user_id": "CUST-0001"}, role="VIEWER"))
    assert body["code"] == "FORBIDDEN_ROLE"
    assert fake.calls == []


def test_the_token_subject_never_becomes_the_data_filter(
    mcp: McpTestClient, fake: FakeToolServices
) -> None:
    mcp.call(TOOL, {"user_id": "CUST-0002"}, sub="CUST-0009")
    assert fake.calls == [(TOOL, {"user_id": "CUST-0002"})]


@pytest.mark.parametrize(
    "arguments",
    [
        {"user_id": "CUST-0001", "limit": 1},
        {"user_id": "CUST-0001", "limit": 50},
        {"user_id": "CUST-0001", "event_types": ["login"]},
        {"user_id": "CUST-0001", "event_types": EVENT_TYPES},
        {"user_id": "CUST-0001", "timestamp_range": {}},
        {"user_id": "CUST-0001", "timestamp_range": {"start": "2026-01-01T00:00:00Z"}},
        {"user_id": "CUST-0001", "timestamp_range": {"end": "2026-06-01T00:00"}},
        {
            "user_id": "CUST-0001",
            "timestamp_range": {
                "start": "2026-01-01T00:00:00+05:00",
                "end": "2026-06-01T00:00:00.123Z",
            },
        },
        {
            "user_id": "CUST-DOES-NOT-EXIST",
            "event_types": ["billing_update", "support_ticket"],
            "timestamp_range": {"start": "2026-01-01T00:00:00Z"},
            "limit": 10,
        },
    ],
)
def test_supplied_arguments_reach_the_service_unchanged(
    mcp: McpTestClient, fake: FakeToolServices, arguments: dict[str, Any]
) -> None:
    assert mcp.call(TOOL, arguments).get("isError") is not True
    assert fake.calls == [(TOOL, arguments)]


def test_an_unknown_customer_gives_a_valid_empty_result(
    mcp: McpTestClient, fake: FakeToolServices
) -> None:
    fake.results[TOOL] = {
        "user_id": "CUST-9999",
        "returned": 0,
        "event_counts": {},
        "events": [],
    }
    try:
        data = mcp.call(TOOL, {"user_id": "CUST-9999"})["structuredContent"]
    finally:
        fake.results = FakeToolServices().results
    assert data == {
        "user_id": "CUST-9999",
        "returned": 0,
        "event_counts": {},
        "events": [],
    }
    assert contract_errors(contract_result(TOOL), data) == []


@pytest.mark.parametrize(
    "arguments",
    [
        {},
        {"user_id": None},
        {"user_id": "CUST 1/../admin"},
        {"user_id": MARKER + " x"},
        {"user_id": "x" * 65},
        {"user_id": {"$ne": None}},
        {"user_id": 1},
        {"user_id": "CUST-0001", "event_types": []},
        {"user_id": "CUST-0001", "event_types": None},
        {"user_id": "CUST-0001", "event_types": [MARKER]},
        {"user_id": "CUST-0001", "event_types": ["purchase"]},
        {"user_id": "CUST-0001", "event_types": "login"},
        {"user_id": "CUST-0001", "event_types": ["login"] * 10},
        {"user_id": "CUST-0001", "timestamp_range": None},
        {"user_id": "CUST-0001", "timestamp_range": {"start": None}},
        {"user_id": "CUST-0001", "timestamp_range": {"start": "2026-01-01"}},
        {"user_id": "CUST-0001", "timestamp_range": {"from": "2026-01-01T00:00Z"}},
        {
            "user_id": "CUST-0001",
            "timestamp_range": {
                "start": "2026-02-02T00:00:00Z",
                "end": "2026-02-01T00:00:00Z",
            },
        },
        {"user_id": "CUST-0001", "limit": 0},
        {"user_id": "CUST-0001", "limit": 51},
        {"user_id": "CUST-0001", "limit": None},
        {"user_id": "CUST-0001", "customer_id": "CUST-0002"},
        {"user_id": "CUST-0001", "sub": "someone"},
    ],
)
def test_invalid_arguments_are_refused_safely(
    mcp: McpTestClient, fake: FakeToolServices, arguments: dict[str, Any]
) -> None:
    body = error_body(mcp.call(TOOL, arguments))
    assert body["code"] == "INVALID_TOOL_ARGUMENTS"
    assert MARKER not in body["message"] and "admin" not in body["message"]
    assert fake.calls == []


@pytest.mark.parametrize(
    ("category", "code"),
    [
        ("validation", "INVALID_TOOL_ARGUMENTS"),
        ("no_dataset", "TOOL_FAILED"),
        ("timeout", "TOOL_FAILED"),
        ("unavailable", "TOOL_FAILED"),
        ("database_error", "TOOL_FAILED"),
        ("internal", "TOOL_FAILED"),
    ],
)
def test_service_errors_map_to_contract_errors(
    mcp: McpTestClient, fake: FakeToolServices, category: Any, code: str
) -> None:
    fake.error = ServiceError(
        category, "customer_id" if category == "validation" else None
    )
    body = error_body(mcp.call(TOOL, {"user_id": "CUST-0001"}))
    assert body["code"] == code
