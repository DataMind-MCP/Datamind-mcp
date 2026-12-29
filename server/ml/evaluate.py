"""P5-05: holdout evaluation, bootstrap intervals, curves and the report.

The holdout split is scored once, by the final model, after selection and the
threshold are fixed on the training split. Threshold metrics use the serving
rounding (4 decimals). Figures are SVG text written with a fixed hash salt and
no date, so a rerun with the same data writes the same bytes.
"""

from __future__ import annotations

import io
from collections.abc import Mapping, Sequence
from decimal import Decimal
from pathlib import Path
from typing import Final

import matplotlib
import numpy as np
import numpy.typing as npt
from matplotlib.figure import Figure
from sklearn.calibration import calibration_curve
from sklearn.metrics import (
    average_precision_score,
    brier_score_loss,
    precision_recall_curve,
    roc_auc_score,
    roc_curve,
)

from app.ml.artifact import ModelMetadata
from ml.candidates import DESCRIPTIONS, CvResult
from ml.threshold import at_threshold

BOOTSTRAP_RESAMPLES: Final = 2000
CI_METRICS: Final = ("accuracy", "precision", "recall", "f1", "roc_auc", "pr_auc")
SYNTHETIC: Final = (
    "**All data is synthetic (D8).** The model was trained and evaluated on a "
    "deterministic synthetic dataset; no figure here estimates real-world churn "
    "or real-world model performance, and the probabilities are not calibrated "
    "claims."
)


def ranking(y: npt.ArrayLike, p: npt.ArrayLike) -> dict[str, float]:
    return {
        "roc_auc": float(roc_auc_score(y, p)),
        "pr_auc": float(average_precision_score(y, p)),
    }


def bootstrap(
    y: npt.NDArray[np.int64],
    p: npt.NDArray[np.float64],
    threshold: Decimal,
    seed: int,
    resamples: int = BOOTSTRAP_RESAMPLES,
) -> dict[str, tuple[float, float]]:
    """Percentile 95% intervals; resamples with a single class are redrawn."""
    rng = np.random.default_rng(seed)
    values: dict[str, list[float]] = {m: [] for m in CI_METRICS}
    n = len(y)
    while len(values["f1"]) < resamples:
        idx = rng.integers(0, n, size=n)
        yy, pp = y[idx], p[idx]
        if yy.min() == yy.max():
            continue
        m = at_threshold(yy, pp, threshold, is_rounded=True)
        r = ranking(yy, pp)
        for key, v in (
            ("accuracy", m.accuracy),
            ("precision", m.precision),
            ("recall", m.recall),
            ("f1", m.f1),
            ("roc_auc", r["roc_auc"]),
            ("pr_auc", r["pr_auc"]),
        ):
            values[key].append(v)
    return {
        k: (float(np.percentile(v, 2.5)), float(np.percentile(v, 97.5)))
        for k, v in values.items()
    }


def brier(y: npt.ArrayLike, p: npt.ArrayLike) -> float:
    return float(brier_score_loss(y, p))


def _save(fig: Figure, path: Path) -> None:
    buffer = io.StringIO()
    fig.savefig(buffer, format="svg", metadata={"Date": None})
    # LF on every platform, so the bytes do not depend on the OS.
    path.write_bytes(buffer.getvalue().encode("utf-8"))


