"""Compare a fresh training run with the committed Model_Metadata (P6-02, OD-P6-6).

Usage (from ``server/``)::

    python -m scripts.ci_compare_model --committed PATH --candidate-dir DIR

``--committed`` is the committed metadata JSON; ``--candidate-dir`` is the
``--models-dir`` of a ``python -m ml.train`` run and must hold exactly one
metadata file. Exit 1 when the model version, dataset reference, feature schema,
selected candidate, training counts, bands, confusion matrix or holdout metrics
differ (floats within ``TOLERANCE``). The artifact SHA-256 and the library
versions are printed for information only: a joblib pickle written by another
Python version can differ byte for byte. Exit 2 on a usage or file error.
Only metadata field names and their public values are printed.
"""

from __future__ import annotations

import argparse
import math
import sys
from collections.abc import Sequence
from pathlib import Path
from typing import Any, Final

from pydantic import ValidationError

from app.ml.artifact import ModelMetadata

TOLERANCE: Final = 1e-9
# Metadata fields that must match exactly (floats within TOLERANCE).
COMPARED: Final = (
    "model_version",
    "dataset",
    "feature_schema_version",
    "features",
    "candidate",
    "model_type",
    "training",
    "bands",
    "confusion_matrix",
    "holdout_metrics",
)
# Informational only: never fail the comparison.
INFORMATIONAL: Final = ("artifact_sha256", "libraries")


class UsageError(Exception):
    pass


def load(path: Path) -> dict[str, Any]:
    try:
        raw = path.read_text(encoding="utf-8")
    except (OSError, UnicodeDecodeError):
        raise UsageError(f"cannot read {path.name}") from None
    try:
        return ModelMetadata.model_validate_json(raw).model_dump(mode="json")
    except ValidationError:
        raise UsageError(f"{path.name} is not valid model metadata") from None


def candidate_file(directory: Path) -> Path:
    found = sorted(directory.glob("*.json")) if directory.is_dir() else []
    if len(found) != 1:
        raise UsageError(
            f"expected one metadata file in the candidate directory, found {len(found)}"
        )
    return found[0]


def _same(a: Any, b: Any) -> bool:
    if isinstance(a, bool) or isinstance(b, bool):
        return a is b
    if isinstance(a, (int, float)) and isinstance(b, (int, float)):
        return math.isclose(a, b, rel_tol=0.0, abs_tol=TOLERANCE)
    return bool(a == b)


def differences(path: str, a: Any, b: Any) -> list[tuple[str, Any, Any]]:
    """Leaf paths where ``a`` and ``b`` differ, in a stable order."""
    if isinstance(a, dict) and isinstance(b, dict):
        out: list[tuple[str, Any, Any]] = []
        for key in sorted(set(a) | set(b)):
            out += differences(f"{path}.{key}", a.get(key), b.get(key))
        return out
    if isinstance(a, list) and isinstance(b, list) and len(a) == len(b):
        out = []
        for i, (x, y) in enumerate(zip(a, b)):
            out += differences(f"{path}[{i}]", x, y)
        return out
    return [] if _same(a, b) else [(path, a, b)]


def compare(committed: dict[str, Any], candidate: dict[str, Any]) -> list[str]:
    """Report lines; a line starting with ``FAIL`` means a mismatch."""
    lines: list[str] = []
    for field in COMPARED:
        diffs = differences(field, committed.get(field), candidate.get(field))
        if not diffs:
            lines.append(f"PASS {field}")
        for where, a, b in diffs[:10]:
            lines.append(f"FAIL {where}: committed {a!r}, candidate {b!r}")
        if len(diffs) > 10:
            lines.append(f"FAIL {field}: {len(diffs) - 10} more differences")
    for field in INFORMATIONAL:
        diffs = differences(field, committed.get(field), candidate.get(field))
        if not diffs:
            lines.append(f"INFO {field} matches")
        for where, a, b in diffs:
            lines.append(f"INFO {where} differs (not checked): {a!r} vs {b!r}")
    return lines


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="python -m scripts.ci_compare_model")
    parser.add_argument("--committed", type=Path, required=True)
    parser.add_argument("--candidate-dir", type=Path, required=True)
    return parser


def main(argv: Sequence[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    try:
        committed = load(args.committed)
        candidate = load(candidate_file(args.candidate_dir))
    except UsageError as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 2
    lines = compare(committed, candidate)
    print("\n".join(lines))
    failed = sum(1 for line in lines if line.startswith("FAIL"))
    verdict = "MATCHES" if failed == 0 else "DOES NOT MATCH"
    print(f"Summary: {len(COMPARED)} fields compared, {failed} failures -> {verdict}")
    return 0 if failed == 0 else 1


if __name__ == "__main__":
    raise SystemExit(main())
