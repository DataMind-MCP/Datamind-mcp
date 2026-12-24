"""P4-07: the full role matrix on one shared Host session (Req 9, design 9).

The session is opened as ``datamind-host``/VIEWER, like the Host's, and every
call carries its own user token, so identities change from call to call.
"""

from __future__ import annotations

import json
from collections.abc import Iterator
from typing import Any

import pytest

from app.mcp.server import build_contract_server
from app.security.rbac import RESOURCE_ROLES, can_read_resource
from tests.fake_services import FakeToolServices
from tests.mcp_client import McpTestClient, error_body, live_mcp

VALID_ARGS: dict[str, dict[str, Any]] = {
    "get_customer_metrics": {"limit": 2},
    "search_activity_logs": {"user_id": "CUST-0001"},
    "retrieve_domain_context": {"query": "usage score"},
    "predict_churn": {"customer_ids": ["CUST-0001"]},
}
# Expected outcome per (role, tool): "ok" or the contract error code.
MATRIX: dict[str, dict[str, str]] = {
    "ADMIN": {
        "get_customer_metrics": "ok",
        "search_activity_logs": "ok",
        "retrieve_domain_context": "ok",
        "predict_churn": "UNKNOWN_TOOL",
    },
    "DATA_ANALYST": {
        "get_customer_metrics": "ok",
        "search_activity_logs": "ok",
        "retrieve_domain_context": "ok",
        "predict_churn": "UNKNOWN_TOOL",
    },
    "VIEWER": {
        "get_customer_metrics": "ok",
        "search_activity_logs": "FORBIDDEN_ROLE",
        "retrieve_domain_context": "ok",
        "predict_churn": "FORBIDDEN_ROLE",
    },
}
RESOURCES = (
    "datamind://schema/postgresql",
    "datamind://schema/mongodb",
    "datamind://models/churn/metadata",
)


@pytest.fixture(scope="module")
def fake() -> FakeToolServices:
    return FakeToolServices()


@pytest.fixture(scope="module")
def mcp(fake: FakeToolServices) -> Iterator[McpTestClient]:
    with live_mcp(build_contract_server(fake)) as client:
        yield client


def test_the_whole_matrix_on_one_session_with_changing_identities(
    mcp: McpTestClient, fake: FakeToolServices
) -> None:
    outcomes: dict[tuple[str, str], str] = {}
    # Interleave roles so a cached identity would show up as a wrong outcome.
    for round_ in range(2):
        for tool in VALID_ARGS:
            for role in ("VIEWER", "ADMIN", "DATA_ANALYST"):
                fake.calls.clear()
                result = mcp.call(tool, VALID_ARGS[tool], role=role, sub=f"u-{role}")
                if result.get("isError"):
                    outcome = error_body(result)["code"]
                    assert fake.calls == [], (role, tool)  # refused before any read
                else:
                    outcome = "ok"
                    assert [c[0] for c in fake.calls] == [tool]
                previous = outcomes.setdefault((role, tool), outcome)
                assert previous == outcome, (round_, role, tool)
    assert {(r, t): o for (r, t), o in outcomes.items()} == {
        (r, t): MATRIX[r][t] for r in MATRIX for t in MATRIX[r]
    }


def test_resources_for_every_role_on_the_same_session(mcp: McpTestClient) -> None:
    for role in ("VIEWER", "ADMIN", "DATA_ANALYST", "VIEWER"):
        for uri in RESOURCES:
            message = mcp.read(uri, role=role)
            assert message["result"]["contents"][0]["uri"] == uri, (role, uri)


def test_unknown_roles_cannot_read_resources_or_authenticate(
    mcp: McpTestClient,
) -> None:
    assert RESOURCE_ROLES == {"ADMIN", "DATA_ANALYST", "VIEWER"}
    assert not can_read_resource("GUEST") and not can_read_resource("")
    for method, params in (
        ("tools/call", {"name": "get_customer_metrics", "arguments": {}}),
        ("resources/read", {"uri": RESOURCES[0]}),
        ("resources/list", None),
    ):
        response = mcp.rpc(method, params, role="SUPERUSER")
        assert response.status_code == 401, method


def test_tools_list_is_the_same_for_every_role(mcp: McpTestClient) -> None:
    lists = {
        role: sorted(t["name"] for t in mcp.tools(role=role))
        for role in ("ADMIN", "DATA_ANALYST", "VIEWER")
    }
    assert len({json.dumps(v) for v in lists.values()}) == 1
    assert "predict_churn" not in lists["VIEWER"]
