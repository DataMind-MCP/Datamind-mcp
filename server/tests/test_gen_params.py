"""Generator_Parameters (design 7.1, task 8.5)."""

from __future__ import annotations

from datetime import date
from pathlib import Path

import pytest

from scripts import generate_dataset
from scripts.gen.params import GeneratorParams, ParamError


def test_bounds_and_defaults() -> None:
    assert GeneratorParams.parse(0, "2026-12-23", 1).customer_count == 1
    assert (
        GeneratorParams.parse("4294967295", "2026-12-23", "100000").seed == 4294967295
    )
    p = GeneratorParams.parse(5, None, None, today=date(2027, 1, 2))
    assert (p.as_of_date, p.customer_count) == (date(2027, 1, 2), 2000)


@pytest.mark.parametrize(
    ("seed", "as_of", "customers", "name"),
    [
        (None, "2026-12-23", 10, "seed"),
        (-1, "2026-12-23", 10, "seed"),
        ("4294967296", "2026-12-23", 10, "seed"),
        ("1.5", "2026-12-23", 10, "seed"),
        (True, "2026-12-23", 10, "seed"),
        (1, "2026-02-30", 10, "as_of_date"),
        (1, "2026-1-5", 10, "as_of_date"),
        (1, "tomorrow", 10, "as_of_date"),
        (1, "2026-12-23", 0, "customer_count"),
        (1, "2026-12-23", 100001, "customer_count"),
        (1, "2026-12-23", "1e3", "customer_count"),
    ],
)
def test_invalid_values_name_the_parameter(
    seed: object, as_of: object, customers: object, name: str
) -> None:
    with pytest.raises(ParamError) as info:
        GeneratorParams.parse(seed, as_of, customers)
    assert info.value.name == name
    assert str(info.value) == f"invalid {name}"


@pytest.mark.parametrize(
    ("argv", "name"),
    [
        (["--as-of", "2026-12-23"], "seed"),
        (["--seed", "x"], "seed"),
        (["--seed", "1", "--as-of", "2026-13-01"], "as_of_date"),
        (["--seed", "1", "--customers", "0"], "customer_count"),
    ],
)
def test_cli_invalid_parameter_exits_2_and_writes_nothing(
    tmp_path: Path, capsys: pytest.CaptureFixture[str], argv: list[str], name: str
) -> None:
    out = tmp_path / "out"
    code = generate_dataset.main([*argv, "--output-dir", str(out)], env={})
    assert code == 2
    assert capsys.readouterr().err.strip() == f"error: generate_dataset: invalid {name}"
    assert list(tmp_path.iterdir()) == []


def test_cli_refuses_root_and_repository_root(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    repo = generate_dataset.__file__
    root = Path(repo).resolve().parents[2]
    for target in (str(Path(root.anchor)), str(root)):
        code = generate_dataset.main(["--seed", "1", "--output-dir", target], env={})
        assert code == 2
        assert "refused dataset directory" in capsys.readouterr().err
