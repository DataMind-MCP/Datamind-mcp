"""P2-05: Streamable HTTP transport at /mcp, against a real uvicorn server.

Authentication is added in P2-06, so these requests carry no service token yet.
"""

import json
from collections.abc import Iterator
from typing import Any

import httpx
import pytest
from fastmcp import Client

from app import __version__
from app.config.settings import load_settings
from app.main import create_app
from app.mcp.server import SERVER_NAME
from tests.live_server import serve

PROTOCOL_VERSION = "2025-06-18"  # the version the Host's SDK negotiates
ACCEPT = "application/json, text/event-stream"


@pytest.fixture
def base_url(valid_env: pytest.MonkeyPatch) -> Iterator[str]:
    with serve(create_app(load_settings(_env_file=None))) as url:
        yield url


def _jsonrpc(response: httpx.Response) -> dict[str, Any]:
    """Return the JSON-RPC message from a JSON or single-event SSE response."""
    if response.headers["content-type"].startswith("application/json"):
        return dict(response.json())
    for line in response.text.splitlines():
        if line.startswith("data:"):
            return dict(json.loads(line.removeprefix("data:").strip()))
    raise AssertionError(f"no JSON-RPC message in response: {response.text!r}")


def _initialize(client: httpx.Client, url: str) -> tuple[str, dict[str, Any]]:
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
        headers={
            "Accept": ACCEPT,
            "mcp-session-id": session_id,
            "mcp-protocol-version": PROTOCOL_VERSION,
        },
        json={"jsonrpc": "2.0", "method": "notifications/initialized"},
    )
    assert initialized.status_code == 202, initialized.text
    return session_id, _jsonrpc(response)


def _session_headers(session_id: str) -> dict[str, str]:
    return {
        "Accept": ACCEPT,
        "mcp-session-id": session_id,
        "mcp-protocol-version": PROTOCOL_VERSION,
    }


def test_initialize_negotiates_the_host_protocol(base_url: str) -> None:
    with httpx.Client(timeout=10) as client:
        _, message = _initialize(client, f"{base_url}/mcp")
    result = message["result"]
    assert result["protocolVersion"] == PROTOCOL_VERSION
    assert result["serverInfo"]["name"] == SERVER_NAME
    assert result["serverInfo"]["version"] == __version__
    assert "tools" in result["capabilities"]


def test_session_bearing_post_ping_and_empty_lists(base_url: str) -> None:
    url = f"{base_url}/mcp"
    with httpx.Client(timeout=10) as client:
        session_id, _ = _initialize(client, url)
        headers = _session_headers(session_id)
        ping = client.post(
            url, headers=headers, json={"jsonrpc": "2.0", "id": 2, "method": "ping"}
        )
        assert ping.status_code == 200
        assert _jsonrpc(ping) == {"jsonrpc": "2.0", "id": 2, "result": {}}

        tools = client.post(
            url,
            headers=headers,
            json={"jsonrpc": "2.0", "id": 3, "method": "tools/list"},
        )
        assert _jsonrpc(tools)["result"]["tools"] == []

        resources = client.post(
            url,
            headers=headers,
            json={"jsonrpc": "2.0", "id": 4, "method": "resources/list"},
        )
        assert _jsonrpc(resources)["result"]["resources"] == []


def test_get_event_stream_opens_for_a_session(base_url: str) -> None:
    url = f"{base_url}/mcp"
    with httpx.Client(timeout=10) as client:
        session_id, _ = _initialize(client, url)
        headers = _session_headers(session_id) | {"Accept": "text/event-stream"}
        with client.stream("GET", url, headers=headers) as stream:
            assert stream.status_code == 200
            assert stream.headers["content-type"].startswith("text/event-stream")


def test_delete_ends_the_session(base_url: str) -> None:
    url = f"{base_url}/mcp"
    with httpx.Client(timeout=10) as client:
        session_id, _ = _initialize(client, url)
        headers = _session_headers(session_id)
        deleted = client.delete(url, headers=headers)
        assert deleted.status_code in (200, 204)
        after = client.post(
            url, headers=headers, json={"jsonrpc": "2.0", "id": 9, "method": "ping"}
        )
        # The Host treats 404 as "session lost" and reconnects.
        assert after.status_code == 404


def test_unknown_session_is_404(base_url: str) -> None:
    with httpx.Client(timeout=10) as client:
        response = client.post(
            f"{base_url}/mcp",
            headers=_session_headers("0" * 32),
            json={"jsonrpc": "2.0", "id": 1, "method": "ping"},
        )
    assert response.status_code == 404


def test_request_without_session_is_rejected(base_url: str) -> None:
    with httpx.Client(timeout=10) as client:
        response = client.post(
            f"{base_url}/mcp",
            headers={"Accept": ACCEPT},
            json={"jsonrpc": "2.0", "id": 1, "method": "tools/list"},
        )
    assert response.status_code == 400


def test_health_and_mcp_share_one_process(base_url: str) -> None:
    with httpx.Client(timeout=10) as client:
        assert client.get(f"{base_url}/health").json() == {"status": "ok"}
        assert client.get(f"{base_url}/no-such-route").status_code == 404
        # The legacy HTTP+SSE transport is not served (the Host does not support it).
        assert client.get(f"{base_url}/sse").status_code == 404


@pytest.mark.anyio
async def test_official_client_connects_pings_and_lists(base_url: str) -> None:
    """A second SDK client (FastMCP's own) can connect, list and disconnect.

    It negotiates the newest protocol version, where ``ping`` is not used, so
    ``ping`` is covered above with the Host's version (2025-06-18).
    """
    async with Client(f"{base_url}/mcp") as client:
        assert await client.list_tools() == []
        assert await client.list_resources() == []
