"""Shared tool plumbing: run one service call and shape every failure (P4-06).

FastMCP masks an exception raised inside a tool into plain text before any
middleware sees it (design 1.4, F3), so each tool turns its own failures into
contract errors here. Cancellation (a ``BaseException``) is never caught.
"""

from __future__ import annotations

import logging
from collections.abc import Awaitable, Callable
from typing import Any, Final

from fastmcp.exceptions import ToolError
from pydantic import BaseModel

from app.mcp.errors import TOOL_FAILED_MESSAGE, from_service_error, tool_error
from app.mcp.identity import current_correlation_id
from app.services.errors import ServiceError, SourceNotLoaded

logger = logging.getLogger("app.tools")

READ_ONLY: Final[dict[str, bool]] = {"readOnlyHint": True}
# MCP 1.3.0: the fixed text the Host matches to load the source and retry once.
SOURCE_NOT_LOADED_MESSAGE: Final = "The data source is not loaded"


async def invoke(tool: str, call: Callable[[], Awaitable[BaseModel]]) -> dict[str, Any]:
    """Await ``call`` and return its contract output as JSON-ready data."""
    try:
        output = await call()
    except ServiceError as exc:
        logger.log(
            logging.WARNING if exc.category == "validation" else logging.ERROR,
            "Tool %s failed: %s (correlation %s)",
            tool,
            exc.category,
            current_correlation_id(),
        )
        raise from_service_error(exc) from None
    except ToolError:
        raise
    except SourceNotLoaded:
        logger.warning(
            "Tool %s: data source not loaded (correlation %s)",
            tool,
            current_correlation_id(),
        )
        raise tool_error("TOOL_FAILED", SOURCE_NOT_LOADED_MESSAGE) from None
    except Exception as exc:
        logger.error(
            "Tool %s failed: %s (correlation %s)",
            tool,
            type(exc).__name__,
            current_correlation_id(),
        )
        raise tool_error("TOOL_FAILED", TOOL_FAILED_MESSAGE) from None
    data: dict[str, Any] = output.model_dump(mode="json")
    return data


def supplied(**values: object) -> dict[str, object]:
    """The arguments the caller actually sent (FastMCP passes ``None`` otherwise).

    An explicit ``null`` never reaches here: the argument models refuse it.
    """
    return {k: v for k, v in values.items() if v is not None}
