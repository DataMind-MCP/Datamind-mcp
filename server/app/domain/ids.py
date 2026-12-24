"""Entity identifiers (data dictionary section 3, design 7.7). Standard library only.

Ids are a prefix plus a zero-padded sequence number with a minimum width. They
widen naturally (``CUST-9999``, ``CUST-10000``, ``CUST-100000``); no 9,999 cap
exists. The Id_Sequence is the integer after the prefix; canonical order is by
that integer, never by text.
"""

from __future__ import annotations

import re
from typing import Final

from app.domain.constants import ENTITY_ID_PATTERN, ID_MIN_DIGITS

CUSTOMER_PREFIX: Final = "CUST-"
SUBSCRIPTION_PREFIX: Final = "SUB-"
TRANSACTION_PREFIX: Final = "TXN-"
EVENT_PREFIX: Final = "EVT-"

_PATTERNS: Final = {
    prefix: re.compile(rf"\A{re.escape(prefix)}[0-9]{{{digits},}}\Z")
    for prefix, digits in ID_MIN_DIGITS.items()
}
_ENTITY: Final = re.compile(ENTITY_ID_PATTERN.replace("^", r"\A").replace("$", r"\Z"))


def make_id(prefix: str, sequence: int) -> str:
    """``prefix`` plus ``sequence`` zero-padded to the minimum width (1-based)."""
    if isinstance(sequence, bool) or not isinstance(sequence, int) or sequence < 1:
        raise ValueError("sequence must be a positive integer")
    digits = ID_MIN_DIGITS[prefix]
    value = f"{prefix}{sequence:0{digits}d}"
    if not _ENTITY.match(value):
        raise ValueError("id exceeds the entity id pattern")
    return value


def is_valid_id(prefix: str, value: str) -> bool:
    return bool(_PATTERNS[prefix].match(value)) and bool(_ENTITY.match(value))


def id_sequence(prefix: str, value: str) -> int:
    """The Id_Sequence of a valid id; ``ValueError`` for any other text."""
    if not is_valid_id(prefix, value):
        raise ValueError(f"not a valid {prefix} id")
    return int(value[len(prefix) :])


def customer_sort_key(value: str) -> int:
    return id_sequence(CUSTOMER_PREFIX, value)


def subscription_sort_key(value: str) -> int:
    return id_sequence(SUBSCRIPTION_PREFIX, value)


def transaction_sort_key(value: str) -> int:
    return id_sequence(TRANSACTION_PREFIX, value)


def event_sort_key(value: str) -> int:
    return id_sequence(EVENT_PREFIX, value)
