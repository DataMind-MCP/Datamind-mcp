"""P2-06 and P2-07: service-token guard, Python RBAC and per-request identity.

Runs the real application under uvicorn. Test-only tools are registered on a test
server instance; the production server registers none in Phase 2.
"""

import asyncio
import json
import logging
from collections.abc import Iterator
from typing import Any

import httpx
import pytest
from fastmcp import FastMCP

from app.config.settings import load_settings
from app.main import create_app
from app.mcp.identity import current_identity
from app.mcp.server import build_mcp_server
from tests.conftest import TEST_SECRET
from tests.live_server import serve
from tests.test_mcp_transport import ACCEPT, initialize, jsonrpc, session_headers
from tests.tokens import HostTokenAuth, StaticBearer, bearer, make_token


def _test_server() -> FastMCP:
    server = build_mcp_server()

    def whoami() -> dict[str, str]:
        identity = current_identity()
        return {"sub": identity.sub, "role": identity.role}

    async def slow() -> dict[str, str]:
        await asyncio.sleep(5)
        return {"done": "yes"}

    # Contract names, so the RBAC gate applies exactly as it will in Phase 4.
    server.tool(whoami, name="retrieve_domain_context")  # VIEWER allowed
    server.tool(whoami, name="search_activity_logs")  # analysts and admins only
    server.tool(slow, name="get_customer_metrics")
    server.tool(whoami, name="debug_backdoor")  # not a contract tool
    return server


@pytest.fixture
def base_url(valid_env: pytest.MonkeyPatch) -> Iterator[str]:
    app = create_app(load_settings(_env_file=None), mcp_server=_test_server())
    with serve(app) as url:
        yield url


def _call(
    client: httpx.Client,
    url: str,
    session_id: str,
    tool: str,
    token: str,
    request_id: int = 10,
) -> dict[str, Any]:
    response = client.post(
        url,
        headers=session_headers(session_id),
        auth=StaticBearer(token),  # this call's own token, not the client default
        json={
            "jsonrpc": "2.0",
            "id": request_id,
            "method": "tools/call",
            "params": {"name": tool, "arguments": {}},
        },
    )
    assert response.status_code == 200, response.text
    return dict(jsonrpc(response)["result"])


def _error(result: dict[str, Any]) -> dict[str, Any]:
    assert result["isError"] is True
    return dict(json.loads(result["content"][0]["text"]))


# --- the guard ----------------------------------------------------------------


INIT = {
    "jsonrpc": "2.0",
    "id": 1,
    "method": "initialize",
    "params": {
        "protocolVersion": "2025-06-18",
        "capabilities": {},
        "clientInfo": {"name": "t", "version": "0"},
    },
}
OTHER_SECRET = "a-different-secret-value-that-is-long-enough-99"


@pytest.mark.parametrize(
    "headers",
    [
        {},
        {"Authorization": "Basic dXNlcjpwYXNz"},
        {"Authorization": "Bearer"},
        {"Authorization": "Bearer not-a-jwt"},
        bearer(make_token(OTHER_SECRET)),
        bearer(make_token(iat=0)),
        bearer(make_token(aud="datamind-api")),
        bearer(make_token(iss="intruder")),
        bearer(make_token(role="ROOT")),
        bearer(make_token(ttl=3600)),
        bearer(make_token(drop=("jti",))),
        bearer(make_token(header={"alg": "none", "typ": "JWT"})),
    ],
    ids=[
        "missing",
        "basic",
        "empty_bearer",
        "garbage",
        "wrong_secret",
        "expired",
        "wrong_audience",
        "wrong_issuer",
        "invalid_role",
        "lifetime_over_60s",
        "missing_jti",
        "alg_none",
    ],
)
def test_bad_tokens_get_401_before_mcp(base_url: str, headers: dict[str, str]) -> None:
    with httpx.Client(timeout=10) as client:
        response = client.post(
            f"{base_url}/mcp", headers={"Accept": ACCEPT, **headers}, json=INIT
        )
    assert response.status_code == 401
    assert response.headers["www-authenticate"].startswith("Bearer")
    body = response.json()
    assert body["error"]["code"] == "UNAUTHORIZED"
    assert "mcp-session-id" not in response.headers
    assert TEST_SECRET not in response.text


def test_get_and_delete_also_need_a_token(base_url: str) -> None:
    with httpx.Client(timeout=10) as client:
        assert client.get(f"{base_url}/mcp").status_code == 401
        assert client.delete(f"{base_url}/mcp").status_code == 401


def test_replayed_token_is_refused(base_url: str) -> None:
    token = make_token(sub="datamind-host", role="VIEWER")
    with httpx.Client(timeout=10) as client:
        first = client.post(
            f"{base_url}/mcp", headers={"Accept": ACCEPT, **bearer(token)}, json=INIT
        )
        second = client.post(
            f"{base_url}/mcp", headers={"Accept": ACCEPT, **bearer(token)}, json=INIT
        )
    assert first.status_code == 200
    assert second.status_code == 401