def write_figures(
    out_dir: Path,
    y: npt.NDArray[np.int64],
    curves: Mapping[str, npt.NDArray[np.float64]],
    model_label: str,
) -> list[str]:
    """``roc.svg``, ``pr.svg`` and ``reliability.svg`` for the holdout split."""
    matplotlib.use("Agg")  # files only, no display
    import matplotlib.pyplot as plt

    plt.rcParams["svg.hashsalt"] = "datamind-phase5"
    out_dir.mkdir(parents=True, exist_ok=True)
    prevalence = float(np.mean(y))

    fig, ax = plt.subplots(figsize=(5, 5))
    for label, p in curves.items():
        fpr, tpr, _ = roc_curve(y, p)
        ax.plot(fpr, tpr, label=f"{label} (AUC {roc_auc_score(y, p):.3f})")
    ax.plot([0, 1], [0, 1], linestyle=":", color="grey", label="chance")
    ax.set(xlabel="False positive rate", ylabel="True positive rate")
    ax.set_title(f"ROC, holdout, synthetic data: {model_label}", fontsize=9)
    ax.legend(fontsize=8)
    _save(fig, out_dir / "roc.svg")

    fig, ax = plt.subplots(figsize=(5, 5))
    for label, p in curves.items():
        precision, recall, _ = precision_recall_curve(y, p)
        ap = average_precision_score(y, p)
        ax.step(recall, precision, where="post", label=f"{label} (AP {ap:.3f})")
    ax.axhline(prevalence, linestyle=":", color="grey", label="prevalence")
    ax.set(xlabel="Recall", ylabel="Precision", ylim=(0, 1.02))
    ax.set_title(
        f"Precision-recall, holdout, synthetic data: {model_label}", fontsize=9
    )
    ax.legend(fontsize=8)
    _save(fig, out_dir / "pr.svg")

    fig, ax = plt.subplots(figsize=(5, 5))
    model_p = curves[model_label]
    frac, mean_p = calibration_curve(y, model_p, n_bins=5, strategy="quantile")
    ax.plot(mean_p, frac, marker="o", label=model_label)
    ax.plot([0, 1], [0, 1], linestyle=":", color="grey", label="ideal")
    ax.set(xlabel="Mean predicted probability", ylabel="Observed churn share")
    ax.set_title("Reliability (5 quantile bins), holdout, synthetic data", fontsize=9)
    ax.legend(fontsize=8)
    _save(fig, out_dir / "reliability.svg")
    plt.close("all")
    return ["roc.svg", "pr.svg", "reliability.svg"]


def _f(v: float) -> str:
    return f"{v:.3f}"


