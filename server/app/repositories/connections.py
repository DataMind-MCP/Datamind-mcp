"""Business-database connections: open once, close on shutdown, report health.

P3-08. The running server uses only the read-only logins from D9:
``BUSINESS_DB_URL`` (``datamind_analytics_ro``) and ``MONGODB_URI``
(``activity_reader``). A store whose URL is not set is reported as
``not_configured``.

Both drivers are the synchronous ones (``psycopg_pool.ConnectionPool`` and
``pymongo.MongoClient``), which are thread-safe. Async psycopg cannot run on the
``ProactorEventLoop`` that uvicorn uses on Windows, and one model for both stores
keeps the repositories simple. Async code calls the stores through
:func:`run_blocking`, which runs the work in a worker thread.

Nothing here returns or logs a URL, a password or a driver error message. A
failed check reports a fixed reason (``timeout`` or ``unavailable``) and logs
only the exception type.
"""

from __future__ import annotations

import asyncio
import logging
import math
import time
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any, Literal, TypeVar

import anyio.to_thread
from psycopg_pool import ConnectionPool, PoolTimeout
from pymongo import MongoClient
from pymongo.errors import ExecutionTimeout, NetworkTimeout, ServerSelectionTimeoutError

from app.config.settings import Settings

logger = logging.getLogger(__name__)

APPLICATION_NAME = "datamind-mcp"
POOL_NAME = "business"
CLOSE_TIMEOUT_S = 5.0

ComponentStatus = Literal["up", "down", "not_configured"]
T = TypeVar("T")


@dataclass(frozen=True)
class ComponentHealth:
    """Health of one store. ``error`` is a fixed word, never a driver message."""

    status: ComponentStatus
    latency_ms: int | None = None
    error: Literal["timeout", "unavailable"] | None = None


async def run_blocking(func: Callable[[], T], timeout_s: float) -> T:
    """Run blocking database work in a worker thread, bounded by ``timeout_s``.

    On timeout the caller gets :class:`TimeoutError` at once. The worker thread
    is left to finish on its own; the driver timeouts bound how long that takes.
    """
    return await asyncio.wait_for(
        anyio.to_thread.run_sync(func, abandon_on_cancel=True), timeout_s
    )


def libpq_url(url: str) -> str:
    """Accept the SQLAlchemy-style ``postgresql+psycopg://`` form as well."""
    prefix = "postgresql+psycopg://"
    return "postgresql://" + url[len(prefix) :] if url.startswith(prefix) else url


def postgres_session_options(settings: Settings) -> dict[str, Any]:
    """libpq parameters for every runtime connection.

    ``default_transaction_read_only`` backs up the read-only role: the runtime
    never writes to the business database.
    """
    return {
        "connect_timeout": max(2, math.ceil(settings.db_connect_timeout_ms / 1000)),
        "application_name": APPLICATION_NAME,
        "options": (
            f"-c statement_timeout={settings.db_query_timeout_ms} "
            "-c default_transaction_read_only=on"
        ),
    }


def mongo_client_options(settings: Settings) -> dict[str, Any]:
    return {
        "appname": APPLICATION_NAME,
        "connectTimeoutMS": settings.db_connect_timeout_ms,
        "serverSelectionTimeoutMS": settings.mongodb_server_selection_timeout_ms,
        # Bounds each network read, so a slow query fails after the query timeout.
        # Not ``timeoutMS``: PyMongo would then use it for server selection as well
        # and ignore MONGODB_SERVER_SELECTION_TIMEOUT_MS.
        "socketTimeoutMS": settings.db_query_timeout_ms,
        "maxPoolSize": settings.db_pool_max_size,
        "minPoolSize": 0,
        "connect": False,
    }


