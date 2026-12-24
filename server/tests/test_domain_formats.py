"""Canonical formats and the numeric policy (design 8.2, 8.7, task 8.5)."""

from __future__ import annotations

import decimal
import json
from collections.abc import Iterator
from datetime import date, datetime, timedelta, timezone
from decimal import ROUND_HALF_UP, Decimal

import pytest

from app.domain.formats import (
    canonical_json,
    csv_row,
    div_round_half_even,
    event_line,
    fmt_date,
    fmt_money,
    fmt_ts,
    fmt_ts_ms,
    ms_from_ts,
    parse_money,
    parse_ts,
    quantize_money,
)


@pytest.fixture
def hostile_context() -> Iterator[None]:
    """A global decimal context that rounds differently and with low precision."""
    with decimal.localcontext() as ctx:
        ctx.rounding = ROUND_HALF_UP
        ctx.prec = 5
        yield


@pytest.mark.parametrize(
    ("value", "expected"),
    [
        ("0.125", "0.12"),
        ("0.135", "0.14"),
        ("2.675", "2.68"),
        ("2.665", "2.66"),
        ("1.005", "1.00"),
    ],
)
def test_half_even_regardless_of_global_context(
    hostile_context: None, value: str, expected: str
) -> None:
    assert fmt_money(quantize_money(Decimal(value))) == expected


def test_fmt_money_never_rounds_and_refuses_floats() -> None:
    assert fmt_money(Decimal("1234.5")) == "1234.50"
    assert fmt_money(Decimal("100")) == "100.00"
    assert fmt_money(Decimal("1E+2")) == "100.00"
    with pytest.raises(ValueError):
        fmt_money(Decimal("1.005"))
    with pytest.raises(TypeError):
        fmt_money(1.5)  # type: ignore[arg-type]
    with pytest.raises(TypeError):
        quantize_money(0.1)  # type: ignore[arg-type]
    with pytest.raises(ValueError):
        fmt_money(Decimal("NaN"))


def test_every_cent_value_round_trips_through_text_and_json() -> None:
    for cents in range(0, 2_000_001):
        text = f"{cents // 100}.{cents % 100:02d}"
        value = parse_money(text)
        assert fmt_money(value) == text
        if cents % 997 == 0:
            parsed = json.loads(canonical_json({"amount": value}), parse_float=Decimal)
            assert fmt_money(parsed["amount"]) == text


@pytest.mark.parametrize(
    "text", ["1.5", "1.500", ".50", "1,00", "-1.00", "1e2", "١.٠٠"]
)
def test_parse_money_is_strict(text: str) -> None:
    with pytest.raises(ValueError):
        parse_money(text)


@pytest.mark.parametrize(
    ("n", "d", "expected"),
    [
        (1, 2, 0),
        (3, 2, 2),
        (5, 2, 2),
        (7, 2, 4),
        (2, 3, 1),
        (1, 3, 0),
        (0, 7, 0),
        (10, 4, 2),
    ],
)
def test_div_round_half_even(n: int, d: int, expected: int) -> None:
    assert div_round_half_even(n, d) == expected


def test_div_round_half_even_refuses_bad_input() -> None:
    with pytest.raises(ValueError):
        div_round_half_even(1, 0)
    with pytest.raises(TypeError):
        div_round_half_even(1.0, 2)  # type: ignore[arg-type]


def test_timestamps() -> None:
    ts = datetime(2026, 3, 4, 5, 6, 7, 89000, tzinfo=timezone.utc)
    assert fmt_ts(ts) == "2026-03-04T05:06:07.089Z"
    plus2 = ts.astimezone(timezone(timedelta(hours=2)))
    assert fmt_ts(plus2) == "2026-03-04T05:06:07.089Z"
    assert parse_ts("2026-03-04T05:06:07.089Z") == ts
    assert fmt_ts_ms(ms_from_ts(ts)) == "2026-03-04T05:06:07.089Z"
    assert fmt_ts_ms(0) == "1970-01-01T00:00:00.000Z"
    with pytest.raises(ValueError):
        fmt_ts(ts.replace(microsecond=89001))
    with pytest.raises(TypeError):
        fmt_ts(datetime(2026, 1, 1))
    for bad in (
        "2026-03-04T05:06:07Z",
        "2026-03-04 05:06:07.089Z",
        "2026-03-04T05:06:07.089",
    ):
        with pytest.raises(ValueError):
            parse_ts(bad)
    assert fmt_date(date(2028, 2, 29)) == "2028-02-29"


def test_csv_rows() -> None:
    assert csv_row(["a", None, "b"]) == "a,,b\n"
    assert (
        csv_row(["x,y", 'say "hi"', "line\nbreak"])
        == '"x,y","say ""hi""","line\nbreak"\n'
    )
    with pytest.raises(ValueError):
        csv_row([""])
    with pytest.raises(TypeError):
        csv_row([1])  # type: ignore[list-item]


def test_canonical_json() -> None:
    obj = {"b": 1, "a": {"z": None, "y": True}, "amount": Decimal("12.50"), "s": "é\n"}
    assert canonical_json(obj) == (
        '{"a":{"y":true,"z":null},"amount":12.50,"b":1,"s":"\\u00e9\\n"}'
    )
    assert event_line({"k": "v"}) == '{"k":"v"}\n'
    with pytest.raises(TypeError):
        canonical_json({"x": 1.5})
    with pytest.raises(TypeError):
        canonical_json({1: "x"})
