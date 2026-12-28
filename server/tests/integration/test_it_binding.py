"""Per-session routing on real stores (P9-15, P9-24): seal, load and query two
separate external test sources (PostgreSQL ``datamind_ext_crm_test`` and MongoDB
``datamind_ext_shop_test``) through the live MCP endpoint, with interleaved
requests on one shared MCP session bound to different sources.
"""

from __future__ import annotations

import base64
import uuid
from collections.abc import Iterator
from dataclasses import dataclass
from typing import Any

import httpx
import pytest

from app.datasources.connection import MongoSettings, PostgresSettings
from tests.integration.test_it_semantic import (
    CRM_MAPPING,
    MONGO_MAPPING,
    REVENUE_Q4,
    Stores,
    truth_revenue,
)
from tests.integration import test_it_semantic
from tests.integration.test_it_sources import (
    mongo_settings_from_url,
    pg_settings_from_url,
)
from tests.mcp_client import McpTestClient, error_body, live_mcp
from tests.tokens import bearer, make_token

pytestmark = pytest.mark.destructive

# The seeded external test stores of the semantic tests (module-scoped fixture).
stores = test_it_semantic.stores

KEYS = "v1:" + base64.b64encode(bytes(range(40, 72))).decode()


@dataclass
class Source:
    id: str
    cv: int
    mv: int

    def claim(self) -> dict[str, Any]:
        return {"id": self.id, "cv": self.cv, "mv": self.mv}


def wire(settings: PostgresSettings | MongoSettings) -> dict[str, Any]:
    data: dict[str, Any] = settings.model_dump(mode="json")
    return data


@pytest.fixture(scope="module")
def live(stores: Stores) -> Iterator[tuple[McpTestClient, str]]:
    with live_mcp(
        data_source_master_keys=KEYS,
        data_source_allow_loopback_for_tests=True,
        app_env="test",
    ) as client:
        yield client, client.url.rsplit("/mcp", 1)[0]


def internal(base: str, path: str, body: dict[str, Any]) -> httpx.Response:
    return httpx.post(
        f"{base}/internal/v1/sources/{path}",
        json=body,
        headers=bearer(make_token(role="ADMIN", sub="admin-1")),
        timeout=60,
    )


def seal_and_load(
    base: str, settings: PostgresSettings | MongoSettings, password: str, mapping: Any
) -> Source:
    source = Source(str(uuid.uuid4()), 1, 1)
    sealed = internal(
        base,
        "seal",
        {
            "sourceId": source.id,
            "connectionVersion": 1,
            "settings": wire(settings),
            "password": password,
        },
    )
    assert sealed.status_code == 200, sealed.text
    data = sealed.json()
    assert data["inspection"]["status"] == "ok", data["inspection"]
    loaded = internal(
        base,
        "load",
        {
            "sourceId": source.id,
            "connectionVersion": 1,
            "mappingVersion": 1,
            "settings": wire(settings),
            "sealed": data["sealed"],
            "mapping": mapping,
        },
    )
    assert loaded.status_code == 200, loaded.text
    return source


@pytest.fixture(scope="module")
def sources(live: tuple[McpTestClient, str], stores: Stores) -> tuple[Source, Source]:
    _, base = live
    pg, pg_password = pg_settings_from_url(stores.pg_reader)
    mongo, mongo_password = mongo_settings_from_url(stores.mongo_reader)
    crm = seal_and_load(base, pg, pg_password.get_secret_value(), CRM_MAPPING)
    shop = seal_and_load(base, mongo, mongo_password.get_secret_value(), MONGO_MAPPING)
    return crm, shop


def structured(result: dict[str, Any]) -> dict[str, Any]:
    assert result.get("isError") is not True, result
    data: dict[str, Any] = result["structuredContent"]
    return data


def test_each_source_answers_revenue_like_direct_sql(
    live: tuple[McpTestClient, str],
    sources: tuple[Source, Source],
    stores: Stores,
) -> None:
    client, _ = live
    truth = truth_revenue(stores.targets)
    for source in sources:
        token = make_token(overrides={"dms": source.claim()})
        out = structured(client.call("analyze_metric", REVENUE_Q4, token=token))
        assert out["available"] is True
        got = {row["key"]: row["value"] for row in out["rows"]}
        assert got.keys() == truth.keys()
        for key, value in truth.items():
            assert got[key] == pytest.approx(value, abs=0.01)
        described = structured(
            client.call(
                "describe_data_source",
                {},
                token=make_token(overrides={"dms": source.claim()}),
            )
        )
        assert described["source"]["kind"] == "external"
        assert described["source"]["label"] == "External source"
        assert described["source"]["mapping_version"] == 1
        text = str(described)
        for secret in (source.id, "crm.", "dm_ext_", "127.0.0.1", "accounts"):
            assert secret not in text


def test_interleaved_requests_on_one_session_stay_isolated(
    live: tuple[McpTestClient, str], sources: tuple[Source, Source]
) -> None:
    """Two users, two sources and the internal default, alternating on one session."""
    client, _ = live
    crm, shop = sources
    expected: dict[str, float] = {}
    for _ in range(3):
        for name, source in (("crm", crm), ("shop", shop)):
            token = make_token(
                sub=f"user-{name}",
                role="VIEWER",
                overrides={"dms": source.claim()},
            )
            out = structured(
                client.call(
                    "analyze_metric",
                    {"metric": "customer_count", "filters": {"plan_tier": "growth"}},
                    token=token,
                )
            )
            total = out["total"]["value"]
            assert expected.setdefault(name, total) == total
            tools = {
                t["name"]
                for t in client.tools(
                    token=make_token(
                        sub=f"user-{name}", overrides={"dms": source.claim()}
                    )
                )
            }
            assert tools == {
                "describe_data_source",
                "analyze_metric",
                "retrieve_domain_context",
            }
    # The same business data in both stores: equal answers, from separate sources.
    assert expected["crm"] == expected["shop"] > 0


def test_unloaded_versions_and_internal_tools_are_refused(
    live: tuple[McpTestClient, str], sources: tuple[Source, Source]
) -> None:
    client, base = live
    crm, _ = sources
    stale = {**crm.claim(), "mv": 2}
    result = client.call(
        "analyze_metric",
        {"metric": "customer_count"},
        token=make_token(overrides={"dms": stale}),
    )
    assert error_body(result) == {
        "code": "TOOL_FAILED",
        "message": "The data source is not loaded",
    }
    result = client.call(
        "get_customer_metrics",
        {"limit": 1},
        token=make_token(overrides={"dms": crm.claim()}),
    )
    assert error_body(result)["code"] == "UNKNOWN_TOOL"
    retired = internal(base, "retire", {"sourceId": crm.id})
    assert retired.status_code == 200
    result = client.call(
        "describe_data_source", {}, token=make_token(overrides={"dms": crm.claim()})
    )
    assert error_body(result)["message"] == "The data source is not loaded"
