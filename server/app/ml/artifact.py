"""Model_Metadata and the Model_Loader (P5-07, OD-P5-8, OD-P5-10).

The Artifact (a full fitted scikit-learn ``Pipeline``, joblib) lives at
``<artifacts_dir>/<model_version>/model.joblib`` and is never committed. Its
Model_Metadata is the committed JSON ``<models_dir>/<model_version>.json``.

:func:`load_model` loads exactly the version it is given (the
``CHURN_MODEL_VERSION`` setting), never "the latest". Before opening the file it
checks the metadata (strict model), the version, the path, the SHA-256, the
Feature_Schema and the library versions; after loading, the object type and its
classes. ``joblib.load`` runs pickle code, so only a file whose SHA-256 equals
the committed metadata is ever opened. Every failure is a
:class:`ModelLoadError` with a fixed reason word and nothing else: no path, no
exception text. There is no fallback to another version.
"""

from __future__ import annotations

import hashlib
import json
import platform
import re
from collections.abc import Sequence
from dataclasses import dataclass
from decimal import Decimal
from importlib.metadata import version as dist_version
from pathlib import Path
from typing import Any, Final, Literal

import joblib
import numpy as np
from pydantic import BaseModel, ConfigDict, Field, ValidationError, model_validator
from sklearn.pipeline import Pipeline

from app.ml.features import FEATURE_SCHEMA_VERSION, FEATURES, FeatureRow, matrix
from app.ml.scoring import Bands, Score, quantize_probability, score

METADATA_SCHEMA: Final = "datamind-churn-model-metadata/1"
ARTIFACT_FILE: Final = "model.joblib"
MODEL_VERSION_PATTERN: Final = r"^[A-Za-z0-9_.-]{1,64}$"
_VERSION: Final = re.compile(
    MODEL_VERSION_PATTERN.replace("^", r"\A").replace("$", r"\Z")
)
SHA256_PATTERN: Final = r"^[0-9a-f]{64}$"
DATE_PATTERN: Final = r"^\d{4}-\d{2}-\d{2}$"

LoadFailure = Literal[
    "invalid_version",
    "metadata_missing",
    "metadata_invalid",
    "version_mismatch",
    "artifact_missing",
    "checksum_mismatch",
    "schema_mismatch",
    "library_mismatch",
    "artifact_invalid",
]

STRICT = ConfigDict(extra="forbid", frozen=True, strict=True)
Probability = float


class ModelLoadError(Exception):
    def __init__(self, reason: LoadFailure) -> None:
        super().__init__(reason)
        self.reason: LoadFailure = reason


class FeatureSpec(BaseModel):
    model_config = STRICT
    name: str
    kind: Literal["categorical", "numeric"]
    vocabulary: list[str]


class Libraries(BaseModel):
    model_config = STRICT
    python: str
    numpy: str
    scipy: str
    scikit_learn: str
    joblib: str


class DatasetRef(BaseModel):
    model_config = STRICT
    dataset_version: str = Field(min_length=1)
    dataset_checksum: str = Field(pattern=SHA256_PATTERN)
    generator_version: str = Field(min_length=1)
    dataset_seed: int
    as_of_date: str = Field(pattern=DATE_PATTERN)
    snapshot_date: str = Field(pattern=DATE_PATTERN)


class TrainingRef(BaseModel):
    model_config = STRICT
    seed: int
    eligible: int = Field(ge=1)
    positives: int = Field(ge=1)
    train_size: int = Field(ge=1)
    test_size: int = Field(ge=1)
    train_positives: int = Field(ge=1)
    train_negatives: int = Field(ge=1)
    test_positives: int = Field(ge=1)
    test_negatives: int = Field(ge=1)
    cv_folds: int = Field(ge=2)
    split: str
    selection_metric: Literal["average_precision"]
    selection_rule: str
    threshold_rule: str


class ThresholdMetrics(BaseModel):
    model_config = STRICT
    accuracy: Probability
    precision: Probability
    recall: Probability
    f1: Probability


class CvSummary(BaseModel):
    model_config = STRICT
    pr_auc_mean: Probability
    pr_auc_std: float
    roc_auc_mean: Probability
    roc_auc_std: float
    threshold: Probability
    at_threshold: ThresholdMetrics


class Interval(BaseModel):
    model_config = STRICT
    low: float
    high: float


class HoldoutMetrics(BaseModel):
    model_config = STRICT
    accuracy: Probability
    precision: Probability
    recall: Probability
    f1: Probability
    roc_auc: Probability
    pr_auc: Probability
    brier: float
    prevalence: Probability
    ci95: dict[str, Interval]
    bootstrap_resamples: int


class ConfusionMatrix(BaseModel):
    model_config = STRICT
    tn: int = Field(ge=0)
    fp: int = Field(ge=0)
    fn: int = Field(ge=0)
    tp: int = Field(ge=0)


class BandSpec(BaseModel):
    model_config = STRICT
    threshold: Probability
    medium_from: Probability
    rule: str

    def bands(self) -> Bands:
        return Bands(
            quantize_probability(Decimal(str(self.threshold))),
            quantize_probability(Decimal(str(self.medium_from))),
        )


class ImportanceRef(BaseModel):
    model_config = STRICT
    method: str
    report: str
    top_features: list[str]


