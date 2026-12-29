"""Reset_Command order and guards with fakes (task 10.5). No database.

Every store operation is replaced by a recorder, so the tests prove: no
destructive call before step 2 passes, the guards repeat before the
truncation, failures from step 3 on print the observed store states, and no
connection other than the profile's own targets is requested.
"""

from __future__ import annotations

from contextlib import contextmanager
from functools import partial
from pathlib import Path
from typing import Any

import pytest

from scripts import load_mongo, load_postgres, reset_dataset
from scripts._cli_core import CommandFailure
from scripts._config import load_credentials

DB = "datamind_business_test"
ADB = "datamind_activity_test"
PG = f"postgresql://datamind_test_{{}}:pw@127.0.0.1:5432/{DB}"
MG = f"mongodb://activity_test_{{}}:pw@127.0.0.1:27017/{ADB}?authSource={ADB}"
ENV = {
    "DATAMIND_DESTRUCTIVE_TEST_BUSINESS_OWNER_URL": PG.format("owner"),
    "DATAMIND_DESTRUCTIVE_TEST_BUSINESS_LOADER_URL": PG.format("loader"),
    "DATAMIND_DESTRUCTIVE_TEST_BUSINESS_SCORING_URL": PG.format("scoring"),
    "DATAMIND_DESTRUCTIVE_TEST_BUSINESS_ANALYTICS_URL": PG.format("analytics_ro"),
    "DATAMIND_DESTRUCTIVE_TEST_MONGODB_OWNER_URI": MG.format("owner"),
    "DATAMIND_DESTRUCTIVE_TEST_MONGODB_LOADER_URI": MG.format("loader"),
    "DATAMIND_DESTRUCTIVE_TEST_MONGODB_READER_URI": MG.format("reader"),
    "DATAMIND_DESTRUCTIVE_TEST_TARGETS": f"{DB},{ADB}",
}
DESTRUCTIVE = (
    "TRUNCATE",
    "delete_many",
    "load_postgres",
    "load_mongo",
    "materialize",
    "swap",
)


class Log(list[str]):
    pass


class FakeConn:
    def __init__(self, log: Log, url: str) -> None:
        self.log, self.url = log, url

    def execute(self, query: Any, params: Any = None) -> Any:
        text = str(query)
        if "TRUNCATE" in text:
            self.log.append("TRUNCATE")
        log = self.log

        class Result:
            def fetchone(self) -> tuple[Any, ...]:
                return (DB,) if "current_database" in text else (0,)

        del log
        return Result()

    @contextmanager
    def transaction(self) -> Any:
        yield

    def close(self) -> None:
        pass


class FakeCollection:
    def __init__(self, log: Log) -> None:
        self.log = log

    def delete_many(self, _q: Any) -> None:
        self.log.append("delete_many")

    def find_one(self, *_a: Any, **_k: Any) -> None:
        return None

    def count_documents(self, _q: Any) -> int:
        return 0


class FakeDB:
    name = ADB

    def __init__(self, log: Log) -> None:
        self.col = FakeCollection(log)

    def __getitem__(self, _name: str) -> FakeCollection:
        return self.col


class FakeClient:
    def close(self) -> None:
        pass


