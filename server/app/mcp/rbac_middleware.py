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
from collections.abc import Callable, Sequence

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
    LEGACY_PROFILE_TOOLS,
    LEGACY_UNAVAILABLE_MESSAGE,
    allowed_for_binding,
    can_call_tool,
    can_read_resource,
    is_contract_tool,
)
from app.security.service_token import SourceClaim

logger = logging.getLogger(__name__)


LegacyLookup = Callable[[SourceClaim], bool | None]


class ContractMiddleware(Middleware):
    def __init__(self, legacy_lookup: LegacyLookup | None = None) -> None:
        # Legacy_Profile of a loaded binding (P9-21); absent = never available.
        self._legacy_lookup = legacy_lookup

    def _legacy(self, dms: SourceClaim | None) -> bool | None:
        if dms is None or self._legacy_lookup is None:
            return False
        return self._legacy_lookup(dms)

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
        bound = identity.dms is not None
        legacy = self._legacy(identity.dms) if bound else False
        # A legacy tool on a binding this process has not loaded goes on to the
        # tool, which reports SOURCE_NOT_LOADED (the Host loads and retries).
        pending = bound and legacy is None and tool in LEGACY_PROFILE_TOOLS
        if not pending and not allowed_for_binding(tool, bound, legacy):
            # A request bound to an external source reaches the original tools
            # only through Legacy_Profile, never the internal stores (P9-21).
            logger.warning(
                "Refused tool %s for a request bound to an external source "
                "(correlation %s)",
                tool,
                current_correlation_id(),
            )
            message = f"Tool '{tool}' is not available for this data source"
            if tool in LEGACY_PROFILE_TOOLS:
                message += f": {LEGACY_UNAVAILABLE_MESSAGE}"
            raise tool_error("UNKNOWN_TOOL", message)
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
            dms = current_identity().dms
        except ToolError:
            return tools
        bound = dms is not None
        legacy = self._legacy(dms) if bound else False
        return [t for t in tools if allowed_for_binding(t.name, bound, legacy)]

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
