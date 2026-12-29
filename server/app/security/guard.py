"""ASGI guard that authenticates every HTTP request to ``/mcp``.

The Host shares one MCP session between users and puts the caller's identity in
a fresh token on each HTTP request. Identity is therefore read from the request
being handled, never remembered from the request that opened the session.

A request without a valid token gets HTTP 401 before any MCP processing. The
verified :class:`ServiceIdentity` is stored in the request scope state, where
tool code reads it through :func:`app.mcp.identity.current_identity`.
"""

import json
import logging
from typing import Any

from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app.security.service_token import InvalidServiceToken, ServiceTokenVerifier

logger = logging.getLogger(__name__)

IDENTITY_STATE_KEY = "datamind_service_identity"


def _header(scope: Scope, name: bytes) -> str | None:
    for key, value in scope.get("headers", []):
        if key.lower() == name:
            return str(value.decode("latin-1"))
    return None


def _correlation_id(scope: Scope) -> str:
    value = _header(scope, b"x-correlation-id") or "-"
    return value if len(value) <= 128 and value.isprintable() else "-"


def correlation_id(scope: Scope) -> str:
    """The request's ``X-Correlation-ID`` if it is short and printable, else ``-``."""
    return _correlation_id(scope)


class ServiceTokenGuard:
    """Wraps an ASGI app; only paths under ``protected_path`` are guarded."""

    def __init__(
        self, app: ASGIApp, verifier: ServiceTokenVerifier, protected_path: str
    ) -> None:
        self._app = app
        self._verifier = verifier
        self._path = protected_path.rstrip("/")

    def _protects(self, path: str) -> bool:
        return path == self._path or path.startswith(self._path + "/")

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http" or not self._protects(scope.get("path", "")):
            await self._app(scope, receive, send)
            return

        authorization = _header(scope, b"authorization") or ""
        scheme, _, token = authorization.partition(" ")
        try:
            if scheme.lower() != "bearer" or not token.strip():
                raise InvalidServiceToken("missing")
            identity = self._verifier.verify(token.strip())
        except InvalidServiceToken as error:
            logger.warning(
                "Rejected %s %s: service token %s (correlation %s)",
                scope.get("method"),
                scope.get("path"),
                error.reason,
                _correlation_id(scope),
            )
            await _unauthorized(send, str(error))
            return

        state: dict[str, Any] = dict(scope.get("state") or {})
        state[IDENTITY_STATE_KEY] = identity
        await self._app({**scope, "state": state}, receive, send)


async def _unauthorized(send: Send, message: str) -> None:
    body = json.dumps({"error": {"code": "UNAUTHORIZED", "message": message}})
    start: Message = {
        "type": "http.response.start",
        "status": 401,
        "headers": [
            (b"content-type", b"application/json"),
            (b"www-authenticate", b'Bearer realm="datamind-mcp"'),
            (b"cache-control", b"no-store"),
        ],
    }
    await send(start)
    await send({"type": "http.response.body", "body": body.encode("utf-8")})
