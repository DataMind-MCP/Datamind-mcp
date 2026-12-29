"""Handle registry lifecycle with fake factories (app.datasources.registry)."""

from __future__ import annotations

import logging
from dataclasses import dataclass, field

import pytest
from pydantic import SecretStr

from app.datasources.config import MongoSourceConfig, PostgresSourceConfig
from app.datasources.errors import SourceError
from app.datasources.registry import SourcePools

PASSWORD = SecretStr("registry-unit-pw-0123")


@dataclass(eq=False)
class FakeHandle:
    source_id: str
    version: int
    kind: str
    password: str = field(repr=False)
    close_calls: int = 0

    def is_closed(self) -> bool:
        return self.close_calls > 0

    def close(self) -> None:
        self.close_calls += 1


@dataclass
class Factories:
    created: list[FakeHandle] = field(default_factory=list)

    def postgres(
        self,
        source_id: str,
        version: int,
        config: PostgresSourceConfig,
        password: SecretStr,
    ) -> FakeHandle:
        handle = FakeHandle(
            source_id, version, "postgresql", password.get_secret_value()
        )
        self.created.append(handle)
        return handle

    def mongo(
        self,
        source_id: str,
        version: int,
        config: MongoSourceConfig,
        password: SecretStr,
    ) -> FakeHandle:
        handle = FakeHandle(source_id, version, "mongodb", password.get_secret_value())
        self.created.append(handle)
        return handle


class Clock:
    def __init__(self) -> None:
        self.now = 1000.0

    def __call__(self) -> float:
        return self.now


PG = PostgresSourceConfig(host="db.example.com", database="sales", username="ro")
MONGO = MongoSourceConfig(hosts=("m.example.com",), database="act", username="ro")


def make(
    max_sources: int = 8, idle_ttl_s: float = 300.0
) -> tuple[SourcePools, Factories, Clock]:
    factories = Factories()
    clock = Clock()
    pools = SourcePools(
        postgres_factory=factories.postgres,
        mongo_factory=factories.mongo,
        clock=clock,
        max_sources=max_sources,
        idle_ttl_s=idle_ttl_s,
    )
    return pools, factories, clock


def test_lazy_creation_and_reuse() -> None:
    pools, factories, _ = make()
    pools.register("sales", 1, PG, PASSWORD)
    assert factories.created == []
    with pools.acquire("sales") as first:
        assert pools.active_leases("sales") == 1
        with pools.acquire("sales") as second:
            assert second.handle is first.handle
            assert pools.active_leases("sales") == 2
    assert pools.active_leases("sales") == 0
    assert len(factories.created) == 1
    with pools.acquire("sales") as again:
        assert again.handle is factories.created[0]
        assert again.kind == "postgresql" and again.version == 1
    assert not factories.created[0].is_closed()


def test_mongo_uses_mongo_factory() -> None:
    pools, factories, _ = make()
    pools.register("act", 1, MONGO, PASSWORD)
    with pools.acquire("act") as lease:
        assert lease.kind == "mongodb"
    assert factories.created[0].kind == "mongodb"


def test_release_is_idempotent() -> None:
    pools, _, _ = make()
    pools.register("sales", 1, PG, PASSWORD)
    lease = pools.acquire("sales")
    lease.release()
    lease.release()
    assert lease.released
    assert pools.active_leases("sales") == 0


def test_unknown_source() -> None:
    pools, _, _ = make()
    with pytest.raises(SourceError) as caught:
        pools.acquire("nope")
    assert caught.value.code == "unknown_source"
    for action in (pools.disable, pools.remove):
        with pytest.raises(SourceError):
            action("nope")


def test_rotation_supersedes_and_closes_old_handle_after_release() -> None:
    pools, factories, _ = make()
    pools.register("sales", 1, PG, PASSWORD)
    old_lease = pools.acquire("sales")
    old = factories.created[0]
    assert pools.register("sales", 2, PG, SecretStr("rotated-pw-456789"))
    assert pools.versions("sales") == (1, 2)
    with pools.acquire("sales") as new_lease:
        assert new_lease.version == 2
        assert new_lease.handle is not old
        assert factories.created[1].password == "rotated-pw-456789"
    assert not old.is_closed()  # still leased
    old_lease.release()
    assert old.is_closed() and old.close_calls == 1
    assert pools.versions("sales") == (2,)
    assert not factories.created[1].is_closed()


def test_rotation_closes_idle_old_handle_at_once() -> None:
    pools, factories, _ = make()
    pools.register("sales", 1, PG, PASSWORD)
    pools.acquire("sales").release()
    pools.register("sales", 2, PG, PASSWORD)
    assert factories.created[0].is_closed()
    assert pools.versions("sales") == (2,)


def test_older_or_equal_version_is_ignored() -> None:
    pools, _, _ = make()
    assert pools.register("sales", 3, PG, PASSWORD)
    assert not pools.register("sales", 3, PG, PASSWORD)
    assert not pools.register("sales", 2, PG, PASSWORD)
    with pools.acquire("sales") as lease:
        assert lease.version == 3


