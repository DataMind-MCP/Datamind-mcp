"""Internal REST endpoints for the Host dashboard (P6-04, D10).

``/internal/v1/*`` is called only by the Host, with the same per-request service
token as ``/mcp`` (HS256, ``iss=datamind-host``, ``aud=datamind-mcp``, unique
``jti``; D1). The token's ``role`` is the end user's role; the endpoint roles
of ``docs/contracts/rest-api-contract.json`` are checked here and the VIEWER
field rules in :mod:`app.services.internal_api`.

* Read-only: every endpoint reads; ``POST /churn/predict`` scores and stores
  nothing.
* Strict input: unknown or repeated query keys, malformed integers and bad
  bodies are ``400 INVALID_ARGUMENTS``.
* Responses are the bare ``data`` object; errors are ``{code, message}`` with
  the status of ``internalErrors``. Messages are fixed texts.
* The ``X-Correlation-ID`` request header is echoed and logged; nothing else
  about the request (no id, value or token) is logged.

This adapter never imports ``app.repositories`` (import rule 2).
"""

from __future__ import annotations

import json
import logging
import re
from typing import Any, Final

from fastapi import APIRouter, FastAPI, Request
from fastapi.responses import JSONResponse

from app.security.guard import correlation_id
from app.security.service_token import (
    InvalidServiceToken,
    ServiceIdentity,
    ServiceTokenVerifier,
)
from app.services.internal_api import (
    InternalApiError,
    InternalDataService,
    forbidden,
    invalid,
)

logger = logging.getLogger(__name__)

PREFIX: Final = "/internal/v1"
ALL_ROLES: Final = frozenset({"ADMIN", "DATA_ANALYST", "VIEWER"})
ANALYSTS: Final = frozenset({"ADMIN", "DATA_ANALYST"})
ADMIN_ONLY: Final = frozenset({"ADMIN"})
MAX_BODY_BYTES: Final = 8192
_INT: Final = re.compile(r"[0-9]{1,9}")
# The REST IsoTimestamp: an offset is required, at most six fraction digits.
_TIMESTAMP: Final = re.compile(
    r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})"
)
CUSTOMER_QUERY: Final = frozenset(
    {
        "search",
        "planTier",
        "industry",
        "region",
        "status",
        "churnRisk",
        "sort",
        "order",
        "page",
        "pageSize",
    }
)
CUSTOMER_INTS: Final = frozenset({"page", "pageSize"})

router = APIRouter(prefix=PREFIX, tags=["internal"])


def _headers(request: Request) -> dict[str, str]:
    headers = {"Cache-Control": "no-store"}
    cid = correlation_id(request.scope)
    if cid != "-":
        headers["X-Correlation-ID"] = cid
    return headers


def _route(request: Request) -> str:
    """The route template (never the raw path, which may hold a customer id)."""
    route = request.scope.get("route")
    return str(getattr(route, "path", PREFIX))


def _ok(request: Request, data: dict[str, Any]) -> JSONResponse:
    return JSONResponse(data, headers=_headers(request))


async def internal_error_handler(request: Request, exc: Exception) -> JSONResponse:
    assert isinstance(exc, InternalApiError)
    logger.warning(
        "Internal %s %s refused: %s (correlation %s)",
        request.method,
        _route(request),
        exc.code,
        correlation_id(request.scope),
    )
    headers = _headers(request)
    if exc.status == 401:
        headers["WWW-Authenticate"] = 'Bearer realm="datamind-internal"'
    payload: dict[str, Any] = {"code": exc.code, "message": exc.message}
    if exc.reason is not None:
        payload["reason"] = exc.reason
    return JSONResponse(payload, status_code=exc.status, headers=headers)


def _identity(request: Request, roles: frozenset[str]) -> ServiceIdentity:
    verifier: ServiceTokenVerifier = request.app.state.service_token_verifier
    scheme, _, token = (request.headers.get("authorization") or "").partition(" ")
    try:
        if scheme.lower() != "bearer" or not token.strip():
            raise InvalidServiceToken("missing")
        identity = verifier.verify(token.strip())
    except InvalidServiceToken as error:
        logger.warning(
            "Internal %s %s: service token %s (correlation %s)",
            request.method,
            _route(request),
            error.reason,
            correlation_id(request.scope),
        )
        raise InternalApiError(401, "UNAUTHORIZED", "invalid service token") from None
    if identity.role not in roles:
        raise forbidden()
    if identity.dms is not None:
        # The internal REST endpoints read the internal stores only (D10): a
        # source binding here is refused rather than answered with internal data.
        raise InternalApiError(
            503, "SOURCE_NOT_LOADED", "the data source is not loaded"
        )
    return identity