class DatabaseConnections:
    """Owns the PostgreSQL pool and the MongoDB client for the app's lifetime."""

    def __init__(self, settings: Settings) -> None:
        self._settings = settings
        self._postgres: ConnectionPool | None = None
        self._mongo: MongoClient[dict[str, Any]] | None = None
        self._opened = False
        self._closed = False

    # --- lifecycle -------------------------------------------------------------

    @property
    def is_open(self) -> bool:
        return self._opened and not self._closed

    @property
    def postgres(self) -> ConnectionPool | None:
        return self._postgres

    @property
    def mongo(self) -> MongoClient[dict[str, Any]] | None:
        return self._mongo

    @property
    def mongo_db_name(self) -> str:
        return self._settings.mongodb_db

    def open(self) -> None:
        """Create the pool and client once. Never blocks on, or fails for, an outage.

        The pool connects in the background; the MongoDB client connects on first
        use. A store that is down shows up in :meth:`check`, not as a start-up error.
        """
        if self._closed:
            raise RuntimeError("database connections were closed; build new ones")
        if self._opened:
            return
        s = self._settings
        if s.business_db_url is not None:
            self._postgres = ConnectionPool(
                libpq_url(s.business_db_url.get_secret_value()),
                min_size=s.db_pool_min_size,
                max_size=s.db_pool_max_size,
                timeout=s.db_pool_timeout_ms / 1000,
                kwargs=postgres_session_options(s),
                check=ConnectionPool.check_connection,
                name=POOL_NAME,
                open=False,
            )
            self._postgres.open(wait=False)
        if s.mongodb_uri is not None:
            self._mongo = MongoClient(
                s.mongodb_uri.get_secret_value(), **mongo_client_options(s)
            )
        self._opened = True
        logger.info(
            "Database connections opened: postgres=%s, mongodb=%s",
            "configured" if self._postgres else "not configured",
            "configured" if self._mongo else "not configured",
        )

    def close(self) -> None:
        """Close the pool and client. Safe to call more than once."""
        if self._closed:
            return
        self._closed = True
        if self._postgres is not None:
            try:
                self._postgres.close(timeout=CLOSE_TIMEOUT_S)
            except Exception as exc:  # shutdown must continue
                logger.warning("PostgreSQL pool close failed: %s", type(exc).__name__)
        if self._mongo is not None:
            try:
                self._mongo.close()
            except Exception as exc:  # shutdown must continue
                logger.warning("MongoDB client close failed: %s", type(exc).__name__)
        if self._opened:
            logger.info("Database connections closed")

    # --- health ----------------------------------------------------------------

    def _ping_postgres(self) -> None:
        assert self._postgres is not None
        with self._postgres.connection() as conn:
            conn.execute("SELECT 1")

    def _ping_mongo(self) -> None:
        assert self._mongo is not None
        self._mongo.admin.command("ping")

    def _budget_s(self) -> float:
        s = self._settings
        longest = max(
            s.db_pool_timeout_ms,
            s.db_connect_timeout_ms,
            s.mongodb_server_selection_timeout_ms,
            s.db_query_timeout_ms,
        )
        return longest / 1000 + 1

    async def _check_one(
        self, name: str, configured: bool, ping: Callable[[], None]
    ) -> ComponentHealth:
        if not configured:
            return ComponentHealth(status="not_configured")
        if not self.is_open:
            return ComponentHealth(status="down", error="unavailable")
        started = time.perf_counter()
        try:
            await run_blocking(ping, self._budget_s())
        except Exception as exc:
            timed_out = isinstance(
                exc,
                (
                    TimeoutError,
                    PoolTimeout,
                    ServerSelectionTimeoutError,
                    NetworkTimeout,
                    ExecutionTimeout,
                ),
            )
            logger.warning("%s health check failed: %s", name, type(exc).__name__)
            return ComponentHealth(
                status="down",
                latency_ms=_elapsed_ms(started),
                error="timeout" if timed_out else "unavailable",
            )
        return ComponentHealth(status="up", latency_ms=_elapsed_ms(started))

    async def check(self) -> dict[str, ComponentHealth]:
        """Ping both stores at the same time."""
        s = self._settings
        postgres, mongodb = await asyncio.gather(
            self._check_one(
                "postgres", s.business_db_url is not None, self._ping_postgres
            ),
            self._check_one("mongodb", s.mongodb_uri is not None, self._ping_mongo),
        )
        return {"postgres": postgres, "mongodb": mongodb}


def _elapsed_ms(started: float) -> int:
    return round((time.perf_counter() - started) * 1000)
