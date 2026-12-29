"""Fixed error codes for external data sources.

A :class:`SourceError` carries one code from :data:`CODES` and nothing else.
Driver messages can hold host names, user names, SQL text or server details, so
they never reach ``str()``, ``repr()``, ``args`` or a log line. Raise it with
``from None`` so a traceback does not chain the driver exception either.

:func:`classify_postgres` and :func:`classify_mongo` map driver exceptions to a
code by type, SQLSTATE or server error code. Connection failures in libpq carry
no SQLSTATE, so for those the classifier looks for a few fixed phrases in the
driver text; the text itself is only inspected, never returned or logged.

``unreachable`` covers every failure to establish a connection in time,
including libpq's ``connect_timeout`` and PyMongo's server-selection timeout
(on Windows a refused local port only fails after SYN retries, so "refused"
often surfaces as a connect timeout). ``timeout`` means a query, pool wait or
socket read ran out of time on an established path.
"""

from __future__ import annotations

import re
from typing import Final, Literal, get_args

import psycopg
from psycopg_pool import PoolClosed, PoolTimeout, TooManyRequests
from pymongo import errors as mongo_errors

SourceErrorCode = Literal[
    "unreachable",
    "timeout",
    "auth_failed",
    "tls_required",
    "tls_failed",
    "permission_denied",
    "not_read_only",
    "not_conformant",
    "disabled",
    "unknown_source",
    "capacity",
    "internal",
    "egress_refused",
    "storage_unavailable",
    "not_loaded",
    "unsupported",
]
CODES: Final[frozenset[str]] = frozenset(get_args(SourceErrorCode))


class SourceError(Exception):
    """A data-source failure described by a fixed code only."""

    def __init__(self, code: SourceErrorCode) -> None:
        if code not in CODES:
            code = "internal"
        super().__init__(code)
        self.code: SourceErrorCode = code

    def __str__(self) -> str:
        return self.code

    def __repr__(self) -> str:
        return f"SourceError({self.code!r})"


# --- PostgreSQL ---------------------------------------------------------------

_PG_SQLSTATE: Final[dict[str, SourceErrorCode]] = {
    "28P01": "auth_failed",  # invalid_password
    "28000": "auth_failed",  # invalid_authorization_specification
    "57014": "timeout",  # query_canceled (statement_timeout)
    "57P05": "timeout",  # idle_session_timeout
    "25P03": "timeout",  # idle_in_transaction_session_timeout
    "42501": "permission_denied",  # insufficient_privilege
    "25006": "permission_denied",  # read_only_sql_transaction
    "53300": "capacity",  # too_many_connections
    "3D000": "unreachable",  # invalid_catalog_name: the database does not exist
}

# Checked in order on the lower-cased libpq text of a failed connection.
_PG_CONNECT_PHRASES: Final[tuple[tuple[str, SourceErrorCode], ...]] = (
    ("no encryption", "tls_required"),
    ("password authentication failed", "auth_failed"),
    ("authentication failed", "auth_failed"),
    ("password is required", "auth_failed"),
    ("no pg_hba.conf entry", "auth_failed"),
    ("server does not support ssl", "tls_failed"),
    ("ssl error", "tls_failed"),
    ("ssl syscall", "tls_failed"),
    ("ssl connection", "tls_failed"),
    ("ssl negotiation", "tls_failed"),
    ("certificate", "tls_failed"),
    ("too many clients", "capacity"),
)
_QUOTED = re.compile(r"\"[^\"]*\"")


def _phrase_code(
    text: str, phrases: tuple[tuple[str, SourceErrorCode], ...]
) -> SourceErrorCode | None:
    # Host, user and database names appear in double quotes; drop them so a
    # name such as "ssl-db" cannot steer the classification.
    lowered = _QUOTED.sub("", text).lower()
    for phrase, code in phrases:
        if phrase in lowered:
            return code
    return None


def classify_postgres(exc: BaseException) -> SourceErrorCode:
    """Map a psycopg / psycopg_pool / OS exception to a fixed code."""
    if isinstance(exc, SourceError):
        return exc.code
    if isinstance(exc, (PoolTimeout, TimeoutError)):
        return "timeout"
    if isinstance(exc, TooManyRequests):
        return "capacity"
    if isinstance(exc, PoolClosed):
        return "disabled"
    if isinstance(exc, psycopg.Error):
        sqlstate = exc.sqlstate
        if sqlstate is not None:
            mapped = _PG_SQLSTATE.get(sqlstate)
            if mapped is not None:
                return mapped
            if sqlstate.startswith("08"):
                return "unreachable"
            if sqlstate.startswith("28"):
                return "auth_failed"
        if isinstance(exc, psycopg.OperationalError):
            return _phrase_code(str(exc), _PG_CONNECT_PHRASES) or "unreachable"
        return "internal"
    if isinstance(exc, (ConnectionError, OSError)):
        return "unreachable"
    return "internal"


# --- MongoDB ------------------------------------------------------------------

_MONGO_CODES: Final[dict[int, SourceErrorCode]] = {
    18: "auth_failed",  # AuthenticationFailed
    13: "permission_denied",  # Unauthorized
    50: "timeout",  # MaxTimeMSExpired
    262: "timeout",  # ExceededTimeLimit
}
_MONGO_TLS_PHRASES: Final[tuple[tuple[str, SourceErrorCode], ...]] = (
    ("ssl handshake", "tls_failed"),
    ("[ssl", "tls_failed"),
    ("certificate verify", "tls_failed"),
    ("tlsv1 alert", "tls_failed"),
)


def classify_mongo(exc: BaseException) -> SourceErrorCode:
    """Map a PyMongo / OS exception to a fixed code."""
    if isinstance(exc, SourceError):
        return exc.code
    if isinstance(exc, (mongo_errors.ExecutionTimeout, mongo_errors.WTimeoutError)):
        return "timeout"
    if isinstance(exc, mongo_errors.OperationFailure):
        code = exc.code
        return _MONGO_CODES.get(code, "internal") if code is not None else "internal"
    if isinstance(exc, mongo_errors.WaitQueueTimeoutError):
        return "capacity"
    if isinstance(exc, mongo_errors.ServerSelectionTimeoutError):
        return _phrase_code(str(exc), _MONGO_TLS_PHRASES) or "unreachable"
    if isinstance(exc, mongo_errors.NetworkTimeout):
        return "timeout"
    if isinstance(exc, mongo_errors.ConnectionFailure):
        return _phrase_code(str(exc), _MONGO_TLS_PHRASES) or "unreachable"
    if isinstance(exc, mongo_errors.InvalidOperation):
        return "disabled"
    if isinstance(exc, mongo_errors.ConfigurationError):
        return "internal"
    if isinstance(exc, TimeoutError):
        return "timeout"
    if isinstance(exc, (ConnectionError, OSError)):
        return "unreachable"
    return "internal"
