"""P5-09 / P5-10: the MCP surface with a trained model active (model mode).

The no-model mode (``predict_churn`` absent, ``UNKNOWN_TOOL``) stays covered by
the Phase 4 tests (``test_tool_schemas``, ``test_mcp_rbac_matrix``,
``test_mcp_boundary``, ``test_mcp_transport``). Here the same server is built
with a verified model (trained per session on synthetic facts) and checked
against the frozen contract: advertising, schemas, RBAC, boundary refusals,
the metadata resource, the schema resource and the churn domain context.
"""

from __future__ import annotations

import json
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest

from app.main import create_app
from app.mcp.server import build_contract_server
from app.tools import MODEL_TOOLS, REGISTERED_TOOLS, advertised_tools
from tests.contract_schema import (
    TOOLS,
    compare,
    contract_arguments,
    contract_errors,
    contract_result,
    validator,
)
from tests.fake_services import FakeToolServices
from tests.live_server import serve
from tests.mcp_client import McpTestClient, error_body, live_mcp, live_settings
from tests.ml_trained import TrainedModel

TOOL = "predict_churn"


@pytest.fixture(scope="module")
def fake(trained_churn: TrainedModel) -> FakeToolServices:
    return FakeToolServices(trained_churn.load())


@pytest.fixture(scope="module")
def mcp(fake: FakeToolServices) -> Iterator[McpTestClient]:
    with live_mcp(build_contract_server(fake)) as client:
        yield client


def test_all_four_contract_tools_are_advertised(
    mcp: McpTestClient, fake: FakeToolServices
) -> None:
    names = sorted(t["name"] for t in mcp.tools())
    assert names == sorted(TOOLS) == sorted(advertised_tools(fake))
    assert advertised_tools(FakeToolServices()) == REGISTERED_TOOLS
    assert MODEL_TOOLS == ("predict_churn",)


def test_predict_churn_schemas_and_description_match_the_contract(
    mcp: McpTestClient,
) -> None:
    tool = next(t for t in mcp.tools() if t["name"] == TOOL)
    assert tool["description"] == TOOLS[TOOL]["description"]
    assert tool["annotations"]["readOnlyHint"] is True
    for schema in (tool["inputSchema"], tool["outputSchema"]):
        validator(schema)
        text = json.dumps(schema)
        assert "$ref" not in text and "$defs" not in text
        assert "feature" not in text
    assert compare(tool["inputSchema"], contract_arguments(TOOL), result=False) == []
    assert compare(tool["outputSchema"], contract_result(TOOL), result=True) == []


@pytest.mark.parametrize(
    ("role", "outcome"),
    [("ADMIN", "ok"), ("DATA_ANALYST", "ok"), ("VIEWER", "FORBIDDEN_ROLE")],
)
def test_rbac_for_predict_churn(
    mcp: McpTestClient, fake: FakeToolServices, role: str, outcome: str
) -> None:
    fake.calls.clear()
    result = mcp.call(TOOL, {"customer_ids": ["CUST-0001"]}, role=role, sub=role)
    if outcome == "ok":
        data = result["structuredContent"]
        assert contract_errors(contract_result(TOOL), data) == []
        assert fake.model is not None
        assert data["model_version"] == fake.model.model_version
        assert fake.calls == [(TOOL, {"customer_ids": ["CUST-0001"]})]
    else:
        assert error_body(result)["code"] == outcome
        assert fake.calls == []  # refused before any read


@pytest.mark.parametrize(
    "arguments",
    [
        {},
        {"customer_ids": []},
        {"customer_ids": [f"CUST-{i:04d}" for i in range(51)]},
        {"customer_ids": ["CUST 0001"]},
        {"customer_ids": "CUST-0001"},
        {"customer_ids": ["CUST-0001"], "features": {"seats": 3}},
        {"feature_payload": [1, 2, 3]},
        {"customer_ids": [{"seats": 3}]},
        {"customer_ids": None},
    ],
)
def test_ids_only_and_limits_at_the_boundary(
    mcp: McpTestClient, fake: FakeToolServices, arguments: dict[str, Any]
) -> None:
    fake.calls.clear()
    body = error_body(mcp.call(TOOL, arguments, role="ADMIN"))
    assert body["code"] == "INVALID_TOOL_ARGUMENTS"
    assert fake.calls == []


