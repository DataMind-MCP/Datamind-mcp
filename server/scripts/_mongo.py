"""MongoDB connection helper for scripts (design 9.2, 9.3, 15).

Failures are reported with the fixed vocabulary of ``_db.py`` plus the store
name ``activity database``. Driver messages are never printed.
"""

from __future__ import annotations

from typing import Any, Final

from pymongo import MongoClient
from pymongo.database import Database
from pymongo.errors import (
    ConfigurationError,
    ConnectionFailure,
    OperationFailure,
    PyMongoError,
    ServerSelectionTimeoutError,
)

from scripts._cli_core import CommandFailure, ExitCode
from scripts._config import Credentials, assert_activity_target

ACTIVITY_STORE: Final = "activity database"
TIMEOUT_MS: Final = 30_000
COLLECTION: Final = "activity_events"
AUTH_CODES: Final = frozenset({18, 13})  # AuthenticationFailed, Unauthorized


def classify_mongo_error(exc: BaseException) -> str:
    if isinstance(exc, OperationFailure):
        if exc.code == 18:
            return "authentication"
        if exc.code == 13:
            return "permission"
        if exc.code == 50:
            return "timeout"
        if exc.code == 121:
            return "constraint"
        return "other"
    if isinstance(exc, ServerSelectionTimeoutError):
        text = str(exc).lower()
        return "authentication" if "authentication failed" in text else "connection"
    if isinstance(exc, (ConnectionFailure, ConfigurationError)):
        return "connection"
    return "other"


def mongo_connect(
    uri: str,
    creds: Credentials,
    *,
    configured_db: str | None = None,
    app_name: str,
    timeout_ms: int = TIMEOUT_MS,
) -> tuple[MongoClient[dict[str, Any]], Database[dict[str, Any]]]:
    """Connect, ``ping`` and check the default database against the profile."""
    try:
        client: MongoClient[dict[str, Any]] = MongoClient(
            uri,
            serverSelectionTimeoutMS=timeout_ms,
            connectTimeoutMS=timeout_ms,
            tz_aware=True,
            appname=app_name,
        )
        db = client.get_default_database()
        db.command("ping")
    except PyMongoError as exc:
        raise CommandFailure(
            f"{ACTIVITY_STORE}: {classify_mongo_error(exc)}", ExitCode.FAILURE
        ) from None
    try:
        assert_activity_target(creds, db.name, configured_db)
    except CommandFailure:
        client.close()
        raise
    return client, db
