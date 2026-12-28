"""Threat-model tests of the External Data Sources Extension (P9-25).

Each test names the threat (EXTERNAL_DATA_SOURCES_DECISIONS.md section 10) and
checks the control without a database:

* T1 forged or edited source binding (dms) -> signature check, 401;
* T2 replayed bound token -> replay guard, 401;
* T3 credential disclosure in responses and logs (load, failed load);
* T4 operator injection through source values (MongoDB) and SQL text (PostgreSQL);
* T5 driver text in error messages;
* T6 a model or user choosing the source -> no argument can carry it.
"""

from __future__ import annotations

import base64
import json
import logging
from typing import Any

import pytest
from fastapi.testclient import TestClient
from pydantic import SecretStr

from app.config.settings import load_settings
from app.datasources.errors import SourceError
from app.datasources.sealing import parse_keyring
from app.main import create_app
from app.models.contract import AnalyzeMetricArgs
from app.security.service_token import (
    InvalidServiceToken,
    ReplayGuard,
    ServiceTokenVerifier,
)
from app.semantic.engine import MongoBackend, PostgresBackend, check_pipeline, plan
from app.semantic.model import parse_mapping
from tests.conftest import TEST_SECRET
from tests.test_semantic import AS_OF, MAPPING
from tests.test_sources_security import KEY1, PASSWORD, PG, SOURCE, post
from tests.tokens import make_token

OTHER = "9a1b2c3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d"


def _b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _swap_claims(token: str, change: dict[str, Any]) -> str:
    header, payload, signature = token.split(".")
    claims = json.loads(base64.urlsafe_b64decode(payload + "=" * (-len(payload) % 4)))
    claims.update(change)
    return f"{header}.{_b64(json.dumps(claims).encode())}.{signature}"


def test_t1_an_edited_binding_fails_the_signature_check() -> None:
    verifier = ServiceTokenVerifier(TEST_SECRET)
    token = make_token(overrides={"dms": {"id": SOURCE, "cv": 1, "mv": 1}})
    assert verifier.verify(token).dms is not None
    for change in (
        {"dms": {"id": OTHER, "cv": 1, "mv": 1}},
        {"dms": {"id": SOURCE, "cv": 2, "mv": 1}},
        {"role": "ADMIN"},
    ):
        with pytest.raises(InvalidServiceToken) as caught:
            verifier.verify(_swap_claims(token, change))
        assert caught.value.reason == "bad_signature"
    # Dropping the claim is an edit too: never silently "internal".
    header, payload, signature = token.split(".")
    claims = json.loads(base64.urlsafe_b64decode(payload + "=" * (-len(payload) % 4)))
    claims.pop("dms")
    stripped = f"{header}.{_b64(json.dumps(claims).encode())}.{signature}"
    with pytest.raises(InvalidServiceToken):
        verifier.verify(stripped)


def test_t2_a_bound_token_cannot_be_replayed() -> None:
    verifier = ServiceTokenVerifier(TEST_SECRET, replay_guard=ReplayGuard())
    token = make_token(overrides={"dms": {"id": SOURCE, "cv": 1, "mv": 1}})
    verifier.verify(token)
    with pytest.raises(InvalidServiceToken) as caught:
        verifier.verify(token)
    assert caught.value.reason == "replayed"


