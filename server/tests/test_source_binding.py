"""Per-request source binding (P9-14, P9-15): the ``dms`` claim, advertising,
refusal of the original tools, ``SOURCE_NOT_LOADED`` and isolation between
interleaved requests on one shared MCP session. No database: fake services and
fake source loading.
"""

from __future__ import annotations

import base64
from collections.abc import Iterator
from typing import Any

import pytest
from fastapi.testclient import TestClient
from pydantic import SecretStr

from app.config.settings import load_settings
from app.datasources.sealing import parse_keyring
from app.main import create_app
from app.mcp.server import build_contract_server
from app.security.service_token import (
    InvalidServiceToken,
    ServiceTokenVerifier,
    SourceClaim,
)
from app.semantic.model import parse_mapping
from app.services.loaded_sources import LoadedSources
from tests.conftest import TEST_SECRET
from tests.fake_services import FakeToolServices
from tests.mcp_client import McpTestClient, error_body, live_mcp
from tests.test_semantic import MAPPING
from tests.test_sources_security import KEY1, PG, SOURCE, post
from tests.tokens import bearer, make_token

A = "3f2b8c1e-7a4d-4e9b-8c21-5d6e7f8a9b0c"
B = "9a1b2c3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d"
EXTERNAL = {"describe_data_source", "analyze_metric", "retrieve_domain_context"}


def dms(source: str = A, cv: Any = 1, mv: Any = 1, **extra: Any) -> dict[str, Any]:
    return {"id": source, "cv": cv, "mv": mv, **extra}


# --- the claim ------------------------------------------------------------------


def test_a_valid_claim_is_read_and_absent_means_internal() -> None:
    verifier = ServiceTokenVerifier(TEST_SECRET)
    identity = verifier.verify(make_token(overrides={"dms": dms(cv=3, mv=7)}))
    assert identity.dms == SourceClaim(id=A, cv=3, mv=7)
    assert verifier.verify(make_token()).dms is None


@pytest.mark.parametrize(
    "claim",
    [
        dms(url="postgresql://x"),  # extra key
        {"id": A, "cv": 1},  # missing key
        dms(source=A.upper()),  # uppercase UUID
        dms(source="internal"),
        dms(source=A + "\n"),
        dms(cv=0),
        dms(mv=-1),
        dms(cv=True),
        dms(cv=1.0),
        dms(cv="1"),
        dms(mv=2_147_483_648),
        [A, 1, 1],
        "3f2b8c1e-7a4d-4e9b-8c21-5d6e7f8a9b0c",
        {"id": None, "cv": 1, "mv": 1},
    ],
)
def test_a_malformed_claim_is_refused(claim: Any) -> None:
    with pytest.raises(InvalidServiceToken) as caught:
        ServiceTokenVerifier(TEST_SECRET).verify(make_token(overrides={"dms": claim}))
    assert caught.value.reason == "bad_claims"


def test_a_malformed_claim_is_401_on_mcp_and_internal(valid_env: Any) -> None:
    client = TestClient(create_app(load_settings(_env_file=None)))
    token = make_token(overrides={"dms": dms(cv=0)})
    mcp = client.post("/mcp", headers=bearer(token), json={})
    assert mcp.status_code == 401
    internal = client.get("/internal/v1/status", headers=bearer(token))
    assert internal.status_code == 401


def test_internal_rest_never_answers_a_bound_request(valid_env: Any) -> None:
    client = TestClient(create_app(load_settings(_env_file=None)))
    token = make_token(role="ADMIN", overrides={"dms": dms()})
    response = client.get("/internal/v1/status", headers=bearer(token))
    assert response.status_code == 503
    assert response.json()["code"] == "SOURCE_NOT_LOADED"


# --- MCP advertising, refusal and isolation -----------------------------------------


@pytest.fixture(scope="module")
def fake() -> FakeToolServices:
    services = FakeToolServices()
    services.loaded = {(A, 1, 1), (B, 2, 5)}
    return services


@pytest.fixture(scope="module")
def mcp(fake: FakeToolServices) -> Iterator[McpTestClient]:
    with live_mcp(build_contract_server(fake)) as client:
        yield client


def bound(claim: dict[str, Any] | None, role: str = "DATA_ANALYST") -> str:
    return make_token(role=role, overrides={"dms": claim} if claim else None)


def test_a_bound_request_lists_only_the_source_tools(mcp: McpTestClient) -> None:
    internal = {t["name"] for t in mcp.tools()}
    assert {"get_customer_metrics", "search_activity_logs"} <= internal
    assert EXTERNAL <= internal
    external = {t["name"] for t in mcp.tools(token=bound(dms()))}
    assert external == EXTERNAL


@pytest.mark.parametrize("tool", ["get_customer_metrics", "search_activity_logs"])
def test_a_bound_request_never_reaches_an_internal_tool(
    mcp: McpTestClient, fake: FakeToolServices, tool: str
) -> None:
    before = len(fake.calls)
    args: dict[str, Any] = (
        {"limit": 2} if tool == "get_customer_metrics" else {"user_id": "C-1"}
    )
    result = mcp.call(tool, args, token=bound(dms()))
    assert error_body(result)["code"] == "UNKNOWN_TOOL"
    assert len(fake.calls) == before


