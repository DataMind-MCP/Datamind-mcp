"""FastMCP middleware: role gate, contract error shaping and resource access.

Tools (``tools/call``), in this order (design 8.1):

1. A name outside the contract gives ``UNKNOWN_TOOL`` before any tool code runs.
2. A role that may not call the tool gives ``FORBIDDEN_ROLE`` (D1, from the
   current request's token, never from the MCP session or an argument).
3. The call runs. FastMCP's own outcomes are turned into contract errors:
   argument validation (whose text would repeat the input value) gives
   ``INVALID_TOOL_ARGUMENTS`` with a safe message; an unregistered tool (for
   example ``predict_churn`` before a model exists, D3) gives ``UNKNOWN_TOOL``;
   any other non-contract error text gives ``TOOL_FAILED``.

Resources: listing and reading need a verified identity whose role is one of
``RESOURCE_ROLES`` (OD-8). The service-token guard already refuses requests
without a valid token with HTTP 401; this is the in-protocol check.

Log records carry the tool, code, role and correlation id only: never the
arguments, results, token, SQL or URLs.
"""

from __future__ import annotations

import logging
from collections.abc import Sequence

import mcp_types as mt
from fastmcp.exceptions import AuthorizationError, NotFoundError, ToolError
from fastmcp.exceptions import ValidationError as ArgumentValidationError
from fastmcp.resources.base import Resource
from fastmcp.server.middleware import CallNext, Middleware, MiddlewareContext
from fastmcp.tools.base import Tool, ToolResult

from app.mcp.errors import (
    TOOL_FAILED_MESSAGE,
    is_contract_error,
    tool_error,
    validation_message,
)
from app.mcp.identity import current_correlation_id, current_identity
from app.security.rbac import (
    allowed_for_binding,
    can_call_tool,
    can_read_resource,
    is_contract_tool,
)

logger = logging.getLogger(__name__)


class ContractMiddleware(Middleware):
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
            logger.warning(
                "Denied tool %s for role %s (correlation %s)",
                tool,
                identity.role,
                current_correlation_id(),
            )
            raise tool_error(
                "FORBIDDEN_ROLE", f"Role {identity.role} may not call '{tool}'"
            )
        if not allowed_for_binding(tool, identity.dms is not None):
            # The original tools read the internal stores only: a request bound
            # to an external source never reaches them (MCP 1.3.0 section 5).
            logger.warning(
                "Refused tool %s for a request bound to an external source "
                "(correlation %s)",
                tool,
                current_correlation_id(),
            )
            raise tool_error(
                "UNKNOWN_TOOL", f"Tool '{tool}' is not available for this data source"
            )
        try:
            return await call_next(context)
        except ArgumentValidationError as exc:
            logger.warning(
                "Invalid arguments for %s, role %s (correlation %s)",
                tool,
                identity.role,
                current_correlation_id(),
            )
            raise tool_error(
                "INVALID_TOOL_ARGUMENTS", validation_message(exc.__cause__)
            ) from None
        except NotFoundError:
            raise tool_error(
                "UNKNOWN_TOOL", f"Tool '{tool}' is not available"
            ) from None
        except ToolError as exc:
            if is_contract_error(str(exc)):
                raise
            logger.error(
                "Tool %s failed without a contract error (correlation %s)",
                tool,
                current_correlation_id(),
            )
            raise tool_error("TOOL_FAILED", TOOL_FAILED_MESSAGE) from None
        except Exception as exc:
            logger.error(
                "Tool %s failed: %s (correlation %s)",
                tool,
                type(exc).__name__,
                current_correlation_id(),
            )
            raise tool_error("TOOL_FAILED", TOOL_FAILED_MESSAGE) from None

    async def on_list_tools(
        self,
        context: MiddlewareContext[mt.ListToolsRequest],
        call_next: CallNext[mt.ListToolsRequest, Sequence[Tool]],
    ) -> Sequence[Tool]:
        """A request bound to an external source sees only its tools.

        Without an HTTP request (in-process clients in tests) nothing is bound
        and the full list is returned; ``tools/call`` still needs an identity.
        """
        tools = await call_next(context)
        try:
            bound = current_identity().dms is not None
        except ToolError:
            return tools
        return [t for t in tools if allowed_for_binding(t.name, bound)]

    async def check_resource_access(
        self, context: MiddlewareContext[mt.ReadResourceRequestParams]
    ) -> None:
        self._require_reader()

    async def on_list_resources(
        self,
        context: MiddlewareContext[mt.ListResourcesRequest],
        call_next: CallNext[mt.ListResourcesRequest, Sequence[Resource]],
    ) -> Sequence[Resource]:
        self._require_reader()
        return await call_next(context)

    @staticmethod
    def _require_reader() -> None:
        try:
            identity = current_identity()
        except ToolError:
            raise AuthorizationError("Unauthorized") from None
        if not can_read_resource(identity.role):
            logger.warning(
                "Denied resource access for role %s (correlation %s)",
                identity.role,
                current_correlation_id(),
            )
            raise AuthorizationError("Forbidden")


# Phase 2 name, kept for existing imports.
RoleGateMiddleware = ContractMiddleware