def test_disable_refuses_new_leases_and_closes_after_release() -> None:
    pools, factories, _ = make()
    pools.register("sales", 1, PG, PASSWORD)
    lease = pools.acquire("sales")
    pools.disable("sales")
    with pytest.raises(SourceError) as caught:
        pools.acquire("sales")
    assert caught.value.code == "disabled"
    handle = factories.created[0]
    assert not handle.is_closed()
    lease.release()
    assert handle.is_closed()


def test_disable_closes_idle_handles_now() -> None:
    pools, factories, _ = make()
    pools.register("sales", 1, PG, PASSWORD)
    pools.acquire("sales").release()
    pools.disable("sales")
    assert factories.created[0].is_closed()
    with pytest.raises(SourceError):
        pools.acquire("sales")


def test_remove_forgets_secret_and_source() -> None:
    pools, factories, _ = make()
    pools.register("sales", 1, PG, PASSWORD)
    lease = pools.acquire("sales")
    assert pools.has_secret("sales")
    pools.remove("sales")
    assert not pools.has_secret("sales")
    assert len(pools) == 0
    with pytest.raises(SourceError) as caught:
        pools.acquire("sales")
    assert caught.value.code == "unknown_source"
    assert not factories.created[0].is_closed()
    lease.release()
    assert factories.created[0].is_closed()
    # The id can be registered again from scratch.
    pools.register("sales", 1, PG, PASSWORD)
    with pools.acquire("sales") as fresh:
        assert fresh.handle is factories.created[1]


def test_capacity() -> None:
    pools, _, _ = make(max_sources=2)
    pools.register("a", 1, PG, PASSWORD)
    pools.register("b", 1, MONGO, PASSWORD)
    with pytest.raises(SourceError) as caught:
        pools.register("c", 1, PG, PASSWORD)
    assert caught.value.code == "capacity"
    pools.register("a", 2, PG, PASSWORD)  # new version of a known id is fine
    pools.remove("b")
    pools.register("c", 1, PG, PASSWORD)


def test_default_capacity_is_eight() -> None:
    pools, _, _ = make()
    for index in range(8):
        pools.register(f"s{index}", 1, PG, PASSWORD)
    with pytest.raises(SourceError):
        pools.register("s8", 1, PG, PASSWORD)


def test_idle_eviction() -> None:
    pools, factories, clock = make(idle_ttl_s=300)
    pools.register("a", 1, PG, PASSWORD)
    pools.register("b", 1, PG, PASSWORD)
    pools.acquire("a").release()
    held = pools.acquire("b")
    clock.now += 299
    assert pools.evict_idle() == 0
    clock.now += 1
    assert pools.evict_idle() == 1
    assert factories.created[0].is_closed()
    assert not factories.created[1].is_closed()  # leased
    held.release()
    assert pools.evict_idle(clock.now + 300) == 1
    assert factories.created[1].is_closed()
    with pools.acquire("a") as lease:  # rebuilt lazily
        assert lease.handle is factories.created[2]


def test_close_all() -> None:
    pools, factories, _ = make()
    pools.register("a", 1, PG, PASSWORD)
    pools.register("b", 1, MONGO, PASSWORD)
    lease = pools.acquire("a")
    pools.acquire("b").release()
    pools.close_all()
    assert all(h.is_closed() for h in factories.created)
    assert len(pools) == 0
    lease.release()  # harmless after close_all
    assert all(h.close_calls == 1 for h in factories.created)


def test_factory_failure_is_internal_and_not_logged(
    caplog: pytest.LogCaptureFixture,
) -> None:
    def broken(*_: object) -> FakeHandle:
        raise RuntimeError("driver said " + PASSWORD.get_secret_value())

    pools = SourcePools(postgres_factory=broken)
    pools.register("a", 1, PG, PASSWORD)
    with caplog.at_level(logging.DEBUG):
        with pytest.raises(SourceError) as caught:
            pools.acquire("a")
    assert caught.value.code == "internal"
    assert caught.value.__cause__ is None
    assert PASSWORD.get_secret_value() not in caplog.text


def test_logs_hold_no_secret(caplog: pytest.LogCaptureFixture) -> None:
    pools, _, _ = make()
    with caplog.at_level(logging.DEBUG):
        pools.register("a", 1, PG, PASSWORD)
        pools.acquire("a").release()
        pools.register("a", 2, PG, PASSWORD)
        pools.disable("a")
        pools.remove("a")
    assert PASSWORD.get_secret_value() not in caplog.text
    assert "db.example.com" not in caplog.text


@pytest.mark.parametrize("source_id", ["", "a b", "x" * 65, "a/b", "ä"])
def test_bad_source_ids(source_id: str) -> None:
    pools, _, _ = make()
    with pytest.raises(ValueError):
        pools.register(source_id, 1, PG, PASSWORD)


@pytest.mark.parametrize("version", [0, -1, True])
def test_bad_versions(version: int) -> None:
    pools, _, _ = make()
    with pytest.raises(ValueError):
        pools.register("a", version, PG, PASSWORD)


def test_empty_password_refused() -> None:
    pools, _, _ = make()
    with pytest.raises(ValueError):
        pools.register("a", 1, PG, SecretStr(""))


def test_lease_repr_has_no_secret() -> None:
    pools, _, _ = make()
    pools.register("a", 1, PG, PASSWORD)
    with pools.acquire("a") as lease:
        assert PASSWORD.get_secret_value() not in repr(lease)
