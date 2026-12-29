"""P6-03: the deterministic REST contract (``docs/contracts/rest-api-contract.json``).

Checks the contract document itself, without a server: every schema is valid
JSON Schema 2020-12, every example validates, objects refuse unknown keys,
``data`` fields are camelCase, no forbidden field can be returned, error codes
are defined, the endpoint set covers D10 plus user administration and the
REST 1.1.0 admin AI-provider endpoints (API keys in request bodies only), Host and
internal endpoints share one ``data`` schema, the VIEWER field rules hold in the
examples, the model-metrics example is copied from the committed metadata, and
the frozen MCP contract is unchanged.
"""

from __future__ import annotations

import hashlib
import json
import re
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from jsonschema import Draft202012Validator

REPO = Path(__file__).resolve().parents[2]
CONTRACT_PATH = REPO / "docs" / "contracts" / "rest-api-contract.json"
MCP_CONTRACT = REPO / "docs" / "contracts" / "mcp-tool-contract.json"
# MCP contract 1.3.0 (External Data Sources Extension, approved in direction at
# Stage 0, 2026-12-27), LF line endings as stored in git. 1.2.0 is archived.
MCP_SHA256 = "cd9e0fcc7ff4f90dd20868aaf9599f954f58410253c3a1e567371dab8e74df91"
MCP_1_2_0 = REPO / "docs" / "contracts" / "archive" / "mcp-tool-contract-1.2.0.json"
METADATA = REPO / "server" / "models" / "churn" / "churn-rf-ds-6f4f387c9517-v1.json"

DOC: dict[str, Any] = json.loads(CONTRACT_PATH.read_text(encoding="utf-8"))
DEFS: dict[str, Any] = DOC["$defs"]
ENDPOINTS: dict[str, Any] = DOC["endpoints"]
INTERNAL: dict[str, Any] = DOC["internal"]
ROLES = {"ADMIN", "DATA_ANALYST", "VIEWER"}

