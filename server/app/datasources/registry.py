"""Thread-safe registry of connection handles for external sources.

:class:`SourcePools` maps ``(source_id, version)`` to a config, its password
(``SecretStr``, in memory only) and a lazily created handle: a
``psycopg_pool.ConnectionPool`` for PostgreSQL or a ``MongoClient`` for
MongoDB. Handles are built by injectable factories, so unit tests use fakes.

Lifecycle rules:

* :meth:`SourcePools.register` with a newer version supersedes the older ones.
  New leases use the newest version; an older handle is closed as soon as no
  lease holds it. An older or equal version is ignored.
* :meth:`SourcePools.acquire` returns a :class:`Lease` (a context manager) and
  counts it. A disabled source raises ``SourceError('disabled')``, an unknown
  one ``SourceError('unknown_source')``.
* :meth:`SourcePools.disable` refuses new leases at once, closes idle handles
  now and in-use handles when their last lease ends. It stays disabled until
  :meth:`SourcePools.remove`, which also drops the password references, after
  which the source id may be registered again from scratch.
* :meth:`SourcePools.evict_idle` closes handles unused for ``idle_ttl_s``; they
  are rebuilt on the next lease.

Factories run under the registry lock and must not block: the defaults open the
pool with ``wait=False`` and the client with ``connect=False``. Handles are
closed outside the lock. Python cannot wipe a string from memory; "forgetting"
a password means dropping every reference the registry holds.

Logs carry only the source id, the version and fixed codes.
"""

from __future__ import annotations

import logging
import re
import threading
import time
from collections.abc import Callable
from dataclasses import dataclass, field
from types import TracebackType
from typing import Any, Final, Literal, Protocol

from psycopg_pool import ConnectionPool
from pydantic import SecretStr
from pymongo import MongoClient

from app.datasources.config import (
    MongoSourceConfig,
    PostgresSourceConfig,
    SourceConfig,
    mongo_client_kwargs,
    postgres_connect_kwargs,
)
from app.datasources.errors import SourceError

logger = logging.getLogger(__name__)

DEFAULT_MAX_SOURCES: Final = 8
DEFAULT_IDLE_TTL_S: Final = 300.0
CLOSE_TIMEOUT_S: Final = 5.0
SOURCE_ID_PATTERN: Final = re.compile(r"^[A-Za-z0-9_-]{1,64}$")

SourceKind = Literal["postgresql", "mongodb"]


class Handle(Protocol):
    def close(self) -> None: ...


PostgresFactory = Callable[[str, int, PostgresSourceConfig, SecretStr], Handle]
MongoFactory = Callable[[str, int, MongoSourceConfig, SecretStr], Handle]


def default_postgres_factory(
    source_id: str, version: int, config: PostgresSourceConfig, password: SecretStr
) -> ConnectionPool:
    """A pool that connects in the background and checks connections on lease."""
    pool = ConnectionPool(
        "",
        kwargs=postgres_connect_kwargs(config, password),
        min_size=0,
        max_size=config.pool_max_size,
        timeout=config.connect_timeout_ms / 1000,
        check=ConnectionPool.check_connection,
        name=f"source-{source_id}-v{version}",
        open=False,
    )
    pool.open(wait=False)
    return pool


def default_mongo_factory(
    source_id: str, version: int, config: MongoSourceConfig, password: SecretStr
) -> MongoClient[dict[str, Any]]:
    """A client that connects on first use (``connect=False``)."""
    return MongoClient(**mongo_client_kwargs(config, password))


def _close_handle(handle: Handle) -> None:
    if isinstance(handle, ConnectionPool):
        handle.close(timeout=CLOSE_TIMEOUT_S)
    else:
        handle.close()


@dataclass(eq=False)
class _Entry:
    source_id: str
    version: int
    config: SourceConfig
    password: SecretStr | None
    handle: Handle | None = None
    leases: int = 0
    last_used: float = 0.0
    retiring: bool = False

    @property
    def kind(self) -> SourceKind:
        if isinstance(self.config, PostgresSourceConfig):
            return "postgresql"
        return "mongodb"


@dataclass(eq=False)
class _Source:
    source_id: str
    current: int
    entries: dict[int, _Entry] = field(default_factory=dict)
    disabled: bool = False


