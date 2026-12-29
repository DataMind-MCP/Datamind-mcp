"""P4-01: the strict contract models mirror contract v1.1.0 (Req 2).

Every argument and result model is compared with the frozen contract JSON at
every nesting level, then valid and invalid samples are checked against both the
model and the contract schema (jsonschema, UI-4).
"""

from __future__ import annotations

from collections.abc import Callable
from typing import Any, get_args

import pytest
from pydantic import BaseModel, ValidationError

from app.models import contract as m
from app.semantic.model import CAPABILITIES
from app.services import dto
from tests.contract_schema import (
    CONTRACT_TOOLS,
    FORBIDDEN_FIELDS,
    compare,
    contract_arguments,
    contract_errors,
    contract_result,
    deref,
    field_names,
    validator,
)


def schema_of(model: type[BaseModel]) -> dict[str, Any]:
    return deref(model.model_json_schema(mode="validation"))


@pytest.mark.parametrize("tool", CONTRACT_TOOLS)
def test_argument_models_equal_the_contract(tool: str) -> None:
    assert (
        compare(
            schema_of(m.ARGUMENT_MODELS[tool]), contract_arguments(tool), result=False
        )
        == []
    )


@pytest.mark.parametrize("tool", CONTRACT_TOOLS)
def test_result_models_equal_the_contract(tool: str) -> None:
    assert (
        compare(schema_of(m.RESULT_MODELS[tool]), contract_result(tool), result=True)
        == []
    )


def test_compare_reports_real_differences() -> None:
    """The comparison is not vacuous: each kind of drift is reported."""
    good = schema_of(m.GetCustomerMetricsArgs)
    contract = contract_arguments("get_customer_metrics")
    assert compare(good, contract, result=False) == []
    drifted: list[dict[str, Any]] = []
    mutations: tuple[Callable[[dict[str, Any]], object], ...] = (
        lambda s: s["properties"].pop("limit"),
        lambda s: s.update(additionalProperties=True),
        lambda s: s.update(required=["limit"]),
        lambda s: s["properties"]["limit"].update(maximum=500),
        lambda s: s["properties"]["filter_params"]["properties"]["status"].update(
            enum=["active"]
        ),
        lambda s: s["properties"]["date_range"]["properties"]["start"].update(
            pattern="."
        ),
        lambda s: s["properties"].update(
            limit={"anyOf": [{"type": "integer"}, {"type": "null"}]}
        ),
    )
    for mutate in mutations:
        copy_ = deref(good)
        mutate(copy_)
        drifted.append(copy_)
    for schema in drifted:
        assert compare(schema, contract, result=False), schema


def test_the_contract_covers_exactly_six_tools() -> None:
    assert len(CONTRACT_TOOLS) == 6
    assert set(CONTRACT_TOOLS) == set(m.ARGUMENT_MODELS) == set(m.RESULT_MODELS)


@pytest.mark.parametrize(
    "model", [*m.ARGUMENT_MODELS.values(), *m.RESULT_MODELS.values()]
)
def test_models_are_strict_and_schemas_are_valid(model: type[BaseModel]) -> None:
    assert model.model_config.get("extra") == "forbid"
    assert model.model_config.get("strict") is True
    assert model.model_config.get("frozen") is True
    schema = schema_of(model)
    validator(schema)  # a valid draft 2020-12 schema
    assert not field_names(schema) & set(FORBIDDEN_FIELDS)
    assert "null" not in str(
        [p for p in schema.get("properties", {}).values() if "default" in p]
    )


def test_optional_argument_schemas_have_no_null_and_no_default() -> None:
    for model in m.ARGUMENT_MODELS.values():
        schema = schema_of(model)
        for name, prop in schema["properties"].items():
            if name not in schema.get("required", []):
                assert "default" not in prop, (model.__name__, name)
                assert "null" not in str(prop.get("anyOf", "")), (model.__name__, name)