# D10 section 12.2, plus the user administration of P6-07.
D10 = {
    ("GET", "/analytics/overview"),
    ("GET", "/customers"),
    ("GET", "/customers/{customerId}"),
    ("GET", "/customers/{customerId}/activity"),
    ("POST", "/churn/predict"),
    ("GET", "/churn/overview"),
    ("GET", "/churn/model-metrics"),
    ("GET", "/analytics/sessions"),
    ("GET", "/analytics/sessions/{sessionId}"),
    ("GET", "/analytics/sessions/{sessionId}/trace"),
    ("GET", "/system/status"),
}
ADMIN = {
    ("GET", "/admin/users"),
    ("POST", "/admin/users"),
    ("POST", "/admin/users/{userId}/role"),
    ("POST", "/admin/users/{userId}/deactivate"),
    ("POST", "/admin/users/{userId}/reactivate"),
}
# REST 1.1.0: admin-managed AI providers (AI_PROVIDER_MANAGEMENT.md 3.2).
AI_PROVIDERS = {
    ("GET", "/admin/ai-providers"),
    ("POST", "/admin/ai-providers/test"),
    ("POST", "/admin/ai-providers/configs"),
    ("PATCH", "/admin/ai-providers/configs/{configId}"),
    ("POST", "/admin/ai-providers/configs/{configId}/models"),
    ("POST", "/admin/ai-providers/configs/{configId}/inference-test"),
    ("POST", "/admin/ai-providers/configs/{configId}/activate"),
    ("POST", "/admin/ai-providers/configs/{configId}/disable"),
    ("POST", "/admin/ai-providers/configs/{configId}/enable"),
    ("DELETE", "/admin/ai-providers/configs/{configId}"),
}
# REST 1.2.0: External Data Sources Extension (decision record section 6.2).
DATA_SOURCES = {
    ("GET", "/admin/data-sources"),
    ("POST", "/admin/data-sources"),
    ("GET", "/admin/data-sources/{sourceId}"),
    ("POST", "/admin/data-sources/{sourceId}/connection-versions"),
    ("POST", "/admin/data-sources/{sourceId}/test"),
    ("POST", "/admin/data-sources/{sourceId}/discover"),
    ("GET", "/admin/data-sources/{sourceId}/discoveries/{discoveryId}"),
    ("POST", "/admin/data-sources/{sourceId}/preview"),
    ("POST", "/admin/data-sources/{sourceId}/mapping-versions"),
    ("POST", "/admin/data-sources/{sourceId}/mapping-versions/{version}/validate"),
    ("POST", "/admin/data-sources/{sourceId}/mapping-versions/{version}/test"),
    ("POST", "/admin/data-sources/{sourceId}/activate"),
    ("POST", "/admin/data-sources/{sourceId}/disable"),
    ("POST", "/admin/data-sources/{sourceId}/enable"),
    ("DELETE", "/admin/data-sources/{sourceId}"),
    ("PUT", "/admin/data-sources/{sourceId}/grants"),
    ("PUT", "/admin/data-sources/{sourceId}/ai-processing"),
    ("GET", "/analytics/data-sources"),
}
SOURCES_INTERNAL = {
    ("POST", "/internal/v1/sources/seal"),
    ("POST", "/internal/v1/sources/inspect"),
    ("POST", "/internal/v1/sources/retire"),
    ("POST", "/internal/v1/sources/reseal"),
    ("GET", "/internal/v1/sources/health"),
    ("POST", "/internal/v1/sources/discover"),
    ("POST", "/internal/v1/sources/preview"),
    ("POST", "/internal/v1/sources/validate"),
    ("POST", "/internal/v1/sources/probe"),
    ("POST", "/internal/v1/sources/load"),
}
EXISTING = {
    ("POST", "/auth/login"),
    ("POST", "/auth/refresh"),
    ("POST", "/auth/logout"),
    ("GET", "/auth/me"),
    ("GET", "/analytics/capabilities"),
    ("POST", "/analytics/query"),
}
D10_INTERNAL = {
    ("GET", "/internal/v1/overview"),
    ("GET", "/internal/v1/customers"),
    ("GET", "/internal/v1/customers/{customerId}"),
    ("GET", "/internal/v1/customers/{customerId}/activity"),
    ("POST", "/internal/v1/churn/predict"),
    ("GET", "/internal/v1/churn/overview"),
    ("GET", "/internal/v1/models/churn/metrics"),
    ("GET", "/internal/v1/status"),
}
FORBIDDEN_RESPONSE_FIELDS = {
    "password",
    "passwordhash",
    "refreshtoken",
    "token",
    "secret",
    "url",
    "uri",
    "dsn",
    "connectionstring",
    "path",
    "filepath",
    "artifactfile",
    "artifactsha256",
    "sha256",
    "checksum",
    "datasetchecksum",
    "libraries",
    "stack",
    "debugmessage",
    "error",
    "instanceid",
    "host",
    "port",
    "parameters",
    "arguments",
    # REST 1.1.0: LLM provider key material is never returned.
    "apikey",
    "maskedkey",
    "ciphertext",
    "keyciphertext",
    "nonce",
    "keynonce",
    "keytag",
    "keyversion",
}
AI_PROVIDER_ENDPOINTS = {
    name for name in ENDPOINTS if name.startswith("admin.aiProviders.")
}
EXAMPLE_KEY = "example-key-not-real-000000"
TOKEN_ENDPOINTS = {"auth.login", "auth.refresh"}
CAMEL = re.compile(r"^[a-z][a-zA-Z0-9]*$")
# MappingDocument concept keys are the fixed DataMind vocabulary (MCP CONCEPTS),
# not data fields; "activity_event" is the one that is not camelCase.
CONCEPT_KEYS = {"activity_event"}


def wrap(schema: dict[str, Any]) -> dict[str, Any]:
    """A schema whose local ``#/$defs/...`` references resolve."""
    return {"$defs": DEFS, **schema}


def validator(schema: dict[str, Any]) -> Draft202012Validator:
    return Draft202012Validator(wrap(schema))


def deref(node: Any) -> Any:
    if isinstance(node, dict) and "$ref" in node:
        return deref(DEFS[node["$ref"].rsplit("/", 1)[-1]])
    return node


def walk(node: Any, seen: frozenset[int] = frozenset()) -> Iterator[dict[str, Any]]:
    """Every schema object reachable from ``node`` (references followed once)."""
    node = deref(node)
    if not isinstance(node, dict) or id(node) in seen:
        return
    seen = seen | {id(node)}
    yield node
    for key in ("properties", "$defs"):
        for child in (node.get(key) or {}).values():
            yield from walk(child, seen)
    for key in ("items", "additionalProperties", "propertyNames"):
        if isinstance(node.get(key), dict):
            yield from walk(node[key], seen)
    for key in ("oneOf", "anyOf", "allOf"):
        for child in node.get(key) or []:
            yield from walk(child, seen)


