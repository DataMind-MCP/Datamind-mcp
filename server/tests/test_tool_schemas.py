"""P4-07: advertised tools, schemas and results of the MCP server (Req 9, 10).

Uses the real ``build_contract_server`` through FastMCP's in-memory client for
``tools/list`` (no identity needed), and validates every sample output against
both the advertised ``outputSchema`` and the frozen contract result schema.
"""

from __future__ import annotations

import asyncio
import json
from typing import Any

import pytest
from fastmcp import Client

from app.mcp.server import build_contract_server
from app.models.contract import RetrieveDomainContextArgs
from app.tools import REGISTERED_TOOLS
from tests.contract_schema import (
    CONTRACT_TOOLS,
    compare,
    contract_arguments,
    contract_errors,
    contract_result,
    validator,
)
from tests.fake_services import CONTEXT, FakeToolServices


def _listed() -> dict[str, Any]:
    async def run() -> dict[str, Any]:
        async with Client(build_contract_server(FakeToolServices())) as client:
            return {
                tool.name: {
                    "input": tool.input_schema,
                    "output": tool.output_schema,
                    "read_only": (
                        tool.annotations.read_only_hint if tool.annotations else None
                    ),
                    "description": tool.description,
                }
                for tool in await client.list_tools()
            }

    return asyncio.run(run())


LISTED = _listed()


def test_exactly_the_registered_tools_are_advertised() -> None:
    assert (
        sorted(LISTED)
        == sorted(REGISTERED_TOOLS)
        == sorted(
            [
                "get_customer_metrics",
                "search_activity_logs",
                "retrieve_domain_context",
                "describe_data_source",
                "analyze_metric",
            ]
        )
    )
    assert "predict_churn" not in LISTED
    assert set(LISTED) < set(CONTRACT_TOOLS)


@pytest.mark.parametrize("tool", REGISTERED_TOOLS)
def test_advertised_schemas_match_the_contract(tool: str) -> None:
    entry = LISTED[tool]
    assert entry["read_only"] is True
    assert entry["description"]
    validator(entry["input"])
    validator(entry["output"])
    assert compare(entry["input"], contract_arguments(tool), result=False) == []
    assert compare(entry["output"], contract_result(tool), result=True) == []
    for schema in (entry["input"], entry["output"]):
        text = json.dumps(schema)
        assert "$ref" not in text and "$defs" not in text
        assert "churn_risk_source" not in text and "event_id" not in text


def _domain_samples() -> list[dict[str, Any]]:
    queries = [
        {"query": "what does high churn risk mean", "topic": "churn"},
        {"query": "usage score"},
        {"query": "zebra"},
        {"query": "limits and roles", "topic": "guardrails"},
    ]
    return [
        CONTEXT.search(RetrieveDomainContextArgs.model_validate(q)).model_dump(
            mode="json"
        )
        for q in queries
    ]


def _samples(tool: str) -> list[dict[str, Any]]:
    fake = FakeToolServices()
    if tool == "retrieve_domain_context":
        return _domain_samples()
    base = fake.results[tool]
    if tool == "get_customer_metrics":
        empty = {
            **base,
            "filters": {},
            "date_range": {"end": "2026-01-01"},
            "summary": {
                "customers": 0,
                "total_monthly_spend": 0.0,
                "avg_monthly_spend": None,
                "avg_usage_score": None,
                "by_status": {"active": 0, "at_risk": 0, "churned": 0},
            },
            "customers": [],
        }
        return [base, empty]
    if tool == "describe_data_source":
        internal = {
            **base,
            "source": {
                **base["source"],
                "kind": "internal",
                "as_of_policy": "dataset",
                "mapping_version": None,
            },
            "data_quality": [],
        }
        return [base, internal]
    if tool == "analyze_metric":
        unavailable = {
            **base,
            "available": False,
            "unavailable_reason": "capability_unavailable",
            "missing": ["subscription.monthly_price"],
            "rows": [],
            "total": None,
        }
        return [base, unavailable]
    return [
        base,
        {"user_id": "CUST-9999", "returned": 0, "event_counts": {}, "events": []},
    ]


@pytest.mark.parametrize("tool", REGISTERED_TOOLS)
def test_results_validate_against_advertised_and_contract_schemas(tool: str) -> None:
    for sample in _samples(tool):
        assert contract_errors(LISTED[tool]["output"], sample) == [], sample
        assert contract_errors(contract_result(tool), sample) == [], sample


@pytest.mark.parametrize("tool", REGISTERED_TOOLS)
def test_advertised_output_schema_refuses_what_the_contract_refuses(tool: str) -> None:
    sample = _samples(tool)[0]
    broken = {**sample, "churn_risk_source": "rule"}
    assert contract_errors(LISTED[tool]["output"], broken)
    assert contract_errors(contract_result(tool), broken)