def test_service_dto_module_reexports_the_same_classes() -> None:
    assert dto.CustomerMetricsOutput is m.CustomerMetricsOutput
    assert dto.CustomerDTO is m.CustomerDTO
    assert dto.SummaryDTO is m.SummaryDTO
    assert dto.DateRangeDTO is m.DateRange
    assert dto.ActivityLogsOutput is m.ActivityLogsOutput
    assert dto.ActivityEventDTO is m.ActivityEventDTO
    assert dto.CustomerFilters is m.CustomerFilters


# --- valid and invalid arguments ------------------------------------------------------

VALID: dict[str, list[dict[str, Any]]] = {
    "get_customer_metrics": [
        {},
        {"limit": 1},
        {"limit": 50},
        {"filter_params": {}},
        {
            "filter_params": {
                "industry": "saas",
                "plan_tier": "growth",
                "region": "europe",
                "status": "at_risk",
                "churn_risk": "high",
            }
        },
        {"date_range": {}},
        {"date_range": {"start": "2026-01-01"}},
        {"date_range": {"end": "2026-01-01"}},
        {"date_range": {"start": "2025-01-01", "end": "2026-01-01"}},  # 365 days
        {"date_range": {"start": "2028-02-29", "end": "2028-02-29"}},
    ],
    "search_activity_logs": [
        {"user_id": "CUST-0001"},
        {"user_id": "CUST-0001", "limit": 50, "event_types": ["login"]},
        {"user_id": "CUST-0001", "event_types": list(get_args(m.ActivityEventType))},
        {"user_id": "CUST-0001", "timestamp_range": {}},
        {"user_id": "CUST-0001", "timestamp_range": {"start": "2026-01-01T00:00:00Z"}},
        {"user_id": "CUST-0001", "timestamp_range": {"end": "2026-01-01T00:00"}},
        {
            "user_id": "CUST-0001",
            "timestamp_range": {
                "start": "2026-01-01T02:00:00+02:00",
                "end": "2026-01-01T00:00:00Z",
            },
        },
    ],
    "predict_churn": [
        {"customer_ids": ["CUST-0001"]},
        {"customer_ids": [f"CUST-{i:04d}" for i in range(50)]},
    ],
    "retrieve_domain_context": [
        {"query": "x"},
        {"query": "q" * 500, "topic": "guardrails"},
        {"query": "what does high churn risk mean", "topic": "churn"},
    ],
    "describe_data_source": [{}],
    "analyze_metric": [
        {"metric": "customer_count"},
        {"metric": "revenue", "group_by": "period", "period": "month"},
        {"metric": "customer_count", "group_by": "plan_tier", "limit": 50},
        {
            "metric": "transaction_count",
            "filters": {"plan_tier": "enterprise", "region": "europe"},
            "date_range": {"start": "2025-01-01", "end": "2026-01-01"},
        },
    ],
}