def property_names(schema: Any) -> set[str]:
    return {name for node in walk(schema) for name in node.get("properties", {})}


def schemas_of(entry: dict[str, Any]) -> Iterator[tuple[str, dict[str, Any]]]:
    for part in ("query", "pathParams", "body"):
        if isinstance(entry.get(part), dict):
            yield part, entry[part]
    data = entry.get("response", {}).get("data")
    if data is not None:
        yield "data", data


def test_document_identity_and_status() -> None:
    assert DOC["version"] == "1.2.0"
    assert DOC["status"].startswith("approved by the Project Owner")
    assert set(DOC["rateLimitTiers"]) == {
        "global",
        "login",
        "refresh",
        "user",
        "concurrent",
    }
    assert DOC["rateLimitTiers"]["refresh"]["settings"] == [
        "RATE_LIMIT_REFRESH_MAX",
        "RATE_LIMIT_REFRESH_WINDOW_MS",
    ]
    assert ENDPOINTS["auth.refresh"]["rateLimit"] == "refresh"
    assert ENDPOINTS["auth.login"]["rateLimit"] == "login"


def test_every_schema_is_valid_json_schema() -> None:
    Draft202012Validator.check_schema({"$defs": DEFS})
    for name, entry in ENDPOINTS.items():
        for part, schema in schemas_of(entry):
            Draft202012Validator.check_schema(wrap(schema))
    for name, entry in INTERNAL.items():
        Draft202012Validator.check_schema(wrap(entry["data"]))


def test_endpoint_set_covers_d10_user_admin_and_existing_routes() -> None:
    routes = {(e["method"], e["path"]) for e in ENDPOINTS.values()}
    assert routes == D10 | ADMIN | AI_PROVIDERS | EXISTING | DATA_SOURCES
    internal = {(e["method"], e["path"]) for e in INTERNAL.values()}
    assert internal == D10_INTERNAL | SOURCES_INTERNAL
    for name, entry in ENDPOINTS.items():
        assert set(entry["roles"]) <= ROLES, name
        assert entry["rateLimit"] in DOC["rateLimitTiers"], name
        assert entry["auth"] in {"none", "bearer", "refreshCookie"}, name
        if entry["path"].startswith("/admin/") or name == "system.status":
            assert entry["roles"] == ["ADMIN"], name


def test_every_example_validates() -> None:
    counted = 0
    for name, entry in ENDPOINTS.items():
        for example in entry["examples"]:
            assert example["role"] in ROLES, name
            assert example["role"] in entry["roles"] or not entry["roles"], name
            for part, schema in schemas_of(entry):
                if part in example:
                    errors = list(validator(schema).iter_errors(example[part]))
                    assert errors == [], (name, example["name"], part, errors[:1])
                    counted += 1
        if entry["status"] == "new":
            assert entry["examples"], f"{name} has no example"
    assert counted >= 40


def test_objects_refuse_unknown_keys() -> None:
    def check(schema: Any, where: str) -> None:
        for node in walk(schema):
            if "properties" in node:
                assert node.get("additionalProperties") is False, where

    check({"$defs": DEFS}, "$defs")
    for name, entry in ENDPOINTS.items():
        for part, schema in schemas_of(entry):
            check(schema, f"{name}.{part}")


def test_bad_requests_are_refused_by_the_schemas() -> None:
    body = validator(ENDPOINTS["churn.predict"]["body"])
    assert not body.is_valid({"customerIds": []})
    assert not body.is_valid({"customerIds": [f"CUST-{i:04d}" for i in range(51)]})
    assert not body.is_valid({"customerIds": ["CUST-0001", "CUST-0001"]})
    assert not body.is_valid({"customerIds": ["CUST-0001"], "features": {"seats": 1}})
    query = validator(ENDPOINTS["customers.list"]["query"])
    assert not query.is_valid({"pageSize": 101})
    assert not query.is_valid({"sort": "contactEmail"})
    assert not query.is_valid({"search": ""})
    assert not validator(ENDPOINTS["auth.refresh"]["body"]).is_valid({"token": "x"})
    role = validator(ENDPOINTS["admin.users.setRole"]["body"])
    assert not role.is_valid({"role": "ROOT"})
    data = validator(ENDPOINTS["customers.detail"]["response"]["data"])
    example = ENDPOINTS["customers.detail"]["examples"][0]["data"]
    leaked = json.loads(json.dumps(example))
    leaked["customer"]["contactEmail"] = "alex.morgan@example.com"
    assert not data.is_valid(leaked)


