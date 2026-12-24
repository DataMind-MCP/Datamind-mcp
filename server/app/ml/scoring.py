"""Probability rounding, risk bands and ``will_churn`` (OD-P5-6, Requirement 12.4).

One definition for training reports, ``predict_churn`` and the Batch_Scorer:

* a probability is rounded once to 4 decimal places, half to even (the
  ``churn_predictions.churn_probability`` column is ``numeric(5,4)``);
* with the threshold ``t`` and ``medium_from = t / 2`` (rounded the same way),
  both stored in the Model_Metadata: ``high`` when ``p >= t``, ``medium`` when
  ``medium_from <= p < t``, otherwise ``low``;
* ``will_churn`` is ``p >= t``.

The bands are operational categories of a model trained on synthetic data; they
make no calibration claim.
"""

from __future__ import annotations

import math
from collections.abc import Iterable
from dataclasses import dataclass
from decimal import ROUND_HALF_EVEN, Decimal
from typing import Final, Literal

PLACES: Final = Decimal("0.0001")
ZERO: Final = Decimal("0.0000")
ONE: Final = Decimal("1.0000")
RiskBand = Literal["low", "medium", "high"]


def quantize_probability(value: float | Decimal) -> Decimal:
    """Round to 4 decimals, half to even, inside ``[0, 1]``."""
    if isinstance(value, float) and not math.isfinite(value):
        raise ValueError("probability is not finite")
    q = Decimal(value).quantize(PLACES, rounding=ROUND_HALF_EVEN)
    return min(ONE, max(ZERO, q))


@dataclass(frozen=True)
class Bands:
    threshold: Decimal
    medium_from: Decimal

    def __post_init__(self) -> None:
        for v in (self.threshold, self.medium_from):
            if v != quantize_probability(v):
                raise ValueError("band boundaries must be 4-decimal probabilities")
        if not ZERO < self.medium_from <= self.threshold <= ONE:
            raise ValueError("band boundaries out of order")

    @classmethod
    def from_threshold(cls, threshold: Decimal) -> Bands:
        t = quantize_probability(threshold)
        return cls(t, quantize_probability(t / 2))

    def risk(self, probability: Decimal) -> RiskBand:
        if probability >= self.threshold:
            return "high"
        if probability >= self.medium_from:
            return "medium"
        return "low"

    def will_churn(self, probability: Decimal) -> bool:
        return probability >= self.threshold


@dataclass(frozen=True)
class Score:
    probability: Decimal
    risk: RiskBand
    will_churn: bool


def score(probabilities: Iterable[float], bands: Bands) -> list[Score]:
    out: list[Score] = []
    for p in probabilities:
        q = quantize_probability(float(p))
        out.append(Score(q, bands.risk(q), bands.will_churn(q)))
    return out
