"""No SQL is built from runtime values (task 12.5, Req 14.4). AST, no database.

In ``app/repositories`` and ``scripts``, an f-string, ``.format`` or ``%``
formatting whose text looks like SQL is allowed only in a module-level constant
assignment (composed once at import from fixed fragments). Composition inside a
function must use ``psycopg.sql`` objects with ``Identifier``/``Placeholder``.
"""

from __future__ import annotations

import ast
import re
from pathlib import Path

SERVER_DIR = Path(__file__).resolve().parents[1]
ROOTS = (SERVER_DIR / "app" / "repositories", SERVER_DIR / "scripts")
SQL_WORDS = re.compile(
    r"\b(SELECT|INSERT|UPDATE|DELETE|TRUNCATE|CREATE|ALTER|DROP|COPY|WITH)\b"
)


def _text(node: ast.AST) -> str:
    if isinstance(node, ast.JoinedStr):
        return "".join(
            v.value
            for v in node.values
            if isinstance(v, ast.Constant) and isinstance(v.value, str)
        )
    if isinstance(node, ast.Constant) and isinstance(node.value, str):
        return node.value
    return ""


def violations(path: Path) -> list[str]:
    tree = ast.parse(path.read_text(encoding="utf-8"))
    module_level: set[int] = set()
    for stmt in tree.body:
        if isinstance(stmt, (ast.Assign, ast.AnnAssign)):
            module_level.update(id(n) for n in ast.walk(stmt))
    found: list[str] = []
    for node in ast.walk(tree):
        risky = False
        if isinstance(node, ast.JoinedStr) and SQL_WORDS.search(_text(node)):
            risky = True
        elif (
            isinstance(node, ast.Call)
            and isinstance(node.func, ast.Attribute)
            and node.func.attr == "format"
            and SQL_WORDS.search(_text(node.func.value))
            and not (
                isinstance(node.func.value, ast.Call)
                and getattr(node.func.value.func, "attr", "") == "SQL"
            )
        ):
            risky = True
        elif (
            isinstance(node, ast.BinOp)
            and isinstance(node.op, ast.Mod)
            and SQL_WORDS.search(_text(node.left))
        ):
            risky = True
        if risky and id(node) not in module_level:
            found.append(f"{path.name}:{getattr(node, 'lineno', '?')}")
    return found


def test_no_runtime_sql_formatting() -> None:
    files = [
        p for root in ROOTS for p in root.rglob("*.py") if "__pycache__" not in p.parts
    ]
    assert len(files) > 10
    offenders = [v for p in sorted(files) for v in violations(p)]
    assert offenders == []


def test_detector_catches_runtime_formatting(tmp_path: Path) -> None:
    sample = tmp_path / "bad.py"
    sample.write_text(
        "def f(t):\n"
        "    a = f'SELECT * FROM {t}'\n"
        "    b = 'DELETE FROM {}'.format(t)\n"
        "    c = 'UPDATE %s' % t\n"
        "OK = f'SELECT {1}'\n",
        encoding="utf-8",
    )
    assert violations(sample) == ["bad.py:2", "bad.py:3", "bad.py:4"]