def test_data_fields_are_camel_case() -> None:
    for name, entry in ENDPOINTS.items():
        data = entry.get("response", {}).get("data")
        for field in property_names(data) if data else set():
            assert CAMEL.match(field) or field in CONCEPT_KEYS, (name, field)
    for name, entry in INTERNAL.items():
        for field in property_names(entry["data"]):
            assert CAMEL.match(field) or field in CONCEPT_KEYS, (name, field)


def test_no_forbidden_field_can_be_returned() -> None:
    for name, entry in ENDPOINTS.items():
        data = entry.get("response", {}).get("data")
        if data is None:
            continue
        fields = {f.lower() for f in property_names(data)}
        allowed = (
            {"accesstoken", "accesstokenexpiresat", "tokentype"}
            if name in TOKEN_ENDPOINTS
            else set()
        )
        # REST 1.2.0: host, hosts and port only inside ADMIN ConnectionSettings.
        # "path" there is a field path of the source schema, never a file path.
        settings = (
            {"host", "hosts", "port", "path"}
            if name.startswith("admin.dataSources.")
            else set()
        )
        assert not (fields & FORBIDDEN_RESPONSE_FIELDS - settings), (
            name,
            fields & FORBIDDEN_RESPONSE_FIELDS - settings,
        )
        for secret in ("ciphertext", "nonce", "keyversion", "sealed", "password"):
            assert secret not in fields, (name, secret)
        assert not {f for f in fields if re.search("token(?!s)", f)} - allowed, name
        assert not {f for f in fields if "password" in f}, name
    text = json.dumps(DOC).lower()
    for marker in (
        "postgresql://",
        "mongodb://",
        ".artifacts",
        "model.joblib",
        "5321837c",
    ):
        assert marker not in text, marker


def test_error_codes_are_defined() -> None:
    codes = set(DOC["errors"])
    for name, entry in ENDPOINTS.items():
        assert set(entry["errors"]) <= codes, (name, set(entry["errors"]) - codes)
    for code, mapping in DOC["internalErrors"].items():
        assert mapping["hostCode"] in codes, code
    assert DOC["errors"]["MODEL_UNAVAILABLE"]["status"] == 503
    assert DOC["errors"]["INVALID_UPSTREAM_RESPONSE"]["status"] == 502
    assert "MODEL_UNAVAILABLE" in ENDPOINTS["churn.predict"]["errors"]


def test_host_and_internal_share_one_data_schema() -> None:
    for name, entry in INTERNAL.items():
        assert entry["auth"] == "serviceToken", name
        if name.startswith("internal.sources."):
            # Source operations serve several Host endpoints; ADMIN only.
            assert entry["roles"] == ["ADMIN"], name
            continue
        host = ENDPOINTS[entry["host"]]
        assert host["internal"] == name
        if name != "internal.status":
            assert entry["data"] == host["response"]["data"], name
            assert entry["roles"] == host["roles"], name
    status = INTERNAL["internal.status"]
    assert property_names(status["data"]) <= property_names(
        ENDPOINTS["system.status"]["response"]["data"]
    )


def _values(data: Any, path: str) -> list[Any]:
    parts = path.split(".")
    nodes = [data]
    for part in parts:
        many = part.endswith("[]")
        key = part[:-2] if many else part
        nodes = [n[key] for n in nodes]
        if many:
            nodes = [item for n in nodes for item in n]
    return nodes


def test_viewer_field_rules_hold_in_the_examples() -> None:
    for name, entry in ENDPOINTS.items():
        for rule in entry.get("fieldRules", []):
            assert rule["role"] == "VIEWER" and rule["rule"] in {"null", "forbidden"}
            if rule["field"] == "endpoint":
                assert "VIEWER" not in entry["roles"], name
                continue
            if rule["rule"] != "null":
                continue
            viewer = [e for e in entry["examples"] if e["role"] == "VIEWER"]
            assert viewer, f"{name} needs a VIEWER example"
            for example in viewer:
                assert all(
                    v is None for v in _values(example["data"], rule["field"])
                ), (
                    name,
                    rule["field"],
                )


