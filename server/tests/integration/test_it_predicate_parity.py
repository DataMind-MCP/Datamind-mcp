"""SQL and Python Active_Predicate parity and the numeric policy (task 14.4).

Drift test (b) of Req 4.15 and Req 16.16, 16.17. Everything runs inside a
transaction that is always rolled back, on a temporary table.
"""

from __future__ import annotations

import itertools
from collections.abc import Iterator
from dataclasses import dataclass
from datetime import date, timedelta
from decimal import Decimal
from typing import Any

import psycopg
import pytest

from app.domain.formats import div_round_half_even, hundredths, quantize_money
from app.domain.sql_fragments import ACTIVE_ON_DATE_SQL, eff_end_sql
from app.domain.status_rules import is_active_on
from tests.integration.conftest import Targets, connect_owner, ensure_migrated

pytestmark = pytest.mark.destructive

D = date(2026, 6, 15)
ONE = timedelta(days=1)


@dataclass(frozen=True)
class Sub:
    start_date: date
    end_date: date | None
    cancelled_at: date | None


@pytest.fixture
def owner(targets: Targets) -> Iterator[psycopg.Connection[Any]]:
    ensure_migrated(targets)
    conn = connect_owner(targets)
    try:
        with conn.transaction(force_rollback=True):
            conn.execute(
                "CREATE TEMPORARY TABLE parity (id integer PRIMARY KEY, "
                "start_date date, "
                "end_date date, cancelled_at date) ON COMMIT DROP"
            )
            yield conn
    finally:
        conn.close()


def _cases() -> list[Sub]:
    starts = (D - 5 * ONE, D, D + ONE)
    ends = (None, D - ONE, D, D + ONE)
    cancels = (None, D - ONE, D, D + ONE)
    return [Sub(s, e, c) for s, e, c in itertools.product(starts, ends, cancels)]


def test_active_predicate_sql_equals_python(owner: psycopg.Connection[Any]) -> None:
    cases = _cases()
    with owner.cursor() as cur:
        cur.executemany(
            "INSERT INTO parity VALUES (%s, %s, %s, %s)",
            [
                (i, c.start_date, c.end_date, c.cancelled_at)
                for i, c in enumerate(cases)
            ],
        )
    rows = owner.execute(
        f"SELECT id, ({ACTIVE_ON_DATE_SQL}) FROM parity s ORDER BY id".encode(),
        {"day": D},
    ).fetchall()
    assert len(rows) == len(cases) == 48
    for case_id, sql_active in rows:
        assert bool(sql_active) is is_active_on(cases[case_id], D), cases[case_id]


def test_overlap_formula_equals_day_by_day_activity(
    owner: psycopg.Connection[Any],
) -> None:
    ranges = [
        Sub(D, D + 9 * ONE, None),
        Sub(
            D + 10 * ONE, None, None
        ),  # starts the day after the first ends: no overlap
        Sub(D + 5 * ONE, None, D + 12 * ONE),  # overlaps both
        Sub(D + 20 * ONE, None, D + 20 * ONE),  # cancelled on its start: never active
    ]
    with owner.cursor() as cur:
        cur.executemany(
            "INSERT INTO parity VALUES (%s, %s, %s, %s)",
            [
                (i, r.start_date, r.end_date, r.cancelled_at)
                for i, r in enumerate(ranges)
            ],
        )
    sql_pairs = {
        (int(a), int(b))
        for a, b in owner.execute(
            (
                "SELECT a.id, b.id FROM parity a JOIN parity b ON a.id < b.id "
                f"WHERE a.start_date < {eff_end_sql('a')} "
                f"AND b.start_date < {eff_end_sql('b')} "
                f"AND a.start_date < {eff_end_sql('b')} "
                f"AND b.start_date < {eff_end_sql('a')}"
            ).encode()
        ).fetchall()
    }
    python_pairs = set()
    for i, j in itertools.combinations(range(len(ranges)), 2):
        day = D - 5 * ONE
        while day <= D + 40 * ONE:
            if is_active_on(ranges[i], day) and is_active_on(ranges[j], day):
                python_pairs.add((i, j))
                break
            day += ONE
    assert sql_pairs == python_pairs == {(0, 2), (1, 2)}


HALF_WAY = [
    ("0.125", "0.12"),
    ("0.135", "0.14"),
    ("2.675", "2.68"),
    ("1.005", "1.00"),
    ("0.005", "0.00"),
]


def test_persisted_money_equals_python_half_even(
    owner: psycopg.Connection[Any],
) -> None:
    owner.execute(
        "CREATE TEMPORARY TABLE money (k text PRIMARY KEY, v numeric(12,2)) "
        "ON COMMIT DROP"
    )
    for raw, expected in HALF_WAY:
        value = quantize_money(Decimal(raw))
        assert str(value) == expected
        owner.execute("INSERT INTO money VALUES (%s, %s)", (raw, value))
    stored = dict(owner.execute("SELECT k, v FROM money").fetchall())
    for raw, expected in HALF_WAY:
        assert stored[raw] == Decimal(expected)
    # Contrast, recorded on purpose: PostgreSQL rounds half away from zero, which is
    # why no Phase 3 SQL rounds. The application code never calls round().
    row = owner.execute(
        "SELECT round(0.125, 2), round(2.675, 2), 0.125::numeric(12,2)"
    ).fetchone()
    assert row == (Decimal("0.13"), Decimal("2.68"), Decimal("0.13"))


def test_summary_averages_equal_python_from_exact_sums(
    owner: psycopg.Connection[Any],
) -> None:
    owner.execute("CREATE TEMPORARY TABLE spend (v numeric(12,2)) ON COMMIT DROP")
    values = [Decimal("0.10"), Decimal("0.15"), Decimal("0.00"), Decimal("0.00")]
    with owner.cursor() as cur:
        cur.executemany("INSERT INTO spend VALUES (%s)", [(v,) for v in values])
    row: Any = owner.execute("SELECT sum(v), count(*) FROM spend").fetchone()
    total, count = row
    assert total == Decimal("0.25") and count == 4
    assert hundredths(div_round_half_even(int(total * 100), count)) == Decimal("0.06")