def _service(request: Request) -> InternalDataService:
    service: InternalDataService = request.app.state.internal_service
    return service


def _query(request: Request, allowed: frozenset[str]) -> dict[str, str]:
    items = request.query_params.multi_items()
    keys = [key for key, _ in items]
    if len(keys) != len(set(keys)) or not set(keys) <= allowed:
        raise invalid("query")
    return dict(items)


def _int(query: dict[str, str], name: str, lo: int, hi: int, default: int) -> int:
    if name not in query:
        return default
    text = query[name]
    if not _INT.fullmatch(text) or not lo <= int(text) <= hi:
        raise invalid(name)
    return int(text)


@router.get("/overview")
async def overview(request: Request) -> JSONResponse:
    role = _identity(request, ALL_ROLES).role
    query = _query(request, frozenset({"months", "activityDays"}))
    months = _int(query, "months", 1, 24, 12)
    days = _int(query, "activityDays", 7, 90, 30)
    data = await _service(request).overview(role, months=months, activity_days=days)
    return _ok(request, data)


@router.get("/customers")
async def customers(request: Request) -> JSONResponse:
    role = _identity(request, ALL_ROLES).role
    query = _query(request, CUSTOMER_QUERY)
    params: dict[str, object] = {
        key: (_int(query, key, 1, 1_000_000, 1) if key in CUSTOMER_INTS else value)
        for key, value in query.items()
    }
    return _ok(request, await _service(request).customers(role, params))


@router.get("/customers/{customer_id}")
async def customer(request: Request, customer_id: str) -> JSONResponse:
    role = _identity(request, ALL_ROLES).role
    _query(request, frozenset())
    return _ok(request, await _service(request).customer(role, customer_id))


@router.get("/customers/{customer_id}/activity")
async def customer_activity(request: Request, customer_id: str) -> JSONResponse:
    role = _identity(request, ANALYSTS).role
    query = _query(request, frozenset({"eventTypes", "from", "to", "limit", "cursor"}))
    params: dict[str, object] = {}
    if "eventTypes" in query:
        params["event_types"] = query["eventTypes"].split(",")
    for key in ("from", "to"):
        if key in query:
            if not _TIMESTAMP.fullmatch(query[key]):
                raise invalid(key)
            params[key] = query[key]
    if "limit" in query:
        params["limit"] = _int(query, "limit", 1, 100, 50)
    if "cursor" in query:
        params["cursor"] = query["cursor"]
    data = await _service(request).customer_activity(role, customer_id, params)
    return _ok(request, data)


@router.post("/churn/predict")
async def churn_predict(request: Request) -> JSONResponse:
    role = _identity(request, ANALYSTS).role
    _query(request, frozenset())
    media = (request.headers.get("content-type") or "").split(";")[0].strip()
    if media.lower() != "application/json":
        raise invalid("body")
    raw = await request.body()
    if len(raw) > MAX_BODY_BYTES:
        raise invalid("body")
    try:
        body = json.loads(raw)
    except (ValueError, UnicodeDecodeError):
        raise invalid("body") from None
    if not isinstance(body, dict) or set(body) != {"customerIds"}:
        raise invalid("body")
    return _ok(request, await _service(request).predict(role, body["customerIds"]))


@router.get("/churn/overview")
async def churn_overview(request: Request) -> JSONResponse:
    role = _identity(request, ALL_ROLES).role
    query = _query(request, frozenset({"top"}))
    top = _int(query, "top", 1, 50, 10)
    return _ok(request, await _service(request).churn_overview(role, top=top))


@router.get("/models/churn/metrics")
async def churn_model_metrics(request: Request) -> JSONResponse:
    role = _identity(request, ALL_ROLES).role
    _query(request, frozenset())
    return _ok(request, await _service(request).model_metrics(role))


@router.get("/status")
async def status(request: Request) -> JSONResponse:
    role = _identity(request, ADMIN_ONLY).role
    _query(request, frozenset())
    return _ok(request, await _service(request).status(role))


def install(
    application: FastAPI,
    service: InternalDataService,
    verifier: ServiceTokenVerifier,
) -> None:
    """Register the routes, the shared verifier and the ``{code, message}`` handler."""
    application.state.internal_service = service
    application.state.service_token_verifier = verifier
    application.add_exception_handler(InternalApiError, internal_error_handler)
    application.include_router(router)
