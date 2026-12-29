"""Concurrent sources never share handles; bindings never leak (binding, registry)."""

from __future__ import annotations

import asyncio
import threading
import time
from dataclasses import dataclass, field

import pytest
from pydantic import SecretStr

from app.datasources.binding import SourceBinding, bind, current_binding
from app.datasources.config import MongoSourceConfig, PostgresSourceConfig
from app.datasources.registry import SourcePools

ITERATIONS = 200
PG_A = PostgresSourceConfig(host="a.example.com", database="a_db", username="ro")
PG_B = PostgresSourceConfig(host="b.example.com", database="b_db", username="ro")


@dataclass(eq=False)
class OwnedHandle:
    source_id: str
    database: str
    closed: bool = False

    def close(self) -> None:
        self.closed = True


@dataclass
class Recorder:
    created: list[OwnedHandle] = field(default_factory=list)
    lock: threading.Lock = field(default_factory=threading.Lock)

    def postgres(
        self,
        source_id: str,
        version: int,
        config: PostgresSourceConfig,
        password: SecretStr,
    ) -> OwnedHandle:
        handle = OwnedHandle(source_id, config.database)
        with self.lock:
            self.created.append(handle)
        return handle

    def mongo(
        self,
        source_id: str,
        version: int,
        config: MongoSourceConfig,
        password: SecretStr,
    ) -> OwnedHandle:
        raise AssertionError("not used")


def two_sources() -> tuple[SourcePools, Recorder]:
    recorder = Recorder()
    pools = SourcePools(
        postgres_factory=recorder.postgres, mongo_factory=recorder.mongo
    )
    pools.register("src_a", 1, PG_A, SecretStr("pw-a-0123456"))
    pools.register("src_b", 1, PG_B, SecretStr("pw-b-0123456"))
    return pools, recorder


def _use_bound(pools: SourcePools, expected: str, seen: list[str]) -> None:
    binding = current_binding()
    assert binding is not None and binding.source_id == expected
    with pools.acquire(binding.source_id) as lease:
        time.sleep(0)  # yield to the other thread mid-lease
        handle = lease.handle
        assert isinstance(handle, OwnedHandle)
        seen.append(handle.source_id)
        assert lease.source_id == expected


def test_threads_bound_to_different_sources() -> None:
    pools, recorder = two_sources()
    barrier = threading.Barrier(2)
    seen: dict[str, list[str]] = {"src_a": [], "src_b": []}
    errors: list[BaseException] = []

    def worker(source_id: str) -> None:
        try:
            assert current_binding() is None  # threads start unbound
            with bind(source_id, 1):
                barrier.wait(timeout=10)
                for _ in range(ITERATIONS):
                    _use_bound(pools, source_id, seen[source_id])
        except BaseException as exc:  # reported by the main thread
            errors.append(exc)

    threads = [threading.Thread(target=worker, args=(s,)) for s in seen]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(timeout=30)
    assert not errors
    for source_id, used in seen.items():
        assert used == [source_id] * ITERATIONS
    assert sorted(h.source_id for h in recorder.created) == ["src_a", "src_b"]
    assert pools.active_leases("src_a") == pools.active_leases("src_b") == 0


def test_asyncio_tasks_bound_to_different_sources() -> None:
    pools, recorder = two_sources()
    seen: dict[str, list[str]] = {"src_a": [], "src_b": []}

    async def task(source_id: str) -> None:
        assert current_binding() is None
        with bind(source_id, 1):
            for _ in range(ITERATIONS):
                binding = current_binding()
                assert binding is not None
                with pools.acquire(binding.source_id) as lease:
                    await asyncio.sleep(0)  # let the other task run mid-lease
                    handle = lease.handle
                    assert isinstance(handle, OwnedHandle)
                    assert current_binding() == SourceBinding(source_id, 1)
                    seen[source_id].append(handle.source_id)
        assert current_binding() is None

    async def main() -> None:
        await asyncio.gather(task("src_a"), task("src_b"))
        assert current_binding() is None

    asyncio.run(main())
    for source_id, used in seen.items():
        assert used == [source_id] * ITERATIONS
    assert sorted(h.database for h in recorder.created) == ["a_db", "b_db"]


def test_binding_set_in_task_does_not_leak() -> None:
    async def inner() -> SourceBinding | None:
        with bind("inner", 7):
            await asyncio.sleep(0)
            return current_binding()

    async def main() -> None:
        with bind("outer", 1):
            result = await asyncio.create_task(inner())
            assert result == SourceBinding("inner", 7)
            assert current_binding() == SourceBinding("outer", 1)
            # A child task copies the parent's binding.
            copied = await asyncio.create_task(_read())
            assert copied == SourceBinding("outer", 1)
        assert current_binding() is None

    async def _read() -> SourceBinding | None:
        return current_binding()

    asyncio.run(main())
    assert current_binding() is None


def test_nested_bind_restores_previous() -> None:
    assert current_binding() is None
    with bind("a", 1):
        with bind("b", 2):
            assert current_binding() == SourceBinding("b", 2)
        assert current_binding() == SourceBinding("a", 1)
    assert current_binding() is None


def test_binding_restored_after_error() -> None:
    with pytest.raises(RuntimeError):
        with bind("a", 1):
            raise RuntimeError("boom")
    assert current_binding() is None


@pytest.mark.parametrize("source_id,version", [("", 1), ("a b", 1), ("a", 0)])
def test_bind_validates(source_id: str, version: int) -> None:
    with pytest.raises(ValueError):
        with bind(source_id, version):
            pass