def r(value: float) -> float:
    """The example rounds every metric to 4 decimals."""
    return round(value, 4)


def test_model_metrics_example_is_copied_from_the_metadata() -> None:
    meta = json.loads(METADATA.read_text(encoding="utf-8"))
    example = ENDPOINTS["churn.modelMetrics"]["examples"][0]["data"]
    assert example["modelVersion"] == meta["model_version"]
    assert example["trainedAt"] == meta["trained_at"]
    assert example["algorithm"] == meta["model_type"]
    assert example["datasetVersion"] == meta["dataset"]["dataset_version"]
    assert example["syntheticData"] is meta["synthetic_data"]
    tr = meta["training"]
    assert example["split"] == {
        "train": tr["train_size"],
        "test": tr["test_size"],
        "cvFolds": tr["cv_folds"],
    }
    b = meta["bands"]
    assert example["thresholds"] == {
        "decision": b["threshold"],
        "mediumFrom": b["medium_from"],
        "highFrom": b["threshold"],
    }
    h = meta["holdout_metrics"]
    assert example["testMetrics"] == {
        "accuracy": r(h["accuracy"]),
        "precision": r(h["precision"]),
        "recall": r(h["recall"]),
        "f1": r(h["f1"]),
        "rocAuc": r(h["roc_auc"]),
        "prAuc": r(h["pr_auc"]),
    }
    assert example["confusionMatrix"] == meta["confusion_matrix"]
    for cand in example["candidates"]:
        cv = meta["cv_metrics"][cand["name"]]
        assert cand["crossValidation"] == {
            "prAucMean": r(cv["pr_auc_mean"]),
            "prAucStd": r(cv["pr_auc_std"]),
            "rocAucMean": r(cv["roc_auc_mean"]),
            "rocAucStd": r(cv["roc_auc_std"]),
            "threshold": cv["threshold"],
            "accuracy": r(cv["at_threshold"]["accuracy"]),
            "precision": r(cv["at_threshold"]["precision"]),
            "recall": r(cv["at_threshold"]["recall"]),
            "f1": r(cv["at_threshold"]["f1"]),
        }, cand["name"]
    assert {c["name"] for c in example["candidates"]} == set(meta["cv_metrics"])
    fi = meta["feature_importance"]
    assert [f["feature"] for f in example["featureImportance"]] == fi["top_features"]
    assert [f["rank"] for f in example["featureImportance"]] == list(
        range(1, len(fi["top_features"]) + 1)
    )
    assert {f["method"] for f in example["featureImportance"]} == {fi["method"]}
    item = DEFS["ModelMetricsData"]["properties"]["featureImportance"]["items"]
    assert "importance" not in item["properties"]  # no fabricated values
    assert set(
        DEFS["ModelMetricsData"]["properties"]["split"]["oneOf"][1]["required"]
    ) == {
        "train",
        "test",
        "cvFolds",
    }


def test_approved_open_items_are_adopted() -> None:
    items = {item["id"]: item for item in DOC["openItems"]}
    for key in ("OD-P6-11", "OD-P6-12", "OD-P6-13"):
        assert items[key]["status"].startswith("approved"), key
    # OD-P6-11 approved per customer: the source is on every customer row.
    for schema in (
        DEFS["CustomerSummary"],
        DEFS["CustomerDetailData"]["properties"]["customer"],
    ):
        assert "churnRiskSource" in schema["required"]
    assert "churnRiskSource" not in DEFS["CustomerListData"]["properties"]
    for churn in (
        DEFS["ChurnOverviewData"],
        DEFS["OverviewData"]["properties"]["churn"],
    ):
        assert "sourceCounts" in churn["required"]
    # The examples are consistent: model rows may carry a probability, rule
    # rows never do, and the source counts add up to the distribution.
    for name in ("customers.list",):
        for example in ENDPOINTS[name]["examples"]:
            for item in example["data"]["items"]:
                if item["churnRiskSource"] == "rule":
                    assert item["churnProbability"] is None
    for data in (
        ENDPOINTS["churn.overview"]["examples"][0]["data"],
        ENDPOINTS["analytics.overview"]["examples"][0]["data"]["churn"],
    ):
        assert sum(data["sourceCounts"].values()) == sum(data["distribution"].values())


