"""Loader unit tests without a database (tasks 8.5 and 9.5)."""

from __future__ import annotations

import ast
import inspect
import json
import shutil
from datetime import datetime, timezone
from functools import partial
from pathlib import Path

import pytest
from bson.decimal128 import Decimal128
from pymongo.errors import BulkWriteError

from scripts import load_mongo, load_postgres
from scripts._cli_core import CommandFailure
from scripts._config import load_credentials
from scripts.generate_dataset import generate
from scripts.gen.params import GeneratorParams

OVERRIDE_WORDS = ("force", "overwrite", "truncate", "replace", "reset", "append")


@pytest.fixture(scope="module")
def dataset(tmp_path_factory: pytest.TempPathFactory) -> Path:
    out = tmp_path_factory.mktemp("lu") / "generated"
    generate(GeneratorParams.parse(11, "2026-12-23", 8), out)
    return out


@pytest.fixture
def no_db(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    (tmp_path / "secrets").mkdir()
    monkeypatch.setattr(
        load_postgres,
        "load_credentials",
        partial(load_credentials, server_dir=tmp_path, devtools=tmp_path),
    )

    def forbidden(*_a: object, **_k: object) -> None:
        raise AssertionError("no connection may be opened")

    monkeypatch.setattr(load_postgres, "pg_connect", forbidden)


def _copy(src: Path, dst: Path) -> Path:
    shutil.copytree(src, dst)
    return dst


@pytest.mark.parametrize(
    ("damage", "message"),
    [
        (lambda d: (d / "customers.csv").unlink(), "missing file: customers.csv"),
        (
            lambda d: (d / "transactions.csv").write_bytes(
                (d / "transactions.csv").read_bytes() + b"x"
            ),
            "sha256 mismatch: transactions.csv",
        ),
        (
            lambda d: (d / "manifest.json").write_text("[]"),
            "invalid manifest: manifest.json",
        ),
    ],
)
def test_file_problems_refuse_before_any_connection(
    dataset: Path,
    tmp_path: Path,
    no_db: None,
    capsys: pytest.CaptureFixture[str],
    damage: object,
    message: str,
) -> None:
    target = _copy(dataset, tmp_path / "copy")
    damage(target)  # type: ignore[operator]
    env = {"BUSINESS_DB_LOADER_URL": "postgresql://datamind_loader:pw@127.0.0.1:1/x"}
    code = load_postgres.main(["--dataset-dir", str(target)], env=env)
    assert code == 1
    assert capsys.readouterr().err.strip() == f"error: load_postgres: {message}"


def test_row_id_from_copy_context(dataset: Path) -> None:
    path = dataset / "customers.csv"
    assert (
        load_postgres.row_id_from_context(
            'COPY customers, line 3: "CUST-0002,..."', path, "CUST-"
        )
        == "CUST-0002"
    )
    assert load_postgres.row_id_from_context(
        "COPY customers, line 1", path, "CUST-"
    ) == ("unknown")
    assert load_postgres.row_id_from_context(None, path, "CUST-") == "unknown"
    assert load_postgres.row_id_from_context("line 99999", path, "CUST-") == "unknown"


def test_loader_has_no_override() -> None:
    params = inspect.signature(load_postgres.main).parameters
    options = [a.dest for a in load_postgres.build_parser()._actions]
    for word in OVERRIDE_WORDS:
        assert not any(word in p for p in params), word
        assert not any(word in o for o in options), word


def test_loader_sql_is_constant_and_allowlisted() -> None:
    assert [table for _, table, _, _ in load_postgres.COPY_PLAN] == [
        "customers",
        "subscriptions",
        "transactions",
    ]
    source = inspect.getsource(load_postgres)
    assert 'f"COPY' not in source and "f'COPY" not in source
    assert (
        "%s" in load_postgres.METADATA_INSERT
        and "now()" in load_postgres.METADATA_INSERT
    )
    assert "customer_metrics" not in load_postgres.METADATA_INSERT


# --- Event_Loader (task 9.5) ------------------------------------------------------


def _line(**over: object) -> str:
    base: dict[str, object] = {
        "customer_id": "CUST-0001",
        "event_id": "EVT-00000001",
        "event_type": "login",
        "metadata": {"channel": "web"},
        "timestamp": "2026-01-01T00:00:00.000Z",
    }
    base.update(over)
    return json.dumps(base, sort_keys=True, separators=(",", ":"))


def test_event_line_parsing_without_float() -> None:
    purchase = _line(
        event_type="billing_update",
        metadata={"billing_action": "purchase", "transaction_id": "TXN-000001"},
    ).replace('"transaction_id"', '"amount":12.50,"transaction_id"')
    doc = load_mongo.parse_event_line(purchase, 1)
    amount = doc["metadata"]["amount"]
    assert isinstance(amount, Decimal128) and str(amount.to_decimal()) == "12.50"
    assert doc["timestamp"] == datetime(2026, 1, 1, tzinfo=timezone.utc)
    assert set(doc) == {
        "event_id",
        "customer_id",
        "event_type",
        "timestamp",
        "metadata",
    }


@pytest.mark.parametrize(
    "text",
    [
        _line().replace('"channel":"web"', '"channel":"web","x":1.5'),
        _line(
            event_type="billing_update",
            metadata={"billing_action": "purchase", "transaction_id": "TXN-000001"},
        ).replace('"transaction_id"', '"amount":12.5,"transaction_id"'),
        _line(
            event_type="billing_update", metadata={"billing_action": "renewed"}
        ).replace('"renewed"', '"renewed","amount":1.00'),
        _line(timestamp="2026-01-01T00:00:00Z"),
        _line(event_id="EVT-1"),
        _line(customer_id="cust-0001"),
        _line(event_type="purchase"),
        _line(metadata=[1]),
        _line().replace('"channel":"web"', '"channel":{"x":1}'),
        _line()[:-1] + ',"extra":1}',
        "not json",
    ],
)
def test_bad_event_lines_are_refused(text: str) -> None:
    with pytest.raises(load_mongo.EventLineError) as info:
        load_mongo.parse_event_line(text, 7)
    message = str(info.value)
    assert message.startswith("invalid event ")
    assert "web" not in message and "12.5" not in message


class FakeCollection:
    def __init__(self, refuse_at: str | None = None) -> None:
        self.docs: dict[str, dict[str, object]] = {}
        self.refuse_at = refuse_at

    def insert_many(self, batch: list[dict[str, object]], ordered: bool = True) -> None:
        assert ordered
        for index, doc in enumerate(batch):
            if doc["event_id"] == self.refuse_at:
                raise BulkWriteError(
                    {"writeErrors": [{"index": index, "code": 121, "errmsg": "secret"}]}
                )
            self.docs[str(doc["event_id"])] = doc

    def delete_many(self, query: dict[str, dict[str, list[str]]]) -> None:
        for event_id in query["event_id"]["$in"]:
            self.docs.pop(event_id, None)

    def find_one(self, *_a: object, **_k: object) -> object:
        return next(iter(self.docs.values()), None)


def test_refused_batch_deletes_this_runs_events(dataset: Path) -> None:
    lines = (dataset / "activity_events.jsonl").read_text(encoding="utf-8").splitlines()
    refuse = json.loads(lines[len(lines) // 2])["event_id"]
    fake = FakeCollection(refuse_at=refuse)
    with pytest.raises(CommandFailure) as info:
        events = dataset / "activity_events.jsonl"
        load_mongo.insert_all(fake, events, 50)  # type: ignore[arg-type]
    assert info.value.message == f"first refused event_id {refuse}: validator"
    assert fake.docs == {}


def test_event_loader_never_drops_or_creates_indexes() -> None:
    forbidden = {
        "drop",
        "drop_collection",
        "drop_index",
        "drop_indexes",
        "create_index",
    }
    for module in (load_mongo,):
        tree = ast.parse(inspect.getsource(module))
        names = {n.attr for n in ast.walk(tree) if isinstance(n, ast.Attribute)}
        assert names & forbidden == set()
    params = inspect.signature(load_mongo.main).parameters
    options = [a.dest for a in load_mongo.build_parser()._actions]
    for word in OVERRIDE_WORDS:
        assert not any(word in p for p in [*params, *options]), word


def test_mongo_setup_never_drops_the_collection() -> None:
    from scripts import mongo_setup

    tree = ast.parse(inspect.getsource(mongo_setup))
    calls = {n.attr for n in ast.walk(tree) if isinstance(n, ast.Attribute)}
    assert "drop" not in calls and "drop_collection" not in calls
    texts = [n.value for n in ast.walk(tree) if isinstance(n, ast.Constant)]
    assert "drop" not in texts and "dropDatabase" not in texts
