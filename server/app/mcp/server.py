"""FastMCP server and its Streamable HTTP transport.

The Host (``host/src/infrastructure/mcp/StreamableHttpMcpClient.ts``) connects to
``FAST_MCP_SERVER_URL`` (default ``http://localhost:8000/mcp``) with the official
MCP TypeScript SDK. It initializes once, keeps one stateful session, sends ``ping``
for readiness, may open the GET event stream, and ends the session with DELETE.
The transport here therefore runs in stateful mode at exactly ``/mcp``.

Tools and resources are registered in later tasks (Phase 4). Nothing is
registered here, so ``tools/list`` is empty and ``predict_churn`` is never
advertised before a trained model exists (CONTRACT_DECISIONS D3).
"""

from fastmcp import FastMCP
from fastmcp.server.http import StarletteWithLifespan

from app import __version__
from app.mcp.rbac_middleware import RoleGateMiddleware

SERVER_NAME = "DataMind MCP"
MCP_PATH = "/mcp"

INSTRUCTIONS = (
    "DataMind MCP exposes read-only business analytics over approved tools. "
    "Tools never accept SQL, MongoDB operators or model feature values."
)


def build_mcp_server() -> FastMCP:
    """Create the FastMCP server with the server-side RBAC gate.

    Tools and resources are registered by later tasks.
    """
    return FastMCP(
        SERVER_NAME,
        instructions=INSTRUCTIONS,
        version=__version__,
        # Every tools/call re-checks the caller's role (D1, P2-06).
        middleware=[RoleGateMiddleware()],
        # Never return Python exception text to the client (safe errors, D1).
        mask_error_details=True,
        # Reject arguments that do not match a tool's schema instead of coercing them.
        strict_input_validation=True,
    )


def build_mcp_http_app(server: FastMCP) -> StarletteWithLifespan:
    """Streamable HTTP ASGI app serving MCP at :data:`MCP_PATH`.

    Stateful mode keeps the session the Host reuses across requests; the Host
    reconnects on HTTP 404 when a session is unknown.
    """
    return server.http_app(path=MCP_PATH, transport="http", stateless_http=False)
