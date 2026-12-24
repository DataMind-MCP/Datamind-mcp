"""Helpers that compare JSON schemas with the frozen contract v1.1.0 (Phase 4).

``docs/contracts/mcp-tool-contract.json`` is read only. :func:`compare` walks a
schema produced by the server (a Pydantic model schema or an advertised MCP
schema) and the contract schema side by side and lists every difference in
property names, ``required``, ``additionalProperties``, nullability, types,
enums, patterns and bounds. Descriptions, titles, defaults and ``format`` are
ignored. An ``integer`` where the contract says ``number`` is accepted (every
integer is a JSON number).
"""

from __future__ import annotations

import copy
import json
from pathlib import Path
from typing import Any

from jsonschema import Draft202012Validator

CONTRACT_PATH = (
    Path(__file__).resolve().parents[2]
    / "docs"
    / "contracts"
    / "mcp-tool-contract.json"
)
CONTRACT: dict[str, Any] = json.loads(CONTRACT_PATH.read_text(encoding="utf-8"))
TOOLS: dict[str, Any] = CONTRACT["tools"]
CONTRACT_TOOLS = tuple(TOOLS)
BOUND_KEYS = (
    "enum",
    "pattern",
    "minimum",
    "maximum",
    "minLength",
    "maxLength",
    "minItems",
    "maxItems",
)
FORBIDDEN_FIELDS = (
    "churn_risk_source",
    "churnRiskSource",
    "event_id",
    "not_scorable",
    "feature_payload",
)


def contract_arguments(tool: str) -> dict[str, Any]:
    return dict(TOOLS[tool]["arguments"])


def contract_result(tool: str) -> dict[str, Any]:
    return dict(TOOLS[tool]["result"])


def deref(schema: dict[str, Any]) -> dict[str, Any]:
    """Inline every local ``$ref`` and drop ``$defs``."""
    defs = schema.get("$defs", {})

    def walk(node: Any) -> Any:
        if isinstance(node, dict):
            if "$ref" in node:
                name = node["$ref"].rsplit("/", 1)[-1]
                merged = {k: v for k, v in node.items() if k != "$ref"}
                return walk({**copy.deepcopy(defs[name]), **merged})
            return {k: walk(v) for k, v in node.items() if k != "$defs"}
        if isinstance(node, list):
            return [walk(v) for v in node]
        return node

    result: dict[str, Any] = walk(schema)
    return result


def _split_null(schema: dict[str, Any]) -> tuple[dict[str, Any], bool]:
    if "anyOf" not in schema:
        return schema, False
    branches = [b for b in schema["anyOf"] if b.get("type") != "null"]
    nullable = len(branches) != len(schema["anyOf"])
    if len(branches) == 1:
        return {**branches[0]}, nullable
    return {"anyOf": branches}, nullable


def _types(branches: list[dict[str, Any]]) -> set[str]:
    return {
        "number" if b.get("type") == "integer" else str(b.get("type")) for b in branches
    }


def compare(
    actual: dict[str, Any], expected: dict[str, Any], path: str = "$", *, result: bool
) -> list[str]:
    """Differences between ``actual`` (server) and ``expected`` (contract).

    ``result=False`` (arguments): ``required`` must be equal. ``result=True``:
    every contract-required property must be required (always emitted).
    """
    problems: list[str] = []
    a, a_null = _split_null(actual)
    e, e_null = _split_null(expected)
    if a_null != e_null:
        problems.append(f"{path}: nullable {a_null}, contract {e_null}")
    if "anyOf" in e:
        if "anyOf" not in a or _types(a["anyOf"]) != _types(e["anyOf"]):
            problems.append(f"{path}: union types differ")
            return problems
        for branch in e["anyOf"]:
            if branch.get("type") == "string":
                mine = [b for b in a["anyOf"] if b.get("type") == "string"]
                if not mine or mine[0].get("maxLength") != branch.get("maxLength"):
                    problems.append(f"{path}: string branch maxLength differs")
        return problems
    e_type, a_type = e.get("type"), a.get("type")
    if e_type == "number":
        if a_type not in ("number", "integer"):
            problems.append(f"{path}: type {a_type}, contract number")
    elif e_type != a_type:
        problems.append(f"{path}: type {a_type}, contract {e_type}")
    for key in BOUND_KEYS:
        if a.get(key) != e.get(key):
            problems.append(f"{path}: {key} {a.get(key)!r}, contract {e.get(key)!r}")
    if e_type == "object":
        if "properties" in e:
            a_props, e_props = a.get("properties", {}), e["properties"]
            if set(a_props) != set(e_props):
                problems.append(
                    f"{path}: properties {sorted(a_props)}, contract {sorted(e_props)}"
                )
            if a.get("additionalProperties") is not False:
                problems.append(f"{path}: additionalProperties must be false")
            a_req, e_req = set(a.get("required", [])), set(e.get("required", []))
            if (result and not e_req <= a_req) or (not result and a_req != e_req):
                problems.append(
                    f"{path}: required {sorted(a_req)}, contract {sorted(e_req)}"
                )
            for name in sorted(set(a_props) & set(e_props)):
                problems += compare(
                    a_props[name], e_props[name], f"{path}.{name}", result=result
                )
        else:
            a_names = a.get("propertyNames", {})
            e_names = e.get("propertyNames", {})
            for key in ("enum", "maxLength"):
                if a_names.get(key) != e_names.get(key):
                    problems.append(f"{path}: propertyNames {key} differs")
            problems += compare(
                a.get("additionalProperties", {}),
                e.get("additionalProperties", {}),
                f"{path}.*",
                result=result,
            )
    if e_type == "array":
        problems += compare(
            a.get("items", {}), e.get("items", {}), f"{path}[]", result=result
        )
    return problems


def validator(schema: dict[str, Any]) -> Draft202012Validator:
    Draft202012Validator.check_schema(schema)
    return Draft202012Validator(schema)


def contract_errors(schema: dict[str, Any], instance: Any) -> list[str]:
    return [e.message for e in validator(schema).iter_errors(instance)]


def field_names(schema: Any) -> set[str]:
    """Every property name anywhere in a schema."""
    names: set[str] = set()
    if isinstance(schema, dict):
        names |= set(schema.get("properties", {}))
        for value in schema.values():
            names |= field_names(value)
    elif isinstance(schema, list):
        for value in schema:
            names |= field_names(value)
    return names
