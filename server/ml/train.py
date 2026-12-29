"""P5-03 to P5-07: train, select, threshold, evaluate, explain and persist.

Usage (from ``server/``)::

    python -m ml.train [--profile dev|test] [--docs-dir PATH]
                       [--models-dir PATH] [--artifacts-dir PATH]

Steps (design 5 to 7), all from one read of the stores with the read-only
logins:

1. Training set at ``T`` (``ml.dataset``) and feature rows from the shared
   Feature_Builder.
2. Stratified 80/20 split by customer, seed ``20261223``.
3. Stratified 5-fold cross-validation of every candidate on the training split.
4. Selection by mean CV PR-AUC; threshold by out-of-fold F1; bands.
5. Final pipeline fitted on the training split; the holdout scored once.
6. Bootstrap intervals, curves, permutation importance.
7. The Artifact (``<artifacts>/<version>/model.joblib``, git-ignored), its
   SHA-256, the Model_Metadata JSON (committed) and the reports.

Nothing is written to a database.
"""

from __future__ import annotations

import argparse
import tempfile
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Final

import joblib
import numpy as np
import numpy.typing as npt
from sklearn.model_selection import train_test_split

from app.ml.artifact import (
    ARTIFACT_FILE,
    METADATA_SCHEMA,
    BandSpec,
    ConfusionMatrix,
    CvSummary,
    DatasetRef,
    HoldoutMetrics,
    ImportanceRef,
    Interval,
    ModelMetadata,
    ThresholdMetrics,
    TrainingRef,
    artifact_path,
    feature_specs,
    metadata_json,
    metadata_path,
    runtime_libraries,
    sha256_file,
)
from app.ml.features import FEATURE_SCHEMA_VERSION, build_row, matrix
from app.ml.pipeline import PREPROCESSING_DESCRIPTION
from app.ml.scoring import Bands
from ml._stores import read_only_stores
from ml.candidates import (
    ALL_CANDIDATES,
    FOLDS,
    TIE_TOLERANCE,
    CvResult,
    cross_validate,
    new_pipeline,
    rule_v1_score,
    select,
)
from ml.dataset import DatasetError, TrainingSet
from ml.eda import load_training_set
from ml.evaluate import (
    BOOTSTRAP_RESAMPLES,
    bootstrap,
    brier,
    ranking,
    render_evaluation,
    write_figures,
)
from ml.importance import (
    REPEATS,
    coefficients,
    permutation_by_fold,
    render_importance,
)
from ml.threshold import AtThreshold, at_threshold, choose_threshold, rounded
from scripts._cli_core import CommandFailure, ExitCode, run_cli
from scripts._config import REPO_ROOT, SERVER_DIR

COMMAND: Final = "ml.train"
APP_NAME: Final = "datamind-ml-train"
SEED: Final = 20261223
TEST_SIZE: Final = 0.2
VERSION_SUFFIX: Final = "v1"
SLUG: Final = {
    "lr": "lr",
    "lr_balanced": "lr-balanced",
    "rf": "rf",
    "rf_balanced": "rf-balanced",
}
MODEL_TYPES: Final = {
    "lr": "LogisticRegression",
    "lr_balanced": "LogisticRegression",
    "rf": "RandomForestClassifier",
    "rf_balanced": "RandomForestClassifier",
}
STATEMENT: Final = (
    "Trained and evaluated on deterministic synthetic data (D8). The metrics do "
    "not estimate real-world performance; probabilities are not calibrated; the "
    "risk bands are operational categories."
)
SELECTION_RULE: Final = (
    "highest mean cross-validated PR-AUC among lr, lr_balanced, rf, rf_balanced; "
    f"a candidate within {TIE_TOLERANCE} of the best that comes earlier in that "
    "order (simpler model, unweighted before weighted) wins."
)
THRESHOLD_RULE: Final = (
    "the 4-decimal probability that maximises F1 on the out-of-fold predictions "
    "of the training split; ties go to the higher precision, then the higher "
    "threshold."
)
BAND_RULE: Final = "low: p < t/2; medium: t/2 <= p < t; high: p >= t."


@dataclass(frozen=True)
class Outcome:
    metadata: ModelMetadata
    cv: dict[str, CvResult]
    evaluation_md: str
    importance_md: str


def model_version(candidate: str, dataset_version: str) -> str:
    return f"churn-{SLUG[candidate]}-{dataset_version}-{VERSION_SUFFIX}"


