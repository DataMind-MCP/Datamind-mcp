"""Dataset_Files: checksum recipe, manifest, atomic swap, tamper detection."""

from __future__ import annotations

import hashlib
import json
from pathlib import Path

import pytest

from app.domain.dataset_files import (
    DATA_FILES,
    MANIFEST,
    DatasetFileError,
    WriteHooks,
    activity_checksum,
    business_checksum,
    dataset_checksum,
    verify_dataset_dir,
    write_atomically,
)
from scripts.generate_dataset import generate
from scripts.gen.params import GeneratorParams


def test_checksum_recipe() -> None:
    sha = {name: hashlib.sha256(name.encode()).hexdigest() for name in DATA_FILES}
    text = "".join(f"{sha[n]}  {n}\n" for n in DATA_FILES)
    assert dataset_checksum(sha) == hashlib.sha256(text.encode()).hexdigest()
    business = "".join(f"{sha[n]}  {n}\n" for n in DATA_FILES[:3])
    assert business_checksum(sha) == hashlib.sha256(business.encode()).hexdigest()
    activity = f"{sha[DATA_FILES[3]]}  {DATA_FILES[3]}\n"
    assert activity_checksum(sha) == hashlib.sha256(activity.encode()).hexdigest()


@pytest.fixture(scope="module")
def small(tmp_path_factory: pytest.TempPathFactory) -> Path:
    out = tmp_path_factory.mktemp("ds") / "generated"
    generate(GeneratorParams.parse(7, "2026-12-23", 12), out)
    return out


def test_generated_directory_verifies_and_manifest_is_canonical(small: Path) -> None:
    verified = verify_dataset_dir(small)
    manifest = verified.manifest
    assert manifest["history_months"] == 24
    assert manifest["dataset_version"] == "ds-" + str(manifest["dataset_checksum"])[:12]
    raw = (small / MANIFEST).read_bytes()
    assert raw.endswith(b"}\n") and b"\r" not in raw
    assert raw == (json.dumps(manifest, sort_keys=True, indent=2) + "\n").encode()
    assert sorted(p.name for p in small.iterdir()) == sorted((*DATA_FILES, MANIFEST))
    assert not any(p.name.startswith("generated.") for p in small.parent.iterdir())


@pytest.mark.parametrize("name", DATA_FILES)
def test_tampered_file_is_detected(small: Path, tmp_path: Path, name: str) -> None:
    copy = tmp_path / "copy"
    copy.mkdir()
    for p in small.iterdir():
        (copy / p.name).write_bytes(p.read_bytes())
    data = bytearray((copy / name).read_bytes())
    data[-2] ^= 0x01
    (copy / name).write_bytes(bytes(data))
    with pytest.raises(DatasetFileError, match=f"sha256 mismatch: {name}"):
        verify_dataset_dir(copy)


def test_missing_file_and_bad_manifest(small: Path, tmp_path: Path) -> None:
    copy = tmp_path / "copy"
    copy.mkdir()
    for p in small.iterdir():
        (copy / p.name).write_bytes(p.read_bytes())
    (copy / "transactions.csv").unlink()
    with pytest.raises(DatasetFileError, match="missing file: transactions.csv"):
        verify_dataset_dir(copy)
    (copy / MANIFEST).write_text("{}", encoding="ascii")
    with pytest.raises(DatasetFileError, match="invalid manifest"):
        verify_dataset_dir(copy)
    (copy / MANIFEST).unlink()
    with pytest.raises(DatasetFileError, match="missing file: manifest.json"):
        verify_dataset_dir(copy)


def test_failed_fill_keeps_previous_output_and_removes_temp(tmp_path: Path) -> None:
    out = tmp_path / "out"
    out.mkdir()
    (out / "old.txt").write_text("previous")

    def fill(tmp: Path) -> None:
        (tmp / "partial").write_text("x")
        raise OSError("disk full")

    with pytest.raises(OSError):
        write_atomically(out, fill)
    assert (out / "old.txt").read_text() == "previous"
    assert [p.name for p in tmp_path.iterdir()] == ["out"]


def test_failure_before_replace_keeps_previous_output(tmp_path: Path) -> None:
    out = tmp_path / "out"
    out.mkdir()
    (out / "old.txt").write_text("previous")

    def boom(_tmp: Path) -> None:
        raise PermissionError("locked by scanner")

    with pytest.raises(
        DatasetFileError, match="could not replace the output directory"
    ):
        write_atomically(
            out,
            lambda t: (t / "new.txt").write_text("n"),
            hooks=WriteHooks(before_replace=boom),
        )
    assert (out / "old.txt").read_text() == "previous"
    assert [p.name for p in tmp_path.iterdir()] == ["out"]


def test_successful_swap_and_stale_temp_cleanup(tmp_path: Path) -> None:
    import os

    out = tmp_path / "out"
    stale = tmp_path / f"out.tmp-{os.getpid()}"
    stale.mkdir()
    (stale / "junk").write_text("stale")
    out.mkdir()
    (out / "old.txt").write_text("previous")
    write_atomically(out, lambda t: (t / "new.txt").write_text("new"))
    assert [p.name for p in out.iterdir()] == ["new.txt"]
    assert sorted(p.name for p in tmp_path.iterdir()) == ["out"]
