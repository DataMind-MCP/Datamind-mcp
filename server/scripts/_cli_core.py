"""CLI plumbing shared by every script (standard library only, Req 7.23).

Exit codes (design 6.2, 15): 0 success, 1 refused or failed by rule, 2
configuration, credential or connection failure, or an unexpected error.
Messages are fixed text; they never contain SQL, URLs, passwords, driver
messages or row values. An unexpected exception prints only its type name and
never a traceback.
"""

from __future__ import annotations

import sys
from collections.abc import Callable
from enum import IntEnum


class ExitCode(IntEnum):
    OK = 0
    REFUSED = 1
    FAILURE = 2


class ConfigError(Exception):
    """A missing or invalid setting. The message names the setting, never a value."""


class CommandFailure(Exception):
    """A domain failure with a fixed message and an exit code."""

    def __init__(self, message: str, exit_code: ExitCode = ExitCode.REFUSED) -> None:
        super().__init__(message)
        self.message = message
        self.exit_code = exit_code


def _stderr(line: str) -> None:
    print(line, file=sys.stderr)


def run_cli(
    command: str,
    body: Callable[[], int],
    emit_error: Callable[[str], None] = _stderr,
) -> int:
    """Run ``body`` and turn every failure into a fixed message and an exit code."""
    try:
        return body()
    except ConfigError as exc:
        emit_error(f"error: {command}: {exc}")
        return int(ExitCode.FAILURE)
    except CommandFailure as exc:
        emit_error(
            exc.message
            if exc.message.startswith("another ")
            else f"error: {command}: " f"{exc.message}"
        )
        return int(exc.exit_code)
    except KeyboardInterrupt:
        emit_error(f"error: {command}: interrupted")
        return int(ExitCode.FAILURE)
    except Exception as exc:  # never print the message: it may hold secrets
        emit_error(f"error: {command}: unexpected failure ({type(exc).__name__})")
        return int(ExitCode.FAILURE)
