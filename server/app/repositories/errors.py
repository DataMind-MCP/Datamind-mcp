"""Repository errors (design 11.1). Fixed text only; driver messages never leak.

``RepositoryError.kind`` is one of ``no_dataset``, ``not_configured``,
``timeout``, ``unavailable``, ``database_error``. ``RepositoryValidationError``
carries only the offending field name (never its value). The original driver
exception is never chained into the message.
"""

from __future__ import annotations

from typing import Literal

import psycopg
from psycopg_pool import PoolTimeout
from pymongo.errors import (
    AutoReconnect,
    ExecutionTimeout,
    NetworkTimeout,
    OperationFailure,
    PyMongoError,
    ServerSelectionTimeoutError,
)

RepositoryErrorKind = Literal[
    "no_dataset", "not_configured", "timeout", "unavailable", "database_error"
]
_TEXT: dict[str, str] = {
    "no_dataset": "no dataset is loaded",
    "not_configured": "store not configured",
    "timeout": "query timed out",
    "unavailable": "store unavailable",
    "database_error": "database error",
}


class RepositoryError(Exception):
    def __init__(self, kind: RepositoryErrorKind) -> None:
        super().__init__(_TEXT[kind])
        self.kind: RepositoryErrorKind = kind


class RepositoryValidationError(ValueError):
    def __init__(self, field: str) -> None:
        super().__init__(f"invalid {field}")
        self.field = field


def pg_error(exc: BaseException) -> RepositoryError:
    if isinstance(exc, (psycopg.errors.QueryCanceled, PoolTimeout)):
        return RepositoryError("timeout")
    if isinstance(exc, psycopg.OperationalError):
        return RepositoryError("unavailable")
    return RepositoryError("database_error")


def mongo_error(exc: BaseException) -> RepositoryError:
    if isinstance(exc, (ExecutionTimeout, NetworkTimeout)):
        return RepositoryError("timeout")
    if isinstance(exc, (ServerSelectionTimeoutError, AutoReconnect)):
        return RepositoryError("unavailable")
    if isinstance(exc, OperationFailure) and exc.code in (13, 18):
        return RepositoryError("unavailable")
    if isinstance(exc, PyMongoError):
        return RepositoryError("database_error")
    return RepositoryError("database_error")
