"""Small MCP client for live tests: one Host session, a fresh token per request.

Mirrors the Host: the session is opened with the Host's connection identity
(``datamind-host``/``VIEWER``) and each call carries its own user token, so
the server must take the identity from the request, never from the session.
"""

from __future__ import annotations

import json
from collections.abc import Iterator
from contextlib import contextmanager
from typing import Any

import httpx

from app.config.settings import Settings, load_settings
from app.main import create_app
from fastmcp import FastMCP
from tests.conftest import TEST_SECRET
from tests.live_server import serve
from tests.test_mcp_transport import initialize, jsonrpc, session_headers
from tests.tokens import HostTokenAuth, StaticBearer, make_token


def live_settings(**overrides: Any) -> Settings:
    """Settings for a live test server with no database configured."""
    values: dict[str, Any] = {"internal_service_secret": TEST_SECRET}
    values.update(overrides)
    return load_settings(_env_file=None, **values)


class McpTestClient:
    def __init__(self, base_url: str, secret: str = TEST_SECRET) -> None:
        self.url = f"{base_url}/mcp"
        self.secret = secret
        self.http = httpx.Client(timeout=30, auth=HostTokenAuth(secret=secret))
        self.session_id, _ = initialize(self.http, self.url)
        self._next = 100

    def close(self) -> None:
        self.http.close()

    def rpc(
        self,
        method: str,
        params: dict[str, Any] | None = None,
        *,
        role: str | None = "DATA_ANALYST",
        sub: str = "user-1",
        token: str | None = None,
        headers: dict[str, str] | None = None,
    ) -> httpx.Response:
        self._next += 1
        body: dict[str, Any] = {"jsonrpc": "2.0", "id": self._next, "method": method}
        if params is not None:
            body["params"] = params
        auth: httpx.Auth | httpx._client.UseClientDefault = httpx.USE_CLIENT_DEFAULT
        if token is not None:
            auth = StaticBearer(token)
        elif role is not None:
            auth = StaticBearer(make_token(self.secret, sub=sub, role=role))
        return self.http.post(
            self.url,
            headers={**session_headers(self.session_id), **(headers or {})},
            json=body,
            auth=auth,
        )

    def message(self, method: str, params: Any = None, **kw: Any) -> dict[str, Any]:
        response = self.rpc(method, params, **kw)
        assert response.status_code == 200, response.text
        return jsonrpc(response)

    def call(
        self, tool: str, arguments: dict[str, Any] | None = None, **kw: Any
    ) -> dict[str, Any]:
        message = self.message(
            "tools/call", {"name": tool, "arguments": arguments or {}}, **kw
        )
        assert "result" in message, message
        return dict(message["result"])

    def tools(self, **kw: Any) -> list[dict[str, Any]]:
        return list(self.message("tools/list", **kw)["result"]["tools"])

    def resources(self, **kw: Any) -> dict[str, Any]:
        return self.message("resources/list", **kw)

    def read(self, uri: str, **kw: Any) -> dict[str, Any]:
        return self.message("resources/read", {"uri": uri}, **kw)


def error_body(result: dict[str, Any]) -> dict[str, Any]:
    """The ``{code, message}`` body of an ``isError`` result (fails otherwise)."""
    assert result.get("isError") is True, result
    body = json.loads(result["content"][0]["text"])
    assert set(body) == {"code", "message"}, body
    return dict(body)


@contextmanager
def live_mcp(server: FastMCP | None = None, **settings: Any) -> Iterator[McpTestClient]:
    """Serve ``create_app`` (optionally with an injected MCP server) and connect."""
    app = create_app(live_settings(**settings), mcp_server=server)
    with serve(app) as url:
        client = McpTestClient(url)
        try:
            yield client
        finally:
            client.close()
