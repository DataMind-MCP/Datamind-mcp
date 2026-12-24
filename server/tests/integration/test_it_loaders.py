"""PG_Loader and Event_Loader on the guarded test targets (tasks 8.6 and 9.6).

A 200-customer dataset is generated once. Every test starts from empty
business tables (owner ``TRUNCATE`` through the guarded helper) and the module
leaves them empty again.
"""

from __future__ import annotations

import json
import shutil
from collections.abc import Iterator
from datetime import datetime, timedelta, timezone
from functools import partial
from pathlib import Path

import pytest

from scripts._config import load_credentials

from app.domain.dataset_files import (
    business_checksum,
    dataset_checksum,
    dataset_version,
    sha256_file,
)
from scripts import load_postgres
from scripts._export import export_business
from scripts.generate_dataset import generate
from scripts.gen.params import GeneratorParams
from tests.integration.conftest import (
    Targets,
    connect_role,
    ensure_migrated,
    table_counts,
    truncate_business,
)

pytestmark = pytest.mark.destructive

MARKER = "LoaderMarker4Zq"
EMPTY = dict.fromkeys(
    (
        "customers",
        "subscriptions",
        "transactions",
        "customer_metrics",
        "churn_predictions",
        "dataset_metadata",
    ),
    0,
)


@pytest.fixture(scope="module")
def dataset(tmp_path_factory: pytest.TempPathFactory) -> Path:
    out = tmp_path_factory.mktemp("it-ds") / "generated"
    generate(GeneratorParams.parse(20261223, "2026-12-23", 200), out)
    return out


@pytest.fixture
def pg(targets: Targets) -> Iterator[Targets]:
    ensure_migrated(targets)
    truncate_business(targets)
    yield targets
    truncate_business(targets)


def _manifest(directory: Path) -> dict[str, object]:
    data: dict[str, object] = json.loads((directory / "manifest.json").read_text())
    return data


def _load(targets: Targets, directory: Path, env: dict[str, str] | None = None) -> int:
    return load_postgres.main(
        ["--profile", "test", "--dataset-dir", str(directory)],
        env=targets.env if env is None else env,
    )


def _reseal(directory: Path) -> None:
    """Recompute digests, checksum and version after a deliberate edit."""
    manifest = _manifest(directory)
    sha = manifest["sha256"]
    assert isinstance(sha, dict)
    for name in sha:
        sha[name] = sha256_file(directory / name)
    checksum = dataset_checksum(sha)
    manifest["dataset_checksum"] = checksum
    manifest["dataset_version"] = dataset_version(checksum)
    text = json.dumps(manifest, sort_keys=True, indent=2, ensure_ascii=True) + "\n"
    (directory / "manifest.json").write_bytes(text.encode("ascii"))


def test_load_commits_counts_and_metadata(
    pg: Targets, dataset: Path, capsys: pytest.CaptureFixture[str], tmp_path: Path
) -> None:
    started = datetime.now(timezone.utc)
    assert _load(pg, dataset) == 0
    out = capsys.readouterr().out.splitlines()
    manifest = _manifest(dataset)
    counts = manifest["row_counts"]
    assert isinstance(counts, dict)
    assert out == [
        f"loaded customers: {counts['customers']}",
        f"loaded subscriptions: {counts['subscriptions']}",
        f"loaded transactions: {counts['transactions']}",
        "loaded dataset_metadata: 1",
    ]
    loaded = table_counts(pg)
    assert loaded["customer_metrics"] == 0 and loaded["churn_predictions"] == 0
    assert loaded["customers"] == counts["customers"] == 200
    conn = connect_role(pg, "analytics")
    try:
        row = conn.execute(
            "SELECT dataset_version, generator_version, seed, as_of_date::text, "
            "snapshot_date::text, generated_at, customer_count, subscription_count, "
            "transaction_count, dataset_checksum FROM dataset_metadata"
        ).fetchone()
        assert row is not None
        assert row[:5] == (
            manifest["dataset_version"],
            manifest["generator_version"],
            manifest["seed"],
            manifest["as_of_date"],
            manifest["snapshot_date"],
        )
        assert started - timedelta(seconds=5) <= row[5] <= datetime.now(timezone.utc)
        assert row[6:] == (
            counts["customers"],
            counts["subscriptions"],
            counts["transactions"],
            manifest["dataset_checksum"],
        )
    finally:
        conn.close()
    reader = connect_role(pg, "analytics")
    try:
        sha = export_business(reader, tmp_path / "export")
    finally:
        reader.close()
    recorded = manifest["sha256"]
    assert isinstance(recorded, dict)
    assert business_checksum(sha) == business_checksum(recorded)


