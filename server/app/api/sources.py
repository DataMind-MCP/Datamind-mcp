"""``/internal/v1/sources/*``: external source operations (REST 1.2.0).

ADMIN service token only; strict JSON bodies of at most 256 KiB; responses are
the bare data object; errors are ``{code, message[, reason]}`` with fixed texts.
Nothing about a request body is logged.
"""

from __future__ import annotations

import json
from typing import Any, Final

from fastapi import APIRouter, FastAPI, Request
from fastapi.responses import JSONResponse

from app.api.internal import ADMIN_ONLY, PREFIX, _headers, _identity, _query
from app.services.internal_api import InternalApiError
from app.services.sources import (
    LoadBody,
    PreviewBody,
    ProbeBody,
    ResealBody,
    RetireBody,
    SealBody,
    SealedBody,
    SourceService,
    ValidateBody,
    invalid_body,
    parse_body,
)

MAX_SOURCE_BODY: Final = 256 * 1024
router = APIRouter(prefix=f"{PREFIX}/sources")


def service(request: Request) -> SourceService:
    found: SourceService = request.app.state.source_service
    return found


async def json_body(request: Request) -> Any:
    raw = await request.body()
    if len(raw) > MAX_SOURCE_BODY:
        raise InternalApiError(413, "INVALID_ARGUMENTS", "body too large")
    if not raw or "json" not in (request.headers.get("content-type") or ""):
        raise invalid_body()
    try:
        return json.loads(raw)
    except ValueError:
        raise invalid_body() from None


def ok(request: Request, data: dict[str, Any]) -> JSONResponse:
    return JSONResponse(data, headers=_headers(request))


@router.post("/seal")
async def seal(request: Request) -> JSONResponse:
    _identity(request, ADMIN_ONLY)
    _query(request, frozenset())
    body = parse_body(SealBody, await json_body(request))
    return ok(request, await service(request).seal(body))


@router.post("/inspect")
async def inspect(request: Request) -> JSONResponse:
    _identity(request, ADMIN_ONLY)
    _query(request, frozenset())
    body = parse_body(SealedBody, await json_body(request))
    return ok(request, await service(request).inspect(body))


@router.post("/reseal")
async def reseal(request: Request) -> JSONResponse:
    _identity(request, ADMIN_ONLY)
    _query(request, frozenset())
    body = parse_body(ResealBody, await json_body(request))
    return ok(request, service(request).reseal(body))


@router.post("/retire")
async def retire(request: Request) -> JSONResponse:
    _identity(request, ADMIN_ONLY)
    _query(request, frozenset())
    body = parse_body(RetireBody, await json_body(request))
    return ok(request, service(request).retire(body))


@router.post("/discover")
async def discover(request: Request) -> JSONResponse:
    _identity(request, ADMIN_ONLY)
    _query(request, frozenset())
    body = parse_body(SealedBody, await json_body(request))
    return ok(request, await service(request).discover(body))


@router.post("/preview")
async def preview(request: Request) -> JSONResponse:
    _identity(request, ADMIN_ONLY)
    _query(request, frozenset())
    body = parse_body(PreviewBody, await json_body(request))
    response = ok(request, await service(request).preview(body))
    response.headers["Cache-Control"] = "no-store"
    return response


@router.post("/validate")
async def validate(request: Request) -> JSONResponse:
    _identity(request, ADMIN_ONLY)
    _query(request, frozenset())
    body = parse_body(ValidateBody, await json_body(request))
    return ok(request, await service(request).validate(body))


@router.post("/probe")
async def probe(request: Request) -> JSONResponse:
    _identity(request, ADMIN_ONLY)
    _query(request, frozenset())
    body = parse_body(ProbeBody, await json_body(request))
    return ok(request, await service(request).probe(body))


@router.post("/load")
async def load(request: Request) -> JSONResponse:
    _identity(request, ADMIN_ONLY)
    _query(request, frozenset())
    body = parse_body(LoadBody, await json_body(request))
    return ok(request, await service(request).load(body))


@router.get("/health")
async def health(request: Request) -> JSONResponse:
    _identity(request, ADMIN_ONLY)
    _query(request, frozenset())
    return ok(request, service(request).health())


def install(application: FastAPI, source_service: SourceService) -> None:
    application.state.source_service = source_service
    application.include_router(router)
