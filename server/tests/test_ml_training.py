"""P5-05 to P5-07: the training orchestrator, its outputs and reproducibility.

Runs the real orchestrator (``ml.train.train``) once per session on a small
synthetic training set (``tests/ml_trained.py``); no database.
"""

from __future__ import annotations

import json
import re
from decimal import Decimal
from pathlib import Path
from typing import Any

from app.ml.artifact import ModelMetadata, sha256_file
from app.ml.features import FEATURE_SCHEMA_VERSION, FEATURES
from app.ml.scoring import quantize_probability
from ml.candidates import ALL_CANDIDATES
from ml.train import model_version, train
from tests.ml_trained import TrainedModel, synthetic_training_set


def test_model_version_format() -> None:
    v = model_version("lr_balanced", "ds-6f4f387c9517")
    assert v == "churn-lr-balanced-ds-6f4f387c9517-v1"
    assert re.fullmatch(r"[A-Za-z0-9_.-]{1,64}", v)


def test_training_outputs_are_complete(trained_churn: TrainedModel) -> None:
    meta = trained_churn.outcome.metadata
    tr = meta.training
    assert meta.synthetic_data is True and "synthetic" in meta.statement
    assert set(meta.cv_metrics) == set(ALL_CANDIDATES)
    assert meta.candidate in ("lr", "lr_balanced", "rf", "rf_balanced")
    assert tr.train_size + tr.test_size == tr.eligible == 260
    assert tr.train_positives + tr.test_positives == tr.positives
    assert abs(tr.test_size - 52) <= 1
    cm = meta.confusion_matrix
    assert cm.tn + cm.fp + cm.fn + cm.tp == tr.test_size
    assert cm.tp + cm.fn == tr.test_positives
    assert meta.feature_schema_version == FEATURE_SCHEMA_VERSION
    assert [f.name for f in meta.features] == [f.name for f in FEATURES]
    b = meta.bands
    assert Decimal(str(b.medium_from)) == quantize_probability(
        Decimal(str(b.threshold)) / 2
    )
    assert meta.holdout_metrics.bootstrap_resamples == 50
    for key, ci in meta.holdout_metrics.ci95.items():
        assert ci.low <= ci.high, key


def test_metadata_file_and_artifact_agree(trained_churn: TrainedModel) -> None:
    meta = trained_churn.outcome.metadata
    path = trained_churn.models_dir / f"{meta.model_version}.json"
    text = path.read_text(encoding="utf-8")
    assert text.endswith("\n") and "\r" not in text
    parsed = ModelMetadata.model_validate_json(text)
    assert parsed == meta
    artifact = trained_churn.artifacts_dir / meta.model_version / "model.joblib"
    assert sha256_file(artifact) == meta.artifact_sha256
    raw: dict[str, Any] = json.loads(text)
    assert raw["artifact_file"] == "model.joblib"
    assert str(trained_churn.models_dir.parent) not in text and ":\\" not in text


def test_reports_and_figures_are_written(trained_churn: TrainedModel) -> None:
    docs = trained_churn.docs_dir
    evaluation = (docs / "evaluation.md").read_text(encoding="utf-8")
    importance = (docs / "feature_importance.md").read_text(encoding="utf-8")
    for text in (evaluation, importance):
        assert "All data is synthetic" in text
        assert trained_churn.version in text
    for name in ("roc.svg", "pr.svg", "reliability.svg"):
        svg = (docs / "figures" / name).read_text(encoding="utf-8")
        assert svg.lstrip().startswith("<?xml") and "<dc:date>" not in svg


def test_training_is_reproducible(trained_churn: TrainedModel, tmp_path: Path) -> None:
    again = train(
        synthetic_training_set(),
        tmp_path / "artifacts",
        tmp_path / "figures",
        importance_repeats=2,
        bootstrap_resamples=50,
    )
    first = trained_churn.outcome.metadata
    second = again.metadata
    assert second.artifact_sha256 == first.artifact_sha256
    assert second.model_dump(exclude={"trained_at"}) == first.model_dump(
        exclude={"trained_at"}
    )
    assert again.evaluation_md == trained_churn.outcome.evaluation_md
