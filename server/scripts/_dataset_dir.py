"""Dataset directory resolution shared by the loaders and verify (stdlib only)."""

from __future__ import annotations

from collections.abc import Mapping
from pathlib import Path

from scripts._cli_core import ConfigError

SERVER_DIR = Path(__file__).resolve().parents[1]
REPO_ROOT = SERVER_DIR.parent
DEFAULT_DATASET_DIR = SERVER_DIR / "data" / "generated"
DIR_VARIABLE = "DATAMIND_DATASET_DIR"


def resolve_dataset_dir(arg: str | None, env: Mapping[str, str]) -> Path:
    raw = arg or env.get(DIR_VARIABLE) or str(DEFAULT_DATASET_DIR)
    path = Path(raw).resolve()
    if path == Path(path.anchor) or path == REPO_ROOT.resolve():
        raise ConfigError("refused dataset directory (filesystem or repository root)")
    return path
