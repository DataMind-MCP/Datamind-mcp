"""P4-06: boundary validation, unregistered tools, error normalisation and logs.

Covers the middleware paths the per-tool tests do not: UI-7 (``predict_churn``
is not registered), FastMCP's own plain-text errors turned into contract errors,
correlation ids and redaction in logs, and real store outages.
"""

from __future__ import annotations

import json
from collections.abc import Iterator

import pytest
from fastmcp import FastMCP
from fastmcp.exceptions import ToolError

from app.mcp.server import build_contract_server, build_mcp_server
from tests.fake_services import FakeToolServices
from tests.mcp_client import McpTestClient, error_body, live_mcp

MARKER = "zz-marker-c4a7"
ROLES = ("ADMIN", "DATA_ANALYST", "VIEWER")


@pytest.fixture(scope="module")
def mcp() -> Iterator[McpTestClient]:
    with live_mcp(build_contract_server(FakeToolServices())) as client:
        yield client


# --- UI-7: predict_churn is not registered --------------------------------------------


@pytest.mark.parametrize(
    ("role", "code"),
    [
        ("ADMIN", "UNKNOWN_TOOL"),
        ("DATA_ANALYST", "UNKNOWN_TOOL"),
        ("VIEWER", "FORBIDDEN_ROLE"),
    ],
)
def test_predict_churn_direct_calls(mcp: McpTestClient, role: str, code: str) -> None:
    for arguments in ({"customer_ids": ["CUST-0001"]}, {}, {"feature_payload": [1]}):
        body = error_body(mcp.call("predict_churn", arguments, role=role))
        assert body["code"] == code, (role, arguments)
    assert "predict_churn" not in [t["name"] for t in mcp.tools()]


def test_the_role_comes_from_the_token_not_from_arguments(mcp: McpTestClient) -> None:
    body = error_body(
        mcp.call(
            "search_activity_logs",
            {"user_id": "CUST-0001", "role": "ADMIN"},
            role="VIEWER",
        )
    )
    assert body["code"] == "FORBIDDEN_ROLE"


@pytest.mark.parametrize("role", ROLES)
@pytest.mark.parametrize("name", ["debug_backdoor", "no_such_tool", "", "x" * 200])
def test_non_contract_names_are_unknown_for_every_role(
    mcp: McpTestClient, role: str, name: str
) -> None:
    body = error_body(mcp.call(name, {}, role=role))
    assert body["code"] == "UNKNOWN_TOOL" and len(body["message"]) < 100


# --- FastMCP's own plain-text errors become contract errors ---------------------------


def _raw_errors_server() -> FastMCP:
    server = build_mcp_server()

    def raw_tool_error() -> dict[str, str]:
        raise ToolError(f"raw text {MARKER}")

    def crash() -> dict[str, str]:
        raise RuntimeError(f"postgresql://user:{MARKER}@localhost/db")

    def shaped() -> dict[str, str]:
        raise ToolError(json.dumps({"code": "TOOL_FAILED", "message": "kept"}))

    server.tool(raw_tool_error, name="get_customer_metrics")
    server.tool(crash, name="search_activity_logs")
    server.tool(shaped, name="retrieve_domain_context")
    return server


def test_plain_text_and_masked_errors_are_normalised() -> None:
    with live_mcp(_raw_errors_server()) as client:
        raw = client.call("get_customer_metrics", {})
        crash = client.call("search_activity_logs", {})
        shaped = client.call("retrieve_domain_context", {})
    assert error_body(raw) == {"code": "TOOL_FAILED", "message": "The tool failed"}
    assert error_body(crash) == {"code": "TOOL_FAILED", "message": "The tool failed"}
    assert error_body(shaped) == {"code": "TOOL_FAILED", "message": "kept"}
    assert MARKER not in json.dumps([raw, crash])


