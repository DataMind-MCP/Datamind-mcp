"""Contract error shaping (P4-06, design 8): mapping table and safe messages."""

from __future__ import annotations

import json
from typing import Any, get_args

import pytest
from pydantic import ValidationError

from app.mcp.errors import (
    SERVICE_ERROR_MESSAGES,
    from_service_error,
    is_contract_error,
    safe_field,
    tool_error,
    validation_message,
)
from app.models.contract import ContractErrorBody, GetCustomerMetricsArgs
from app.services.errors import ServiceError, ServiceErrorCategory

MARKER = "zz-marker-9c1e"


def _body(exc: Exception) -> dict[str, Any]:
    body = json.loads(str(exc))
    ContractErrorBody.model_validate(body)
    return dict(body)


def test_every_service_category_has_a_fixed_mapping() -> None:
    assert set(SERVICE_ERROR_MESSAGES) == set(get_args(ServiceErrorCategory))
    for category in get_args(ServiceErrorCategory):
        body = _body(from_service_error(ServiceError(category, "limit")))
        if category == "validation":
            assert body == {
                "code": "INVALID_TOOL_ARGUMENTS",
                "message": "Invalid value for 'limit'",
            }
        else:
            assert body == {
                "code": "TOOL_FAILED",
                "message": SERVICE_ERROR_MESSAGES[category],
            }
            assert "limit" not in body["message"]


@pytest.mark.parametrize(
    ("path", "shown"),
    [
        ("limit", "limit"),
        ("filter_params.industry", "filter_params.industry"),
        ("date_range.<x>", "date_range.<field>"),
        (f"{MARKER} x", "<field>"),
        ("a" * 65, "<field>"),
        (None, "<field>"),
        ("", "<field>"),
    ],
)
def test_field_paths_are_shown_only_when_plain(path: str | None, shown: str) -> None:
    assert safe_field(path) == shown


@pytest.mark.parametrize(
    "arguments",
    [
        {"limit": 500},
        {"limit": MARKER},
        {"filter_params": {"status": MARKER}},
        {"filter_params": {MARKER: "x"}},
        {MARKER: 1},
        {"date_range": {"start": MARKER}},
        {"date_range": {"start": "2025-01-01", "end": "2026-01-05"}},
    ],
)
def test_validation_messages_never_repeat_input(arguments: dict[str, Any]) -> None:
    with pytest.raises(ValidationError) as info:
        GetCustomerMetricsArgs.model_validate(arguments)
    message = validation_message(info.value)
    assert MARKER not in message and "500" not in message
    assert "input" not in message.lower() or "Input should" in message
    assert len(message) <= 300 and message


def test_unknown_keys_show_a_placeholder() -> None:
    with pytest.raises(ValidationError) as info:
        GetCustomerMetricsArgs.model_validate({MARKER: 1})
    assert validation_message(info.value) == "<field>: unknown field"


def test_non_validation_causes_give_a_generic_message() -> None:
    assert validation_message(None) == "Invalid arguments"
    assert validation_message(RuntimeError(MARKER)) == "Invalid arguments"


def test_contract_error_detection() -> None:
    assert is_contract_error(str(tool_error("TOOL_FAILED", "x")))
    assert not is_contract_error("Error calling tool 'x'")
    assert not is_contract_error(json.dumps({"code": "SQL", "message": "x"}))
    assert not is_contract_error(json.dumps({"code": "TOOL_FAILED"}))
    assert not is_contract_error(
        json.dumps({"code": "TOOL_FAILED", "message": "x", "extra": 1})
    )


def test_messages_are_capped() -> None:
    assert len(_body(tool_error("TOOL_FAILED", "x" * 1000))["message"]) == 300
