"""P2-05: Streamable HTTP transport at /mcp, against a real uvicorn server.

Every request carries a fresh Host service token (P2-06), as the Host sends it.
"""

import json
from collections.abc import Iterator
from typing import Any

import httpx
import pytest

from app import __version__
from app.config.settings import load_settings
from app.main import create_app
from app.mcp.server import SERVER_NAME
from app.resources import REGISTERED_RESOURCES
from app.tools import REGISTERED_TOOLS
from tests.live_server import serve
from tests.tokens import HostTokenAuth

PROTOCOL_VERSION = "2025-06-18"  # the version the Host's SDK negotiates
ACCEPT = "application/json, text/event-stream"


@pytest.fixture
def base_url(valid_env: pytest.MonkeyPatch) -> Iterator[str]:
    with serve(create_app(load_settings(_env_file=None))) as url:
        yield url


@pytest.fixture
def client() -> Iterator[httpx.Client]:
    with httpx.Client(timeout=10, auth=HostTokenAuth()) as http:
        yield http


def jsonrpc(response: httpx.Response) -> dict[str, Any]:
    """Return the JSON-RPC message from a JSON or single-event SSE response."""
    if response.headers["content-type"].startswith("application/json"):
        return dict(response.json())
    for line in response.text.splitlines():
        if line.startswith("data:"):
            return dict(json.loads(line.removeprefix("data:").strip()))
    raise AssertionError(f"no JSON-RPC message in response: {response.text!r}")


def initialize(client: httpx.Client, url: str) -> tuple[str, dict[str, Any]]:
    response = client.post(
        url,
        headers={"Accept": ACCEPT},
        json={
            "jsonrpc": "2.0",
            "id": 1,
            "method": "initialize",
            "params": {
                "protocolVersion": PROTOCOL_VERSION,
                "capabilities": {},
                "clientInfo": {"name": "datamind-tests", "version": "0"},
            },
        },
    )
    assert response.status_code == 200, response.text
    session_id = response.headers.get("mcp-session-id")
    assert session_id, "stateful transport must return mcp-session-id"
    initialized = client.post(
        url,
        headers=session_headers(session_id),
        json={"jsonrpc": "2.0", "method": "notifications/initialized"},
    )
    assert initialized.status_code == 202, initialized.text
    return session_id, jsonrpc(response)


def session_headers(session_id: str) -> dict[str, str]:
    return {
        "Accept": ACCEPT,
        "mcp-session-id": session_id,
        "mcp-protocol-version": PROTOCOL_VERSION,
    }


def test_initialize_negotiates_the_host_protocol(
    base_url: str, client: httpx.Client
) -> None:
    _, message = initialize(client, f"{base_url}/mcp")
    result = message["result"]
    assert result["protocolVersion"] == PROTOCOL_VERSION
    assert result["serverInfo"]["name"] == SERVER_NAME
    assert result["serverInfo"]["version"] == __version__
    assert "tools" in result["capabilities"]


def test_session_bearing_post_ping_and_exact_lists(
    base_url: str, client: httpx.Client
) -> None:
    # Phase 4 (UI-8): the lists were empty in Phase 2. They now hold exactly
    # the registered contract tools and resources; predict_churn is absent (D3).
    url = f"{base_url}/mcp"
    session_id, _ = initialize(client, url)
    headers = session_headers(session_id)
    ping = client.post(
        url, headers=headers, json={"jsonrpc": "2.0", "id": 2, "method": "ping"}
    )
    assert ping.status_code == 200
    assert jsonrpc(ping) == {"jsonrpc": "2.0", "id": 2, "result": {}}

    tools = client.post(
        url, headers=headers, json={"jsonrpc": "2.0", "id": 3, "method": "tools/list"}
    )
    names = [tool["name"] for tool in jsonrpc(tools)["result"]["tools"]]
    assert sorted(names) == sorted(REGISTERED_TOOLS)
    assert "predict_churn" not in names

    resources = client.post(
        url,
        headers=headers,
        json={"jsonrpc": "2.0", "id": 4, "method": "resources/list"},
    )
    listed = jsonrpc(resources)["result"]["resources"]
    assert sorted(r["uri"] for r in listed) == sorted(REGISTERED_RESOURCES)
    assert "datamind://business/rules" not in [r["uri"] for r in listed]


def test_get_event_stream_opens_for_a_session(
    base_url: str, client: httpx.Client
) -> None:
    url = f"{base_url}/mcp"
    session_id, _ = initialize(client, url)
    headers = session_headers(session_id) | {"Accept": "text/event-stream"}
    with client.stream("GET", url, headers=headers) as stream:
        assert stream.status_code == 200
        assert stream.headers["content-type"].startswith("text/event-stream")


def test_delete_ends_the_session(base_url: str, client: httpx.Client) -> None:
    url = f"{base_url}/mcp"
    session_id, _ = initialize(client, url)
    headers = session_headers(session_id)
    deleted = client.delete(url, headers=headers)
    assert deleted.status_code in (200, 204)
    after = client.post(
        url, headers=headers, json={"jsonrpc": "2.0", "id": 9, "method": "ping"}
    )
    # The Host treats 404 as "session lost" and reconnects.
    assert after.status_code == 404


def test_unknown_session_is_404(base_url: str, client: httpx.Client) -> None:
    response = client.post(
        f"{base_url}/mcp",
        headers=session_headers("0" * 32),
        json={"jsonrpc": "2.0", "id": 1, "method": "ping"},
    )
    assert response.status_code == 404


def test_request_without_session_is_rejected(
    base_url: str, client: httpx.Client
) -> None:
    response = client.post(
        f"{base_url}/mcp",
        headers={"Accept": ACCEPT},
        json={"jsonrpc": "2.0", "id": 1, "method": "tools/list"},
    )
    assert response.status_code == 400


def test_health_and_mcp_share_one_process(base_url: str) -> None:
    with httpx.Client(timeout=10) as anonymous:
        assert anonymous.get(f"{base_url}/health").json() == {"status": "ok"}
        assert anonymous.get(f"{base_url}/no-such-route").status_code == 404
        # The legacy HTTP+SSE transport is not served (the Host does not support it).
        assert anonymous.get(f"{base_url}/sse").status_code == 404
