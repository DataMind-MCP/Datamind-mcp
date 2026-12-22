"""FastMCP middleware: re-check the caller's role on every ``tools/call``.

The Host already checks RBAC twice; this is the server-side gate required by
``docs/contracts/README.md`` section 2. Unknown tools are refused before any
tool code runs.
"""

import logging

from fastmcp.server.middleware import CallNext, Middleware, MiddlewareContext
from fastmcp.tools.base import ToolResult
from mcp import types as mt

from app.mcp.errors import tool_error
from app.mcp.identity import current_identity
from app.security.rbac import can_call_tool, is_contract_tool

logger = logging.getLogger(__name__)


class RoleGateMiddleware(Middleware):
    async def on_call_tool(
        self,
        context: MiddlewareContext[mt.CallToolRequestParams],
        call_next: CallNext[mt.CallToolRequestParams, ToolResult],
    ) -> ToolResult:
        tool = context.message.name
        identity = current_identity()
        if not is_contract_tool(tool):
            raise tool_error("UNKNOWN_TOOL", f"Unknown tool '{tool[:64]}'")
        if not can_call_tool(identity.role, tool):
            logger.warning("Denied tool %s for role %s", tool, identity.role)
            raise tool_error(
                "FORBIDDEN_ROLE", f"Role {identity.role} may not call '{tool}'"
            )
        return await call_next(context)
