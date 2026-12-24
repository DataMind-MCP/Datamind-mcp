"""P5-03 / P5-04: candidate models and cross-validation (OD-P5-4, OD-P5-5).

Candidates: the prior-rate baseline, Rule_V1 at ``T`` (a fixed comparison
score), Logistic Regression and Random Forest, each with and without class
weighting (the class-imbalance experiment of P5-04). XGBoost is deferred.

Cross-validation runs on the training split only: stratified 5-fold with the
fixed seed. Every fold clones the full pipeline (preprocessing included) and
fits it on the fold's training rows only (D8 control 4). The out-of-fold
probabilities are kept for threshold selection.
"""

from __future__ import annotations

from collections.abc import Callable, Sequence
from dataclasses import dataclass
from typing import Any, Final

import numpy as np
import numpy.typing as npt
from sklearn.base import clone
from sklearn.dummy import DummyClassifier
from sklearn.ensemble import RandomForestClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import average_precision_score, roc_auc_score
from sklearn.model_selection import StratifiedKFold

from app.domain.status_rules import last_login_days, rule_v1, usage_score
from app.ml.facts import CustomerFacts
from app.ml.pipeline import make_pipeline

FOLDS: Final = 5
TIE_TOLERANCE: Final = 0.005
RULE_SCORE: Final = {"high": 1.0, "medium": 0.5, "low": 0.0}
Array = npt.NDArray[np.float64]


def _estimators(seed: int) -> dict[str, Callable[[], Any]]:
    return {
        "prior": lambda: DummyClassifier(strategy="prior"),
        "lr": lambda: LogisticRegression(max_iter=2000, C=1.0),
        "lr_balanced": lambda: LogisticRegression(
            max_iter=2000, C=1.0, class_weight="balanced"
        ),
        "rf": lambda: RandomForestClassifier(
            n_estimators=300,
            min_samples_leaf=5,
            max_features="sqrt",
            random_state=seed,
            n_jobs=1,
        ),
        "rf_balanced": lambda: RandomForestClassifier(
            n_estimators=300,
            min_samples_leaf=5,
            max_features="sqrt",
            class_weight="balanced_subsample",
            random_state=seed,
            n_jobs=1,
        ),
    }


# Selection order: simpler first (Requirement 8.3 tie-break).
ML_CANDIDATES: Final = ("lr", "lr_balanced", "rf", "rf_balanced")
BASELINES: Final = ("prior", "rule_v1")
ALL_CANDIDATES: Final = BASELINES + ML_CANDIDATES
DESCRIPTIONS: Final = {
    "prior": "DummyClassifier(strategy='prior'): the training positive rate",
    "rule_v1": "Rule_V1 at T (high 1.0, medium 0.5, low 0.0); not fitted",
    "lr": "LogisticRegression(lbfgs, C=1.0, max_iter=2000)",
    "lr_balanced": "LogisticRegression(lbfgs, C=1.0, max_iter=2000, "
    "class_weight='balanced')",
    "rf": "RandomForestClassifier(300 trees, min_samples_leaf=5, "
    "max_features='sqrt')",
    "rf_balanced": "RandomForestClassifier(300 trees, min_samples_leaf=5, "
    "max_features='sqrt', class_weight='balanced_subsample')",
}


def new_pipeline(candidate: str, seed: int) -> Any:
    return make_pipeline(_estimators(seed)[candidate]())


def rule_v1_score(facts: CustomerFacts) -> float:
    """Rule_V1 recomputed from the facts at their cut-off (comparison only)."""
    acc = facts.activity.events
    lld = last_login_days(facts.cutoff, acc.last_login, facts.created_at)
    return RULE_SCORE[rule_v1(lld, acc.support_90, usage_score(acc.usage_points))]


@dataclass(frozen=True)
class CvResult:
    candidate: str
    oof: Array  # out-of-fold probability per training row
    pr_auc: tuple[float, ...]  # per fold
    roc_auc: tuple[float, ...]

    @property
    def pr_auc_mean(self) -> float:
        return float(np.mean(self.pr_auc))

    @property
    def pr_auc_std(self) -> float:
        return float(np.std(self.pr_auc, ddof=1))

    @property
    def roc_auc_mean(self) -> float:
        return float(np.mean(self.roc_auc))

    @property
    def roc_auc_std(self) -> float:
        return float(np.std(self.roc_auc, ddof=1))


def folds(y: npt.NDArray[np.int64], seed: int) -> list[tuple[Any, Any]]:
    splitter = StratifiedKFold(n_splits=FOLDS, shuffle=True, random_state=seed)
    return list(splitter.split(np.zeros(len(y)), y))


def cross_validate(
    x: Array,
    y: npt.NDArray[np.int64],
    rule_scores: Array,
    seed: int,
    candidates: Sequence[str] = ALL_CANDIDATES,
) -> dict[str, CvResult]:
    splits = folds(y, seed)
    results: dict[str, CvResult] = {}
    for name in candidates:
        oof = np.zeros(len(y), dtype=np.float64)
        pr: list[float] = []
        roc: list[float] = []
        for train_idx, val_idx in splits:
            if name == "rule_v1":
                p = rule_scores[val_idx]
            else:
                model = clone(new_pipeline(name, seed)).fit(x[train_idx], y[train_idx])
                p = model.predict_proba(x[val_idx])[:, 1]
            oof[val_idx] = p
            pr.append(float(average_precision_score(y[val_idx], p)))
            roc.append(float(roc_auc_score(y[val_idx], p)))
        results[name] = CvResult(name, oof, tuple(pr), tuple(roc))
    return results


def select(results: dict[str, CvResult]) -> str:
    """Best mean CV PR-AUC among the ML candidates; near-ties go to the simpler."""
    best = max(results[c].pr_auc_mean for c in ML_CANDIDATES)
    for name in ML_CANDIDATES:
        if results[name].pr_auc_mean >= best - TIE_TOLERANCE:
            return name
    raise AssertionError("unreachable")