def test_t3_load_never_returns_or_logs_the_credential(
    valid_env: pytest.MonkeyPatch,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    valid_env.setenv("DATA_SOURCE_MASTER_KEYS", KEY1)
    client = TestClient(create_app(load_settings(_env_file=None)))
    sealed = parse_keyring(KEY1).seal(SecretStr(PASSWORD), SOURCE, 1, "postgresql")
    wire = sealed.to_wire()
    outcomes = iter([{"status": "ok"}, SourceError("auth_failed")])

    def inspect(*_: Any, **__: Any) -> Any:
        outcome = next(outcomes)
        if isinstance(outcome, Exception):
            raise outcome
        return outcome

    monkeypatch.setattr("app.services.sources.inspect_settings", inspect)
    body = {
        "sourceId": SOURCE,
        "connectionVersion": 1,
        "mappingVersion": 1,
        "settings": PG,
        "sealed": wire,
        "mapping": MAPPING,
    }
    caplog.set_level(logging.DEBUG)
    ok = post(client, "load", body)
    failed = post(client, "load", body)
    assert ok.status_code == 200 and failed.status_code == 503
    assert failed.json() == {
        "code": "SOURCE_UNAVAILABLE",
        "message": "the data source is not available",
        "reason": "auth_failed",
    }
    text = " ".join([ok.text, failed.text, caplog.text])
    for secret in (PASSWORD, wire["ciphertext"], wire["nonce"], "db.example.com"):
        assert secret not in text


def test_t4_source_values_are_data_in_mongodb_pipelines() -> None:
    doc = parse_mapping(
        {
            **MAPPING,
            "concepts": {
                **MAPPING["concepts"],
                "customer": {
                    **MAPPING["concepts"]["customer"],
                    "fields": {
                        "plan_tier": {
                            "path": "tier",
                            "type": "enum",
                            "valueMap": {"$where": "starter", "{'$gt': ''}": "starter"},
                        }
                    },
                },
            },
        }
    )
    args = AnalyzeMetricArgs.model_validate(
        {"metric": "customer_count", "filters": {"plan_tier": "starter"}}
    )
    p = plan(args, doc, AS_OF, external=True, same_store=lambda a, b: True)
    no_client: Any = None
    pipeline = MongoBackend(client=no_client, database="d", timeout_ms=1).compile(
        p, grouped=False
    )
    check_pipeline(pipeline)

    def keys(node: Any) -> list[str]:
        if isinstance(node, dict):
            return [k for k in node] + [x for v in node.values() for x in keys(v)]
        if isinstance(node, list):
            return [x for v in node for x in keys(v)]
        return []

    # "$where" appears only as a value inside an $in list, never as an operator key.
    assert "$where" not in keys(pipeline)
    assert "$where" in json.dumps(pipeline)
    lookup = {"from": "users", "localField": "a", "foreignField": "b", "as": "c"}
    for bad in (
        [{"$lookup": lookup}],  # a collection outside the mapping
        [{"$lookup": {**lookup, "from": "clients", "pipeline": []}}],  # sub-pipeline
        [{"$unionWith": "users"}],
        [{"$out": "copy"}],
    ):
        with pytest.raises(SourceError):
            check_pipeline(bad, ("clients",))
    check_pipeline([{"$lookup": {**lookup, "from": "clients"}}], ("clients",))


def test_t4_postgres_values_never_enter_the_sql_text() -> None:
    args = AnalyzeMetricArgs.model_validate(
        {"metric": "revenue", "filters": {"plan_tier": "starter"}}
    )
    p = plan(
        args, parse_mapping(MAPPING), AS_OF, external=True, same_store=lambda a, b: True
    )
    query, params = PostgresBackend(connection=lambda: None, timeout_ms=1).compile(
        p, grouped=False
    )
    text = query.as_string(None)
    assert "O'Basic" not in text and ";" not in text
    assert any("O'Basic" in str(param) for param in params)


def test_t6_no_argument_can_name_a_source_or_carry_sql() -> None:
    from pydantic import ValidationError

    extras: list[dict[str, Any]] = [
        {"source": OTHER},
        {"dms": {"id": OTHER, "cv": 1, "mv": 1}},
        {"sql": "SELECT 1"},
        {"pipeline": [{"$match": {}}]},
        {"connection": "postgresql://x"},
    ]
    for extra in extras:
        with pytest.raises(ValidationError):
            AnalyzeMetricArgs.model_validate({"metric": "revenue", **extra})
