"""Dataset_Files: names, manifest, checksums, verification and atomic writes.

Design 8.4 to 8.6, dataset.md sections 9 and 10. Standard library only. Used by
the Generator, both loaders, the Reset_Command, the exporters and
``verify_dataset``.
"""

from __future__ import annotations

import hashlib
import json
import os
import shutil
import time
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from pathlib import Path
from typing import BinaryIO, Final

from app.domain.constants import EVENT_TYPES

CSV_FILES: Final = ("customers.csv", "subscriptions.csv", "transactions.csv")
EVENTS_FILE: Final = "activity_events.jsonl"
DATA_FILES: Final = (*CSV_FILES, EVENTS_FILE)
MANIFEST: Final = "manifest.json"
ALL_FILES: Final = (*DATA_FILES, MANIFEST)
ROW_COUNT_KEYS: Final = {
    "customers.csv": "customers",
    "subscriptions.csv": "subscriptions",
    "transactions.csv": "transactions",
    EVENTS_FILE: "activity_events",
}
MANIFEST_KEYS: Final = frozenset(
    {
        "as_of_date",
        "customer_count",
        "dataset_checksum",
        "dataset_version",
        "event_counts",
        "generator_version",
        "history_months",
        "row_counts",
        "seed",
        "sha256",
        "snapshot_date",
    }
)
CHUNK: Final = 1 << 20
SWAP_RETRIES: Final = 5
SWAP_DELAY_MS: Final = 200


class DatasetFileError(Exception):
    """A dataset file problem. The message names the file, never its content."""


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for block in iter(lambda: handle.read(CHUNK), b""):
            digest.update(block)
    return digest.hexdigest()


def part_checksum(sha_by_file: Mapping[str, str], names: tuple[str, ...]) -> str:
    text = "".join(f"{sha_by_file[n]}  {n}\n" for n in names)
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def business_checksum(sha_by_file: Mapping[str, str]) -> str:
    return part_checksum(sha_by_file, CSV_FILES)


def activity_checksum(sha_by_file: Mapping[str, str]) -> str:
    return part_checksum(sha_by_file, (EVENTS_FILE,))


def dataset_checksum(sha_by_file: Mapping[str, str]) -> str:
    return part_checksum(sha_by_file, DATA_FILES)


def dataset_version(checksum: str) -> str:
    return "ds-" + checksum[:12]


def render_manifest(manifest: Mapping[str, object]) -> bytes:
    if set(manifest) != MANIFEST_KEYS:
        raise ValueError("manifest keys differ from the specification")
    text = json.dumps(manifest, sort_keys=True, indent=2, ensure_ascii=True)
    return (text + "\n").encode("ascii")


class HashingWriter:
    """Binary file writer that hashes and counts lines; fsyncs on close."""

    def __init__(self, path: Path) -> None:
        self.path = path
        self._handle: BinaryIO = path.open("wb")
        self._digest = hashlib.sha256()
        self.lines = 0

    def write(self, text: str) -> None:
        data = text.encode("utf-8")
        self._handle.write(data)
        self._digest.update(data)
        self.lines += data.count(b"\n")

    def close(self) -> str:
        self._handle.flush()
        os.fsync(self._handle.fileno())
        self._handle.close()
        return self._digest.hexdigest()

    def abort(self) -> None:
        if not self._handle.closed:
            self._handle.close()


def _count_lines(path: Path) -> int:
    lines = 0
    with path.open("rb") as handle:
        for block in iter(lambda: handle.read(CHUNK), b""):
            lines += block.count(b"\n")
    return lines


def read_manifest(directory: Path) -> dict[str, object]:
    path = directory / MANIFEST
    try:
        data = json.loads(path.read_bytes().decode("ascii"))
    except FileNotFoundError:
        raise DatasetFileError(f"missing file: {MANIFEST}") from None
    except (OSError, UnicodeDecodeError, ValueError):
        raise DatasetFileError(f"unreadable file: {MANIFEST}") from None
    if not isinstance(data, dict) or set(data) != MANIFEST_KEYS:
        raise DatasetFileError(f"invalid manifest: {MANIFEST}")
    return data


@dataclass(frozen=True)
class VerifiedDataset:
    directory: Path
    manifest: dict[str, object]
    sha256: dict[str, str]