def _metrics(m: AtThreshold) -> ThresholdMetrics:
    return ThresholdMetrics(
        accuracy=m.accuracy, precision=m.precision, recall=m.recall, f1=m.f1
    )


def _params(pipeline: Any) -> dict[str, str | int | float | bool | None]:
    raw = pipeline.named_steps["model"].get_params()
    return {
        k: v
        for k, v in sorted(raw.items())
        if v is None or isinstance(v, (str, int, float, bool))
    }


def _persist(pipeline: Any, artifacts_dir: Path, version: str) -> Path:
    """Write the Artifact atomically (temporary file, then rename)."""
    target = artifact_path(artifacts_dir, version)
    target.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=target.parent, delete=False) as tmp:
        tmp_path = Path(tmp.name)
    joblib.dump(pipeline, tmp_path, compress=3)
    tmp_path.replace(target)
    return target


def train(
    data: TrainingSet,
    artifacts_dir: Path,
    figures_dir: Path,
    *,
    seed: int = SEED,
    importance_repeats: int = REPEATS,
    bootstrap_resamples: int = BOOTSTRAP_RESAMPLES,
) -> Outcome:
    x_all = matrix([build_row(f) for f in data.facts])
    y_all = np.asarray(data.labels, dtype=np.int64)
    rule_all = np.asarray([rule_v1_score(f) for f in data.facts], dtype=np.float64)
    idx = np.arange(len(y_all))
    train_idx, test_idx = train_test_split(
        idx, test_size=TEST_SIZE, stratify=y_all, random_state=seed
    )
    x, y, rule = x_all[train_idx], y_all[train_idx], rule_all[train_idx]
    x_test, y_test = x_all[test_idx], y_all[test_idx]

    cv = cross_validate(x, y, rule, seed)
    thresholds = {name: choose_threshold(y, r.oof) for name, r in cv.items()}
    chosen = select(cv)
    bands = Bands.from_threshold(thresholds[chosen].threshold)

    final = new_pipeline(chosen, seed).fit(x, y)
    p_test = rounded(final.predict_proba(x_test)[:, 1])
    hold = at_threshold(y_test, p_test, bands.threshold, is_rounded=True)
    rank = ranking(y_test, p_test)
    ci = bootstrap(y_test, p_test, bands.threshold, seed, bootstrap_resamples)

    prior = new_pipeline("prior", seed).fit(x, y)
    baselines: dict[str, npt.NDArray[np.float64]] = {
        "prior": rounded(prior.predict_proba(x_test)[:, 1]),
        "rule_v1": rule_all[test_idx],
    }
    comparison = {
        chosen: _metrics(hold),
        **{
            n: _metrics(at_threshold(y_test, p, thresholds[n].threshold))
            for n, p in baselines.items()
        },
    }
    ranking_cmp = {
        chosen: rank,
        **{n: ranking(y_test, p) for n, p in baselines.items()},
    }

    importance = permutation_by_fold(x, y, chosen, seed, importance_repeats)
    coefs = coefficients(final)

    version = model_version(chosen, data.snapshot.dataset_version)
    target = _persist(final, artifacts_dir, version)
    s = data.snapshot
    metadata = ModelMetadata(
        schema_id=METADATA_SCHEMA,
        model_version=version,
        trained_at=datetime.now(timezone.utc).replace(microsecond=0).isoformat(),
        synthetic_data=True,
        statement=STATEMENT,
        dataset=DatasetRef(
            dataset_version=s.dataset_version,
            dataset_checksum=s.dataset_checksum,
            generator_version=s.generator_version,
            dataset_seed=s.seed,
            as_of_date=s.as_of_date.isoformat(),
            snapshot_date=s.snapshot_date.isoformat(),
        ),
        training=TrainingRef(
            seed=seed,
            eligible=len(y_all),
            positives=int(y_all.sum()),
            train_size=len(y),
            test_size=len(y_test),
            train_positives=int(y.sum()),
            train_negatives=int(len(y) - y.sum()),
            test_positives=int(y_test.sum()),
            test_negatives=int(len(y_test) - y_test.sum()),
            cv_folds=FOLDS,
            split=f"stratified train_test_split, test_size={TEST_SIZE}, "
            f"random_state={seed}, by customer",
            selection_metric="average_precision",
            selection_rule=SELECTION_RULE,
            threshold_rule=THRESHOLD_RULE,
        ),
        feature_schema_version=FEATURE_SCHEMA_VERSION,
        features=feature_specs(),
        preprocessing=PREPROCESSING_DESCRIPTION,
        model_type=MODEL_TYPES[chosen],
        candidate=chosen,
        estimator_params=_params(final),
        libraries=runtime_libraries(),
        cv_metrics={
            name: CvSummary(
                pr_auc_mean=cv[name].pr_auc_mean,
                pr_auc_std=cv[name].pr_auc_std,
                roc_auc_mean=cv[name].roc_auc_mean,
                roc_auc_std=cv[name].roc_auc_std,
                threshold=float(thresholds[name].threshold),
                at_threshold=_metrics(thresholds[name]),
            )
            for name in ALL_CANDIDATES
        },
        holdout_metrics=HoldoutMetrics(
            accuracy=hold.accuracy,
            precision=hold.precision,
            recall=hold.recall,
            f1=hold.f1,
            roc_auc=rank["roc_auc"],
            pr_auc=rank["pr_auc"],
            brier=brier(y_test, p_test),
            prevalence=float(y_test.mean()),
            ci95={k: Interval(low=lo, high=hi) for k, (lo, hi) in ci.items()},
            bootstrap_resamples=bootstrap_resamples,
        ),
        holdout_comparison=comparison,
        holdout_ranking_comparison=ranking_cmp,
        confusion_matrix=ConfusionMatrix(
            tn=hold.tn, fp=hold.fp, fn=hold.fn, tp=hold.tp
        ),
        bands=BandSpec(
            threshold=float(bands.threshold),
            medium_from=float(bands.medium_from),
            rule=BAND_RULE,
        ),
        feature_importance=ImportanceRef(
            method="permutation importance (average_precision), CV validation "
            f"folds, {importance_repeats} repeats",
            report="docs/ml/feature_importance.md",
            top_features=[it.name for it in importance[:5]],
        ),
        artifact_file=ARTIFACT_FILE,
        artifact_sha256=sha256_file(target),
    )
    figures = write_figures(
        figures_dir,
        y_test,
        {chosen: p_test, "rule_v1": baselines["rule_v1"]},
        chosen,
    )
    return Outcome(
        metadata=metadata,
        cv=cv,
        evaluation_md=render_evaluation(metadata, cv, figures),
        importance_md=render_importance(
            metadata, importance, coefs, importance_repeats
        ),
    )


