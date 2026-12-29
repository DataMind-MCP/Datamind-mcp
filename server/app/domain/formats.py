"""Canonical value formats and the numeric policy (design 8.2, 8.7). Stdlib only.

Money is ``Decimal`` everywhere. Rounding is ``ROUND_HALF_EVEN`` passed
explicitly on every call; the thread-global decimal context is never used for
rounding. Ratios are exact integer divisions (``div_round_half_even``). A
``float`` given to any money or JSON function raises ``TypeError``.
"""

from __future__ import annotations

import json
from collections.abc import Mapping, Sequence
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from typing import Final

from app.domain.constants import MONEY_ROUNDING

CENT: Final = Decimal("0.01")
EPOCH: Final = datetime(1970, 1, 1, tzinfo=timezone.utc)
MS_PER_DAY: Final = 86_400_000
_CSV_SPECIAL: Final = (",", '"', "\r", "\n")

JsonValue = object


def _require_decimal(value: object) -> Decimal:
    if isinstance(value, bool) or not isinstance(value, Decimal):
        raise TypeError("money must be a Decimal")
    if not value.is_finite():
        raise ValueError("money must be finite")
    return value


def quantize_money(value: Decimal) -> Decimal:
    """Round to two decimals, half to even, independent of the decimal context."""
    return _require_decimal(value).quantize(CENT, rounding=MONEY_ROUNDING)


def fmt_money(value: Decimal) -> str:
    """Fixed two-decimal text. Never rounds: a value with more decimals is refused."""
    d = _require_decimal(value)
    q = d.quantize(CENT, rounding=MONEY_ROUNDING)
    if q != d:
        raise ValueError("money is not an exact two-decimal value")
    return format(q, "f")


def parse_money(text: str) -> Decimal:
    """Strict inverse of ``fmt_money`` (``^[0-9]+\\.[0-9]{2}$``)."""
    head, sep, tail = text.partition(".")
    if not (sep and head.isdigit() and tail.isdigit() and len(tail) == 2):
        raise ValueError("not a two-decimal money text")
    if not head.isascii() or not tail.isascii():
        raise ValueError("not a two-decimal money text")
    return Decimal(text)


def div_round_half_even(numerator: int, denominator: int) -> int:
    """Exact ``numerator / denominator`` rounded half to even (non-negative inputs)."""
    for v in (numerator, denominator):
        if isinstance(v, bool) or not isinstance(v, int):
            raise TypeError("integers only")
    if denominator <= 0 or numerator < 0:
        raise ValueError("non-negative numerator and positive denominator required")
    q, r = divmod(numerator, denominator)
    if 2 * r > denominator or (2 * r == denominator and q % 2 == 1):
        q += 1
    return q


def hundredths(value: int) -> Decimal:
    """``Decimal`` with exponent -2 from an integer count of hundredths."""
    return Decimal(value).scaleb(-2)


def fmt_int(value: int) -> str:
    if isinstance(value, bool) or not isinstance(value, int):
        raise TypeError("integer required")
    return str(value)


def fmt_date(value: date) -> str:
    if isinstance(value, datetime) or not isinstance(value, date):
        raise TypeError("date required")
    return value.isoformat()


def fmt_ts(value: datetime) -> str:
    """UTC ``YYYY-MM-DDTHH:MM:SS.mmmZ``; refuses naive values and sub-ms residue."""
    if not isinstance(value, datetime) or value.tzinfo is None:
        raise TypeError("aware datetime required")
    utc = value.astimezone(timezone.utc)
    if utc.microsecond % 1000:
        raise ValueError("timestamp has sub-millisecond precision")
    return f"{utc:%Y-%m-%dT%H:%M:%S}.{utc.microsecond // 1000:03d}Z"


def ts_from_ms(ms: int) -> datetime:
    return EPOCH + timedelta(milliseconds=ms)


def ms_from_ts(value: datetime) -> int:
    if value.tzinfo is None:
        raise TypeError("aware datetime required")
    delta = value.astimezone(timezone.utc) - EPOCH
    return (delta.days * 86_400 + delta.seconds) * 1000 + delta.microseconds // 1000


def fmt_ts_ms(ms: int) -> str:
    return fmt_ts(ts_from_ms(ms))


def parse_ts(text: str) -> datetime:
    """Strict inverse of ``fmt_ts``."""
    if len(text) != 24 or text[10] != "T" or text[19] != "." or not text.endswith("Z"):
        raise ValueError("not a canonical timestamp")
    value = datetime.strptime(text[:19], "%Y-%m-%dT%H:%M:%S").replace(
        tzinfo=timezone.utc
    )
    ms = text[20:23]
    if not ms.isdigit():
        raise ValueError("not a canonical timestamp")
    return value + timedelta(milliseconds=int(ms))


def day_start_ms(day: date) -> int:
    return (day - EPOCH.date()).days * MS_PER_DAY


def date_of_ms(ms: int) -> date:
    return EPOCH.date() + timedelta(days=ms // MS_PER_DAY)


def csv_field(value: str | None) -> str:
    if value is None:
        return ""
    if not isinstance(value, str):
        raise TypeError("CSV fields are text (format values first)")
    if value == "":
        raise ValueError("empty text is not allowed; NULL is written as an empty field")
    if any(ch in value for ch in _CSV_SPECIAL):
        return '"' + value.replace('"', '""') + '"'
    return value


def csv_row(fields: Sequence[str | None]) -> str:
    """One RFC 4180 row with LF; ``None`` is an empty unquoted field (NULL)."""
    return ",".join(csv_field(f) for f in fields) + "\n"


def canonical_json(value: object) -> str:
    """Sorted keys, ``,``/``:`` separators, ASCII, ``Decimal`` via ``fmt_money``."""
    if value is None:
        return "null"
    if value is True:
        return "true"
    if value is False:
        return "false"
    if isinstance(value, float):
        raise TypeError("floats are not allowed in canonical JSON")
    if isinstance(value, Decimal):
        return fmt_money(value)
    if isinstance(value, int):
        return str(value)
    if isinstance(value, str):
        return json.dumps(value, ensure_ascii=True)
    if isinstance(value, Mapping):
        items = []
        for key in sorted(value):
            if not isinstance(key, str):
                raise TypeError("object keys must be strings")
            items.append(
                json.dumps(key, ensure_ascii=True) + ":" + canonical_json(value[key])
            )
        return "{" + ",".join(items) + "}"
    if isinstance(value, (list, tuple)):
        return "[" + ",".join(canonical_json(v) for v in value) + "]"
    raise TypeError(f"unsupported JSON value type {type(value).__name__}")


def event_line(event: Mapping[str, object]) -> str:
    return canonical_json(event) + "\n"
