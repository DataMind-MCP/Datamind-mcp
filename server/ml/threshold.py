"""P5-04: decision threshold on out-of-fold predictions (OD-P5-6).

The threshold maximises F1 on the out-of-fold probabilities of the training
split, after rounding them exactly as serving does (4 decimals, half to even).
Ties go to the higher precision, then the higher threshold. The bands follow
from it (``app.ml.scoring.Bands.from_threshold``). The holdout is never used.
"""

from __future__ import annotations

from dataclasses import dataclass
from decimal import Decimal

import numpy as np
import numpy.typing as npt

from app.ml.scoring import quantize_probability


@dataclass(frozen=True)
class AtThreshold:
    threshold: Decimal
    accuracy: float
    precision: float
    recall: float
    f1: float
    tn: int
    fp: int
    fn: int
    tp: int


def rounded(p: npt.ArrayLike) -> npt.NDArray[np.float64]:
    values = np.asarray(p, dtype=np.float64)
    return np.array([float(quantize_probability(float(v))) for v in values])


def at_threshold(
    y: npt.ArrayLike,
    p: npt.ArrayLike,
    threshold: Decimal,
    *,
    is_rounded: bool = False,
) -> AtThreshold:
    """Metrics with ``p`` rounded to 4 decimals and positive when ``p >= t``."""
    truth = np.asarray(y, dtype=np.int64)
    q = np.asarray(p, dtype=np.float64) if is_rounded else rounded(p)
    pred = q >= float(threshold)
    tp = int(np.sum(pred & (truth == 1)))
    fp = int(np.sum(pred & (truth == 0)))
    fn = int(np.sum(~pred & (truth == 1)))
    tn = int(np.sum(~pred & (truth == 0)))
    precision = tp / (tp + fp) if tp + fp else 0.0
    recall = tp / (tp + fn) if tp + fn else 0.0
    f1 = 2 * precision * recall / (precision + recall) if precision + recall else 0.0
    return AtThreshold(
        threshold, (tp + tn) / len(truth), precision, recall, f1, tn, fp, fn, tp
    )


def choose_threshold(y: npt.ArrayLike, p: npt.ArrayLike) -> AtThreshold:
    q = rounded(p)
    candidates = sorted({Decimal(f"{v:.4f}") for v in q if v > 0})
    if not candidates:
        raise ValueError("no positive probability to threshold")
    best: AtThreshold | None = None
    for t in candidates:
        m = at_threshold(y, q, t, is_rounded=True)
        if best is None or (m.f1, m.precision, m.threshold) > (
            best.f1,
            best.precision,
            best.threshold,
        ):
            best = m
    assert best is not None
    return best