def test_ai_provider_keys_are_write_only_request_fields() -> None:
    """REST 1.1.0: apiKey exists in request bodies only, as the write-only
    ProviderApiKey; responses never carry it, and examples use a fake key."""
    assert len(AI_PROVIDER_ENDPOINTS) == 10
    key = DEFS["ProviderApiKey"]
    assert key["writeOnly"] is True
    assert (key["minLength"], key["maxLength"]) == (1, 512)
    with_key = set()
    for name, entry in ENDPOINTS.items():
        assert "ProviderApiKey" not in json.dumps(entry.get("response", {})), name
        for part in ("query", "pathParams"):
            assert "apiKey" not in property_names(entry.get(part) or {}), name
        if "apiKey" in property_names(entry.get("body") or {}):
            assert name in AI_PROVIDER_ENDPOINTS, name
            assert deref(entry["body"])["properties"]["apiKey"] == {
                "$ref": "#/$defs/ProviderApiKey"
            }
            with_key.add(name)
        for example in entry["examples"]:
            assert EXAMPLE_KEY not in json.dumps(example.get("data")), name
            if "apiKey" in (example.get("body") or {}):
                assert example["body"]["apiKey"] == EXAMPLE_KEY, name
    assert with_key == {
        "admin.aiProviders.test",
        "admin.aiProviders.create",
        "admin.aiProviders.update",
    }
    for name in AI_PROVIDER_ENDPOINTS:
        entry = ENDPOINTS[name]
        assert entry["status"] == "new" and entry["auth"] == "bearer", name
        assert entry["roles"] == ["ADMIN"], name
    remove = ENDPOINTS["admin.aiProviders.remove"]
    assert remove["response"] == {"status": 204}
    test_body = validator(ENDPOINTS["admin.aiProviders.test"]["body"])
    assert not test_body.is_valid({"provider": "local-rule", "apiKey": EXAMPLE_KEY})
    assert not test_body.is_valid({"provider": "xai", "apiKey": ""})
    assert not test_body.is_valid({"provider": "xai", "apiKey": "k" * 513})
    assert not test_body.is_valid(
        {"provider": "xai", "apiKey": EXAMPLE_KEY, "baseUrl": "https://x"}
    )
    assert not validator(ENDPOINTS["admin.aiProviders.update"]["body"]).is_valid({})
    inference = validator(ENDPOINTS["admin.aiProviders.inferenceTest"]["body"])
    assert not inference.is_valid({"confirmUsage": False})
    assert DEFS["LlmProvider"]["enum"] == [
        "openai",
        "groq",
        "openrouter",
        "ollama",
        "gemini",
        "xai",
        "anthropic",
        "local-rule",
    ]
    assert "llmModel" not in DEFS["CapabilitiesData"]["required"]
    for code, status in (
        ("PROVIDER_CHECK_FAILED", 422),
        ("PROVIDER_ACTIVE", 409),
        ("PROVIDER_ALREADY_CONFIGURED", 409),
        ("PROVIDER_STORAGE_UNAVAILABLE", 503),
    ):
        assert DOC["errors"][code]["status"] == status, code


@pytest.mark.parametrize("path", [MCP_CONTRACT])
def test_frozen_mcp_contract_is_unchanged(path: Path) -> None:
    assert hashlib.sha256(path.read_bytes()).hexdigest() == MCP_SHA256


def test_the_four_original_tools_are_byte_identical_to_1_2_0() -> None:
    old = json.loads(MCP_1_2_0.read_text(encoding="utf-8"))
    new = json.loads(MCP_CONTRACT.read_text(encoding="utf-8"))
    assert new["version"] == "1.3.0" and old["version"] == "1.2.0"
    for tool in (
        "get_customer_metrics",
        "search_activity_logs",
        "predict_churn",
        "retrieve_domain_context",
    ):
        assert json.dumps(new["tools"][tool]) == json.dumps(old["tools"][tool]), tool
    assert set(new["tools"]) - set(old["tools"]) == {
        "describe_data_source",
        "analyze_metric",
    }
    assert new["rules"][: len(old["rules"])] == old["rules"]
    assert all(new["constants"][k] == v for k, v in old["constants"].items())
