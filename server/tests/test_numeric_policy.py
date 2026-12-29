"""Numeric policy, first part (data dictionary section 15, Req 4.25, task 5.6).

No SQL constant under ``app/repositories``, ``app/domain/sql_fragments.py`` or
``scripts``, and no migration file, may round, average, truncate, cast to a
binary floating type or divide. Rounding happens in Python with
``ROUND_HALF_EVEN`` only. Comments and literals are blanked before the scan, so
a regular expression such as ``'^a/b$'`` is not a division.
"""

from __future__ import annotations

import ast
import re
from pathlib import Path

from scripts.migrate import DEFAULT_MIGRATIONS_DIR, blank_sql

SERVER_DIR = Path(__file__).resolve().parents[1]
PY_SOURCES = (
    SERVER_DIR / "app" / "repositories",
    SERVER_DIR / "app" / "domain" / "sql_fragments.py",
    SERVER_DIR / "scripts",
)
SQL_HINT = re.compile(
    r"\b(SELECT|INSERT|UPDATE|DELETE|CREATE|ALTER|COALESCE|FROM|WHERE)\b|::|%\(\w+\)s"
)
FORBIDDEN = re.compile(
    r"\bround\s*\(|\bavg\s*\(|\btrunc\s*\(|::\s*float|::\s*real|::\s*numeric\s*\("
    r"|\bdouble\s+precision\b|\bfloat[48]?\b|/",
    re.IGNORECASE,
)


def _py_files() -> list[Path]:
    files: list[Path] = []
    for source in PY_SOURCES:
        if source.is_file():
            files.append(source)
        elif source.is_dir():
            files.extend(
                p for p in source.rglob("*.py") if "__pycache__" not in p.parts
            )
    return sorted(files)


def _docstring_ids(tree: ast.AST) -> set[int]:
    ids: set[int] = set()
    for node in ast.walk(tree):
        if isinstance(
            node, (ast.Module, ast.ClassDef, ast.FunctionDef, ast.AsyncFunctionDef)
        ):
            body = node.body
            if (
                body
                and isinstance(body[0], ast.Expr)
                and isinstance(body[0].value, ast.Constant)
            ):
                ids.add(id(body[0].value))
    return ids


def sql_constants(path: Path) -> list[str]:
    tree = ast.parse(path.read_text(encoding="utf-8"))
    skip = _docstring_ids(tree)
    found: list[str] = []
    for node in ast.walk(tree):
        if (
            isinstance(node, ast.Constant)
            and isinstance(node.value, str)
            and id(node) not in skip
            and SQL_HINT.search(node.value)
        ):
            found.append(node.value)
    return found


def violations(sql: str) -> list[str]:
    return FORBIDDEN.findall(blank_sql(sql))


def test_the_scan_finds_real_sql_constants() -> None:
    files = _py_files()
    assert SERVER_DIR / "scripts" / "migrate.py" in files
    texts = [t for p in files for t in sql_constants(p)]
    assert any("migration_history" in t for t in texts)
    assert any("%(day)s" in t for t in texts)


def test_no_forbidden_numeric_operation_in_sql_constants() -> None:
    offenders = [
        (str(p.relative_to(SERVER_DIR)), v)
        for p in _py_files()
        for t in sql_constants(p)
        for v in violations(t)
    ]
    assert offenders == []


def test_no_forbidden_numeric_operation_in_migrations() -> None:
    offenders = [
        (p.name, v)
        for p in sorted(DEFAULT_MIGRATIONS_DIR.glob("*.sql"))
        for v in violations(p.read_text(encoding="utf-8"))
    ]
    assert offenders == []


MONEY_PATHS = (
    SERVER_DIR / "app" / "domain" / "formats.py",
    SERVER_DIR / "app" / "domain" / "status_rules.py",
    SERVER_DIR / "app" / "domain" / "dataset_files.py",
    SERVER_DIR / "scripts" / "gen" / "assemble.py",
    SERVER_DIR / "scripts" / "load_postgres.py",
    SERVER_DIR / "scripts" / "_export.py",
)


def _float_uses(path: Path) -> list[str]:
    """``float`` annotations and float literals in a money path (AST)."""
    tree = ast.parse(path.read_text(encoding="utf-8"))
    hits: list[str] = []
    annotations: list[ast.expr | None] = []
    for node in ast.walk(tree):
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            annotations.append(node.returns)
            annotations += [
                a.annotation for a in (*node.args.args, *node.args.kwonlyargs)
            ]
        elif isinstance(node, ast.AnnAssign):
            annotations.append(node.annotation)
        elif isinstance(node, ast.Constant) and isinstance(node.value, float):
            hits.append(f"float literal {node.value!r} line {node.lineno}")
    for annotation in annotations:
        if annotation is not None and "float" in ast.unparse(annotation):
            hits.append(f"float annotation line {annotation.lineno}")
    return hits


def test_money_paths_have_no_float_annotation_or_literal() -> None:
    offenders = {p.name: _float_uses(p) for p in MONEY_PATHS if p.exists()}
    assert {k: v for k, v in offenders.items() if v} == {}
    assert len(offenders) == len(MONEY_PATHS)


def test_detector_catches_each_forbidden_form() -> None:
    for bad in (
        "SELECT round(x, 2)",
        "SELECT AVG(amount)",
        "SELECT trunc(x)",
        "SELECT x::float",
        "SELECT x::real",
        "SELECT x::numeric(10,2)",
        "SELECT x::double precision",
        "SELECT amount / 2",
        "SELECT x::float8",
    ):
        assert violations(bad), bad
    assert violations("SELECT '^a/b$' -- ratio a/b") == []
    assert violations("SELECT substr(c.id, 6)::numeric") == []
