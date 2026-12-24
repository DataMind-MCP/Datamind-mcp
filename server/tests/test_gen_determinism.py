"""Determinism, standard-library-only rule and structural leakage (task 8.5)."""

from __future__ import annotations

import ast
import hashlib
import subprocess
import sys
from datetime import date
from pathlib import Path

import pytest

from app.domain.constants import GENERATOR_VERSION, HISTORY_MONTHS
from scripts import generate_dataset
from scripts.gen import simulate
from scripts.gen.params import GeneratorParams
from tests.prop import for_seeds

SERVER_DIR = Path(__file__).resolve().parents[1]
STDLIB_ONLY = [
    SERVER_DIR / "scripts" / "generate_dataset.py",
    SERVER_DIR / "scripts" / "_cli_core.py",
    SERVER_DIR / "scripts" / "_dataset_dir.py",
    *sorted((SERVER_DIR / "scripts" / "gen").glob("*.py")),
    *sorted((SERVER_DIR / "app" / "domain").glob("*.py")),
]
ALLOWED_PREFIXES = (
    "app.domain",
    "scripts.gen",
    "scripts._cli_core",
    "scripts._dataset_dir",
)


def _digests(directory: Path) -> dict[str, str]:
    return {
        p.name: hashlib.sha256(p.read_bytes()).hexdigest()
        for p in sorted(directory.iterdir())
    }


def _run(out: Path) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [sys.executable, "-m", "scripts.generate_dataset", "--seed", "4242",
         "--as-of", "2028-02-29", "--customers", "40", "--output-dir", str(out)],
        cwd=SERVER_DIR, capture_output=True, text=True, timeout=300, check=False,
    )  # fmt: skip


def test_two_separate_processes_write_identical_bytes(tmp_path: Path) -> None:
    first, second = _run(tmp_path / "a"), _run(tmp_path / "b")
    assert first.returncode == 0 and second.returncode == 0, (
        first.stderr + second.stderr
    )
    assert _digests(tmp_path / "a") == _digests(tmp_path / "b")
    assert first.stdout == second.stdout


def test_seeds_change_the_bytes_and_parameters_reproduce_them(tmp_path: Path) -> None:
    seen: dict[str, int] = {}
    for i, seed in enumerate(for_seeds(3, "determinism")):
        out = tmp_path / f"s{i}"
        _, manifest = generate_dataset.generate(
            GeneratorParams(seed, date(2026, 6, 30), 5), out
        )
        seen[str(manifest["dataset_checksum"])] = seed
        _, again = generate_dataset.generate(
            GeneratorParams(seed, date(2026, 6, 30), 5), out
        )
        assert again == manifest
    assert len(seen) == 3


def test_generator_imports_only_the_standard_library() -> None:
    stdlib = set(sys.stdlib_module_names)
    for path in STDLIB_ONLY:
        tree = ast.parse(path.read_text(encoding="utf-8"))
        for node in ast.walk(tree):
            names: list[str] = []
            if isinstance(node, ast.Import):
                names = [a.name for a in node.names]
            elif isinstance(node, ast.ImportFrom) and node.level == 0 and node.module:
                names = [node.module]
            for name in names:
                ok = name.split(".")[0] in stdlib or name.startswith(ALLOWED_PREFIXES)
                assert ok, (path.name, name)


def test_history_months_is_a_constant_not_an_input() -> None:
    assert HISTORY_MONTHS == 24 and "hist24" in GENERATOR_VERSION
    for path in STDLIB_ONLY:
        tree = ast.parse(path.read_text(encoding="utf-8"))
        for node in ast.walk(tree):
            if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
                params = [a.arg for a in [*node.args.args, *node.args.kwonlyargs]]
                assert "history_months" not in params, (path.name, node.name)
        text = path.read_text(encoding="utf-8")
        assert "--history" not in text and 'HISTORY_MONTHS"]' not in text


def test_latent_risk_appears_in_no_output(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    latents: list[float] = []
    real_clamp = simulate.clamp

    def recording_clamp(x: float, lo: float, hi: float) -> float:
        value = real_clamp(x, lo, hi)
        if (lo, hi) == (0.0, 1.0):
            latents.append(value)
        return value

    monkeypatch.setattr(simulate, "clamp", recording_clamp)
    out = tmp_path / "out"
    code = generate_dataset.main(
        [
            "--seed",
            "99",
            "--as-of",
            "2026-12-23",
            "--customers",
            "30",
            "--output-dir",
            str(out),
        ],
        env={},
    )
    printed = capsys.readouterr()
    assert code == 0 and len(latents) == 30
    blob = (
        b"".join(p.read_bytes() for p in out.iterdir())
        + (printed.out + printed.err).encode()
    )
    for value in latents:
        # Full repr and six decimals; shorter forms would match timestamp text by
        # chance (".512Z"), and the files hold at most three decimals anyway.
        for text in {repr(value), f"{value:.6f}"}:
            if text in ("0.0", "1.0", "0.000000", "1.000000"):
                continue
            assert text.encode() not in blob, "a latent value appears in the output"
