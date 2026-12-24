"""P5-04 / P5-09: rounding, band boundaries and ``will_churn`` (no database)."""

from __future__ import annotations

from decimal import Decimal

import pytest

from app.ml.scoring import Bands, quantize_probability, score

D = Decimal


@pytest.mark.parametrize(
    ("value", "expected"),
    [
        (D("0.12345"), D("0.1234")),  # half to even
        (D("0.12355"), D("0.1236")),
        (D("0.99995"), D("1.0000")),
        (D("1.5"), D("1.0000")),
        (D("-0.1"), D("0.0000")),
        (0.25, D("0.2500")),
    ],
)
def test_quantize_probability(value: Decimal | float, expected: Decimal) -> None:
    assert quantize_probability(value) == expected


def test_non_finite_probability_is_refused() -> None:
    with pytest.raises(ValueError):
        quantize_probability(float("nan"))


def test_bands_from_threshold_round_half_to_even() -> None:
    assert Bands.from_threshold(D("0.1808")) == Bands(D("0.1808"), D("0.0904"))
    assert Bands.from_threshold(D("0.1807")).medium_from == D("0.0904")
    assert Bands.from_threshold(D("0.1805")).medium_from == D("0.0902")


@pytest.mark.parametrize(
    ("p", "risk", "will"),
    [
        ("0.0000", "low", False),
        ("0.0903", "low", False),
        ("0.0904", "medium", False),
        ("0.1807", "medium", False),
        ("0.1808", "high", True),
        ("1.0000", "high", True),
    ],
)
def test_band_edges(p: str, risk: str, will: bool) -> None:
    bands = Bands(D("0.1808"), D("0.0904"))
    assert bands.risk(D(p)) == risk and bands.will_churn(D(p)) is will


def test_score_rounds_once_then_bands() -> None:
    bands = Bands(D("0.1808"), D("0.0904"))
    # Rounded first (0.1808, 0.0904), then banded: serving and the batch agree.
    out = score([0.18075000000001, 0.0903999], bands)
    assert [(s.probability, s.risk, s.will_churn) for s in out] == [
        (D("0.1808"), "high", True),
        (D("0.0904"), "medium", False),
    ]


@pytest.mark.parametrize(
    ("threshold", "medium_from"),
    [("0.5", "0.6"), ("0", "0"), ("0.12345", "0.06"), ("1.1", "0.5")],
)
def test_invalid_bands_are_refused(threshold: str, medium_from: str) -> None:
    with pytest.raises(ValueError):
        Bands(D(threshold), D(medium_from))
