"""P4-07: the MCP adapters reach data only through ``app.services`` (Req 3.2).

Complements ``tests/test_import_boundary.py`` (unchanged): no tool, resource, MCP
or model module imports a database driver or anything under
``app.repositories``, and the contract models depend only on ``app.domain``.
"""

from __future__ import annotations

import ast
from pathlib import Path

APP = Path(__file__).resolve().parents[1] / "app"
ADAPTERS = ("tools", "resources", "mcp", "models")
DRIVERS = ("psycopg", "psycopg_pool", "pymongo", "bson", "motor", "sqlalchemy")


def _imports(path: Path) -> list[str]:
    tree = ast.parse(path.read_text(encoding="utf-8"))
    found: list[str] = []
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            found += [a.name for a in node.names]
        elif isinstance(node, ast.ImportFrom) and node.module:
            found.append(node.module)
    return found


def _files(package: str) -> list[Path]:
    return sorted((APP / package).rglob("*.py"))


def test_adapters_import_no_driver_and_no_repository() -> None:
    problems = []
    for package in ADAPTERS:
        for path in _files(package):
            for module in _imports(path):
                if module.split(".")[0] in DRIVERS or module.startswith(
                    "app.repositories"
                ):
                    problems.append(f"{path.relative_to(APP)} imports {module}")
    assert problems == []


def test_contract_models_depend_only_on_the_domain() -> None:
    for path in _files("models"):
        for module in _imports(path):
            if module.startswith("app."):
                assert module.startswith("app.domain"), (path.name, module)


def test_tools_call_only_the_tool_services_port() -> None:
    for path in _files("tools"):
        source = path.read_text(encoding="utf-8")
        assert "execute(" not in source and ".find(" not in source, path.name
        assert "connections" not in source, path.name
