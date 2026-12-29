"""Service DTOs equal the frozen contract v1.1.0 objects (task 12.5, Req 22.2, 23.3).

Reads ``docs/contracts/mcp-tool-contract.json`` (read only). ``churn_risk_source``
(FC-01, not approved) appears in no DTO.
"""

from __future__ import annotations

import json
import typing
from pathlib import Path
from typing import Any

import pytest
from pydantic import BaseModel

from app.domain import constants as c
from app.services import dto

CONTRACT = json.loads(
    (
        Path(__file__).resolve().parents[2]
        / "docs"
        / "contracts"
        / "mcp-tool-contract.json"
    ).read_text(encoding="utf-8")
)
TOOLS = CONTRACT["tools"]
METRICS = TOOLS["get_customer_metrics"]["result"]
ACTIVITY = TOOLS["search_activity_logs"]["result"]
PAIRS: list[tuple[type[BaseModel], dict[str, Any]]] = [
    (dto.CustomerMetricsOutput, METRICS),
    (dto.CustomerDTO, METRICS["properties"]["customers"]["items"]),
    (dto.SummaryDTO, METRICS["properties"]["summary"]),
    (dto.DateRangeDTO, METRICS["properties"]["date_range"]["anyOf"][0]),
    (dto.ActivityLogsOutput, ACTIVITY),
    (dto.ActivityEventDTO, ACTIVITY["properties"]["events"]["items"]),
]


@pytest.mark.parametrize(("model", "schema"), PAIRS, ids=[m.__name__ for m, _ in PAIRS])
def test_fields_equal_the_contract(
    model: type[BaseModel], schema: dict[str, Any]
) -> None:
    assert set(model.model_fields) == set(schema["properties"])
    assert model.model_config.get("extra") == "forbid"
    assert model.model_config.get("strict") is True
    required = {n for n, f in model.model_fields.items() if f.is_required()}
    assert set(schema.get("required", [])) <= required


def test_customer_dto_has_exactly_17_fields_and_no_source() -> None:
    assert len(dto.CustomerDTO.model_fields) == 17
    for model, _ in PAIRS:
        assert "churn_risk_source" not in model.model_fields
        assert "churnRiskSource" not in model.model_fields


def _enum(model: type[BaseModel], field: str) -> list[str]:
    return list(typing.get_args(model.model_fields[field].annotation))


def test_enums_and_patterns_equal_the_contract() -> None:
    items = METRICS["properties"]["customers"]["items"]["properties"]
    for field, key in (
        ("industry", "industry"),
        ("plan_tier", "plan_tier"),
        ("region", "region"),
        ("status", "status"),
        ("churn_risk", "churn_risk"),
    ):
        assert _enum(dto.CustomerDTO, field) == items[field]["enum"]
        assert _enum(dto.CustomerDTO, field) == list(c.CUSTOMER_FILTER_VALUES[key])
    event_items = ACTIVITY["properties"]["events"]["items"]["properties"]
    assert (
        _enum(dto.ActivityEventDTO, "event_type") == event_items["event_type"]["enum"]
    )
    assert c.TIMESTAMP_PATTERN == event_items["timestamp"]["pattern"]
    assert (
        c.DATE_PATTERN
        == METRICS["properties"]["date_range"]["anyOf"][0]["properties"]["start"][
            "pattern"
        ]
    )
    assert items["customer_id"]["pattern"] == c.ENTITY_ID_PATTERN
    ranges = CONTRACT["constants"]["CHURN_FEATURE_RANGES"]
    for field in (
        "tenure_months",
        "monthly_spend",
        "support_tickets_90d",
        "last_login_days",
        "contract_months",
        "usage_score",
    ):
        metadata = dto.CustomerDTO.model_fields[field].metadata
        lo = next(m.ge for m in metadata if hasattr(m, "ge"))
        hi = next(m.le for m in metadata if hasattr(m, "le"))
        assert [lo, hi] == ranges[field], field
