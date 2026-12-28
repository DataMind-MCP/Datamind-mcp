"""Per-login connection bound of the per-call model (no database)."""

from __future__ import annotations

import threading
import time

import pytest

from app.datasources.connection import PostgresSettings
from app.datasources.errors import SourceError
from app.services.connection_limits import ConnectionLimits


def settings(size: int, **over: object) -> PostgresSettings:
    data: dict[str, object] = {
        "engine": "postgresql",
        "host": "db.example.com",
        "port": 5432,
        "database": "billing",
        "username": "reader",
        "tlsMode": "verify-full",
        "caBundleId": None,
        "connectTimeoutMs": 1000,
        "queryTimeoutMs": 100,
        "poolMaxSize": size,
    }
    data.update(over)
    return PostgresSettings.model_validate(data)


def test_at_most_pool_max_size_slots_are_held_at_once() -> None:
    limits = ConnectionLimits()
    login = settings(2)
    inside = threading.Barrier(3, timeout=5)  # two holders and this thread
    release = threading.Event()

    def hold() -> None:
        with limits.slot(login):
            inside.wait()
            release.wait(5)

    threads = [threading.Thread(target=hold) for _ in range(2)]
    for t in threads:
        t.start()
    inside.wait()
    assert limits.open_count(login) == 2
    started = time.monotonic()
    with pytest.raises(SourceError) as caught:
        with limits.slot(login):
            pass
    assert caught.value.code == "capacity"
    assert 1.0 <= time.monotonic() - started < 3  # connect + query timeout
    release.set()
    for t in threads:
        t.join(5)
    assert limits.open_count(login) == 0 and limits.peak(login) == 2
    with limits.slot(login):
        assert limits.open_count(login) == 1


def test_a_failing_call_releases_its_slot() -> None:
    limits = ConnectionLimits()
    login = settings(1)
    with pytest.raises(RuntimeError):
        with limits.slot(login):
            raise RuntimeError("driver failure")
    assert limits.open_count(login) == 0
    with limits.slot(login):
        pass


def test_logins_are_bounded_separately() -> None:
    limits = ConnectionLimits()
    a, b = settings(1), settings(1, username="other")
    with limits.slot(a):
        with limits.slot(b):
            assert limits.open_count(a) == limits.open_count(b) == 1
