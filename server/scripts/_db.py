"""Database connection helpers for scripts (design 5.3, 5.4, 15).

Connection and query failures are reported with a fixed vocabulary only:
``connection``, ``authentication``, ``timeout``, ``permission``, ``constraint``,
``other``, plus the store name and, for PostgreSQL, the SQLSTATE class (first
two characters). Driver messages are never printed.
"""

from __future__ import annotations

from typing import Any

import psycopg

from scripts._cli_core import CommandFailure, ExitCode

BUSINESS_STORE = "business database"
ACTIVITY_STORE = "activity database"
CONNECT_TIMEOUT_S = 10
PINNED_SEARCH_PATH = "public, pg_catalog"


def sqlstate_class(exc: BaseException) -> str:
    state = getattr(exc, "sqlstate", None)
    return state[:2] if isinstance(state, str) and len(state) >= 2 else "??"


def classify_pg_error(exc: BaseException) -> str:
    """Map a psycopg error to the fixed vocabulary (never returns driver text)."""
    state = getattr(exc, "sqlstate", None) or ""
    if state.startswith("28"):
        return "authentication"
    if state == "57014" or state.startswith("55P03"):
        return "timeout"
    if state.startswith("42501") or state == "3D000":
        return "permission"
    if state.startswith("23"):
        return "constraint"
    if isinstance(exc, psycopg.OperationalError):
        # Connection-time failures carry no SQLSTATE; classify by the libpq text
        # without ever printing it.
        text = str(exc).lower()
        if "password authentication failed" in text or "authentication" in text:
            return "authentication"
        if "permission denied" in text:
            return "permission"
        if "timeout" in text:
            return "timeout"
        return "connection"
    return "other"


def pg_connect(url: str, *, application_name: str) -> psycopg.Connection[Any]:
    """Open an autocommit connection; failures become a fixed message, exit 2."""
    try:
        return psycopg.connect(
            url,
            connect_timeout=CONNECT_TIMEOUT_S,
            application_name=application_name,
            autocommit=True,
        )
    except psycopg.Error as exc:
        raise CommandFailure(
            f"{BUSINESS_STORE}: {classify_pg_error(exc)}", ExitCode.FAILURE
        ) from None


def start_maintenance_session(
    conn: psycopg.Connection[Any], statement_timeout_ms: int
) -> None:
    """UTC, pinned search_path and the maintenance timeout, on this connection only.

    ``set_config`` with a bound value changes only this session; it cannot raise
    privileges and leaves every role-level setting unchanged (Req 5.24).
    """
    conn.execute("SET TIME ZONE 'UTC'")
    conn.execute("SET search_path = " + PINNED_SEARCH_PATH)
    conn.execute(
        "SELECT set_config('statement_timeout', %s, false)",
        (str(statement_timeout_ms),),
    )
