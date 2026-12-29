"""Per-source connection limits for the per-call connection model.

Every external read opens one short-lived, egress-checked connection and closes
it afterwards (no long-lived pool, so a credential rotation, a disable or an
egress change applies to the next call). Without a bound a burst of questions
would open as many connections as there are concurrent calls. This limiter
allows at most ``poolMaxSize`` (1 to 5) open connections per source login at a
time; a caller waits for a free slot up to its connect plus query timeout and
then fails with the fixed code ``capacity`` (never a driver message).

The key is the login (engine, hosts, port, database, user) and its size, so
two sources on the same login share the bound, and a new size gets its own.
"""

from __future__ import annotations

import threading
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass, field
from typing import Any

from app.datasources.connection import ConnectionSettings, MongoSettings
from app.datasources.errors import SourceError

LimitKey = tuple[Any, ...]


def limit_key(settings: ConnectionSettings) -> LimitKey:
    if isinstance(settings, MongoSettings):
        hosts: Any = tuple(settings.parsed_hosts())
    else:
        hosts = (settings.host, settings.port)
    return (
        settings.engine,
        hosts,
        settings.database,
        settings.username,
        settings.poolMaxSize,
    )


@dataclass
class ConnectionLimits:
    _slots: dict[LimitKey, threading.BoundedSemaphore] = field(default_factory=dict)
    _open: dict[LimitKey, int] = field(default_factory=dict)
    _peak: dict[LimitKey, int] = field(default_factory=dict)
    _lock: threading.Lock = field(default_factory=threading.Lock)

    def _semaphore(self, key: LimitKey, size: int) -> threading.BoundedSemaphore:
        with self._lock:
            found = self._slots.get(key)
            if found is None:
                found = self._slots[key] = threading.BoundedSemaphore(size)
            return found

    @contextmanager
    def slot(self, settings: ConnectionSettings) -> Iterator[None]:
        """Hold one of the login's ``poolMaxSize`` slots for one connection."""
        key = limit_key(settings)
        semaphore = self._semaphore(key, settings.poolMaxSize)
        wait_s = (settings.connectTimeoutMs + settings.queryTimeoutMs) / 1000
        if not semaphore.acquire(timeout=wait_s):
            raise SourceError("capacity")
        with self._lock:
            now = self._open.get(key, 0) + 1
            self._open[key] = now
            self._peak[key] = max(self._peak.get(key, 0), now)
        try:
            yield
        finally:
            with self._lock:
                self._open[key] -= 1
            semaphore.release()

    def open_count(self, settings: ConnectionSettings) -> int:
        with self._lock:
            return self._open.get(limit_key(settings), 0)

    def peak(self, settings: ConnectionSettings) -> int:
        with self._lock:
            return self._peak.get(limit_key(settings), 0)
