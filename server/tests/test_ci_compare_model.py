"""scripts.ci_compare_model: the P6-02 reproducibility check (no database)."""

from __future__ import annotations

import json
import random
import shutil
from pathlib import Path
from typing import Any

import pytest

from scripts import ci_compare_model
from scripts._config import SERVER_DIR
from tests.prop import for_seeds

COMMITTED = SERVER_DIR / "models" / "churn" / "churn-rf-ds-6f4f387c9517-v1.json"


def _write_candidate(tmp_path: Path, data: dict[str, Any]) -> Path:
    out = tmp_path / "models"
    out.mkdir()
    (out / f"{data['model_version']}.json").write_text(
        json.dumps(data, indent=2), encoding="utf-8"
    )
    return out


def _run(tmp_path: Path, data: dict[str, Any]) -> int:
    candidate = _write_candidate(tmp_path, data)
    return ci_compare_model.main(
        ["--committed", str(COMMITTED), "--candidate-dir", str(candidate)]
    )


def _committed() -> dict[str, Any]:
    data: dict[str, Any] = json.loads(COMMITTED.read_text(encoding="utf-8"))
    return data


def test_identical_metadata_matches(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    out = tmp_path / "models"
    out.mkdir()
    shutil.copy(COMMITTED, out / COMMITTED.name)
    code = ci_compare_model.main(
        ["--committed", str(COMMITTED), "--candidate-dir", str(out)]
    )
    text = capsys.readouterr().out
    assert code == 0
    assert "FAIL" not in text
    assert "INFO artifact_sha256 matches" in text
    assert "10 fields compared, 0 failures -> MATCHES" in text


def test_artifact_checksum_and_libraries_are_informational(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    data = _committed()
    data["artifact_sha256"] = "0" * 64
    data["libraries"]["python"] = "3.11.9"
    data["trained_at"] = "2027-01-01T00:00:00+00:00"
    assert _run(tmp_path, data) == 0
    text = capsys.readouterr().out
    assert "INFO artifact_sha256 differs (not checked)" in text
    assert "INFO libraries.python differs (not checked): '3.12.10' vs '3.11.9'" in text


def test_holdout_metric_mismatch_fails(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    data = _committed()
    data["holdout_metrics"]["pr_auc"] = 0.5
    assert _run(tmp_path, data) == 1
    text = capsys.readouterr().out
    assert "FAIL holdout_metrics.pr_auc: committed 0.3789537428651829" in text
    assert "1 failures -> DOES NOT MATCH" in text


def test_version_and_feature_schema_mismatch_fail(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    data = _committed()
    data["model_version"] = "churn-rf-ds-000000000000-v1"
    data["feature_schema_version"] = "fs-2"
    assert _run(tmp_path, data) == 1
    text = capsys.readouterr().out
    assert "FAIL model_version" in text
    assert "FAIL feature_schema_version: committed 'fs-1', candidate 'fs-2'" in text


def test_float_noise_within_tolerance_matches(tmp_path: Path) -> None:
    data = _committed()
    data["holdout_metrics"]["f1"] += 1e-12
    assert _run(tmp_path, data) == 0


@pytest.mark.parametrize("files", [0, 2])
def test_candidate_dir_needs_exactly_one_file(
    tmp_path: Path, files: int, capsys: pytest.CaptureFixture[str]
) -> None:
    for i in range(files):
        shutil.copy(COMMITTED, tmp_path / f"m{i}.json")
    code = ci_compare_model.main(
        ["--committed", str(COMMITTED), "--candidate-dir", str(tmp_path)]
    )
    assert code == 2
    assert f"found {files}" in capsys.readouterr().err


def test_invalid_metadata_is_a_usage_error(tmp_path: Path) -> None:
    (tmp_path / "bad.json").write_text("{}", encoding="utf-8")
    code = ci_compare_model.main(
        ["--committed", str(COMMITTED), "--candidate-dir", str(tmp_path)]
    )
    assert code == 2


def _numeric_leaves(node: Any, path: tuple[Any, ...] = ()) -> list[tuple[Any, ...]]:
    if isinstance(node, dict):
        return [p for k, v in node.items() for p in _numeric_leaves(v, path + (k,))]
    if isinstance(node, (int, float)) and not isinstance(node, bool):
        return [path]
    return []


def test_property_any_compared_numeric_change_is_reported() -> None:
    """Changing one numeric leaf of a compared field by more than the tolerance
    always yields exactly one FAIL line naming that leaf."""
    base = _committed()
    leaves = [
        (field,) + p
        for field in ("training", "bands", "confusion_matrix", "holdout_metrics")
        for p in _numeric_leaves(base[field])
    ]
    for seed in for_seeds(100, "ci-compare"):
        rng = random.Random(seed)
        path = rng.choice(leaves)
        data = json.loads(json.dumps(base))
        node = data
        for key in path[:-1]:
            node = node[key]
        delta = rng.choice([1, -1]) * rng.uniform(1e-6, 10.0)
        node[path[-1]] = node[path[-1]] + delta
        fails = [
            line
            for line in ci_compare_model.compare(base, data)
            if line.startswith("FAIL")
        ]
        where = ".".join(str(k) for k in path)
        assert len(fails) == 1, (seed, where)
        assert fails[0].startswith(f"FAIL {where}:"), (seed, where)
