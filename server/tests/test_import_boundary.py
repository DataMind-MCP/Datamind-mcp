"""Import boundary (design 13, Req 24). Static ``ast`` scan, no database.

A directory that does not exist yet is skipped and scanned once it exists.
Failures name the file, the line and the import.
"""

from __future__ import annotations

import ast
from pathlib import Path

SERVER_DIR = Path(__file__).resolve().parents[1]
APP = SERVER_DIR / "app"
SCRIPTS = SERVER_DIR / "scripts"
ML = SERVER_DIR / "ml"
# Phase 5 (OD-P5-11): training-only libraries and the training package never
# reach the runtime.
TRAINING_ONLY = ("pandas", "matplotlib", "ml")
SERVICES_DIR = APP / "services"
HEALTH_MODULES = {APP / "api" / "health.py"}
QUERY_REPOSITORIES = {
    "app.repositories.metadata",
    "app.repositories.customers",
    "app.repositories.activity",
    "app.repositories.dashboard",
}
ADAPTER_DIRS = (APP / "tools", APP / "resources", APP / "mcp", APP / "api")


def _module_name(path: Path) -> str:
    rel = path.relative_to(SERVER_DIR).with_suffix("")
    parts = list(rel.parts)
    if parts[-1] == "__init__":
        parts.pop()
    return ".".join(parts)


def imports(path: Path) -> list[tuple[int, str]]:
    """(line, absolute module) for every import; ``from a import b`` adds ``a.b``."""
    tree = ast.parse(path.read_text(encoding="utf-8"))
    package = (
        _module_name(path).rsplit(".", 1)[0]
        if path.name != "__init__.py"
        else _module_name(path)
    )
    found: list[tuple[int, str]] = []
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            found += [(node.lineno, a.name) for a in node.names]
        elif isinstance(node, ast.ImportFrom):
            if node.level:
                base = package.split(".")
                base = base[: len(base) - (node.level - 1)]
                module = ".".join(base + ([node.module] if node.module else []))
            else:
                module = node.module or ""
            found.append((node.lineno, module))
            found += [(node.lineno, f"{module}.{a.name}") for a in node.names]
        elif isinstance(node, ast.Call):
            func = node.func
            name = (
                func.attr
                if isinstance(func, ast.Attribute)
                else getattr(func, "id", "")
            )
            if name in ("import_module", "__import__"):
                found.append((node.lineno, "<dynamic import>"))
    return found


def _files(root: Path) -> list[Path]:
    return (
        sorted(p for p in root.rglob("*.py") if "__pycache__" not in p.parts)
        if root.is_dir()
        else []
    )


def _inside(path: Path, root: Path) -> bool:
    return root in path.parents


def test_import_rules() -> None:
    violations: list[str] = []
    for path in _files(APP) + _files(SCRIPTS) + _files(ML):
        rel = path.relative_to(SERVER_DIR)
        for line, module in imports(path):
            where = f"{rel}:{line} imports {module}"
            if module == "<dynamic import>":
                violations.append(f"{where} (rule 8)")
                continue
            if module in QUERY_REPOSITORIES and not _inside(path, SERVICES_DIR):
                violations.append(f"{where} (rule 1)")
            is_repo = module.startswith("app.repositories")
            if (
                any(_inside(path, d) for d in ADAPTER_DIRS)
                and path not in HEALTH_MODULES
            ):
                if is_repo:
                    violations.append(f"{where} (rule 2)")
            if (path == APP / "main.py" or path in HEALTH_MODULES) and is_repo:
                if not module.startswith("app.repositories.connections"):
                    violations.append(f"{where} (rule 3)")
            if _inside(path, APP) and (
                module == "scripts" or module.startswith("scripts.")
            ):
                violations.append(f"{where} (rule 4)")
            if _inside(path, SCRIPTS) and (
                module.startswith("app.services") or module in QUERY_REPOSITORIES
            ):
                violations.append(f"{where} (rule 5)")
            if (
                _inside(path, APP / "domain")
                and module.startswith("app.")
                and not module.startswith("app.domain")
            ):
                violations.append(f"{where} (rule 6)")
            if _module_name(path) in QUERY_REPOSITORIES and module.startswith(
                "app.services"
            ):
                violations.append(f"{where} (rule 7)")
            if _inside(path, APP) and any(
                module == name or module.startswith(f"{name}.")
                for name in TRAINING_ONLY
            ):
                violations.append(f"{where} (rule 9)")
            if _inside(path, ML) and (
                module.startswith("app.services") or module in QUERY_REPOSITORIES
            ):
                violations.append(f"{where} (rule 10)")
    assert violations == []


def test_scanner_resolves_relative_and_submodule_imports(tmp_path: Path) -> None:
    sample = APP / "services" / "customers.py"
    names = {m for _, m in imports(sample)}
    assert (
        "app.repositories.records" in names
        and "app.repositories.records.CustomerPage" in names
    )
    assert len(_files(APP)) > 10 and len(_files(SCRIPTS)) > 10
