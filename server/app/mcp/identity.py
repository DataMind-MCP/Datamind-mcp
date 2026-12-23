"""Access to the verified caller identity from inside MCP handlers."""

from fastmcp.server.dependencies import get_http_request

from app.mcp.errors import tool_error
from app.security.guard import IDENTITY_STATE_KEY
from app.security.service_token import ServiceIdentity


def current_identity() -> ServiceIdentity:
    """Identity of the HTTP request that carries the current MCP message.

    Raises an ``UNAUTHORIZED`` tool error when no verified identity is present,
    which only happens if the guard was bypassed (a programming error).
    """
    try:
        request = get_http_request()
    except RuntimeError:
        raise tool_error("UNAUTHORIZED", "No authenticated request") from None
    identity = request.scope.get("state", {}).get(IDENTITY_STATE_KEY)
    if not isinstance(identity, ServiceIdentity):
        raise tool_error("UNAUTHORIZED", "No authenticated request")
    return identity