def test_service_failure_is_a_fixed_tool_failed(
    mcp: McpTestClient, fake: FakeToolServices
) -> None:
    from app.services.errors import ServiceError

    fake.error = ServiceError("unavailable")
    try:
        body = error_body(mcp.call(TOOL, {"customer_ids": ["CUST-0001"]}))
    finally:
        fake.error = None
    assert body["code"] == "TOOL_FAILED" and "CUST" not in body["message"]


def test_model_metadata_resource_is_the_public_metadata(
    mcp: McpTestClient, fake: FakeToolServices, trained_churn: TrainedModel
) -> None:
    for role in ("VIEWER", "ADMIN", "DATA_ANALYST"):
        contents = mcp.read("datamind://models/churn/metadata", role=role)["result"][
            "contents"
        ]
        assert contents[0]["mimeType"] == "application/json"
        doc = json.loads(contents[0]["text"])
        assert doc["status"] == "active" and doc["synthetic_data"] is True
        assert doc["model_version"] == trained_churn.version
        assert doc["artifact_sha256"] == trained_churn.outcome.metadata.artifact_sha256
        assert str(trained_churn.artifacts_dir) not in contents[0]["text"]
        assert (
            ".artifacts" not in contents[0]["text"]
            and "\\\\" not in contents[0]["text"]
        )


def test_schema_resource_names_the_model_source(
    mcp: McpTestClient, trained_churn: TrainedModel
) -> None:
    text = mcp.read("datamind://schema/postgresql")["result"]["contents"][0]["text"]
    assert f"source: `model` (`{trained_churn.version}`" in text
    assert "Rule_V1" in text and "No trained churn model is active" not in text


def test_churn_domain_context_distinguishes_rule_and_model(
    mcp: McpTestClient, trained_churn: TrainedModel
) -> None:
    meta = trained_churn.outcome.metadata
    risk = mcp.call(
        "retrieve_domain_context",
        {"query": "what does high churn risk mean", "topic": "churn"},
        role="VIEWER",
    )["structuredContent"]
    assert contract_errors(contract_result("retrieve_domain_context"), risk) == []
    first = risk["matches"][0]
    assert first["id"] == "CTX-CHURN-01"
    assert "Rule_V1" in first["content"] and meta.model_version in first["content"]
    assert f"{meta.bands.threshold:.4f}" in first["content"]
    model = mcp.call(
        "retrieve_domain_context",
        {"query": "is a trained machine learning model available", "topic": "churn"},
    )["structuredContent"]
    entry = next(m for m in model["matches"] if m["id"] == "CTX-CHURN-02")
    text = entry["content"]
    assert meta.model_version in text and "synthetic" in text
    assert f"{meta.holdout_metrics.pr_auc:.3f}" in text
    assert "not a production system" in text
    assert "No trained churn model is available" not in json.dumps(model)
    again = mcp.call(
        "retrieve_domain_context",
        {"query": "is a trained machine learning model available", "topic": "churn"},
    )["structuredContent"]
    assert again == model  # deterministic


def test_real_app_advertises_predict_churn_only_with_a_verified_model(
    trained_churn: TrainedModel, tmp_path: Path, capfd: pytest.CaptureFixture[str]
) -> None:
    active = live_settings(
        churn_model_version=trained_churn.version,
        churn_model_dir=trained_churn.models_dir,
        churn_artifact_dir=trained_churn.artifacts_dir,
    )
    with serve(create_app(active)) as url:
        client = McpTestClient(url)
        try:
            names = sorted(t["name"] for t in client.tools())
        finally:
            client.close()
    assert names == sorted(TOOLS)

    missing = live_settings(
        churn_model_version=trained_churn.version,
        churn_model_dir=tmp_path,
        churn_artifact_dir=trained_churn.artifacts_dir,
    )
    with serve(create_app(missing)) as url:
        client = McpTestClient(url)
        try:
            names = sorted(t["name"] for t in client.tools())
            meta = client.read("datamind://models/churn/metadata")
        finally:
            client.close()
    assert names == sorted(REGISTERED_TOOLS) and TOOL not in names
    assert json.loads(meta["result"]["contents"][0]["text"]) == {
        "status": "not_trained"
    }
    logs = capfd.readouterr().err
    assert "Churn model not loaded: metadata_missing" in logs
    assert str(tmp_path) not in logs
