"""Health probes. Public by design: no token and no configuration values.

* ``GET /health`` is liveness: the process is up. It never touches a database.
* ``GET /health/ready`` is readiness (P3-08): it pings the business databases
  and answers 503 when a configured one is down. The body names each store, its
  status, the check latency and, when down, a fixed reason (``timeout`` or
  ``unavailable``). It never contains a URL, a user name or a driver message.

The Host checks this service with an MCP ``ping`` instead; these routes are for
the platform and for operators.
"""

from typing import Literal

from fastapi import APIRouter, Request, Response
from pydantic import BaseModel

from app.repositories.connections import ComponentHealth, DatabaseConnections

router = APIRouter(tags=["health"])


class HealthResponse(BaseModel):
    status: str


class ComponentReport(BaseModel):
    status: Literal["up", "down", "not_configured"]
    latency_ms: int | None = None
    error: Literal["timeout", "unavailable"] | None = None


class ReadinessResponse(BaseModel):
    status: Literal["ready", "not_ready"]
    components: dict[str, ComponentReport]


@router.get("/health", response_model=HealthResponse)
def health() -> HealthResponse:
    """Report that the process is up."""
    return HealthResponse(status="ok")


def _is_ready(components: dict[str, ComponentHealth], production: bool) -> bool:
    for item in components.values():
        if item.status == "down":
            return False
        # Production needs both stores; development may run without them.
        if production and item.status == "not_configured":
            return False
    return True


@router.get(
    "/health/ready",
    response_model=ReadinessResponse,
    response_model_exclude_none=True,
    responses={503: {"model": ReadinessResponse}},
)
async def ready(request: Request, response: Response) -> ReadinessResponse:
    """Report whether the business databases answer."""
    connections: DatabaseConnections = request.app.state.connections
    components = await connections.check()
    is_ready = _is_ready(components, request.app.state.settings.is_production)
    if not is_ready:
        response.status_code = 503
    return ReadinessResponse(
        status="ready" if is_ready else "not_ready",
        components={
            name: ComponentReport(
                status=item.status, latency_ms=item.latency_ms, error=item.error
            )
            for name, item in components.items()
        },
    )
