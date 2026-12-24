"""Random source (design 7.2, Req 7.22): fixed outputs and allowed primitives.

The first 20 outputs of every helper for the substream (42, "attr", 1) are
pinned. A Python release or a code change that moves them fails here, and
must come with a new ``RNG_ID`` and ``GENERATOR_VERSION``.
"""

from __future__ import annotations

import ast
from collections.abc import Callable
from pathlib import Path
from typing import TypeVar

from scripts.gen.rng import Rng, substream

T = TypeVar("T")

SERVER_DIR = Path(__file__).resolve().parents[1]
GEN_FILES = sorted((SERVER_DIR / "scripts" / "gen").glob("*.py")) + [
    SERVER_DIR / "scripts" / "generate_dataset.py"
]


def _twenty(fn: Callable[[Rng], T]) -> list[T]:
    r = substream(42, "attr", 1)
    return [fn(r) for _ in range(20)]


def test_fixed_outputs_per_helper() -> None:
    u = [round(x, 12) for x in _twenty(lambda r: r.u())]
    assert u == [
        0.590107541789, 0.850295602396, 0.889681922724, 0.983632388463, 0.134591850769,
        0.05911587508, 0.686477781151, 0.967836681767, 0.309887748515, 0.026481954324,
        0.689787192452, 0.498818774117, 0.748927277679, 0.867647030409, 0.777534235157,
        0.928357542855, 0.391680137717, 0.934286566158, 0.784219799172, 0.925672377187,
    ]  # fmt: skip
    assert _twenty(lambda r: r.below(1000)) == [
        604, 547, 870, 903, 911, 318, 375, 137, 427, 60,
        452, 702, 111, 991, 513, 317, 553, 27, 760, 706,
    ]  # fmt: skip
    assert _twenty(lambda r: r.between(5, 9)) == [
        9, 9, 7, 7, 6, 8, 5, 8, 5, 9, 7, 9, 5, 8, 9, 6, 8, 6, 8, 6,
    ]  # fmt: skip
    assert [int(bool(x)) for x in _twenty(lambda r: r.chance(0.3))] == [
        0, 0, 0, 0, 1, 1, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
    ]  # fmt: skip
    assert "".join(map(str, _twenty(lambda r: r.pick("abcdefgh")))) == (
        "efcgahbeahchcgcdfcbb"
    )
    weights = [("a", 1), ("b", 5), ("c", 14)]
    assert "".join(map(str, _twenty(lambda r: r.weighted(weights)))) == (
        "ccccbcbcbcccaccbcbcb"
    )
    assert _twenty(lambda r: r.binomial(6, 0.4)) == [
        2, 2, 1, 1, 0, 3, 1, 1, 2, 1, 1, 2, 3, 3, 2, 2, 1, 3, 1, 1,
    ]  # fmt: skip
    r = substream(42, "attr", 1)
    items = list(range(20))
    r.shuffle(items)
    assert items == [
        2,
        12,
        19,
        16,
        3,
        14,
        5,
        13,
        15,
        8,
        1,
        10,
        7,
        0,
        6,
        4,
        11,
        9,
        17,
        18,
    ]


def test_substreams_are_independent_and_seeded_by_sha256() -> None:
    a = [substream(1, "attr", 1).u() for _ in range(3)]
    b = [substream(1, "attr", 2).u() for _ in range(3)]
    c = [substream(2, "attr", 1).u() for _ in range(3)]
    assert len({tuple(a), tuple(b), tuple(c)}) == 3
    assert Rng(5).below(1) == 0


def test_only_random_and_getrandbits_are_used() -> None:
    allowed = {"random", "getrandbits"}
    for path in GEN_FILES:
        tree = ast.parse(path.read_text(encoding="utf-8"))
        for node in ast.walk(tree):
            if isinstance(node, ast.Attribute) and isinstance(
                node.value, ast.Attribute
            ):
                if node.value.attr == "_r":
                    assert node.attr in allowed, (path.name, node.attr)
            if isinstance(node, ast.ImportFrom) and node.module == "random":
                raise AssertionError(f"{path.name} imports names from random")
            if isinstance(node, ast.Attribute) and isinstance(node.value, ast.Name):
                if node.value.id == "random":
                    assert node.attr == "Random", (path.name, node.attr)
            if isinstance(node, ast.Name) and node.id == "hash":
                raise AssertionError(f"{path.name} uses hash()")
            if isinstance(node, ast.Attribute) and isinstance(node.value, ast.Name):
                if node.value.id == "math":
                    raise AssertionError(f"{path.name} uses math.{node.attr}")