# --- limits ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("tool", "arguments", "ok"),
    [
        ("get_customer_metrics", {"limit": 1}, True),
        ("get_customer_metrics", {"limit": 50}, True),
        ("get_customer_metrics", {"limit": 0}, False),
        ("get_customer_metrics", {"limit": 51}, False),
        ("search_activity_logs", {"user_id": "CUST-0001", "limit": 50}, True),
        ("search_activity_logs", {"user_id": "CUST-0001", "limit": 51}, False),
        ("search_activity_logs", {"user_id": "C" * 64}, True),
        ("search_activity_logs", {"user_id": "C" * 65}, False),
        ("retrieve_domain_context", {"query": "q" * 500}, True),
        ("retrieve_domain_context", {"query": "q" * 501}, False),
        (
            "get_customer_metrics",
            {"date_range": {"start": "2025-01-01", "end": "2026-01-01"}},
            True,
        ),
        (
            "get_customer_metrics",
            {"date_range": {"start": "2025-01-01", "end": "2026-01-02"}},
            False,
        ),
    ],
)
def test_limits_are_enforced_at_the_boundary(
    mcp: McpTestClient, tool: str, arguments: dict[str, object], ok: bool
) -> None:
    result = mcp.call(tool, arguments)
    if ok:
        assert result.get("isError") is not True
    else:
        assert error_body(result)["code"] == "INVALID_TOOL_ARGUMENTS"


# --- logs: correlation id, no arguments, redaction ------------------------------------


def test_failure_logs_carry_the_correlation_id_and_no_arguments(
    capfd: pytest.CaptureFixture[str],
) -> None:
    fake = FakeToolServices()
    with live_mcp(build_contract_server(fake)) as client:
        client.call(
            "get_customer_metrics",
            {"filter_params": {"status": MARKER}},
            headers={"X-Correlation-ID": "corr-invalid-1"},
        )
        fake.error = RuntimeError(f"postgresql://u:{MARKER}@db/x")
        client.call(
            "get_customer_metrics", {}, headers={"X-Correlation-ID": "corr-fail-2"}
        )
        client.call(
            "search_activity_logs",
            {"user_id": "CUST-0001"},
            role="VIEWER",
            headers={"X-Correlation-ID": "corr-denied-3"},
        )
    logs = capfd.readouterr().err
    assert "Invalid arguments for get_customer_metrics" in logs
    assert "(correlation corr-invalid-1)" in logs
    assert (
        "Tool get_customer_metrics failed: RuntimeError (correlation corr-fail-2)"
        in logs
    )
    assert (
        "Denied tool search_activity_logs for role VIEWER (correlation corr-denied-3)"
        in logs
    )
    assert MARKER not in logs and "status" not in logs.split("corr-invalid-1")[0][-200:]


def test_store_outage_gives_tool_failed_without_urls(
    capfd: pytest.CaptureFixture[str],
) -> None:
    """Real Tool_Services, unreachable stores: safe errors, nothing leaks."""
    with live_mcp(
        business_db_url=f"postgresql://datamind_analytics_ro:{MARKER}@127.0.0.1:9/x",
        mongodb_uri=f"mongodb://activity_reader:{MARKER}@127.0.0.1:9/?authSource=x",
        db_connect_timeout_ms=1000,
        db_pool_timeout_ms=500,
        mongodb_server_selection_timeout_ms=300,
        db_query_timeout_ms=500,
    ) as client:
        metrics = client.call("get_customer_metrics", {})
        activity = client.call("search_activity_logs", {"user_id": "CUST-0001"})
        resource = client.read("datamind://schema/postgresql")
        static = client.read("datamind://schema/mongodb")
    for result in (metrics, activity):
        body = error_body(result)
        assert body["code"] == "TOOL_FAILED"
        assert body["message"] in (
            "The data store is unavailable",
            "The data store did not answer in time",
            "The data store returned an error",
        )
    assert "result" not in resource and "Resource unavailable" in json.dumps(resource)
    assert "activity_events" in static["result"]["contents"][0]["text"]
    results = json.dumps([metrics, activity, resource])
    assert MARKER not in results and "127.0.0.1" not in results
    logs = capfd.readouterr().err
    at = logs.find(MARKER)
    assert at < 0, logs[max(0, at - 400) : at].replace(MARKER, "<MARKER>")
