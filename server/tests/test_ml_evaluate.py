"""P5-05: holdout metrics, bootstrap intervals and figures (no database)."""

from __future__ import annotations

from decimal import Decimal
from pathlib import Path

import numpy as np

from ml.evaluate import bootstrap, brier, ranking, write_figures
from ml.threshold import at_threshold


def _data() -> tuple[np.ndarray, np.ndarray]:
    rng = np.random.default_rng(1)
    y = (rng.random(200) < 0.2).astype(np.int64)
    p = np.clip(y * 0.4 + rng.random(200) * 0.6, 0, 1).round(4)
    return y, p


def test_bootstrap_intervals_contain_the_point_estimate() -> None:
    y, p = _data()
    ci = bootstrap(y, p, Decimal("0.5000"), seed=3, resamples=200)
    point = at_threshold(y, p, Decimal("0.5000"))
    assert ci["f1"][0] <= point.f1 <= ci["f1"][1]
    assert set(ci) == {"accuracy", "precision", "recall", "f1", "roc_auc", "pr_auc"}
    assert bootstrap(y, p, Decimal("0.5000"), seed=3, resamples=200) == ci


def test_ranking_and_brier() -> None:
    y, p = _data()
    r = ranking(y, p)
    assert 0.5 < r["roc_auc"] <= 1 and 0 < r["pr_auc"] <= 1
    assert brier([0, 1], [0.0, 1.0]) == 0.0 and brier([0, 1], [1.0, 0.0]) == 1.0


def test_figures_are_byte_stable_svg(tmp_path: Path) -> None:
    y, p = _data()
    curves = {"model": p, "rule_v1": np.where(p > 0.5, 1.0, 0.0)}
    names = write_figures(tmp_path / "a", y, curves, "model")
    write_figures(tmp_path / "b", y, curves, "model")
    assert names == ["roc.svg", "pr.svg", "reliability.svg"]
    for name in names:
        first = (tmp_path / "a" / name).read_bytes()
        assert first == (tmp_path / "b" / name).read_bytes()
        assert first.lstrip().startswith(b"<?xml") and b"synthetic" in first
