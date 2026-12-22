"""Liveness probe. Public by design: no token, no configuration, no data."""

from fastapi import APIRouter
from pydantic import BaseModel

router = APIRouter(tags=["health"])


class HealthResponse(BaseModel):
    status: str


@router.get("/health", response_model=HealthResponse)
def health() -> HealthResponse:
    """Report that the process is up.

    The Host checks MCP readiness with an MCP ``ping`` (added in P2-05); this
    route is only the platform liveness probe.
    """
    return HealthResponse(status="ok")
