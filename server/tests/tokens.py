"""Test helper that mints service tokens exactly like the Host does.

Mirrors ``InternalTokenService.generateInternalMcpToken`` in
``host/src/infrastructure/security/internal-token.service.ts``.
"""

import base64
import hashlib
import hmac
import json
import time
import uuid
from collections.abc import Generator
from typing import Any

import httpx

from tests.conftest import TEST_SECRET


def _b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def make_token(
    secret: str = TEST_SECRET,
    *,
    sub: str = "user-1",
    role: str = "DATA_ANALYST",
    iat: float | None = None,
    ttl: int = 60,
    iss: str = "datamind-host",
    aud: str = "datamind-mcp",
    jti: str | None = None,
    header: dict[str, Any] | None = None,
    overrides: dict[str, Any] | None = None,
    drop: tuple[str, ...] = (),
) -> str:
    issued = int(time.time()) if iat is None else int(iat)
    claims: dict[str, Any] = {
        "sub": sub,
        "role": role,
        "iat": issued,
        "exp": issued + ttl,
        "iss": iss,
        "aud": aud,
        "jti": jti or str(uuid.uuid4()),
    }
    claims.update(overrides or {})
    for name in drop:
        claims.pop(name, None)
    head = header or {"alg": "HS256", "typ": "JWT"}
    signing_input = (
        f"{_b64(json.dumps(head).encode())}.{_b64(json.dumps(claims).encode())}"
    )
    signature = hmac.new(
        secret.encode("utf-8"), signing_input.encode("ascii"), hashlib.sha256
    ).digest()
    return f"{signing_input}.{_b64(signature)}"


class HostTokenAuth(httpx.Auth):
    """Attach a fresh token to every request, as the Host's client does."""

    def __init__(
        self,
        sub: str = "datamind-host",
        role: str = "VIEWER",
        secret: str = TEST_SECRET,
    ) -> None:
        self.sub = sub
        self.role = role
        self.secret = secret

    def auth_flow(
        self, request: httpx.Request
    ) -> Generator[httpx.Request, httpx.Response, None]:
        request.headers["Authorization"] = "Bearer " + make_token(
            self.secret, sub=self.sub, role=self.role
        )
        yield request


class StaticBearer(httpx.Auth):
    """Send one given token (overrides a client's default auth for one request)."""

    def __init__(self, token: str) -> None:
        self.token = token

    def auth_flow(
        self, request: httpx.Request
    ) -> Generator[httpx.Request, httpx.Response, None]:
        request.headers["Authorization"] = f"Bearer {self.token}"
        yield request


def bearer(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}