def test_an_unknown_binding_is_tool_failed_not_loaded(
    mcp: McpTestClient, fake: FakeToolServices
) -> None:
    for claim in (dms(cv=2), dms(mv=2), dms(source=B, cv=1, mv=1)):
        result = mcp.call("describe_data_source", {}, token=bound(claim))
        body = error_body(result)
        assert body == {
            "code": "TOOL_FAILED",
            "message": "The data source is not loaded",
        }


def test_interleaved_sessions_each_get_their_own_source(
    mcp: McpTestClient, fake: FakeToolServices
) -> None:
    """One shared MCP session, users alternating between two sources and internal."""
    fake.sources_seen.clear()
    plan = [
        dms(),
        None,
        dms(source=B, cv=2, mv=5),
        dms(),
        None,
        dms(source=B, cv=2, mv=5),
    ]
    for claim in plan * 2:
        role = "VIEWER" if claim and claim["id"] == B else "DATA_ANALYST"
        result = mcp.call(
            "analyze_metric", {"metric": "customer_count"}, token=bound(claim, role)
        )
        assert result.get("isError") is not True, result
    expected = [
        SourceClaim(id=c["id"], cv=c["cv"], mv=c["mv"]) if c else None for c in plan * 2
    ]
    assert fake.sources_seen == expected


def test_a_tool_argument_cannot_choose_the_source(mcp: McpTestClient) -> None:
    for args in ({"source": B}, {"dms": dms(source=B)}, {"source_id": B}):
        result = mcp.call("describe_data_source", args, token=bound(dms()))
        assert error_body(result)["code"] == "INVALID_TOOL_ARGUMENTS"


# --- the loaded-source registry and /sources/load -------------------------------------


def test_registry_versions_retire_and_idle_eviction() -> None:
    now = [1000.0]
    registry = LoadedSources(max_loaded=2, idle_ttl_s=60, clock=lambda: now[0])
    doc = parse_mapping(MAPPING)
    settings: Any = object()
    registry.put((A, 1, 1), settings, SecretStr("p"), doc)
    registry.put((A, 1, 2), settings, SecretStr("p"), doc)
    assert registry.has((A, 1, 1)) and registry.has((A, 1, 2))
    registry.put((B, 1, 1), settings, SecretStr("p"), doc)  # evicts the oldest
    assert not registry.has((A, 1, 1)) and len(registry) == 2
    assert registry.retire(A) == 1 and not registry.has((A, 1, 2))
    now[0] += 61
    assert not registry.has((B, 1, 1))
    assert registry.health_items() == []


def test_load_registers_the_versions_and_retire_drops_them(
    valid_env: pytest.MonkeyPatch, monkeypatch: pytest.MonkeyPatch
) -> None:
    valid_env.setenv("DATA_SOURCE_MASTER_KEYS", KEY1)
    app = create_app(load_settings(_env_file=None))
    client = TestClient(app)
    sealed = (
        parse_keyring(KEY1)
        .seal(SecretStr("pw-for-tests"), SOURCE, 1, "postgresql")
        .to_wire()
    )
    inspection = {"status": "ok"}
    monkeypatch.setattr(
        "app.services.sources.inspect_settings", lambda *a, **k: inspection
    )
    body = {
        "sourceId": SOURCE,
        "connectionVersion": 1,
        "mappingVersion": 3,
        "settings": PG,
        "sealed": sealed,
        "mapping": MAPPING,
    }
    loaded = post(client, "load", body)
    assert loaded.status_code == 200, loaded.json()
    data = loaded.json()
    assert data["loaded"] is True and data["legacyProfile"] is False
    assert "revenue.by_period" in data["capabilities"]
    assert "churn.prediction" not in data["capabilities"]
    service = app.state.source_service
    assert service.is_loaded((SOURCE, 1, 3))
    assert "pw-for-tests" not in loaded.text
    health = client.get(
        "/internal/v1/sources/health", headers=bearer(make_token(role="ADMIN"))
    ).json()
    assert health["items"][0]["sourceId"] == SOURCE
    assert health["items"][0]["health"]["status"] == "up"
    post(client, "retire", {"sourceId": SOURCE})
    assert not service.is_loaded((SOURCE, 1, 3))
    inspection["status"] = "not_read_only"
    refused = post(client, "load", body)
    assert (
        refused.status_code == 422 and refused.json()["code"] == "SOURCE_CHECK_FAILED"
    )
    assert not service.is_loaded((SOURCE, 1, 3))
    wrong_key = {**body, "connectionVersion": 2}  # the AAD binds the version
    assert post(client, "load", wrong_key).status_code == 422
    assert post(client, "load", body, "DATA_ANALYST").status_code == 403


def test_load_without_master_keys_fails_closed(valid_env: pytest.MonkeyPatch) -> None:
    client = TestClient(create_app(load_settings(_env_file=None)))
    key = "v1:" + base64.b64encode(bytes(range(32))).decode()
    sealed = parse_keyring(key).seal(SecretStr("x"), SOURCE, 1, "postgresql")
    body = {
        "sourceId": SOURCE,
        "connectionVersion": 1,
        "mappingVersion": 1,
        "settings": PG,
        "sealed": sealed.to_wire(),
        "mapping": MAPPING,
    }
    response = post(client, "load", body)
    assert response.status_code == 503
    assert response.json()["code"] == "SOURCE_STORAGE_UNAVAILABLE"
