"""Discovery inference and preview masking without a database (P9-07 to P9-09)."""

from __future__ import annotations

import datetime as dt
import json
from decimal import Decimal
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.config.settings import load_settings
from app.datasources.discovery import (
    field_rule,
    infer_fields,
    is_field_path,
    plain_value,
    shape_preview,
)
from app.main import create_app
from tests.test_sources_security import KEY1, PG, SOURCE, post
from app.datasources.sealing import parse_keyring
from pydantic import SecretStr


def test_field_paths_follow_the_contract_pattern() -> None:
    assert is_field_path("customer_id") and is_field_path("plan.tier.name")
    for bad in ("", "a b", "1x", "a..b", "a.$b", ".".join(["a"] * 9)):
        assert not is_field_path(bad)


def test_mongo_inference_keeps_types_and_presence_and_drops_values() -> None:
    docs: list[dict[str, Any]] = [
        {"_id": 1, "email": "alice@example.com", "plan": {"tier": "gold"}, "n": 1},
        {"_id": 2, "email": None, "plan": {"tier": "silver"}, "n": 2.5, "bad key": 1},
        {"_id": 3, "plan": {"tier": "gold"}, "when": dt.datetime(2026, 1, 1)},
    ]
    fields, partial = infer_fields(docs)
    by = {f["path"]: f for f in fields}
    assert partial is True  # "bad key" is not a field path
    assert fields[0]["path"] == "_id" and by["_id"]["primaryKey"]
    assert by["plan.tier"]["type"] == "string" and by["plan.tier"]["presence"] == 1.0
    assert by["email"]["nullable"] is True and by["email"]["presence"] == pytest.approx(
        0.6667
    )
    assert by["n"]["type"].startswith("mixed:")
    assert by["when"]["type"] == "date"
    assert "alice" not in json.dumps(fields)


def test_preview_hides_secrets_and_masks_personal_fields() -> None:
    fields = ["id", "email", "password_hash", "api_key", "first_name", "plan", "note"]
    rows = [
        {
            "id": 7,
            "email": "alice@example.com",
            "password_hash": "$argon2id$v=19$...",
            "api_key": "sk-live-123",
            "first_name": "Alice",
            "plan": "gold",
            "note": "contact bob@example.org",
        }
    ] * 12
    data = shape_preview(fields, rows)
    assert len(data["rows"]) == 10
    assert data["hidden"] == ["password_hash", "api_key"]
    assert data["masked"] == ["email", "first_name"]
    assert "password_hash" not in data["rows"][0] and "api_key" not in data["rows"][0]
    assert data["rows"][0]["email"] == "a***@example.com"
    assert data["rows"][0]["first_name"] == "A***"
    text = json.dumps(data)
    assert "alice@" not in text and "sk-live" not in text and "argon2" not in text


def test_plain_values_are_json_safe_and_emails_never_pass() -> None:
    assert plain_value(Decimal("12.50")) == 12.5
    assert plain_value(b"\x00\x01") == "[binary]"
    assert plain_value({"a": 1}) == "[structured]"
    assert plain_value(dt.date(2026, 1, 2)) == "2026-01-02"
    assert plain_value("x" * 500) == "x" * 200
    assert plain_value("carol@example.net") == "c***@example.net"
    assert plain_value(float("nan")) is None


@pytest.mark.parametrize(
    ("name", "rule"),
    [
        ("password", "hidden"),
        ("user_token", "hidden"),
        ("contact_email", "masked"),
        ("phone", "masked"),
        ("amount", "plain"),
    ],
)
def test_field_rules(name: str, rule: str) -> None:
    assert field_rule(name) == rule


def test_discover_and_preview_endpoints_open_the_sealed_credential(
    valid_env: pytest.MonkeyPatch, monkeypatch: pytest.MonkeyPatch
) -> None:
    valid_env.setenv("DATA_SOURCE_MASTER_KEYS", KEY1)
    client = TestClient(create_app(load_settings(_env_file=None)))
    sealed = (
        parse_keyring(KEY1)
        .seal(SecretStr("pw-for-tests"), SOURCE, 1, "postgresql")
        .to_wire()
    )
    seen: list[str] = []

    def fake(self: Any, settings: Any, password: SecretStr, pg: Any, mongo: Any) -> Any:
        seen.append(password.get_secret_value())
        return (
            {"partial": False, "items": []}
            if not seen[1:]
            else shape_preview(["email"], [{"email": "a@b.co"}])
        )

    monkeypatch.setattr("app.services.sources.SourceService.with_connection", fake)
    ref = {"sourceId": SOURCE, "connectionVersion": 1, "settings": PG, "sealed": sealed}
    assert post(client, "discover", ref).json() == {"partial": False, "items": []}
    preview = post(
        client,
        "preview",
        {
            **ref,
            "relation": {"schema": "public", "name": "accounts"},
            "fields": ["email"],
            "limit": 10,
        },
    )
    assert preview.json()["rows"] == [{"email": "a***@b.co"}]
    assert preview.headers["cache-control"] == "no-store"
    assert seen == ["pw-for-tests", "pw-for-tests"]
    too_many = post(
        client,
        "preview",
        {
            **ref,
            "relation": {"schema": "public", "name": "accounts"},
            "fields": ["email"],
            "limit": 11,
        },
    )
    assert too_many.status_code == 400
