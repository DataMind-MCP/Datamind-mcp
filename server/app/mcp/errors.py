"""Contract errors for MCP tools (D1, P4-06, design 8).

Every refusal or failure reaches the Host as an ``isError`` tool result whose
first text block is ``{"code": ..., "message": ...}``. Messages are fixed or are
built from field paths and rule descriptions only: they never repeat an input
value, and never hold SQL, a URL, a credential or a stack trace.
"""

from __future__ import annotations

import json
import re
from typing import Final, Literal

from fastmcp.exceptions import ToolError
from pydantic import ValidationError

from app.services.errors import ServiceError, ServiceErrorCategory

ErrorCode = Literal[
    "INVALID_TOOL_ARGUMENTS",
    "FORBIDDEN_ROLE",
    "UNKNOWN_TOOL",
    "UNAUTHORIZED",
    "TOOL_FAILED",
]
ERROR_CODES: Final[frozenset[str]] = frozenset(
    {
        "INVALID_TOOL_ARGUMENTS",
        "FORBIDDEN_ROLE",
        "UNKNOWN_TOOL",
        "UNAUTHORIZED",
        "TOOL_FAILED",
    }
)
MAX_MESSAGE_CHARS: Final = 300
FIELD_PLACEHOLDER: Final = "<field>"
_SAFE_SEGMENT = re.compile(r"[A-Za-z0-9_.-]{1,64}")

# Fixed messages per Service_Error category (design 8.2). ``validation`` is
# built from the field name instead.
SERVICE_ERROR_MESSAGES: Final[dict[ServiceErrorCategory, str]] = {
    "validation": "Invalid value",
    "no_dataset": "No dataset is loaded",
    "not_configured": "Data store is not configured",
    "timeout": "The data store did not answer in time",
    "unavailable": "The data store is unavailable",
    "database_error": "The data store returned an error",
    "internal": "The tool failed",
}
TOOL_FAILED_MESSAGE: Final = "The tool failed"


def tool_error(code: ErrorCode, message: str) -> ToolError:
    """Build the exception that FastMCP turns into an ``isError`` result."""
    return ToolError(json.dumps({"code": code, "message": message[:MAX_MESSAGE_CHARS]}))


def safe_field(path: str | None) -> str:
    """A field path is shown only if every segment is a plain identifier."""
    if not path:
        return FIELD_PLACEHOLDER
    segments = path.split(".")
    return ".".join(
        s if s == FIELD_PLACEHOLDER or _SAFE_SEGMENT.fullmatch(s) else FIELD_PLACEHOLDER
        for s in segments
    )


def from_service_error(exc: ServiceError) -> ToolError:
    if exc.category == "validation":
        return tool_error(
            "INVALID_TOOL_ARGUMENTS", f"Invalid value for '{safe_field(exc.field)}'"
        )
    return tool_error("TOOL_FAILED", SERVICE_ERROR_MESSAGES[exc.category])


def validation_message(exc: BaseException | None) -> str:
    """``<path>: <rule>`` per error, from Pydantic's rule texts, never the input.

    ``errors(include_input=False)`` drops the input value; Pydantic ``msg`` texts
    describe the rule (allowed values, bounds, pattern), not the value. Path
    segments that came from caller keys are shown only when they are plain
    identifiers.
    """
    if not isinstance(exc, ValidationError):
        return "Invalid arguments"
    parts: list[str] = []
    for error in exc.errors(
        include_input=False, include_url=False, include_context=False
    ):
        segments = [str(p) for p in error.get("loc", ()) if p != "call"]
        message = str(error.get("msg", "invalid"))
        kind = error.get("type")
        if kind in ("unexpected_keyword_argument", "extra_forbidden"):
            # The unknown key itself is caller input: never repeat it.
            segments = segments[:-1] + [FIELD_PLACEHOLDER]
            message = (
                "unknown argument"
                if kind == "unexpected_keyword_argument"
                else "unknown field"
            )
        loc = ".".join(segments)
        parts.append(f"{safe_field(loc) if loc else 'arguments'}: {message}")
    text = "; ".join(parts) or "Invalid arguments"
    return text[:MAX_MESSAGE_CHARS]


def is_contract_error(text: str) -> bool:
    """True when ``text`` already is a contract error body."""
    try:
        body = json.loads(text)
    except ValueError:
        return False
    return (
        isinstance(body, dict)
        and set(body) == {"code", "message"}
        and body["code"] in ERROR_CODES
        and isinstance(body["message"], str)
    )
