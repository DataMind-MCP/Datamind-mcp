"""Verification of the Host's service token (CONTRACT_DECISIONS D1).

The Host signs a fresh token for every HTTP request it sends to ``/mcp``
(``host/src/infrastructure/security/internal-token.service.ts``):

* compact JWS, header ``{"alg":"HS256","typ":"JWT"}``, HMAC-SHA256 over the UTF-8
  bytes of ``INTERNAL_SERVICE_SECRET``;
* claims ``sub``, ``role``, ``iat``, ``exp``, ``iss="datamind-host"``,
  ``aud="datamind-mcp"``, ``jti``; ``exp - iat`` is at most 60 seconds;
* optional ``dms`` ``{id, cv, mv}`` (External Data Sources Extension, D1): the
  external source the session selected. Absent means the internal stores; any
  other shape is refused with ``bad_claims`` (401).

This module mirrors the Host's own verifier exactly (signature first, then the
header, the claim types, issuer, audience, lifetime and a 5-second clock skew),
so both sides accept and reject the same tokens. Error messages never contain
the token or the secret.
"""

import base64
import binascii
import hashlib
import hmac
import json
import re
import threading
import time
from collections import OrderedDict
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any, cast

from app.security.rbac import ROLES, Role

TOKEN_ISSUER = "datamind-host"
TOKEN_AUDIENCE = "datamind-mcp"
TOKEN_TTL_SECONDS = 60
CLOCK_SKEW_SECONDS = 5
MAX_TOKEN_LENGTH = 2048
HOST_SUBJECT = "datamind-host"

_B64URL = re.compile(r"^[A-Za-z0-9_-]+$")


class InvalidServiceToken(Exception):
    """The token is missing, malformed, wrongly signed or outside its lifetime.

    ``reason`` is a short machine string that is safe to log.
    """

    def __init__(self, reason: str, message: str = "Invalid service token") -> None:
        super().__init__(message)
        self.reason = reason


_UUID = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")
_MAX_VERSION = 2_147_483_647


@dataclass(frozen=True)
class SourceClaim:
    """The ``dms`` claim: the external source the Host selected for this call.

    Set only by the Host from an authorised, persisted session selection (D1).
    ``cv`` is the connection version and ``mv`` the mapping version.
    """

    id: str
    cv: int
    mv: int


def _source_claim(value: Any) -> SourceClaim | None:
    """Absent means internal; anything but exactly ``{id, cv, mv}`` is refused."""
    if value is None:
        return None
    if not isinstance(value, dict) or set(value) != {"id", "cv", "mv"}:
        raise InvalidServiceToken("bad_claims")
    source_id, cv, mv = value["id"], value["cv"], value["mv"]
    if not isinstance(source_id, str) or not _UUID.fullmatch(source_id):
        raise InvalidServiceToken("bad_claims")
    for version in (cv, mv):
        if (
            not isinstance(version, int)
            or isinstance(version, bool)
            or not 1 <= version <= _MAX_VERSION
        ):
            raise InvalidServiceToken("bad_claims")
    return SourceClaim(id=source_id, cv=cv, mv=mv)


@dataclass(frozen=True)
class ServiceIdentity:
    """Who the Host is calling on behalf of, for this one HTTP request."""

    sub: str
    role: Role
    jti: str
    iat: int
    exp: int
    dms: SourceClaim | None = None

    @property
    def is_host_connection(self) -> bool:
        """Connection-level request (initialize, ping, stream, delete)."""
        return self.sub == HOST_SUBJECT


def _b64decode(part: str) -> bytes:
    padded = part + "=" * (-len(part) % 4)
    try:
        return base64.urlsafe_b64decode(padded)
    except (binascii.Error, ValueError):
        raise InvalidServiceToken("malformed") from None


def _is_number(value: Any) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool)