@pytest.fixture
def log(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> Log:
    calls = Log()
    (tmp_path / "secrets").mkdir()
    monkeypatch.setattr(
        reset_dataset,
        "load_credentials",
        partial(load_credentials, server_dir=tmp_path, devtools=tmp_path),
    )
    urls: list[str] = []

    def connect(url: str, **_k: Any) -> FakeConn:
        urls.append(url)
        return FakeConn(calls, url)

    def mongo(uri: str, *_a: Any, **_k: Any) -> tuple[FakeClient, FakeDB]:
        urls.append(uri)
        return FakeClient(), FakeDB(calls)

    monkeypatch.setattr(reset_dataset, "pg_connect", connect)
    monkeypatch.setattr(reset_dataset, "mongo_connect", mongo)
    monkeypatch.setattr(reset_dataset, "start_maintenance_session", lambda *_a: None)
    monkeypatch.setattr(
        reset_dataset, "guard_business", lambda *_a: calls.append("guard_business")
    )
    monkeypatch.setattr(
        reset_dataset, "guard_activity", lambda *_a: calls.append("guard_activity")
    )

    def record(name: str, result: Any = None) -> Any:
        def fake(*_a: Any, **_k: Any) -> Any:
            calls.append(name)
            return result

        return fake

    monkeypatch.setattr(load_postgres, "load", record("load_postgres"))
    monkeypatch.setattr(load_mongo, "insert_all", record("load_mongo"))
    monkeypatch.setattr(reset_dataset, "materialize", record("materialize", (0, 0)))
    monkeypatch.setattr(reset_dataset, "run_checks", record("checks", {}))
    monkeypatch.setattr(reset_dataset, "report_lines", lambda _r: ([], True))
    monkeypatch.setattr(
        reset_dataset, "swap_into", lambda *_a, **_k: calls.append("swap")
    )
    calls.urls = urls  # type: ignore[attr-defined]
    return calls


def _main(tmp_path: Path, **kw: Any) -> int:
    argv = [
        "--profile", "test", "--confirm-business-db", DB, "--confirm-activity-db", ADB,
        "--seed", "5", "--as-of", "2026-12-23", "--customers", "6",
        "--dataset-dir", str(tmp_path / "out"),
    ]  # fmt: skip
    return reset_dataset.main(argv, env=ENV, **kw)


def test_success_order_and_repeated_guards(log: Log, tmp_path: Path) -> None:
    assert _main(tmp_path) == 0
    first_destructive = log.index("TRUNCATE")
    assert log[:first_destructive] == [
        "guard_business",
        "guard_activity",
        "guard_activity",
        "guard_business",
        "guard_activity",
    ]
    assert log[first_destructive:] == [
        "TRUNCATE",
        "delete_many",
        "load_postgres",
        "load_mongo",
        "materialize",
        "checks",
        "swap",
    ]
    urls: list[str] = log.urls  # type: ignore[attr-defined]
    hosts = {u.split("@")[1].split("?")[0] for u in urls}
    assert hosts == {f"127.0.0.1:5432/{DB}", f"127.0.0.1:27017/{ADB}"}


def _corrupt(staging: Path) -> None:
    (staging / "customers.csv").write_bytes(b"tampered\n")


def _raise(_staging: Path) -> None:
    raise RuntimeError("hook")


@pytest.mark.parametrize("hook", [_corrupt, _raise])
def test_staging_failures_make_no_destructive_call(
    log: Log, tmp_path: Path, hook: Any, capsys: pytest.CaptureFixture[str]
) -> None:
    assert _main(tmp_path, hooks=reset_dataset.ResetHooks(after_generate=hook)) == 1
    assert not set(DESTRUCTIVE) & set(log)
    assert "step " in capsys.readouterr().err
    assert not (tmp_path / "out").exists()


def test_generator_oserror_makes_no_destructive_call(
    log: Log, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    def fail(*_a: Any) -> None:
        raise OSError("disk full")

    monkeypatch.setattr(reset_dataset, "generate_staged", fail)
    assert _main(tmp_path) == 1
    assert not set(DESTRUCTIVE) & set(log)


@pytest.mark.parametrize(
    ("failing", "business", "activity"),
    [
        ("load_mongo", "loaded", "empty"),
        ("materialize", "loaded", "loaded"),
        ("load_postgres", "empty", "empty"),
    ],
)
def test_failure_states_are_printed(
    log: Log,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
    failing: str,
    business: str,
    activity: str,
) -> None:
    def boom(*_a: Any) -> None:
        raise CommandFailure("simulated")

    target: tuple[Any, str] = {
        "load_mongo": (load_mongo, "insert_all"),
        "materialize": (reset_dataset, "materialize"),
        "load_postgres": (load_postgres, "load"),
    }[failing]
    monkeypatch.setattr(*target, boom)
    assert _main(tmp_path) == 1
    err = capsys.readouterr().err.splitlines()
    assert f"business store: {business}" in err and f"activity store: {activity}" in err
    assert err[-1] == "recovery: re-run with the same parameters, then verify_dataset"


def test_parameter_errors_exit_before_any_connection(
    log: Log, tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    argv = ["--profile", "test", "--confirm-business-db", DB]
    argv += ["--confirm-activity-db", ADB, "--seed", "-3", "--as-of", "2026-12-23"]
    assert reset_dataset.main(argv, env=ENV) == 2
    assert capsys.readouterr().err.strip() == "error: reset_dataset: invalid seed"
    assert log == [] and log.urls == []  # type: ignore[attr-defined]
