"""Connection lifecycle and concurrency of external sources (EDS reliability gate).

Runs on the dedicated external test stores (PostgreSQL ``datamind_ext_crm_test``
and MongoDB ``datamind_ext_shop_test``) with the legacy-complete fixtures of
``test_it_legacy``, through :class:`SourceService` in process: seal, load,
then per-call reads exactly as the MCP tools do.

What is checked: concurrent queries on two sources; the per-login connection
bound (``poolMaxSize``); setup latency; query timeouts with fixed codes;
cleanup (no connection left open on the server); exhaustion (``capacity``) and
recovery; an unreachable source and recovery; a credential rotation (new
connection version) and a disable (retire) while queries run; the loaded-source
limit. Latencies are written to ``DM_MEASURE_OUT`` when that variable is set.
"""

from __future__ import annotations

import asyncio
import json
import os
import statistics
import threading
import time
import uuid
from collections.abc import Callable
from typing import Any

import psycopg
import pytest

from app.datasources.config import APPLICATION_NAME
from app.datasources.errors import SourceError
from app.models.contract import AnalyzeMetricArgs
from app.semantic.engine import MongoBackend, PostgresBackend, SemanticSource
from app.semantic.model import parse_mapping
from app.services.errors import SourceNotLoaded
from app.services.loaded_sources import LoadedSources
from app.services.sources import LoadBody, RetireBody, SealBody, SourceService
from tests.integration import test_it_legacy, test_it_semantic
from tests.integration.test_it_legacy import LEGACY_MONGO, LEGACY_PG, LegacyData
from tests.integration.test_it_sources import (
    KEYS,
    LOOPBACK,
    mongo_settings_from_url,
    pg_settings_from_url,
)

pytestmark = pytest.mark.destructive

stores = test_it_semantic.stores
legacy = test_it_legacy.legacy

MEASURE: dict[str, Any] = {}
BY_TIER = AnalyzeMetricArgs.model_validate(
    {"metric": "customer_count", "group_by": "plan_tier"}
)


def _record(name: str, values: dict[str, Any]) -> None:
    MEASURE[name] = values
    out = os.environ.get("DM_MEASURE_OUT")
    if out:
        with open(out, "w", encoding="utf-8") as handle:
            json.dump(MEASURE, handle, indent=2, sort_keys=True)


def _stats(samples: list[float]) -> dict[str, Any]:
    ordered = sorted(samples)
    p95 = ordered[min(len(ordered) - 1, int(round(0.95 * (len(ordered) - 1))))]
    return {
        "n": len(ordered),
        "p50_ms": round(statistics.median(ordered) * 1000, 1),
        "p95_ms": round(p95 * 1000, 1),
        "max_ms": round(ordered[-1] * 1000, 1),
    }


def service(**kw: Any) -> SourceService:
    return SourceService(policy=LOOPBACK, keyring=KEYS, budget_s=30, **kw)


def wire(settings: Any) -> dict[str, Any]:
    data: dict[str, Any] = settings.model_dump(mode="json")
    return data


def seal_and_load(
    svc: SourceService,
    settings: Any,
    password: str,
    mapping: dict[str, Any],
    source_id: str | None = None,
    cv: int = 1,
    mv: int = 1,
) -> tuple[str, int, int]:
    source_id = source_id or str(uuid.uuid4())
    sealed = asyncio.run(
        svc.seal(
            SealBody.model_validate(
                {
                    "sourceId": source_id,
                    "connectionVersion": cv,
                    "settings": wire(settings),
                    "password": password,
                }
            )
        )
    )
    assert sealed["inspection"]["status"] == "ok", sealed["inspection"]
    loaded = asyncio.run(
        svc.load(
            LoadBody.model_validate(
                {
                    "sourceId": source_id,
                    "connectionVersion": cv,
                    "mappingVersion": mv,
                    "settings": wire(settings),
                    "sealed": sealed["sealed"],
                    "mapping": mapping,
                }
            )
        )
    )
    assert loaded["loaded"] is True
    return (source_id, cv, mv)


def pg_login(data: LegacyData, **over: Any) -> tuple[Any, str]:
    settings, password = pg_settings_from_url(data.stores.pg_reader, **over)
    return settings, password.get_secret_value()


def mongo_login(data: LegacyData, **over: Any) -> tuple[Any, str]:
    settings, password = mongo_settings_from_url(data.stores.mongo_reader)
    return settings.model_copy(update=over), password.get_secret_value()


def server_connections(data: LegacyData) -> int:
    """Open PostgreSQL backends of the reader login with DataMind's app name."""
    reader = pg_settings_from_url(data.stores.pg_reader)[0].username
    with psycopg.connect(data.stores.pg_owner, connect_timeout=5) as conn:
        row = conn.execute(
            "SELECT count(*) FROM pg_stat_activity WHERE usename = %s "
            "AND application_name = %s AND pid <> pg_backend_pid()",
            (reader, APPLICATION_NAME),
        ).fetchone()
    return int(row[0]) if row else -1


