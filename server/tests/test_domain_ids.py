"""Identifier formats (data dictionary section 3, task 8.5)."""

from __future__ import annotations

import re

import pytest

from app.domain.constants import ENTITY_ID_PATTERN
from app.domain.ids import (
    CUSTOMER_PREFIX,
    EVENT_PREFIX,
    SUBSCRIPTION_PREFIX,
    TRANSACTION_PREFIX,
    customer_sort_key,
    id_sequence,
    is_valid_id,
    make_id,
)


@pytest.mark.parametrize(
    ("prefix", "seq", "expected"),
    [
        (CUSTOMER_PREFIX, 1, "CUST-0001"),
        (CUSTOMER_PREFIX, 9999, "CUST-9999"),
        (CUSTOMER_PREFIX, 10000, "CUST-10000"),
        (CUSTOMER_PREFIX, 100000, "CUST-100000"),
        (SUBSCRIPTION_PREFIX, 1, "SUB-000001"),
        (SUBSCRIPTION_PREFIX, 1234567, "SUB-1234567"),
        (TRANSACTION_PREFIX, 42, "TXN-000042"),
        (EVENT_PREFIX, 7, "EVT-00000007"),
        (EVENT_PREFIX, 123456789, "EVT-123456789"),
    ],
)
def test_ids_widen_without_a_cap(prefix: str, seq: int, expected: str) -> None:
    value = make_id(prefix, seq)
    assert value == expected
    assert re.match(ENTITY_ID_PATTERN, value)
    assert id_sequence(prefix, value) == seq


@pytest.mark.parametrize("seq", [0, -1, True])
def test_make_id_refuses_non_positive(seq: int) -> None:
    with pytest.raises(ValueError):
        make_id(CUSTOMER_PREFIX, seq)


@pytest.mark.parametrize(
    "value",
    ["CUST-001", "cust-0001", "CUST-0001\n", "CUST-00x1", " CUST-0001", "SUB-0001"],
)
def test_invalid_customer_ids(value: str) -> None:
    assert not is_valid_id(CUSTOMER_PREFIX, value)
    with pytest.raises(ValueError):
        id_sequence(CUSTOMER_PREFIX, value)


def test_numeric_sort_differs_from_text_sort() -> None:
    ids = ["CUST-10000", "CUST-9999", "CUST-0002", "CUST-100000"]
    assert sorted(ids, key=customer_sort_key) == [
        "CUST-0002",
        "CUST-9999",
        "CUST-10000",
        "CUST-100000",
    ]
    assert sorted(ids) != sorted(ids, key=customer_sort_key)