def test_second_load_is_refused_and_rows_unchanged(
    pg: Targets, dataset: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    assert _load(pg, dataset) == 0
    before = table_counts(pg)
    capsys.readouterr()
    assert _load(pg, dataset) == 1
    assert capsys.readouterr().err.strip() == (
        "error: load_postgres: refused: table customers is not empty"
        " (no override exists)"
    )
    assert table_counts(pg) == before


def test_constraint_violation_rolls_back_and_names_table_and_id(
    pg: Targets, dataset: Path, tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    copy = Path(shutil.copytree(dataset, tmp_path / "bad"))
    lines = (copy / "subscriptions.csv").read_text(encoding="utf-8").splitlines(True)
    fields = lines[5].split(",")
    bad_id = fields[0]
    fields[4] = "-1.00"
    lines[5] = ",".join(fields)
    (copy / "subscriptions.csv").write_text(
        "".join(lines), encoding="utf-8", newline=""
    )
    _reseal(copy)
    assert _load(pg, copy) == 1
    err = capsys.readouterr().err.strip()
    assert err == (
        "error: load_postgres: table subscriptions, "
        "constraint subscriptions_price_ck, "
        f"row id {bad_id}"
    )
    assert "-1.00" not in err
    assert table_counts(pg) == EMPTY


def test_tampered_file_is_refused_before_any_write(
    pg: Targets, dataset: Path, tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    copy = Path(shutil.copytree(dataset, tmp_path / "tampered"))
    data = bytearray((copy / "customers.csv").read_bytes())
    data[-3] ^= 0x01
    (copy / "customers.csv").write_bytes(bytes(data))
    assert _load(pg, copy) == 1
    assert capsys.readouterr().err.strip() == (
        "error: load_postgres: sha256 mismatch: customers.csv"
    )
    assert table_counts(pg) == EMPTY


def test_missing_credential_and_wrong_password_print_no_secret(
    pg: Targets,
    dataset: Path,
    capsys: pytest.CaptureFixture[str],
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> None:
    url = (
        f"postgresql://datamind_test_loader:{MARKER}"
        "@127.0.0.1:5432/datamind_business_test"
    )
    code = _load(
        pg, dataset, {**pg.env, "DATAMIND_DESTRUCTIVE_TEST_BUSINESS_LOADER_URL": url}
    )
    wrong_password = capsys.readouterr().err
    assert code == 2
    assert (
        wrong_password.strip()
        == "error: load_postgres: business database: authentication"
    )
    (tmp_path / "secrets").mkdir()
    monkeypatch.setattr(
        load_postgres,
        "load_credentials",
        partial(load_credentials, server_dir=tmp_path, devtools=tmp_path),
    )
    env = {k: v for k, v in pg.env.items() if not k.endswith("_LOADER_URL")}
    assert _load(pg, dataset, env) == 2
    missing = capsys.readouterr().err
    assert missing.strip() == (
        "error: load_postgres: missing setting"
        " DATAMIND_DESTRUCTIVE_TEST_BUSINESS_LOADER_URL"
    )
    for text in (wrong_password, missing):
        assert (
            MARKER not in text
            and "postgresql://" not in text
            and "Traceback" not in text
        )
    assert table_counts(pg) == EMPTY