def render_evaluation(
    meta: ModelMetadata,
    cv: Mapping[str, CvResult],
    figures: Sequence[str],
) -> str:
    tr, h, cm, b = (
        meta.training,
        meta.holdout_metrics,
        meta.confusion_matrix,
        meta.bands,
    )
    lines = [
        "# Churn model evaluation (P5-03 to P5-05)",
        "",
        SYNTHETIC,
        "",
        f"Generated by `python -m ml.train --profile dev`. Model version "
        f"`{meta.model_version}`; dataset `{meta.dataset.dataset_version}` "
        f"(checksum `{meta.dataset.dataset_checksum[:12]}...`); snapshot `T` = "
        f"`{meta.dataset.snapshot_date}`, as-of `A` = `{meta.dataset.as_of_date}`; "
        f"Feature_Schema `{meta.feature_schema_version}`; seed `{tr.seed}`.",
        "",
        "## 1. Data and split",
        "",
        f"- Eligible customers at `T`: {tr.eligible}; positives {tr.positives} "
        f"({100 * tr.positives / tr.eligible:.2f}%).",
        f"- Split: {tr.split}.",
        f"- Training split: {tr.train_size} ({tr.train_positives} positive, "
        f"{tr.train_negatives} negative). Holdout: {tr.test_size} "
        f"({tr.test_positives} positive, {tr.test_negatives} negative).",
        f"- Cross-validation: stratified {tr.cv_folds}-fold on the training split "
        "only, same seed; every fold refits the whole pipeline (preprocessing "
        "included) on its own training rows.",
        "",
        "## 2. Candidates and cross-validation (training split only)",
        "",
        "PR-AUC (average precision) and ROC-AUC: mean and standard deviation over "
        "the folds. Threshold metrics: pooled out-of-fold probabilities at each "
        "candidate's own F1-maximising threshold (rounded as in serving).",
        "",
        "| Candidate | Model | PR-AUC | ROC-AUC | Threshold | Accuracy | Precision "
        "| Recall | F1 |",
        "|---|---|---|---|---:|---:|---:|---:|---:|",
    ]
    for name, s in meta.cv_metrics.items():
        a = s.at_threshold
        lines.append(
            f"| `{name}` | {DESCRIPTIONS[name]} | {_f(s.pr_auc_mean)} ± "
            f"{_f(s.pr_auc_std)} | {_f(s.roc_auc_mean)} ± {_f(s.roc_auc_std)} | "
            f"{s.threshold:.4f} | {_f(a.accuracy)} | {_f(a.precision)} | "
            f"{_f(a.recall)} | {_f(a.f1)} |"
        )
    folds = ", ".join(_f(v) for v in cv[meta.candidate].pr_auc)
    lines += [
        "",
        f"Per-fold PR-AUC of the selected candidate `{meta.candidate}`: {folds}.",
        "",
        "## 3. Selection, class imbalance and threshold (P5-04)",
        "",
        f"- Rule: {tr.selection_rule}",
        f"- Selected: `{meta.candidate}` ({meta.model_type}).",
        "- Class imbalance: each model family was run with and without class "
        "weighting (`balanced`, `balanced_subsample`); the comparison is the table "
        "above. No resampling library is used (OD-P5-4).",
        f"- Threshold: {tr.threshold_rule} Result: `t` = {b.threshold:.4f}.",
        f"- Bands (OD-P5-6): {b.rule} Here: low below {b.medium_from:.4f}, medium "
        f"from {b.medium_from:.4f} to below {b.threshold:.4f}, high from "
        f"{b.threshold:.4f}. These are operational categories from a model trained "
        "on synthetic data, not calibrated risk levels.",
        "",
        "## 4. Holdout results (used once)",
        "",
        f"The final pipeline was refitted on the whole training split and scored "
        f"the {tr.test_size} holdout customers once. 95% intervals: percentile "
        f"bootstrap over {h.bootstrap_resamples} resamples of the holdout (seed "
        f"`{tr.seed}`). With {tr.test_positives} positives the intervals are wide.",
        "",
        "| Metric | Value | 95% interval |",
        "|---|---:|---|",
    ]
    for key in CI_METRICS:
        ci = h.ci95[key]
        lines.append(
            f"| {key} | {_f(getattr(h, key))} | {_f(ci.low)} to {_f(ci.high)} |"
        )
    lines += [
        f"| Brier score | {h.brier:.4f} | not bootstrapped |",
        f"| Prevalence (holdout) | {_f(h.prevalence)} | |",
        "",
        f"Confusion matrix at `t` = {b.threshold:.4f} (rows: actual, columns: "
        "predicted):",
        "",
        "| | Predicted 0 | Predicted 1 |",
        "|---|---:|---:|",
        f"| Actual 0 | {cm.tn} | {cm.fp} |",
        f"| Actual 1 | {cm.fn} | {cm.tp} |",
        "",
        "Baselines on the same holdout (prior fitted on the training split; Rule_V1 "
        "recomputed at `T`; each at its own out-of-fold F1 threshold):",
        "",
        "| Model | PR-AUC | ROC-AUC | Accuracy | Precision | Recall | F1 |",
        "|---|---:|---:|---:|---:|---:|---:|",
    ]
    for name, m in meta.holdout_comparison.items():
        r = meta.holdout_ranking_comparison[name]
        lines.append(
            f"| `{name}` | {_f(r['pr_auc'])} | {_f(r['roc_auc'])} | "
            f"{_f(m.accuracy)} | {_f(m.precision)} | {_f(m.recall)} | {_f(m.f1)} |"
        )
    lines += [
        "",
        "## 5. Curves",
        "",
        *(f"![{name}](figures/{name})" for name in figures),
        "",
        "The reliability curve and the Brier score are evidence only; no "
        "calibration claim is made.",
        "",
        "## 6. Limitations",
        "",
        "- Synthetic data from one generator and one snapshot (OD-P5-14); the "
        "generator's latent risk is not observable, so behaviour is a noisy "
        "proxy.",
        "- The generator cancels subscriptions only at renewal points, so the "
        "time to the next renewal (`days_to_renewal`) carries much of the signal. "
        "That is a property of this dataset, not a general finding.",
        f"- {tr.test_positives} positives in the holdout: every holdout metric has "
        "a wide interval.",
        "- Customers who signed up within 30 days of `A` are scored at serving "
        "time although no training customer had so little history (OD-P5-13).",
        "- The probabilities are not calibrated; the bands are operational "
        "categories.",
        "",
    ]
    return "\n".join(lines)
