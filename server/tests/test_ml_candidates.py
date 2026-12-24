"""P5-03: candidates, cross-validation and selection (no database)."""

from __future__ import annotations

from datetime import timedelta

import numpy as np
import pytest

from ml.candidates import (
    ALL_CANDIDATES,
    BASELINES,
    FOLDS,
    ML_CANDIDATES,
    CvResult,
    cross_validate,
    folds,
    new_pipeline,
    rule_v1_score,
    select,
)
from tests.ml_factories import T, facts


def _cv(pr: dict[str, float]) -> dict[str, CvResult]:
    return {n: CvResult(n, np.zeros(1), (v, v), (0.5, 0.5)) for n, v in pr.items()}


def test_selection_prefers_simpler_within_tolerance() -> None:
    near = _cv({"lr": 0.400, "lr_balanced": 0.390, "rf": 0.404, "rf_balanced": 0.3})
    assert select(near) == "lr"
    clear = _cv({"lr": 0.400, "lr_balanced": 0.390, "rf": 0.406, "rf_balanced": 0.3})
    assert select(clear) == "rf"
    apart = _cv({"lr": 0.300, "lr_balanced": 0.310, "rf": 0.2, "rf_balanced": 0.2})
    assert select(apart) == "lr_balanced"  # 0.010 apart: weighting wins
    close = _cv({"lr": 0.306, "lr_balanced": 0.310, "rf": 0.2, "rf_balanced": 0.2})
    assert select(close) == "lr"  # 0.004 apart: the unweighted model wins


def test_candidate_set_has_no_xgboost_and_baselines_are_never_selected() -> None:
    assert ALL_CANDIDATES == BASELINES + ML_CANDIDATES
    assert BASELINES == ("prior", "rule_v1")
    assert not [c for c in ALL_CANDIDATES if "xgb" in c]
    cv = _cv({"prior": 0.9, "rule_v1": 0.9, "lr": 0.1, "lr_balanced": 0.1})
    cv.update(_cv({"rf": 0.1, "rf_balanced": 0.1}))
    assert select(cv) == "lr"


def test_rule_v1_score_is_recomputed_at_the_cutoff() -> None:
    quiet = facts()  # no login: last_login_days from signup, far above 30
    assert rule_v1_score(quiet) == 1.0
    busy = facts(
        events=[("login", T - timedelta(days=1))]
        + [("page_view", T - timedelta(days=d % 20)) for d in range(80)]
    )
    assert rule_v1_score(busy) == 0.0


def test_cross_validation_keeps_folds_stratified_and_out_of_fold() -> None:
    rng = np.random.default_rng(5)
    n = 100
    x = rng.normal(size=(n, 22))
    x[:, :3] = rng.integers(0, 3, size=(n, 3))
    y = (x[:, 9] + rng.normal(scale=0.5, size=n) > 0.8).astype(np.int64)
    rule = rng.random(n)
    splits = folds(y, 11)
    assert len(splits) == FOLDS
    seen = np.concatenate([v for _, v in splits])
    assert sorted(seen.tolist()) == list(range(n))
    for train_idx, val_idx in splits:
        assert not set(train_idx) & set(val_idx)
        assert y[val_idx].sum() in (y.sum() // FOLDS, y.sum() // FOLDS + 1)
    out = cross_validate(x, y, rule, 11, candidates=("prior", "rule_v1", "lr"))
    assert set(out) == {"prior", "rule_v1", "lr"}
    assert np.array_equal(out["rule_v1"].oof, rule)
    assert len(out["lr"].pr_auc) == FOLDS and out["lr"].roc_auc_mean > 0.7
    assert out["prior"].roc_auc_mean == pytest.approx(0.5)


@pytest.mark.parametrize("candidate", ["prior", *ML_CANDIDATES])
def test_every_candidate_is_a_full_pipeline(candidate: str) -> None:
    pipeline = new_pipeline(candidate, 1)
    assert [name for name, _ in pipeline.steps] == ["pre", "model"]