def test_health_needs_no_token(base_url: str) -> None:
    assert httpx.get(f"{base_url}/health", timeout=10).status_code == 200


class _ListHandler(logging.Handler):
    def __init__(self) -> None:
        super().__init__()
        self.lines: list[str] = []

    def emit(self, record: logging.LogRecord) -> None:
        self.lines.append(record.getMessage())


def test_rejections_are_logged_without_the_token(base_url: str) -> None:
    handler = _ListHandler()
    app_logger = logging.getLogger("app")
    app_logger.addHandler(handler)
    try:
        token = make_token(OTHER_SECRET)
        httpx.post(
            f"{base_url}/mcp",
            headers={"Accept": ACCEPT, "X-Correlation-ID": "corr-123", **bearer(token)},
            json=INIT,
            timeout=10,
        )
    finally:
        app_logger.removeHandler(handler)
    log = "\n".join(handler.lines)
    assert "bad_signature" in log and "corr-123" in log
    assert token not in log and TEST_SECRET not in log


# --- the RBAC gate and per-request identity -------------------------------------


def test_identity_follows_each_request_on_a_shared_session(base_url: str) -> None:
    """The Host opens the session as datamind-host and reuses it for every user."""
    url = f"{base_url}/mcp"
    with httpx.Client(timeout=10, auth=HostTokenAuth()) as client:
        session_id, _ = initialize(client, url)
        tool = "retrieve_domain_context"
        alice = _call(
            client, url, session_id, tool, make_token(sub="alice", role="ADMIN")
        )
        bob = _call(
            client, url, session_id, tool, make_token(sub="bob", role="VIEWER"), 11
        )
        again = _call(
            client, url, session_id, tool, make_token(sub="alice", role="ADMIN"), 12
        )
    assert alice["structuredContent"] == {"sub": "alice", "role": "ADMIN"}
    assert bob["structuredContent"] == {"sub": "bob", "role": "VIEWER"}
    assert again["structuredContent"] == {"sub": "alice", "role": "ADMIN"}


def test_viewer_cannot_call_analyst_tools(base_url: str) -> None:
    url = f"{base_url}/mcp"
    with httpx.Client(timeout=10, auth=HostTokenAuth()) as client:
        session_id, _ = initialize(client, url)
        denied = _call(
            client, url, session_id, "search_activity_logs", make_token(role="VIEWER")
        )
        allowed = _call(
            client,
            url,
            session_id,
            "search_activity_logs",
            make_token(sub="ana", role="DATA_ANALYST"),
            11,
        )
    assert _error(denied)["code"] == "FORBIDDEN_ROLE"
    assert allowed.get("isError") is not True
    assert allowed["structuredContent"]["sub"] == "ana"


def test_non_contract_tool_is_refused(base_url: str) -> None:
    url = f"{base_url}/mcp"
    with httpx.Client(timeout=10, auth=HostTokenAuth()) as client:
        session_id, _ = initialize(client, url)
        result = _call(
            client, url, session_id, "debug_backdoor", make_token(role="ADMIN")
        )
        missing = _call(
            client, url, session_id, "no_such_tool", make_token(role="ADMIN"), 11
        )
    assert _error(result)["code"] == "UNKNOWN_TOOL"
    assert _error(missing)["code"] == "UNKNOWN_TOOL"


def test_cancelled_call_does_not_break_the_server(base_url: str) -> None:
    """A caller that gives up mid-call (like the Host on abort) leaves it healthy."""
    url = f"{base_url}/mcp"
    with httpx.Client(timeout=10, auth=HostTokenAuth()) as client:
        session_id, _ = initialize(client, url)
        with pytest.raises(httpx.ReadTimeout):
            client.post(
                url,
                headers=session_headers(session_id),
                auth=StaticBearer(make_token(role="ADMIN")),
                json={
                    "jsonrpc": "2.0",
                    "id": 20,
                    "method": "tools/call",
                    "params": {"name": "get_customer_metrics", "arguments": {}},
                },
                timeout=0.5,
            )
        ping = client.post(
            url,
            headers=session_headers(session_id),
            json={"jsonrpc": "2.0", "id": 21, "method": "ping"},
        )
    assert ping.status_code == 200
    assert jsonrpc(ping)["result"] == {}


def test_server_shuts_down_cleanly(valid_env: pytest.MonkeyPatch) -> None:
    app = create_app(load_settings(_env_file=None), mcp_server=_test_server())
    with serve(app) as url:
        with httpx.Client(timeout=10, auth=HostTokenAuth()) as client:
            initialize(client, f"{url}/mcp")
    # Leaving the block must not hang or raise, and the port must be closed.
    with pytest.raises((httpx.ConnectError, httpx.ConnectTimeout)):
        httpx.get(f"{url}/health", timeout=2)
