"""Tool errors in the contract's shape (CONTRACT_DECISIONS D1).

A refused call returns ``isError: true`` with text content ``{"code","message"}``.
Messages are written for the caller and never contain SQL, stack traces or secrets.
"""

import json
from typing import Literal

from fastmcp.exceptions import ToolError

ErrorCode = Literal[
    "INVALID_TOOL_ARGUMENTS",
    "FORBIDDEN_ROLE",
    "UNKNOWN_TOOL",
    "UNAUTHORIZED",
    "TOOL_FAILED",
]


def tool_error(code: ErrorCode, message: str) -> ToolError:
    """Build the exception that FastMCP turns into an ``isError`` result."""
    return ToolError(json.dumps({"code": code, "message": message}))
