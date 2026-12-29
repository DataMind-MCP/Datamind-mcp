"""Cross-interpreter byte identity of the generator (task 8.7, design 16.7).

Opt-in: set ``DATAMIND_CROSS_PYTHONS`` to interpreter paths separated by
``os.pathsep`` (the first is the reference, normally the server venv's 3.12).
Each interpreter runs ``python -m scripts.generate_dataset`` from ``server/``
in its own process; the generator imports only the standard library, so no
virtual environment is needed. Python 3.11 is not part of this check unless
the Project Owner authorises installing it.
"""

from __future__ import annotations

import hashlib
import os
import subprocess
from pathlib import Path

import pytest

SERVER_DIR = Path(__file__).resolve().parents[1]
VARIABLE = "DATAMIND_CROSS_PYTHONS"
SETS = (
    ("42", "2026-12-31", "60"),
    ("4294967295", "2028-02-29", "60"),
    ("0", "2026-12-23", "200"),
)
PYTHONS = [p for p in os.environ.get(VARIABLE, "").split(os.pathsep) if p]


def _generate(python: str, seed: str, as_of: str, n: str, out: Path) -> dict[str, str]:
    env = {k: v for k, v in os.environ.items() if not k.startswith("PYTHON")}
    argv = [python, "-m", "scripts.generate_dataset", "--seed", seed]
    argv += ["--as-of", as_of, "--customers", n, "--output-dir", str(out)]
    proc = subprocess.run(
        argv,
        cwd=SERVER_DIR,
        env=env,
        capture_output=True,
        text=True,
        timeout=900,
        check=False,
    )
    assert proc.returncode == 0, proc.stderr[-500:]
    return {
        p.name: hashlib.sha256(p.read_bytes()).hexdigest()
        for p in sorted(out.iterdir())
    }


@pytest.mark.skipif(len(PYTHONS) < 2, reason=f"set {VARIABLE} to 2+ interpreters")
@pytest.mark.parametrize(("seed", "as_of", "customers"), SETS)
def test_byte_identical_across_interpreters(
    tmp_path: Path, seed: str, as_of: str, customers: str
) -> None:
    results = [
        _generate(py, seed, as_of, customers, tmp_path / f"py{i}")
        for i, py in enumerate(PYTHONS)
    ]
    for other in results[1:]:
        assert other == results[0]
    assert len(results[0]) == 5
