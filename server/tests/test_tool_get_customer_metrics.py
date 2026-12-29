"""P4-02: ``get_customer_metrics`` over Streamable HTTP with fake services (Req 4, 8).

Real uvicorn, real service tokens, the production MCP builder
(``build_contract_server``), and fake Tool_Services so no database is needed.
"""

from __future__ import annotations

import json
from collections.abc import Iterator
from typing import Any

import pytest

from app.mcp.server import build_contract_server
from app.services.errors import ServiceError
from tests.contract_schema import (
    compare,
    contract_arguments,
    contract_errors,
    contract_result,
)
from tests.fake_services import FakeToolServices
from tests.mcp_client import McpTestClient, error_body, live_mcp

TOOL = "get_customer_metrics"
MARKER = "zz-marker-7f3a"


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


def _advertised(mcp: McpTestClient) -> dict[str, Any]:
    return next(t for t in mcp.tools() if t["name"] == TOOL)


def test_advertised_with_contract_schemas_and_read_only_hint(
    mcp: McpTestClient,
) -> None:
    tool = _advertised(mcp)
    assert tool["annotations"]["readOnlyHint"] is True
    assert tool["description"] == (
        "Customer accounts with spend, usage, status and churn-risk fields, plus "
        "aggregate metrics, from PostgreSQL. Filters accept whitelisted values only."
    )
    assert compare(tool["inputSchema"], contract_arguments(TOOL), result=False) == []
    assert compare(tool["outputSchema"], contract_result(TOOL), result=True) == []
    assert "$ref" not in json.dumps(tool["inputSchema"])
    assert "$ref" not in json.dumps(tool["outputSchema"])


def test_valid_call_returns_the_contract_result(
    mcp: McpTestClient, fake: FakeToolServices
) -> None:
    result = mcp.call(TOOL, {})
    assert result.get("isError") is not True
    data = result["structuredContent"]
    assert data == fake.results[TOOL]
    assert json.loads(result["content"][0]["text"]) == data
    assert contract_errors(contract_result(TOOL), data) == []
    assert contract_errors(_advertised(mcp)["outputSchema"], data) == []
    assert "churn_risk_source" not in json.dumps(result)
    assert fake.calls == [(TOOL, {})]  # no limit sent: the service applies 20


@pytest.mark.parametrize("role", ["ADMIN", "DATA_ANALYST", "VIEWER"])
def test_every_role_may_call(mcp: McpTestClient, role: str) -> None:
    assert mcp.call(TOOL, {"limit": 3}, role=role).get("isError") is not True


@pytest.mark.parametrize(
    "arguments",
    [
        {"limit": 1},
        {"limit": 50},
        {"filter_params": {}},
        {"filter_params": {"industry": "saas", "status": "at_risk"}},
        {
            "filter_params": {
                "industry": "retail",
                "plan_tier": "enterprise",
                "region": "apac",
                "status": "churned",
                "churn_risk": "high",
            }
        },
        {"date_range": {}},
        {"date_range": {"start": "2026-01-01"}},
        {"date_range": {"end": "2026-01-01"}},
        {"date_range": {"start": "2025-01-01", "end": "2026-01-01"}},
        {"date_range": {"start": "2028-02-29", "end": "2028-02-29"}},
    ],
)
def test_supplied_arguments_reach_the_service_unchanged(
    mcp: McpTestClient, fake: FakeToolServices, arguments: dict[str, Any]
) -> None:
    assert mcp.call(TOOL, arguments).get("isError") is not True
    assert fake.calls == [(TOOL, arguments)]


def test_every_allowed_filter_value_is_accepted(
    mcp: McpTestClient, fake: FakeToolServices
) -> None:
    filters = contract_arguments(TOOL)["properties"]["filter_params"]["properties"]
    for key, schema in filters.items():
        for value in schema["enum"]:
            assert (
                mcp.call(TOOL, {"filter_params": {key: value}}).get("isError")
                is not True
            )
    assert len(fake.calls) == sum(len(s["enum"]) for s in filters.values())


@pytest.mark.parametrize(
    "arguments",
    [
        {"limit": 0},
        {"limit": 51},
        {"limit": 500},
        {"limit": "5"},
        {"limit": None},
        {"limit": True},
        {"where": "1=1"},
        {MARKER: 1},
        {"filter_params": None},
        {"filter_params": {"status": "deleted"}},
        {"filter_params": {"status": MARKER}},
        {"filter_params": {"status": None}},
        {"filter_params": {"segment": "growth"}},
        {"filter_params": {"industry": {"$ne": None}}},
        {"date_range": None},
        {"date_range": {"start": None}},
        {"date_range": {"start": MARKER}},
        {"date_range": {"start": "2026-02-30"}},
        {"date_range": {"start": "2025-01-01", "end": "2026-01-02"}},
        {"date_range": {"start": "2026-02-01", "end": "2026-01-01"}},
        {"date_range": {"from": "2026-01-01"}},
    ],
)
def test_invalid_arguments_are_refused_safely(
    mcp: McpTestClient, fake: FakeToolServices, arguments: dict[str, Any]
) -> None:
    body = error_body(mcp.call(TOOL, arguments))
    assert body["code"] == "INVALID_TOOL_ARGUMENTS"
    assert MARKER not in body["message"] and "input_value" not in body["message"]
    assert "deleted" not in body["message"] and "1=1" not in body["message"]
    assert fake.calls == []


@pytest.mark.parametrize(
    ("category", "code", "message"),
    [
        ("validation", "INVALID_TOOL_ARGUMENTS", "Invalid value for 'filter_params'"),
        ("no_dataset", "TOOL_FAILED", "No dataset is loaded"),
        ("not_configured", "TOOL_FAILED", "Data store is not configured"),
        ("timeout", "TOOL_FAILED", "The data store did not answer in time"),
        ("unavailable", "TOOL_FAILED", "The data store is unavailable"),
        ("database_error", "TOOL_FAILED", "The data store returned an error"),
        ("internal", "TOOL_FAILED", "The tool failed"),
    ],
)
def test_service_errors_map_to_fixed_messages(
    mcp: McpTestClient,
    fake: FakeToolServices,
    category: Any,
    code: str,
    message: str,
) -> None:
    fake.error = ServiceError(
        category, "filter_params" if category == "validation" else None
    )
    assert error_body(mcp.call(TOOL, {})) == {"code": code, "message": message}


def test_unexpected_exception_leaks_nothing(
    mcp: McpTestClient, fake: FakeToolServices
) -> None:
    fake.error = RuntimeError(
        f"SELECT * FROM customers -- postgresql://u:{MARKER}@localhost/db"
    )
    result = mcp.call(TOOL, {})
    assert error_body(result) == {"code": "TOOL_FAILED", "message": "The tool failed"}
    assert MARKER not in json.dumps(result) and "SELECT" not in json.dumps(result)


def test_validation_field_names_from_callers_are_sanitised(
    mcp: McpTestClient, fake: FakeToolServices
) -> None:
    fake.error = ServiceError("validation", "filter_params.<script>")
    body = error_body(mcp.call(TOOL, {}))
    assert body["message"] == "Invalid value for 'filter_params.<field>'"
