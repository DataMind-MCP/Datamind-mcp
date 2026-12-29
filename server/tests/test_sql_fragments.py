"""The shared Active_Predicate (Req 4.15, task 5.6).

Text part: ``ACTIVE_ON_DATE_SQL`` holds only psycopg named placeholders and the
data dictionary 7.1 rule. Drift test (a): no other module under ``server/app``,
``server/scripts`` or ``server/migrations`` holds its own copy of the predicate
or assigns the name. It passes for modules that do not exist yet. Drift test
(b), the database parity test, belongs to P3-11.
"""

from __future__ import annotations

import ast
import re
from dataclasses import dataclass
from datetime import date, timedelta
from pathlib import Path

from app.domain import sql_fragments as f
from app.domain.status_rules import is_active_on

SERVER_DIR = Path(__file__).resolve().parents[1]
SCANNED_DIRS = ("app", "scripts", "migrations")
OWNERS = {
    SERVER_DIR / "app" / "domain" / "sql_fragments.py",
    SERVER_DIR / "app" / "domain" / "status_rules.py",
}
PREDICATE_PARTS = ("start_date <=", "end_date is null", "cancelled_at is null")
WINDOW = 400


def _scanned_files() -> list[Path]:
    files: list[Path] = []
    for name in SCANNED_DIRS:
        for path in (SERVER_DIR / name).rglob("*"):
            if path.suffix in {".py", ".sql"} and "__pycache__" not in path.parts:
                files.append(path)
    return sorted(files)


def test_active_predicate_text_is_the_data_dictionary_rule() -> None:
    assert f.ACTIVE_ON_DATE_SQL == (
        "s.start_date <= %(day)s"
        " AND (s.end_date IS NULL OR s.end_date >= %(day)s)"
        " AND (s.cancelled_at IS NULL OR s.cancelled_at > %(day)s)"
    )


def test_fragments_hold_only_named_placeholders() -> None:
    for name in (
        "ACTIVE_ON_DATE_SQL",
        "EFF_END_SQL",
        "CUSTOMER_ID_ORDER_SQL",
        "SUBSCRIPTION_ID_ORDER_SQL",
        "TRANSACTION_ID_ORDER_SQL",
    ):
        text = getattr(f, name)
        placeholders = re.findall(r"%\(?\w*\)?\w", text)
        assert all(p == "%(day)s" for p in placeholders), name
        assert "{" not in text and "}" not in text, name
    assert set(re.findall(r"%\((\w+)\)s", f.ACTIVE_ON_DATE_SQL)) == {"day"}
    assert f.ACTIVE_ON_DATE_SQL.count("%(day)s") == 3


def test_id_order_fragments_use_numeric_casts() -> None:
    assert f.CUSTOMER_ID_ORDER_SQL == "substr(c.id, 6)::numeric"
    assert f.SUBSCRIPTION_ID_ORDER_SQL == "substr(s.id, 5)::numeric"
    assert f.TRANSACTION_ID_ORDER_SQL == "substr(t.id, 5)::numeric"


def _evaluate_sql_predicate(sub: Sub, day: date) -> bool:
    """A tiny in-memory evaluator of ``ACTIVE_ON_DATE_SQL`` (SQL three-valued
    logic is not needed: the columns compared are never NULL where compared)."""
    text = f.ACTIVE_ON_DATE_SQL
    for column in ("start_date", "end_date", "cancelled_at"):
        text = text.replace(f"s.{column}", f"row['{column}']")
    text = text.replace("%(day)s", "day").replace(" IS NULL", " is None")
    text = text.replace(" AND ", " and ").replace(" OR ", " or ")
    assert set(re.findall(r"[A-Z]{2,}", text)) == set(), text
    row = {
        "start_date": sub.start_date,
        "end_date": sub.end_date,
        "cancelled_at": sub.cancelled_at,
    }
    return bool(
        eval(text, {"__builtins__": {}}, {"row": row, "day": day})
    )  # noqa: S307


@dataclass(frozen=True)
class Sub:
    start_date: date
    end_date: date | None
    cancelled_at: date | None


def test_sql_predicate_parity_with_is_active_on() -> None:
    d = date(2026, 6, 15)
    one = timedelta(days=1)
    starts = (d - 5 * one, d, d + one)
    ends = (None, d - one, d, d + one)
    cancels = (None, d - one, d, d + one)
    cases = 0
    for start in starts:
        for end in ends:
            for cancel in cancels:
                sub = Sub(start, end, cancel)
                assert _evaluate_sql_predicate(sub, d) is is_active_on(sub, d), sub
                cases += 1
    assert cases == 48


def test_drift_a_no_other_copy_of_the_predicate() -> None:
    offenders: list[str] = []
    for path in _scanned_files():
        if path in OWNERS:
            continue
        text = " ".join(path.read_text(encoding="utf-8").lower().split())
        start = text.find(PREDICATE_PARTS[0])
        while start >= 0:
            window = text[start : start + WINDOW]
            if all(part in window for part in PREDICATE_PARTS[1:]):
                offenders.append(str(path.relative_to(SERVER_DIR)))
                break
            start = text.find(PREDICATE_PARTS[0], start + 1)
    assert offenders == []


def test_drift_a_no_other_module_assigns_the_name() -> None:
    offenders: list[str] = []
    for path in _scanned_files():
        if path.suffix != ".py" or path in OWNERS:
            continue
        for node in ast.walk(ast.parse(path.read_text(encoding="utf-8"))):
            targets: list[ast.expr] = []
            if isinstance(node, ast.Assign):
                targets = list(node.targets)
            elif isinstance(node, (ast.AnnAssign, ast.AugAssign)):
                targets = [node.target]
            for target in targets:
                if isinstance(target, ast.Name) and target.id == "ACTIVE_ON_DATE_SQL":
                    offenders.append(str(path.relative_to(SERVER_DIR)))
    assert offenders == []
