"""Loader unit tests without a database (tasks 8.5 and 9.5)."""

from __future__ import annotations

import inspect
import shutil
from functools import partial
from pathlib import Path

import pytest

from scripts import load_postgres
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
