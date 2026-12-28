"""Loaded external sources, keyed by ``(id, connection version, mapping version)``.

``POST /internal/v1/sources/load`` unseals a source's credential into memory and
registers it here; a request whose verified ``dms`` claim names a key that is
not registered gets ``SOURCE_NOT_LOADED`` (never internal data). The Host loads
the source and retries once.

The registry is per process and holds no connection: every tool call opens one
short-lived, egress-checked connection for its read (fresh data, a peer check
per call, nothing shared between sessions). Several versions of one source may
be loaded at once, because a running question keeps the versions it started
with. Idle entries are dropped after ``idle_ttl_s``; the oldest entry is dropped
when ``max_loaded`` is reached. ``retire`` drops every version of a source
(disable, rotation, removal). Passwords are ``SecretStr`` and never logged.
"""

from __future__ import annotations

import threading
import time
from collections import OrderedDict
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any

from pydantic import SecretStr

from app.datasources.connection import ConnectionSettings
from app.semantic.model import MappingDocument

SourceKey = tuple[str, int, int]


def _iso(moment: float) -> str:
    stamp = datetime.fromtimestamp(moment, timezone.utc).replace(microsecond=0)
    return stamp.isoformat().replace("+00:00", "Z")


@dataclass
class LoadedSource:
    key: SourceKey
    settings: ConnectionSettings
    password: SecretStr
    mapping: MappingDocument
    loaded_at: float
    last_used: float
    checked_at: float | None = None
    last_up_at: float | None = None
    up: bool | None = None
    latency_ms: int | None = None
    # Legacy_Profile, checked on the data when this version was loaded (P9-21).
    legacy: bool = False

    @property
    def source_id(self) -> str:
        return self.key[0]

    def health(self) -> dict[str, Any]:
        status = "unknown" if self.up is None else ("up" if self.up else "down")
        return {
            "status": status,
            "latencyMs": self.latency_ms,
            "checkedAt": _iso(self.checked_at) if self.checked_at else None,
            "lastUpAt": _iso(self.last_up_at) if self.last_up_at else None,
        }


@dataclass
class LoadedSources:
    max_loaded: int = 20
    idle_ttl_s: float = 3600.0
    clock: Callable[[], float] = time.time
    _items: OrderedDict[SourceKey, LoadedSource] = field(default_factory=OrderedDict)
    _lock: threading.Lock = field(default_factory=threading.Lock)

    def __len__(self) -> int:
        with self._lock:
            return len(self._items)

    def _evict_idle(self, now: float) -> None:
        for key in [
            k for k, v in self._items.items() if now - v.last_used > self.idle_ttl_s
        ]:
            del self._items[key]

    def put(
        self,
        key: SourceKey,
        settings: ConnectionSettings,
        password: SecretStr,
        mapping: MappingDocument,
        *,
        latency_ms: int | None = None,
        legacy: bool = False,
    ) -> LoadedSource:
        now = self.clock()
        entry = LoadedSource(
            legacy=legacy,
            key=key,
            settings=settings,
            password=password,
            mapping=mapping,
            loaded_at=now,
            last_used=now,
            checked_at=now,
            last_up_at=now,
            up=True,
            latency_ms=latency_ms,
        )
        with self._lock:
            self._evict_idle(now)
            self._items.pop(key, None)
            self._items[key] = entry
            while len(self._items) > self.max_loaded:
                self._items.popitem(last=False)
        return entry

    def get(self, key: SourceKey) -> LoadedSource | None:
        now = self.clock()
        with self._lock:
            self._evict_idle(now)
            entry = self._items.get(key)
            if entry is not None:
                entry.last_used = now
                self._items.move_to_end(key)
            return entry

    def has(self, key: SourceKey) -> bool:
        return self.get(key) is not None

    def retire(self, source_id: str) -> int:
        with self._lock:
            keys = [k for k in self._items if k[0] == source_id]
            for key in keys:
                del self._items[key]
            return len(keys)

    def record(self, key: SourceKey, ok: bool, latency_ms: int | None) -> None:
        now = self.clock()
        with self._lock:
            entry = self._items.get(key)
            if entry is None:
                return
            entry.checked_at = now
            entry.up = ok
            entry.latency_ms = latency_ms
            if ok:
                entry.last_up_at = now

    def health_items(self) -> list[dict[str, Any]]:
        """The newest loaded version of each source with its last observed health."""
        with self._lock:
            newest: dict[str, LoadedSource] = {}
            for entry in self._items.values():
                current = newest.get(entry.source_id)
                if current is None or entry.loaded_at >= current.loaded_at:
                    newest[entry.source_id] = entry
            return [
                {"sourceId": source_id, "health": entry.health()}
                for source_id, entry in sorted(newest.items())
            ]