def verify_dataset_dir(directory: Path) -> VerifiedDataset:
    """Every file present, digests equal the manifest, checksum and counts agree.

    Raises ``DatasetFileError`` naming the first file that fails, or saying
    ``checksum mismatch``. Reads files only.
    """
    manifest = read_manifest(directory)
    recorded = manifest["sha256"]
    counts = manifest["row_counts"]
    events = manifest["event_counts"]
    if not isinstance(recorded, dict) or set(recorded) != set(DATA_FILES):
        raise DatasetFileError(f"invalid manifest: {MANIFEST}")
    if not isinstance(counts, dict) or set(counts) != set(ROW_COUNT_KEYS.values()):
        raise DatasetFileError(f"invalid manifest: {MANIFEST}")
    if not isinstance(events, dict) or set(events) != set(EVENT_TYPES):
        raise DatasetFileError(f"invalid manifest: {MANIFEST}")
    actual: dict[str, str] = {}
    for name in DATA_FILES:
        path = directory / name
        if not path.is_file():
            raise DatasetFileError(f"missing file: {name}")
        try:
            actual[name] = sha256_file(path)
        except OSError:
            raise DatasetFileError(f"unreadable file: {name}") from None
        if actual[name] != recorded[name]:
            raise DatasetFileError(f"sha256 mismatch: {name}")
        header = 1 if name in CSV_FILES else 0
        if _count_lines(path) - header != counts[ROW_COUNT_KEYS[name]]:
            raise DatasetFileError(f"row count mismatch: {name}")
    if sum(int(v) for v in events.values()) != counts["activity_events"]:
        raise DatasetFileError(f"event count mismatch: {EVENTS_FILE}")
    checksum = dataset_checksum(actual)
    if checksum != manifest["dataset_checksum"]:
        raise DatasetFileError("checksum mismatch")
    if manifest["dataset_version"] != dataset_version(checksum):
        raise DatasetFileError(f"invalid manifest: {MANIFEST}")
    return VerifiedDataset(directory, manifest, actual)


@dataclass
class WriteHooks:
    """Failure injection points for tests (never set by a command-line flag)."""

    after_fill: Callable[[Path], None] | None = None
    before_replace: Callable[[Path], None] | None = None


def _retry(action: Callable[[], None]) -> None:
    for attempt in range(SWAP_RETRIES):
        try:
            action()
            return
        except PermissionError:
            if attempt == SWAP_RETRIES - 1:
                raise
            time.sleep(SWAP_DELAY_MS / 1000)


def write_atomically(
    output: Path,
    fill: Callable[[Path], object],
    *,
    hooks: WriteHooks | None = None,
    command: str = "generator",
) -> None:
    """Fill a sibling temp directory, then swap it into ``output`` (design 8.6).

    A failure while filling removes the temp directory and leaves the previous
    output untouched. A crash between the two renames leaves the old set in
    ``<output>.old-<pid>`` or the new set in place, never a mix.
    """
    hooks = hooks or WriteHooks()
    output = output.resolve()
    output.parent.mkdir(parents=True, exist_ok=True)
    pid = os.getpid()
    tmp = output.with_name(f"{output.name}.tmp-{pid}")
    old = output.with_name(f"{output.name}.old-{pid}")
    for stale in (tmp, old):
        if stale.exists():
            shutil.rmtree(stale)
    tmp.mkdir()
    try:
        fill(tmp)
        if hooks.after_fill:
            hooks.after_fill(tmp)
    except BaseException:
        shutil.rmtree(tmp, ignore_errors=True)
        raise
    swap_into(tmp, output, hooks=hooks, command=command)


def swap_into(
    source: Path,
    output: Path,
    *,
    hooks: WriteHooks | None = None,
    command: str = "generator",
    keep_source_on_failure: bool = False,
) -> None:
    """Replace ``output`` by the directory ``source`` with the two-step swap."""
    hooks = hooks or WriteHooks()
    output = output.resolve()
    old = output.with_name(f"{output.name}.old-{os.getpid()}")
    if old.exists():
        shutil.rmtree(old)
    try:
        if hooks.before_replace:
            hooks.before_replace(source)
        if output.exists():
            _retry(lambda: os.replace(output, old))
        _retry(lambda: os.replace(source, output))
    except OSError:
        if not output.exists() and old.exists():
            os.replace(old, output)
        if not keep_source_on_failure:
            shutil.rmtree(source, ignore_errors=True)
        raise DatasetFileError(
            f"{command}: could not replace the output directory"
        ) from None
    except BaseException:
        if not output.exists() and old.exists():
            os.replace(old, output)
        if not keep_source_on_failure:
            shutil.rmtree(source, ignore_errors=True)
        raise
    if old.exists():
        shutil.rmtree(old, ignore_errors=True)