# (arguments, also refused by the contract JSON schema alone)
INVALID: dict[str, list[tuple[dict[str, Any], bool]]] = {
    "get_customer_metrics": [
        ({"limit": 0}, True),
        ({"limit": 51}, True),
        ({"limit": 500}, True),
        ({"limit": "5"}, True),
        ({"limit": 5.0}, False),  # 5.0 is a JSON integer; strict models refuse it
        ({"limit": True}, True),
        ({"limit": None}, True),
        ({"where": "1=1"}, True),
        ({"filter_params": None}, True),
        ({"filter_params": {"status": "deleted"}}, True),
        ({"filter_params": {"status": None}}, True),
        ({"filter_params": {"segment": "growth"}}, True),
        ({"filter_params": {"industry": "SaaS"}}, True),
        ({"date_range": None}, True),
        ({"date_range": {"start": None}}, True),
        ({"date_range": {"start": "2026-02-30"}}, True),
        ({"date_range": {"start": "2026/01/01"}}, True),
        ({"date_range": {"from": "2026-01-01"}}, True),
        ({"date_range": {"start": "2025-01-01", "end": "2026-01-02"}}, False),
        ({"date_range": {"start": "2026-02-01", "end": "2026-01-01"}}, False),
    ],
    "search_activity_logs": [
        ({}, True),
        ({"user_id": None}, True),
        ({"user_id": "CUST 1/../admin"}, True),
        ({"user_id": "x" * 65}, True),
        ({"user_id": {"$ne": None}}, True),
        ({"user_id": "CUST-0001", "event_types": []}, True),
        ({"user_id": "CUST-0001", "event_types": ["purchase"]}, True),
        ({"user_id": "CUST-0001", "event_types": ["login"] * 10}, True),
        ({"user_id": "CUST-0001", "event_types": None}, True),
        ({"user_id": "CUST-0001", "timestamp_range": None}, True),
        ({"user_id": "CUST-0001", "timestamp_range": {"start": "2026-01-01"}}, True),
        ({"user_id": "CUST-0001", "timestamp_range": {"start": None}}, True),
        ({"user_id": "CUST-0001", "limit": 0}, True),
        ({"user_id": "CUST-0001", "limit": 51}, True),
        (
            {
                "user_id": "CUST-0001",
                "timestamp_range": {
                    "start": "2026-02-02T00:00:00Z",
                    "end": "2026-02-01T00:00:00Z",
                },
            },
            False,
        ),
        (
            {
                "user_id": "CUST-0001",
                "timestamp_range": {
                    "start": "2026-01-01T00:00:00Z",
                    "end": "2026-01-01T01:59:00+02:00",
                },
            },
            False,
        ),
    ],
    "predict_churn": [
        ({}, True),
        ({"customer_ids": []}, True),
        ({"customer_ids": [f"CUST-{i}" for i in range(51)]}, True),
        ({"feature_payload": [{"usage_score": 10}]}, True),
        ({"customer_ids": ["bad id"]}, True),
        ({"customer_ids": None}, True),
    ],
    "retrieve_domain_context": [
        ({}, True),
        ({"query": ""}, True),
        ({"query": "q" * 501}, True),
        ({"query": "churn", "topic": "secrets"}, True),
        ({"query": "churn", "topic": None}, True),
        ({"query": None}, True),
        ({"query": "churn", "path": "../../etc/passwd"}, True),
    ],
    "describe_data_source": [
        ({"source_id": "3f2b8c1e-7a4d-4e9b-8c21-5d6e7f8a9b0c"}, True),
        ({"sql": "SELECT 1"}, True),
    ],
    "analyze_metric": [
        ({}, True),
        ({"metric": "passwords"}, True),
        ({"metric": "revenue", "group_by": "period"}, True),
        ({"metric": "revenue", "period": "month"}, True),
        ({"metric": "revenue", "group_by": "region", "period": "month"}, True),
        ({"metric": "revenue", "limit": 0}, True),
        ({"metric": "revenue", "limit": 51}, True),
        ({"metric": "revenue", "group_by": None}, True),
        ({"metric": "revenue", "filters": {"status": "deleted"}}, True),
        ({"metric": "revenue", "query": "SELECT * FROM customers"}, True),
        ({"metric": "revenue", "source": "internal"}, True),
        (
            {
                "metric": "revenue",
                "date_range": {"start": "2025-01-01", "end": "2026-01-02"},
            },
            False,
        ),
    ],
}


@pytest.mark.parametrize("tool", CONTRACT_TOOLS)
def test_valid_arguments_pass_model_and_contract(tool: str) -> None:
    for args in VALID[tool]:
        m.ARGUMENT_MODELS[tool].model_validate(args)
        assert contract_errors(contract_arguments(tool), args) == [], args


@pytest.mark.parametrize("tool", CONTRACT_TOOLS)
def test_invalid_arguments_are_refused(tool: str) -> None:
    for args, schema_refuses in INVALID[tool]:
        with pytest.raises(ValidationError):
            m.ARGUMENT_MODELS[tool].model_validate(args)
        if schema_refuses:
            assert contract_errors(contract_arguments(tool), args), args


def test_argument_dump_keeps_only_supplied_keys() -> None:
    args = m.GetCustomerMetricsArgs.model_validate(
        {"filter_params": {"status": "active"}, "date_range": {"start": "2026-01-01"}}
    )
    assert args.model_dump(exclude_unset=True) == {
        "filter_params": {"status": "active"},
        "date_range": {"start": "2026-01-01"},
    }
    assert (
        m.GetCustomerMetricsArgs.model_validate({}).model_dump(exclude_unset=True) == {}
    )


