"""P4-07: seeded property tests over the live MCP boundary (design 15).

1. Every response is either a result valid under the contract or a contract
   error ``{code, message}``; never plain text.
2. An invalid argument set gives ``INVALID_TOOL_ARGUMENTS`` and the message holds
   none of the marker strings placed in the input.
5. No result holds ``churn_risk_source``, ``event_id`` or an unmasked email.
"""

from __future__ import annotations

import json
import random
import re
from collections.abc import Iterator
from typing import Any

import pytest

from app.mcp.server import build_contract_server
from app.models.contract import ARGUMENT_MODELS
from tests.contract_schema import contract_errors, contract_result
from tests.fake_services import FakeToolServices
from tests.mcp_client import McpTestClient, live_mcp
from tests.prop import for_seeds

TOOLS = ("get_customer_metrics", "search_activity_logs", "retrieve_domain_context")
UNMASKED_EMAIL = re.compile(r"[A-Za-z0-9._%+-]{2,}@[A-Za-z0-9.-]+\.[A-Za-z]{2,}")
FILTER_VALUES = {
    "industry": ["fintech", "saas", "retail"],
    "plan_tier": ["starter", "enterprise"],
    "region": ["europe", "apac"],
    "status": ["active", "at_risk", "churned"],
    "churn_risk": ["low", "high"],
}


def _marker(rng: random.Random) -> str:
    return f"zzm{rng.randrange(10**8):08d}"


def _value(rng: random.Random, good: Any, marker: str) -> Any:
    """Mostly the good value; sometimes a wrong type, null or a marker string."""
    roll = rng.random()
    if roll < 0.7:
        return good
    return rng.choice([None, marker, 7, True, [marker], {"$ne": marker}, 3.5])


def _arguments(tool: str, rng: random.Random) -> dict[str, Any]:
    marker = _marker(rng)
    args: dict[str, Any] = {}
    if tool == "get_customer_metrics":
        if rng.random() < 0.6:
            keys = rng.sample(sorted(FILTER_VALUES), rng.randint(0, 3))
            args["filter_params"] = {
                k: _value(rng, rng.choice(FILTER_VALUES[k]), marker) for k in keys
            }
        if rng.random() < 0.4:
            window = {"start": "2025-03-01", "end": "2025-12-31"}
            args["date_range"] = {
                k: _value(rng, v, marker)
                for k, v in window.items()
                if rng.random() < 0.7
            }
        if rng.random() < 0.5:
            args["limit"] = _value(rng, rng.randint(1, 50), marker)
    elif tool == "search_activity_logs":
        args["user_id"] = _value(rng, f"CUST-{rng.randint(1, 9999):04d}", marker)
        if rng.random() < 0.5:
            args["event_types"] = _value(rng, ["login", "page_view"], marker)
        if rng.random() < 0.4:
            args["timestamp_range"] = {
                k: _value(rng, v, marker)
                for k, v in {
                    "start": "2026-01-01T00:00:00Z",
                    "end": "2026-12-01T00:00:00+01:00",
                }.items()
                if rng.random() < 0.7
            }
        if rng.random() < 0.4:
            args["limit"] = _value(rng, rng.randint(1, 50), marker)
    else:
        args["query"] = _value(rng, rng.choice(["churn", "usage score", "x"]), marker)
        if rng.random() < 0.5:
            args["topic"] = _value(rng, rng.choice(["churn", "metrics"]), marker)
    if rng.random() < 0.1:
        args[marker] = marker  # unknown key
    return args


def _markers(value: Any) -> set[str]:
    text = json.dumps(value)
    return set(re.findall(r"zzm\d{8}", text))


def _model_accepts(tool: str, args: dict[str, Any]) -> bool:
    try:
        ARGUMENT_MODELS[tool].model_validate(args)
    except Exception:
        return False
    return True


@pytest.fixture(scope="module")
def mcp() -> Iterator[McpTestClient]:
    with live_mcp(build_contract_server(FakeToolServices())) as client:
        yield client


@pytest.mark.parametrize("tool", TOOLS)
def test_every_response_is_a_contract_result_or_a_contract_error(
    mcp: McpTestClient, tool: str
) -> None:
    seen_valid = seen_invalid = 0
    for seed in for_seeds(60, f"mcp-boundary-{tool}"):
        rng = random.Random(seed)
        args = _arguments(tool, rng)
        result = mcp.call(tool, args)
        text = result["content"][0]["text"]
        if result.get("isError"):
            body = json.loads(text)  # never plain text
            assert set(body) == {"code", "message"}
            assert body["code"] == "INVALID_TOOL_ARGUMENTS", (args, body)
            assert not _markers(body), (args, body)  # property 2
            assert not _model_accepts(tool, args), args
            seen_invalid += 1
        else:
            data = result["structuredContent"]
            assert contract_errors(contract_result(tool), data) == []
            assert _model_accepts(tool, args), args
            dumped = json.dumps(data)
            assert "churn_risk_source" not in dumped and "event_id" not in dumped
            assert not UNMASKED_EMAIL.search(dumped.replace("***@", "@@@"))
            seen_valid += 1
    assert seen_valid and seen_invalid  # both branches were exercised