class ReplayGuard:
    """Remembers recently seen ``jti`` values to reject reused tokens.

    The Host mints a new token, with a new ``jti``, for every HTTP request, so a
    repeated ``jti`` inside the token lifetime is a replay. Memory is bounded.
    """

    def __init__(self, max_entries: int = 100_000) -> None:
        self._seen: OrderedDict[str, float] = OrderedDict()
        self._max = max_entries
        self._lock = threading.Lock()

    def check_and_remember(self, jti: str, expires_at: float, now: float) -> bool:
        """Return ``False`` if ``jti`` was already used and is still unexpired."""
        with self._lock:
            while self._seen:
                oldest_jti, oldest_exp = next(iter(self._seen.items()))
                if oldest_exp > now and len(self._seen) < self._max:
                    break
                del self._seen[oldest_jti]
            if jti in self._seen:
                return False
            self._seen[jti] = expires_at
            return True


class ServiceTokenVerifier:
    """Verifies Host service tokens with a shared secret."""

    def __init__(
        self,
        secret: str,
        *,
        clock: Callable[[], float] = time.time,
        replay_guard: ReplayGuard | None = None,
    ) -> None:
        if len(secret) < 32:
            raise ValueError("service secret must be at least 32 characters")
        self._key = secret.encode("utf-8")
        self._clock = clock
        self._replay = replay_guard

    def verify(self, token: str) -> ServiceIdentity:
        if not isinstance(token, str) or not token or len(token) > MAX_TOKEN_LENGTH:
            raise InvalidServiceToken("malformed")
        parts = token.split(".")
        if len(parts) != 3 or not all(_B64URL.match(part) for part in parts):
            raise InvalidServiceToken("malformed")
        header_part, payload_part, signature_part = parts

        # Signature first: nothing from an unauthenticated payload is trusted before.
        expected = hmac.new(
            self._key, f"{header_part}.{payload_part}".encode("ascii"), hashlib.sha256
        ).digest()
        if not hmac.compare_digest(_b64decode(signature_part), expected):
            raise InvalidServiceToken("bad_signature")

        try:
            header = json.loads(_b64decode(header_part))
            claims = json.loads(_b64decode(payload_part))
        except (ValueError, UnicodeDecodeError):
            raise InvalidServiceToken("malformed") from None
        if not isinstance(header, dict) or header.get("alg") != "HS256":
            raise InvalidServiceToken("bad_header")
        if not isinstance(claims, dict):
            raise InvalidServiceToken("malformed")

        sub, role = claims.get("sub"), claims.get("role")
        raw_iat, raw_exp, jti = claims.get("iat"), claims.get("exp"), claims.get("jti")
        if (
            not isinstance(sub, str)
            or not sub
            or not isinstance(role, str)
            or role not in ROLES
            or not isinstance(raw_iat, (int, float))
            or not isinstance(raw_exp, (int, float))
            or not _is_number(raw_iat)
            or not _is_number(raw_exp)
            or not isinstance(jti, str)
            or not jti
        ):
            raise InvalidServiceToken("bad_claims")
        iat, exp = float(raw_iat), float(raw_exp)
        dms = _source_claim(claims.get("dms"))
        if claims.get("iss") != TOKEN_ISSUER:
            raise InvalidServiceToken("bad_issuer")
        if claims.get("aud") != TOKEN_AUDIENCE:
            raise InvalidServiceToken("bad_audience")
        if exp <= iat or exp - iat > TOKEN_TTL_SECONDS:
            raise InvalidServiceToken("bad_lifetime")

        now = self._clock()
        if iat > now + CLOCK_SKEW_SECONDS:
            raise InvalidServiceToken("issued_in_future")
        if exp + CLOCK_SKEW_SECONDS <= now:
            raise InvalidServiceToken("expired", "Service token expired")
        if self._replay is not None and not self._replay.check_and_remember(
            jti, exp + CLOCK_SKEW_SECONDS, now
        ):
            raise InvalidServiceToken("replayed")

        return ServiceIdentity(
            sub=sub,
            role=cast(Role, role),
            jti=jti,
            iat=int(iat),
            exp=int(exp),
            dms=dms,
        )
