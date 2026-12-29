"""Seeded property-test helper (design 16.2: no Hypothesis, standard library only).

``for_seeds(n)`` yields ``n`` deterministic seeds. ``DATAMIND_PROP_EXAMPLES``
overrides ``n`` (for a quick smoke run or a longer soak).
"""

from __future__ import annotations

import hashlib
import os
from collections.abc import Iterator

VARIABLE = "DATAMIND_PROP_EXAMPLES"


def examples(default: int) -> int:
    raw = os.environ.get(VARIABLE, "")
    return int(raw) if raw.isdigit() and int(raw) > 0 else default


def for_seeds(n: int = 200, label: str = "prop") -> Iterator[int]:
    for i in range(examples(n)):
        digest = hashlib.sha256(f"{label}|{i}".encode("ascii")).digest()
        yield int.from_bytes(digest[:4], "big")
