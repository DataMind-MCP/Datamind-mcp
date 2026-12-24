"""Generator_Parameters (design 7.1). Validated before any file is opened.

``HISTORY_MONTHS`` is a versioned constant (``app.domain.constants``), never a
parameter, flag, setting or argument.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date, datetime, timezone

from app.domain.constants import DEFAULT_CUSTOMER_COUNT, MAX_CUSTOMER_COUNT, MAX_SEED


class ParamError(ValueError):
    """Invalid parameter; ``name`` is the parameter name, never its value."""

    def __init__(self, name: str) -> None:
        super().__init__(f"invalid {name}")
        self.name = name


def _int(text: object, name: str, lo: int, hi: int) -> int:
    if isinstance(text, bool):
        raise ParamError(name)
    if isinstance(text, int):
        value = text
    elif isinstance(text, str) and text.isascii() and text.isdigit():
        value = int(text)
    else:
        raise ParamError(name)
    if not lo <= value <= hi:
        raise ParamError(name)
    return value


@dataclass(frozen=True)
class GeneratorParams:
    seed: int
    as_of_date: date
    customer_count: int = DEFAULT_CUSTOMER_COUNT

    @classmethod
    def parse(
        cls,
        seed: object,
        as_of: object = None,
        customers: object = None,
        *,
        today: date | None = None,
    ) -> GeneratorParams:
        if seed is None:
            raise ParamError("seed")
        seed_value = _int(seed, "seed", 0, MAX_SEED)
        if as_of is None:
            as_of_value = today or datetime.now(timezone.utc).date()
        elif isinstance(as_of, date) and not isinstance(as_of, datetime):
            as_of_value = as_of
        elif isinstance(as_of, str) and len(as_of) == 10:
            try:
                as_of_value = date.fromisoformat(as_of)
            except ValueError:
                raise ParamError("as_of_date") from None
        else:
            raise ParamError("as_of_date")
        if as_of_value.year < 1900:
            raise ParamError("as_of_date")
        count = (
            DEFAULT_CUSTOMER_COUNT
            if customers is None
            else _int(customers, "customer_count", 1, MAX_CUSTOMER_COUNT)
        )
        return cls(seed_value, as_of_value, count)