def test_timestamp_order_key_handles_offsets_and_fractions() -> None:
    key = m.utc_sort_key
    assert key("2026-01-01T02:00:00+02:00") == key("2026-01-01T00:00:00Z")
    assert key("2026-01-01T00:00") == key("2026-01-01T00:00:00")
    assert key("2026-01-01T00:00:00.1") > key("2026-01-01T00:00:00.09")
    with pytest.raises(ValueError):
        key("2026-01-01")


# --- results ------------------------------------------------------------------------


def _customer(**overrides: Any) -> dict[str, Any]:
    base: dict[str, Any] = {
        "customer_id": "CUST-0001",
        "company_name": "Acme Analytics",
        "contact_name": "Priya S.",
        "contact_email": "p***@example.com",
        "industry": "saas",
        "plan_tier": "growth",
        "region": "europe",
        "status": "active",
        "churn_risk": "low",
        "signup_date": "2025-01-23",
        "seats": 12,
        "tenure_months": 23,
        "monthly_spend": 199.0,
        "support_tickets_90d": 1,
        "last_login_days": 0,
        "contract_months": 12,
        "usage_score": 45.45,
    }
    return {**base, **overrides}


SAMPLE_RESULTS: dict[str, dict[str, Any]] = {
    "get_customer_metrics": {
        "filters": {"industry": "saas"},
        "date_range": None,
        "limit": 20,
        "summary": {
            "customers": 1,
            "total_monthly_spend": 199.0,
            "avg_monthly_spend": 199.0,
            "avg_usage_score": 45.45,
            "by_status": {"active": 1, "at_risk": 0, "churned": 0},
        },
        "customers": [_customer()],
    },
    "search_activity_logs": {
        "user_id": "CUST-0001",
        "returned": 1,
        "event_counts": {"login": 3},
        "events": [
            {
                "user_id": "CUST-0001",
                "event_type": "login",
                "timestamp": "2026-12-01T03:04:05.006Z",
                "metadata": {"channel": "web"},
            }
        ],
    },
    "predict_churn": {
        "model_version": "m-1",
        "predictions": [
            {
                "customer_id": "CUST-0001",
                "churn_probability": 0.5,
                "churn_risk": "medium",
                "will_churn": False,
            }
        ],
        "not_found": ["CUST-DOES-NOT-EXIST"],
    },
    "retrieve_domain_context": {
        "query": "churn",
        "topic": None,
        "matches": [
            {"id": "CTX-CHURN-01", "topic": "churn", "title": "t", "content": "c"}
        ],
    },
    "describe_data_source": {
        "source": {
            "kind": "external",
            "label": "Acme billing",
            "as_of": "2026-12-23T23:00:00Z",
            "as_of_policy": "request_time",
            "time_zone": "Europe/Berlin",
            "history": {
                "earliest": "2025-01-01",
                "latest": None,
                "max_range_days": 365,
            },
            "mapping_version": 2,
        },
        "capabilities": [
            {
                "id": cap,
                "available": cap == "customer.list",
                "missing": [] if cap == "customer.list" else ["transaction.amount"],
            }
            for cap in CAPABILITIES
        ],
        "concepts": [
            {"concept": "customer", "mapped": True, "missing_optional": ["region"]}
        ],
        "data_quality": [
            {
                "code": "unmapped_values",
                "concept": "customer",
                "field": "plan_tier",
                "count": 3,
                "share": 0.015,
            }
        ],
    },
    "analyze_metric": {
        "metric": "revenue",
        "unit": "currency",
        "currency": "USD",
        "group_by": "period",
        "period": "month",
        "date_range": {"start": "2026-10-01", "end": "2026-12-23"},
        "available": True,
        "unavailable_reason": None,
        "missing": [],
        "rows": [{"key": "2026-10", "value": 1250.5, "count": 12}],
        "total": {"value": 1250.5, "count": 12},
        "coverage": {
            "considered": 12,
            "excluded": 1,
            "reasons": [{"code": "unmapped_values", "count": 1}],
        },
        "as_of": "2026-12-23T23:00:00Z",
        "capability": "revenue.by_period",
    },
}


