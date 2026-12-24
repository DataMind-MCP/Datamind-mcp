"""Offline structure of the MongoDB validator and index files (task 9.5)."""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any

from app.domain.constants import CHANNELS, EVENT_TYPES, PRIORITIES

MONGO_DIR = Path(__file__).resolve().parents[1] / "migrations" / "mongodb"
VALIDATOR = json.loads(
    (MONGO_DIR / "activity_events.validator.json").read_text("utf-8")
)
INDEXES = json.loads((MONGO_DIR / "activity_events.indexes.json").read_text("utf-8"))
SCHEMA: dict[str, Any] = VALIDATOR["validator"]["$jsonSchema"]


def _patterns(node: Any) -> list[str]:
    found: list[str] = []
    if isinstance(node, dict):
        for key, value in node.items():
            if key == "pattern":
                found.append(value)
            found += _patterns(value)
    elif isinstance(node, list):
        for value in node:
            found += _patterns(value)
    return found


def test_level_action_and_top_level_rules() -> None:
    assert VALIDATOR["validationLevel"] == "strict"
    assert VALIDATOR["validationAction"] == "error"
    assert SCHEMA["required"] == [
        "event_id",
        "customer_id",
        "event_type",
        "timestamp",
        "metadata",
    ]
    assert SCHEMA["additionalProperties"] is False
    assert set(SCHEMA["properties"]) == {
        "_id",
        "event_id",
        "customer_id",
        "event_type",
        "timestamp",
        "metadata",
    }
    assert SCHEMA["properties"]["timestamp"] == {"bsonType": "date"}
    assert SCHEMA["properties"]["event_type"]["enum"] == list(EVENT_TYPES)


def test_metadata_key_rule_does_not_narrow_the_contract() -> None:
    metadata = SCHEMA["properties"]["metadata"]
    assert metadata["additionalProperties"] is False
    # (*UTF) makes MongoDB's PCRE count code points; without it, 8.0.40 counts
    # bytes and refuses 64 non-ASCII characters (observed in P3-06).
    key_rule = r"(*UTF)\A[\s\S]{0,64}\z"
    assert list(metadata["patternProperties"]) == [key_rule]
    value = metadata["patternProperties"][key_rule]
    assert value["bsonType"] == [
        "string",
        "double",
        "int",
        "long",
        "decimal",
        "bool",
        "null",
    ]
    assert value["maxLength"] == 200


def test_every_pattern_is_anchored_at_both_ends() -> None:
    patterns = _patterns(SCHEMA) + list(
        SCHEMA["properties"]["metadata"]["patternProperties"]
    )
    assert patterns and all(p.endswith(r"\z") for p in patterns)
    assert all(p.startswith(("^", r"(*UTF)\A")) for p in patterns)
    assert "^EVT-[0-9]{8,}\\z" in patterns and "^CUST-[0-9]{4,}\\z" in patterns
    assert "^TXN-[0-9]{6,}\\z" in patterns
    assert not any(p.endswith("$") for p in patterns)


def test_branches_cover_the_nine_event_types() -> None:
    branches = SCHEMA["oneOf"]
    assert len(branches) == 6
    covered: dict[str, int] = {}
    for branch in branches:
        for event_type in branch["properties"]["event_type"]["enum"]:
            covered[event_type] = covered.get(event_type, 0) + 1
    assert set(covered) == set(EVENT_TYPES)
    assert covered.pop("billing_update") == 2
    assert set(covered.values()) == {1}
    actions: list[str] = []
    for branch in branches:
        props = branch["properties"]["metadata"].get("properties", {})
        if "channel" in props:
            assert props["channel"]["enum"] == list(CHANNELS)
        if "priority" in props:
            assert props["priority"]["enum"] == list(PRIORITIES)
        if "billing_action" in props:
            actions += props["billing_action"]["enum"]
        if "amount" in props:
            assert props["amount"] == {"bsonType": "decimal"}
            assert branch["properties"]["metadata"]["required"] == [
                "billing_action",
                "transaction_id",
                "amount",
            ]
    assert sorted(actions) == sorted(
        [
            "subscription_started",
            "renewed",
            "upgraded",
            "downgraded",
            "cancelled",
            "purchase",
        ]
    )


def test_index_definitions() -> None:
    assert INDEXES["collection"] == "activity_events"
    assert INDEXES["indexes"] == [
        {
            "name": "customer_id_1_timestamp_-1",
            "key": [["customer_id", 1], ["timestamp", -1]],
            "unique": False,
        },
        {
            "name": "event_type_1_timestamp_-1",
            "key": [["event_type", 1], ["timestamp", -1]],
            "unique": False,
        },
        {"name": "event_id_1", "key": [["event_id", 1]], "unique": True},
    ]


def test_files_hold_no_credential() -> None:
    for path in MONGO_DIR.iterdir():
        text = path.read_text(encoding="utf-8")
        assert not re.search(r"://|password|activity_(owner|loader|reader)", text, re.I)