class ModelMetadata(BaseModel):
    model_config = STRICT

    schema_id: Literal["datamind-churn-model-metadata/1"]
    model_version: str = Field(pattern=MODEL_VERSION_PATTERN)
    trained_at: str
    synthetic_data: Literal[True]
    statement: str
    dataset: DatasetRef
    training: TrainingRef
    feature_schema_version: str
    features: list[FeatureSpec]
    preprocessing: str
    model_type: str
    candidate: str
    estimator_params: dict[str, str | int | float | bool | None]
    libraries: Libraries
    cv_metrics: dict[str, CvSummary]
    holdout_metrics: HoldoutMetrics
    holdout_comparison: dict[str, ThresholdMetrics]
    holdout_ranking_comparison: dict[str, dict[str, float]]
    confusion_matrix: ConfusionMatrix
    bands: BandSpec
    feature_importance: ImportanceRef
    artifact_file: Literal["model.joblib"]
    artifact_sha256: str = Field(pattern=SHA256_PATTERN)

    @model_validator(mode="after")
    def _bands_are_valid(self) -> ModelMetadata:
        try:
            self.bands.bands()
        except ValueError:
            raise ValueError("invalid band boundaries") from None
        return self


def runtime_libraries() -> Libraries:
    return Libraries(
        python=platform.python_version(),
        numpy=dist_version("numpy"),
        scipy=dist_version("scipy"),
        scikit_learn=dist_version("scikit-learn"),
        joblib=dist_version("joblib"),
    )


def feature_specs() -> list[FeatureSpec]:
    return [
        FeatureSpec(name=f.name, kind=f.kind, vocabulary=list(f.vocabulary))
        for f in FEATURES
    ]


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for block in iter(lambda: handle.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


def metadata_path(models_dir: Path, model_version: str) -> Path:
    return models_dir / f"{model_version}.json"


def artifact_path(artifacts_dir: Path, model_version: str) -> Path:
    return artifacts_dir / model_version / ARTIFACT_FILE


def metadata_json(metadata: ModelMetadata) -> str:
    data = metadata.model_dump(mode="json")
    return json.dumps(data, indent=2, sort_keys=True, ensure_ascii=True) + "\n"


def public_metadata(metadata: ModelMetadata) -> dict[str, Any]:
    """The resource view: every metadata field plus ``status``; no file paths."""
    data: dict[str, Any] = metadata.model_dump(mode="json")
    data["status"] = "active"
    return data


@dataclass(frozen=True)
class LoadedModel:
    metadata: ModelMetadata
    pipeline: Any
    bands: Bands

    @property
    def model_version(self) -> str:
        return self.metadata.model_version

    def probabilities(self, rows: Sequence[FeatureRow]) -> list[float]:
        if not rows:
            return []
        proba = self.pipeline.predict_proba(matrix(rows))
        values = np.asarray(proba, dtype=np.float64)[:, 1]
        return [float(v) for v in values]

    def score(self, rows: Sequence[FeatureRow]) -> list[Score]:
        return score(self.probabilities(rows), self.bands)


def _check_libraries(recorded: Libraries) -> None:
    running = runtime_libraries()
    pairs = (
        (recorded.scikit_learn, running.scikit_learn),
        (recorded.numpy, running.numpy),
        (recorded.scipy, running.scipy),
        (recorded.joblib, running.joblib),
    )
    if any(a != b for a, b in pairs):
        raise ModelLoadError("library_mismatch")


def read_metadata(models_dir: Path, model_version: str) -> ModelMetadata:
    path = metadata_path(models_dir, model_version)
    try:
        raw = path.read_text(encoding="utf-8")
    except FileNotFoundError:
        raise ModelLoadError("metadata_missing") from None
    except (OSError, UnicodeDecodeError):
        raise ModelLoadError("metadata_invalid") from None
    try:
        return ModelMetadata.model_validate_json(raw)
    except ValidationError:
        raise ModelLoadError("metadata_invalid") from None


def load_model(
    model_version: str, models_dir: Path, artifacts_dir: Path
) -> LoadedModel:
    if not _VERSION.match(model_version) or model_version in (".", ".."):
        raise ModelLoadError("invalid_version")
    metadata = read_metadata(models_dir, model_version)
    if metadata.model_version != model_version:
        raise ModelLoadError("version_mismatch")
    if (
        metadata.feature_schema_version != FEATURE_SCHEMA_VERSION
        or metadata.features != feature_specs()
    ):
        raise ModelLoadError("schema_mismatch")
    _check_libraries(metadata.libraries)
    base = artifacts_dir.resolve()
    path = artifact_path(artifacts_dir, model_version).resolve()
    if base not in path.parents or not path.is_file():
        raise ModelLoadError("artifact_missing")
    try:
        if sha256_file(path) != metadata.artifact_sha256:
            raise ModelLoadError("checksum_mismatch")
        pipeline = joblib.load(path)
    except ModelLoadError:
        raise
    except Exception:  # a corrupt or incompatible pickle
        raise ModelLoadError("artifact_invalid") from None
    _check_pipeline(pipeline)
    return LoadedModel(metadata, pipeline, metadata.bands.bands())


def _check_pipeline(pipeline: object) -> None:
    classes = getattr(pipeline, "classes_", None)
    if (
        not isinstance(pipeline, Pipeline)
        or not callable(getattr(pipeline, "predict_proba", None))
        or classes is None
        or [str(c) for c in classes] != ["0", "1"]
    ):
        raise ModelLoadError("artifact_invalid")
    n_in = getattr(pipeline, "n_features_in_", None)
    if n_in != len(FEATURES):
        raise ModelLoadError("schema_mismatch")
