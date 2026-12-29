"""FastMCP server and its Streamable HTTP transport.

The Host (``host/src/infrastructure/mcp/StreamableHttpMcpClient.ts``) connects to
``FAST_MCP_SERVER_URL`` (default ``http://localhost:8000/mcp``) with the official
MCP TypeScript SDK. It initializes once, keeps one stateful session, sends ``ping``
for readiness, may open the GET event stream, and ends the session with DELETE.
The transport here therefore runs in stateful mode at exactly ``/mcp``.

:func:`build_mcp_server` creates the bare server (middleware, masking, strict
argument validation, nothing registered); Phase 2 tests register their own
contract-named test tools on it. :func:`build_contract_server` adds the tools
and resources. ``predict_churn`` is registered only when a verified trained
model is active (CONTRACT_DECISIONS D3, Phase 5 OD-P5-10).
"""

from fastmcp import FastMCP
from fastmcp.server.http import StarletteWithLifespan

from app import __version__
from app.mcp.rbac_middleware import ContractMiddleware, LegacyLookup
from app.resources import register_resources
from app.services.runtime import ToolServicesPort
from app.tools import register_tools

SERVER_NAME = "DataMind MCP"
MCP_PATH = "/mcp"

INSTRUCTIONS = (
    "DataMind MCP exposes read-only business analytics over approved tools. "
    "Tools never accept SQL, MongoDB operators or model feature values."
)


def build_mcp_server(legacy_lookup: LegacyLookup | None = None) -> FastMCP:
    """Create the FastMCP server with the server-side RBAC gate and no components.

    ``legacy_lookup`` gives a loaded binding's Legacy_Profile (P9-21); without
    it a bound request never reaches the original data tools.
    """
    return FastMCP(
        SERVER_NAME,
        instructions=INSTRUCTIONS,
        version=__version__,
        # Every tools/call re-checks the caller's role and shapes errors (D1, P4-06).
        middleware=[ContractMiddleware(legacy_lookup)],
        # Never return Python exception text to the client (safe errors, D1).
        mask_error_details=True,
        # Reject arguments that do not match a tool's schema instead of coercing them.
        strict_input_validation=True,
    )


def build_contract_server(services: ToolServicesPort) -> FastMCP:
    """The production server: the Phase 4 tools and resources on ``services``."""
    server = build_mcp_server(services.source_legacy)
    register_tools(server, services)
    register_resources(server, services)
    return server


def build_mcp_http_app(server: FastMCP) -> StarletteWithLifespan:
    """Streamable HTTP ASGI app serving MCP at :data:`MCP_PATH`.

    Stateful mode keeps the session the Host reuses across requests; the Host
    reconnects on HTTP 404 when a session is unknown.
    """
    return server.http_app(path=MCP_PATH, transport="http", stateless_http=False)
