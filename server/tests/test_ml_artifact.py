"""P5-07 / P5-10: the Model_Loader loads only a verified artifact (OD-P5-10).

Every refusal reason is exercised on a copy of the session's trained model. A
refusal never names a path or carries exception text, and there is no fallback.
"""

from __future__ import annotations

import json
import shutil
from collections.abc import Callable
from pathlib import Path
from typing import Any

import joblib
import numpy as np
import pytest
from sklearn.linear_model import LogisticRegression
from sklearn.pipeline import Pipeline

from app.ml.pipeline import make_pipeline
from app.ml.artifact import (
    ModelLoadError,
    load_model,
    public_metadata,
    sha256_file,
)
from app.ml.features import FEATURES, build_row
from tests.ml_factories import A, facts
from tests.ml_trained import TrainedModel


def _copy(trained: TrainedModel, base: Path) -> tuple[Path, Path, str]:
    models, artifacts = base / "models", base / "artifacts"
    shutil.copytree(trained.models_dir, models)
    shutil.copytree(trained.artifacts_dir, artifacts)
    return models, artifacts, trained.version


def _edit(models: Path, version: str, change: Callable[[dict[str, Any]], None]) -> None:
    path = models / f"{version}.json"
    data = json.loads(path.read_text(encoding="utf-8"))
    change(data)
    path.write_text(json.dumps(data), encoding="utf-8")


def test_loads_the_named_version_and_scores(
    trained_churn: TrainedModel, tmp_path: Path
) -> None:
    models, artifacts, version = _copy(trained_churn, tmp_path)
    model = load_model(version, models, artifacts)
    assert model.model_version == version
    rows = [build_row(facts(A)), build_row(facts(A, seats=70))]
    first, second = model.score(rows), model.score(rows)
    assert first == second  # deterministic
    for s in first:
        assert 0 <= s.probability <= 1 and s.probability.as_tuple().exponent == -4
        assert s.will_churn is (s.probability >= model.bands.threshold)
    assert model.score([]) == []
    public = public_metadata(model.metadata)
    assert public["status"] == "active" and public["model_version"] == version
    assert str(tmp_path) not in json.dumps(public)


def _set(path: list[str], value: Any) -> Callable[[dict[str, Any]], None]:
    def change(data: dict[str, Any]) -> None:
        node = data
        for key in path[:-1]:
            node = node[key]
        node[path[-1]] = value

    return change


@pytest.mark.parametrize(
    ("change", "reason"),
    [
        (_set(["unexpected"], 1), "metadata_invalid"),
        (_set(["synthetic_data"], False), "metadata_invalid"),
        (_set(["artifact_sha256"], "0" * 64), "checksum_mismatch"),
        (_set(["feature_schema_version"], "fs-0"), "schema_mismatch"),
        (_set(["libraries", "scikit_learn"], "0.0.1"), "library_mismatch"),
        (_set(["libraries", "numpy"], "0.0.1"), "library_mismatch"),
        (_set(["bands", "medium_from"], 0.99), "metadata_invalid"),
    ],
)
def test_metadata_changes_are_refused(
    trained_churn: TrainedModel,
    tmp_path: Path,
    change: Callable[[dict[str, Any]], None],
    reason: str,
) -> None:
    models, artifacts, version = _copy(trained_churn, tmp_path)
    _edit(models, version, change)
    with pytest.raises(ModelLoadError) as caught:
        load_model(version, models, artifacts)
    assert caught.value.reason == reason and str(caught.value) == reason


def test_feature_list_change_is_refused(
    trained_churn: TrainedModel, tmp_path: Path
) -> None:
    models, artifacts, version = _copy(trained_churn, tmp_path)
    _edit(models, version, lambda d: d["features"].reverse())
    with pytest.raises(ModelLoadError, match="schema_mismatch"):
        load_model(version, models, artifacts)


@pytest.mark.parametrize("version", ["", "../x", "a/b", "x" * 65, "..", "a b"])
def test_invalid_versions_are_refused(tmp_path: Path, version: str) -> None:
    with pytest.raises(ModelLoadError, match="invalid_version"):
        load_model(version, tmp_path, tmp_path)


def test_missing_files_and_mismatched_names(
    trained_churn: TrainedModel, tmp_path: Path
) -> None:
    models, artifacts, version = _copy(trained_churn, tmp_path)
    with pytest.raises(ModelLoadError, match="metadata_missing"):
        load_model("churn-other-v9", models, artifacts)
    shutil.copy(models / f"{version}.json", models / "renamed.json")
    with pytest.raises(ModelLoadError, match="version_mismatch"):
        load_model("renamed", models, artifacts)
    (models / "broken.json").write_text("{not json", encoding="utf-8")
    with pytest.raises(ModelLoadError, match="metadata_invalid"):
        load_model("broken", models, artifacts)
    shutil.rmtree(artifacts / version)
    with pytest.raises(ModelLoadError, match="artifact_missing"):
        load_model(version, models, artifacts)


def test_tampered_artifact_is_never_opened(
    trained_churn: TrainedModel, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    models, artifacts, version = _copy(trained_churn, tmp_path)
    path = artifacts / version / "model.joblib"
    path.write_bytes(path.read_bytes() + b"\0")
    opened: list[object] = []
    monkeypatch.setattr(joblib, "load", lambda *a, **k: opened.append(a))
    with pytest.raises(ModelLoadError, match="checksum_mismatch"):
        load_model(version, models, artifacts)
    assert opened == []


@pytest.mark.parametrize(
    "payload",
    [{"not": "a pipeline"}, "text", None],
)
def test_verified_but_wrong_object_is_refused(
    trained_churn: TrainedModel, tmp_path: Path, payload: object
) -> None:
    models, artifacts, version = _copy(trained_churn, tmp_path)
    path = artifacts / version / "model.joblib"
    joblib.dump(payload, path)
    _edit(models, version, _set(["artifact_sha256"], sha256_file(path)))
    with pytest.raises(ModelLoadError, match="artifact_invalid"):
        load_model(version, models, artifacts)


def test_corrupt_pickle_with_matching_checksum_is_refused(
    trained_churn: TrainedModel, tmp_path: Path
) -> None:
    models, artifacts, version = _copy(trained_churn, tmp_path)
    path = artifacts / version / "model.joblib"
    path.write_bytes(b"not a pickle at all")
    _edit(models, version, _set(["artifact_sha256"], sha256_file(path)))
    with pytest.raises(ModelLoadError, match="artifact_invalid"):
        load_model(version, models, artifacts)


def test_pipeline_with_a_different_width_is_refused(
    trained_churn: TrainedModel, tmp_path: Path
) -> None:
    models, artifacts, version = _copy(trained_churn, tmp_path)
    x = np.zeros((10, len(FEATURES)))
    x[:, 4] = np.arange(10)
    assert make_pipeline(LogisticRegression()).fit(x, [0, 1] * 5).n_features_in_ == 22
    small = Pipeline([("model", LogisticRegression())]).fit(x[:, 1:], [0, 1] * 5)
    path = artifacts / version / "model.joblib"
    joblib.dump(small, path)
    _edit(models, version, _set(["artifact_sha256"], sha256_file(path)))
    with pytest.raises(ModelLoadError, match="schema_mismatch"):
        load_model(version, models, artifacts)