def test_analyze_metric_results_keep_the_availability_rule() -> None:
    sample = SAMPLE_RESULTS["analyze_metric"]
    unavailable = {
        **sample,
        "available": False,
        "unavailable_reason": "outside_history",
        "rows": [],
        "total": None,
    }
    m.AnalyzeMetricOutput.model_validate(unavailable)
    assert contract_errors(contract_result("analyze_metric"), unavailable) == []
    for broken in (
        {**unavailable, "total": {"value": 1.0, "count": 1}},
        {**unavailable, "unavailable_reason": None},
        {**sample, "unavailable_reason": "outside_history"},
        {**sample, "total": None},
    ):
        with pytest.raises(ValidationError):
            m.AnalyzeMetricOutput.model_validate(broken)
        assert contract_errors(contract_result("analyze_metric"), broken)


@pytest.mark.parametrize("tool", CONTRACT_TOOLS)
def test_sample_results_round_trip_and_match_the_contract(tool: str) -> None:
    sample = SAMPLE_RESULTS[tool]
    model = m.RESULT_MODELS[tool].model_validate(sample)
    dumped = model.model_dump(mode="json")
    assert dumped == sample
    assert contract_errors(contract_result(tool), dumped) == []
    assert contract_errors(schema_of(m.RESULT_MODELS[tool]), dumped) == []


def test_results_refuse_unmasked_email_and_extra_keys() -> None:
    bad = dict(SAMPLE_RESULTS["get_customer_metrics"])
    bad["customers"] = [_customer(contact_email="priya.sharma@example.com")]
    with pytest.raises(ValidationError):
        m.CustomerMetricsOutput.model_validate(bad)
    with pytest.raises(ValidationError):
        m.CustomerDTO.model_validate(_customer(churn_risk_source="rule"))
    event = dict(SAMPLE_RESULTS["search_activity_logs"]["events"][0])
    with pytest.raises(ValidationError):
        m.ActivityEventDTO.model_validate({**event, "event_id": "EVT-00000001"})
    with pytest.raises(ValidationError):
        m.ActivityEventDTO.model_validate({**event, "metadata": {"note": "x" * 201}})
    with pytest.raises(ValidationError):
        m.ActivityEventDTO.model_validate({**event, "metadata": {"k" * 65: 1}})


def test_returned_must_equal_the_events() -> None:
    bad = {**SAMPLE_RESULTS["search_activity_logs"], "returned": 2}
    with pytest.raises(ValidationError):
        m.ActivityLogsOutput.model_validate(bad)


def test_open_ended_echo_and_required_nulls_serialise_as_the_contract_says() -> None:
    assert m.DateRange.model_validate({}).model_dump() == {}
    assert m.DateRange.model_validate({"end": "2026-01-01"}).model_dump() == {
        "end": "2026-01-01"
    }
    assert m.CustomerFilters.model_validate({}).model_dump(mode="json") == {}
    sample = {
        **SAMPLE_RESULTS["get_customer_metrics"],
        "filters": {},
        "date_range": {"start": "2026-01-01"},
        "summary": {
            "customers": 0,
            "total_monthly_spend": 0.0,
            "avg_monthly_spend": None,
            "avg_usage_score": None,
            "by_status": {"active": 0, "at_risk": 0, "churned": 0},
        },
        "customers": [],
    }
    dumped = m.CustomerMetricsOutput.model_validate(sample).model_dump(mode="json")
    assert dumped == sample
    assert contract_errors(contract_result("get_customer_metrics"), dumped) == []
    context = m.DomainContextOutput(query="q", topic=None, matches=[])
    assert context.model_dump() == {"query": "q", "topic": None, "matches": []}


def test_error_body_model() -> None:
    body = m.ContractErrorBody(code="TOOL_FAILED", message="The tool failed")
    assert body.model_dump() == {"code": "TOOL_FAILED", "message": "The tool failed"}
    with pytest.raises(ValidationError):
        m.ContractErrorBody.model_validate({"code": "SQL_ERROR", "message": "x"})