def analyze(
    svc: SourceService, key: tuple[str, int, int], pause_s: float = 0.0
) -> tuple[Any, float]:
    """One analyze_metric call as the tool runs it, with its latency."""

    def work(source: SemanticSource) -> Any:
        result = source.analyze(BY_TIER)
        if pause_s:
            time.sleep(pause_s)  # hold the connection: a slow query
        return result

    async def call() -> tuple[Any, float]:
        started = time.perf_counter()
        result = await svc.with_source(key, work)
        return result, time.perf_counter() - started

    return asyncio.run(call())


def in_threads(n: int, fn: Callable[[int], Any]) -> list[Any]:
    results: list[Any] = [None] * n

    def run(i: int) -> None:
        try:
            results[i] = fn(i)
        except BaseException as exc:  # recorded, asserted by the caller
            results[i] = exc

    threads = [threading.Thread(target=run, args=(i,)) for i in range(n)]
    for t in threads:
        t.start()
    for t in threads:
        t.join(120)
    return results


def by_tier(result: Any) -> dict[str, float]:
    return {row.key: row.value for row in result.rows}


def test_concurrent_queries_stay_within_the_bound_and_clean_up(
    legacy: LegacyData,
) -> None:
    svc = service()
    pg_settings, pg_password = pg_login(legacy, poolMaxSize=2)
    mongo_settings, mongo_password = mongo_login(legacy, poolMaxSize=2)
    pg = seal_and_load(svc, pg_settings, pg_password, LEGACY_PG)
    mongo = seal_and_load(svc, mongo_settings, mongo_password, LEGACY_MONGO)
    sequential = [analyze(svc, pg)[1] for _ in range(10)]
    plan = [pg, mongo] * 12
    started = time.perf_counter()
    results = in_threads(len(plan), lambda i: analyze(svc, plan[i]))
    wall = time.perf_counter() - started
    errors = [r for r in results if isinstance(r, BaseException)]
    assert errors == []
    answers = [by_tier(r[0]) for r in results]
    assert all(a == answers[0] for a in answers) and sum(answers[0].values()) == 200
    # Never more than poolMaxSize connections per login, and the bound was used.
    assert svc.limits.peak(pg_settings) == 2
    assert svc.limits.peak(mongo_settings) == 2
    assert svc.limits.open_count(pg_settings) == 0
    assert svc.limits.open_count(mongo_settings) == 0
    assert server_connections(legacy) == 0
    _record(
        "concurrent_analyze_metric",
        {
            "pool_max_size": 2,
            "concurrent_calls": len(plan),
            "sources": 2,
            "wall_s": round(wall, 2),
            "per_call": _stats([r[1] for r in results]),
            "sequential_pg": _stats(sequential),
        },
    )


def test_connection_setup_latency(legacy: LegacyData) -> None:
    svc = service()
    measured: dict[str, Any] = {}
    for name, (settings, password) in (
        ("postgresql", pg_login(legacy)),
        ("mongodb", mongo_login(legacy)),
    ):
        setup: list[float] = []
        for _ in range(10):
            started = time.perf_counter()
            svc.with_connection(
                settings, password_secret(password), lambda c: None, lambda c: None
            )
            setup.append(time.perf_counter() - started)
        measured[name] = _stats(setup)
    assert server_connections(legacy) == 0
    _record("connection_setup_and_close", measured)


def password_secret(password: str) -> Any:
    from pydantic import SecretStr

    return SecretStr(password)


def test_query_timeouts_are_fixed_codes(legacy: LegacyData) -> None:
    svc = service()
    mapping = parse_mapping(LEGACY_PG)
    events = mapping.concepts.activity_event
    assert events is not None
    settings, password = pg_login(legacy)

    def pg_work(conn: Any) -> Any:
        backend = PostgresBackend(connection=lambda: _keep(conn), timeout_ms=1)
        return backend.fetch(events, ["event_no", "kind", "at"], None, 1_000_000)

    with pytest.raises(SourceError) as caught:
        svc.with_connection(settings, password_secret(password), pg_work, _never)
    assert caught.value.code == "timeout"
    mongo_mapping = parse_mapping(LEGACY_MONGO)
    mongo_events = mongo_mapping.concepts.activity_event
    assert mongo_events is not None
    m_settings, m_password = mongo_login(legacy)

    def mongo_work(client: Any) -> Any:
        backend = MongoBackend(
            client=client, database=m_settings.database, timeout_ms=1
        )
        # Reading every event with a 1 ms maxTimeMS.
        return backend.fetch(mongo_events, ["event", "kind", "at"], None, 10**6)

    with pytest.raises(SourceError) as caught:
        svc.with_connection(m_settings, password_secret(m_password), _never, mongo_work)
    assert caught.value.code == "timeout"
    # The failed calls released their slots and closed their connections.
    assert svc.limits.open_count(settings) == 0
    assert svc.limits.open_count(m_settings) == 0
    assert server_connections(legacy) == 0