def _write(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(text.encode("utf-8"))


def write_outputs(outcome: Outcome, models_dir: Path, docs_dir: Path) -> None:
    meta = outcome.metadata
    _write(metadata_path(models_dir, meta.model_version), metadata_json(meta))
    _write(docs_dir / "evaluation.md", outcome.evaluation_md)
    _write(docs_dir / "feature_importance.md", outcome.importance_md)


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="python -m ml.train")
    parser.add_argument("--profile", choices=("dev", "test"), default="dev")
    parser.add_argument("--docs-dir", type=Path, default=REPO_ROOT / "docs" / "ml")
    parser.add_argument(
        "--models-dir", type=Path, default=SERVER_DIR / "models" / "churn"
    )
    parser.add_argument(
        "--artifacts-dir", type=Path, default=SERVER_DIR / ".artifacts" / "churn"
    )
    return parser


def main(
    argv: Sequence[str] | None = None, *, env: Mapping[str, str] | None = None
) -> int:
    args = build_parser().parse_args(argv)

    def body() -> int:
        with read_only_stores(args.profile, APP_NAME, env) as (_, conn, db):
            try:
                data = load_training_set(conn, db)
            except DatasetError as exc:
                raise CommandFailure(str(exc)) from None
        outcome = train(data, args.artifacts_dir, args.docs_dir / "figures")
        write_outputs(outcome, args.models_dir, args.docs_dir)
        meta = outcome.metadata
        h = meta.holdout_metrics
        print(f"model_version {meta.model_version}")
        print(f"artifact_sha256 {meta.artifact_sha256}")
        print(
            f"selected {meta.candidate}; threshold {meta.bands.threshold:.4f}; "
            f"holdout PR-AUC {h.pr_auc:.3f}, ROC-AUC {h.roc_auc:.3f}, F1 {h.f1:.3f}"
        )
        return int(ExitCode.OK)

    return run_cli(COMMAND, body)


if __name__ == "__main__":
    raise SystemExit(main())