class Lease:
    """One use of a source handle. Release it once (``with`` does that)."""

    def __init__(self, pools: SourcePools, entry: _Entry) -> None:
        self._pools = pools
        self._entry = entry
        self._released = False
        self.source_id = entry.source_id
        self.version = entry.version
        self.kind: SourceKind = entry.kind
        assert entry.handle is not None
        self.handle: Handle = entry.handle

    @property
    def released(self) -> bool:
        return self._released

    def release(self) -> None:
        if self._released:
            return
        self._released = True
        self._pools._release(self._entry)

    def __enter__(self) -> Lease:
        return self

    def __exit__(
        self,
        exc_type: type[BaseException] | None,
        exc: BaseException | None,
        tb: TracebackType | None,
    ) -> None:
        self.release()

    def __repr__(self) -> str:
        return f"Lease(source_id={self.source_id!r}, version={self.version})"


class SourcePools:
    """Thread-safe ``(source_id, version)`` → handle registry."""

    def __init__(
        self,
        *,
        postgres_factory: PostgresFactory = default_postgres_factory,
        mongo_factory: MongoFactory = default_mongo_factory,
        max_sources: int = DEFAULT_MAX_SOURCES,
        idle_ttl_s: float = DEFAULT_IDLE_TTL_S,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        if max_sources < 1 or idle_ttl_s <= 0:
            raise ValueError("max_sources and idle_ttl_s must be positive")
        self._postgres_factory = postgres_factory
        self._mongo_factory = mongo_factory
        self._max_sources = max_sources
        self._idle_ttl_s = idle_ttl_s
        self._clock = clock
        self._lock = threading.Lock()
        self._sources: dict[str, _Source] = {}
        # Entries of removed sources that still have leases.
        self._draining: set[_Entry] = set()

    # --- registration ----------------------------------------------------------

    def register(
        self,
        source_id: str,
        version: int,
        config: SourceConfig,
        password: SecretStr,
    ) -> bool:
        """Store a version; ``True`` if it became the newest one."""
        _check_ids(source_id, version)
        if not isinstance(config, (PostgresSourceConfig, MongoSourceConfig)):
            raise TypeError("config must be a source config model")
        if not isinstance(password, SecretStr) or not password.get_secret_value():
            raise ValueError("password must be a non-empty SecretStr")
        to_close: list[Handle] = []
        with self._lock:
            source = self._sources.get(source_id)
            if source is None:
                if len(self._sources) >= self._max_sources:
                    logger.warning("Source %s refused: capacity", source_id)
                    raise SourceError("capacity")
                source = _Source(source_id, version)
                self._sources[source_id] = source
            elif version <= source.current:
                logger.info(
                    "Source %s version %s ignored: not newer", source_id, version
                )
                return False
            source.current = version
            source.entries[version] = _Entry(source_id, version, config, password)
            for old in list(source.entries.values()):
                if old.version != version:
                    old.retiring = True
                    to_close.extend(self._retire_if_idle(source, old))
        self._close(to_close)
        logger.info("Source %s version %s registered", source_id, version)
        return True

    def disable(self, source_id: str) -> None:
        """Refuse new leases now; close handles as soon as they are idle."""
        to_close: list[Handle] = []
        with self._lock:
            source = self._sources.get(source_id)
            if source is None:
                raise SourceError("unknown_source")
            source.disabled = True
            for entry in list(source.entries.values()):
                to_close.extend(self._close_if_idle(entry))
        self._close(to_close)
        logger.info("Source %s disabled", source_id)

    def remove(self, source_id: str) -> None:
        """Disable, drop the passwords and forget the source."""
        to_close: list[Handle] = []
        with self._lock:
            source = self._sources.pop(source_id, None)
            if source is None:
                raise SourceError("unknown_source")
            source.disabled = True
            for entry in source.entries.values():
                entry.password = None
                entry.retiring = True
                if entry.leases:
                    self._draining.add(entry)
                else:
                    to_close.extend(self._take_handle(entry))
            source.entries.clear()
        self._close(to_close)
        logger.info("Source %s removed", source_id)

    # --- leases ----------------------------------------------------------------

    def acquire(self, source_id: str) -> Lease:
        """Lease the newest version's handle, creating it on first use."""
        with self._lock:
            source = self._sources.get(source_id)
            if source is None:
                raise SourceError("unknown_source")
            if source.disabled:
                raise SourceError("disabled")
            entry = source.entries[source.current]
            if entry.handle is None:
                entry.handle = self._create(entry)
            entry.leases += 1
            entry.last_used = self._clock()
            return Lease(self, entry)

    def _release(self, entry: _Entry) -> None:
        to_close: list[Handle] = []
        with self._lock:
            entry.leases -= 1
            entry.last_used = self._clock()
            if entry.leases == 0:
                if entry in self._draining:
                    self._draining.discard(entry)
                    to_close.extend(self._take_handle(entry))
                else:
                    source = self._sources.get(entry.source_id)
                    if source is not None and source.entries.get(entry.version) is (
                        entry
                    ):
                        if entry.retiring:
                            to_close.extend(self._retire_if_idle(source, entry))
                        elif source.disabled:
                            to_close.extend(self._close_if_idle(entry))
        self._close(to_close)

    # --- housekeeping ----------------------------------------------------------

    def evict_idle(self, now: float | None = None) -> int:
        """Close handles without leases unused for ``idle_ttl_s``; return count."""
        moment = self._clock() if now is None else now
        to_close: list[Handle] = []
        with self._lock:
            for source in self._sources.values():
                for entry in source.entries.values():
                    if (
                        entry.handle is not None
                        and entry.leases == 0
                        and moment - entry.last_used >= self._idle_ttl_s
                    ):
                        to_close.extend(self._take_handle(entry))
        self._close(to_close)
        if to_close:
            logger.info("Closed %d idle source handles", len(to_close))
        return len(to_close)

    def close_all(self) -> None:
        """Close every handle, leased or not, and forget every source."""
        to_close: list[Handle] = []
        with self._lock:
            entries = [e for s in self._sources.values() for e in s.entries.values()]
            entries.extend(self._draining)
            for entry in entries:
                entry.password = None
                to_close.extend(self._take_handle(entry))
            self._sources.clear()
            self._draining.clear()
        self._close(to_close)

    # --- introspection (no secrets) --------------------------------------------

    def active_leases(self, source_id: str) -> int:
        with self._lock:
            source = self._sources.get(source_id)
            total = sum(e.leases for e in source.entries.values()) if source else 0
            total += sum(e.leases for e in self._draining if e.source_id == source_id)
            return total

    def versions(self, source_id: str) -> tuple[int, ...]:
        """Versions still held (the newest plus any still draining)."""
        with self._lock:
            source = self._sources.get(source_id)
            return tuple(sorted(source.entries)) if source else ()

    def has_secret(self, source_id: str) -> bool:
        with self._lock:
            source = self._sources.get(source_id)
            entries = list(source.entries.values()) if source else []
            entries.extend(e for e in self._draining if e.source_id == source_id)
            return any(e.password is not None for e in entries)

    def __len__(self) -> int:
        with self._lock:
            return len(self._sources)

    # --- internals (lock held) -------------------------------------------------

    def _create(self, entry: _Entry) -> Handle:
        if entry.password is None:
            raise SourceError("disabled")
        try:
            if isinstance(entry.config, PostgresSourceConfig):
                return self._postgres_factory(
                    entry.source_id, entry.version, entry.config, entry.password
                )
            return self._mongo_factory(
                entry.source_id, entry.version, entry.config, entry.password
            )
        except SourceError:
            raise
        except Exception as exc:
            logger.warning(
                "Source %s version %s handle creation failed: %s",
                entry.source_id,
                entry.version,
                type(exc).__name__,
            )
            raise SourceError("internal") from None

    @staticmethod
    def _take_handle(entry: _Entry) -> list[Handle]:
        handle, entry.handle = entry.handle, None
        return [handle] if handle is not None else []

    def _close_if_idle(self, entry: _Entry) -> list[Handle]:
        return self._take_handle(entry) if entry.leases == 0 else []

    def _retire_if_idle(self, source: _Source, entry: _Entry) -> list[Handle]:
        if entry.leases:
            return []
        source.entries.pop(entry.version, None)
        entry.password = None
        return self._take_handle(entry)

    @staticmethod
    def _close(handles: list[Handle]) -> None:
        for handle in handles:
            try:
                _close_handle(handle)
            except Exception as exc:  # closing must go on
                logger.warning("Source handle close failed: %s", type(exc).__name__)


def _check_ids(source_id: str, version: int) -> None:
    if not isinstance(source_id, str) or not SOURCE_ID_PATTERN.match(source_id):
        raise ValueError("source_id must be 1-64 letters, digits, '_' or '-'")
    if isinstance(version, bool) or not isinstance(version, int) or version < 1:
        raise ValueError("version must be a positive integer")