def _keep(conn: Any) -> Any:
    from contextlib import nullcontext

    return nullcontext(conn)


def _never(_: Any) -> Any:
    raise AssertionError("wrong engine")


def test_exhaustion_is_capacity_and_recovers(legacy: LegacyData) -> None:
    svc = service()
    settings, password = pg_login(
        legacy, poolMaxSize=1, connectTimeoutMs=1000, queryTimeoutMs=500
    )
    holding = threading.Event()
    release = threading.Event()

    def hold(conn: Any) -> int:
        holding.set()
        release.wait(10)
        return 1

    holder = threading.Thread(
        target=lambda: svc.with_connection(
            settings, password_secret(password), hold, _never
        )
    )
    holder.start()
    assert holding.wait(10)
    started = time.perf_counter()
    with pytest.raises(SourceError) as caught:
        svc.with_connection(settings, password_secret(password), lambda c: 2, _never)
    waited = time.perf_counter() - started
    assert caught.value.code == "capacity"
    assert 1.4 <= waited < 5  # connect (1 s) + query (0.5 s) timeout, then refused
    assert server_connections(legacy) == 1  # only the holder
    release.set()
    holder.join(10)
    assert svc.with_connection(settings, password_secret(password), lambda c: 3, _never)
    assert server_connections(legacy) == 0
    _record("exhaustion", {"pool_max_size": 1, "refused_after_s": round(waited, 2)})


def test_an_unreachable_source_fails_fast_and_others_recover(
    legacy: LegacyData,
) -> None:
    svc = service()
    good, password = pg_login(legacy)
    closed = good.model_copy(update={"port": 1, "connectTimeoutMs": 2000})
    started = time.perf_counter()
    with pytest.raises(SourceError) as caught:
        svc.with_connection(closed, password_secret(password), lambda c: 1, _never)
    assert caught.value.code == "unreachable"
    failed_after = time.perf_counter() - started
    assert svc.limits.open_count(closed) == 0
    assert svc.with_connection(good, password_secret(password), lambda c: 1, _never)
    _record(
        "unreachable",
        {"connect_timeout_ms": 2000, "failed_after_s": round(failed_after, 2)},
    )


def test_rotation_and_disable_while_queries_run(legacy: LegacyData) -> None:
    svc = service()
    settings, password = pg_login(legacy, poolMaxSize=3)
    source_id = str(uuid.uuid4())
    v1 = seal_and_load(svc, settings, password, LEGACY_PG, source_id, cv=1)
    # Rotation: connection version 2 is loaded while version-1 calls hold connections.
    rotate_at = threading.Event()

    def call(i: int) -> Any:
        if i == 0:
            rotate_at.wait(10)
            return seal_and_load(svc, settings, password, LEGACY_PG, source_id, cv=2)
        if i == 1:
            rotate_at.set()
        return analyze(svc, v1, pause_s=0.5)

    results = in_threads(4, call)
    assert not any(isinstance(r, BaseException) for r in results), results
    v2 = results[0]
    assert v2 == (source_id, 2, 1)
    assert svc.is_loaded(v1) and svc.is_loaded(v2)  # a running question keeps v1
    assert by_tier(analyze(svc, v2)[0]) == by_tier(results[1][0])
    # Disable: retire while calls run; running calls finish, new ones are refused.
    started = threading.Event()

    def during(i: int) -> Any:
        if i == 0:
            started.wait(10)
            time.sleep(0.1)
            return svc.retire(RetireBody.model_validate({"sourceId": source_id}))
        started.set()
        return analyze(svc, v2, pause_s=0.5)

    after = in_threads(4, during)
    assert after[0] == {"retired": True}
    for r in after[1:]:
        assert not isinstance(r, BaseException), r
    for key in (v1, v2):
        with pytest.raises(SourceNotLoaded):
            analyze(svc, key)
    assert server_connections(legacy) == 0
    assert svc.limits.open_count(settings) == 0


def test_the_loaded_source_limit_evicts_the_oldest(legacy: LegacyData) -> None:
    svc = service(loaded=LoadedSources(max_loaded=2))
    settings, password = pg_login(legacy)
    keys = [seal_and_load(svc, settings, password, LEGACY_PG) for _ in range(3)]
    assert not svc.is_loaded(keys[0])
    assert svc.is_loaded(keys[1]) and svc.is_loaded(keys[2])
    with pytest.raises(SourceNotLoaded):
        analyze(svc, keys[0])
    assert by_tier(analyze(svc, keys[2])[0])
