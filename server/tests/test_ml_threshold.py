"""P5-04: threshold selection with the serving rounding (no database)."""

from __future__ import annotations

from decimal import Decimal

import pytest

from ml.threshold import at_threshold, choose_threshold, rounded


def test_at_threshold_counts_with_serving_rounding() -> None:
    y = [0, 1, 0, 1]
    m = at_threshold(y, [0.1, 0.4999, 0.50004, 0.9], Decimal("0.5000"))
    # 0.50004 rounds to 0.5000 and so counts as positive; 0.4999 does not.
    assert (m.tn, m.fp, m.fn, m.tp) == (1, 1, 1, 1)
    assert m.precision == 0.5 and m.recall == 0.5 and m.accuracy == 0.5


def test_choose_threshold_maximises_f1_then_precision() -> None:
    y = [0, 1, 0, 1, 0]
    p = [0.1, 0.8, 0.3, 0.6, 0.7]
    best = choose_threshold(y, p)
    assert best.threshold == Decimal("0.6000") and best.f1 == pytest.approx(0.8)
    tie = choose_threshold([1, 0, 1], [0.9, 0.5, 0.2])
    # t=0.2 (F1 0.8, precision 0.667) beats t=0.9 (F1 0.667).
    assert tie.threshold == Decimal("0.2000")
    with pytest.raises(ValueError):
        choose_threshold([0, 1], [0.0, 0.0])


def test_equal_f1_goes_to_higher_precision_then_higher_threshold() -> None:
    # t=0.4: tp 2, fp 2 (F1 0.667, precision 0.5); t=0.7: tp 1, fp 0 (F1 0.667,
    # precision 1.0) -> precision decides.
    best = choose_threshold([1, 0, 1, 0], [0.7, 0.4, 0.4, 0.4])
    assert best.threshold == Decimal("0.7000") and best.precision == 1.0


def test_rounded_matches_the_serving_rule() -> None:
    # The float 0.12345 is slightly above ...45, so it rounds up.
    assert rounded([0.123449, 0.12345, 1.2, -0.1]).tolist() == [
        0.1234,
        0.1235,
        1.0,
        0.0,
    ]
