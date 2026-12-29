"""Random source of the generator (design 7.2, RNG_ID ``mt19937-gb-sha256sub-v1``).

One ``random.Random`` (Mersenne Twister) per substream. Only ``random()`` and
``getrandbits()`` are called; every helper below is implemented here, because
the algorithms of ``choice``, ``shuffle``, ``randint`` and ``gauss`` changed
between Python releases. Substreams are seeded from SHA-256, never from
``hash()``.
"""

from __future__ import annotations

import hashlib
import random
from collections.abc import Sequence
from typing import TypeVar

T = TypeVar("T")


class Rng:
    def __init__(self, seed: int) -> None:
        self._r = random.Random(seed)

    def u(self) -> float:
        """53-bit float in [0, 1)."""
        return self._r.random()

    def below(self, n: int) -> int:
        """Uniform integer 0 <= x < n by rejection on ``getrandbits``."""
        if n < 1:
            raise ValueError("n must be positive")
        if n == 1:
            return 0
        k = n.bit_length()
        while True:
            x = self._r.getrandbits(k)
            if x < n:
                return x

    def between(self, lo: int, hi: int) -> int:
        """Uniform integer lo <= x <= hi."""
        return lo + self.below(hi - lo + 1)

    def chance(self, p: float) -> bool:
        return self.u() < p

    def pick(self, items: Sequence[T]) -> T:
        return items[self.below(len(items))]

    def weighted(self, pairs: Sequence[tuple[T, int]]) -> T:
        """One draw over integer weights."""
        total = sum(w for _, w in pairs)
        x = self.below(total)
        for item, weight in pairs:
            if x < weight:
                return item
            x -= weight
        raise AssertionError("unreachable")

    def shuffle(self, items: list[T]) -> None:
        """Fisher-Yates from the end."""
        for i in range(len(items) - 1, 0, -1):
            j = self.below(i + 1)
            items[i], items[j] = items[j], items[i]

    def binomial(self, trials: int, p: float) -> int:
        return sum(1 for _ in range(trials) if self.u() < p)


def substream(seed: int, purpose: str, index: int) -> Rng:
    text = f"datamind-gen|{seed}|{purpose}|{index}"
    digest = hashlib.sha256(text.encode("ascii")).digest()
    return Rng(int.from_bytes(digest[:16], "big"))
