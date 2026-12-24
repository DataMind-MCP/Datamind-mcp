"""Shared SQL fragments (data dictionary section 7.1, Req 4.15).

``ACTIVE_ON_DATE_SQL`` is the single SQL definition of the Active_Predicate. The
Customer_Repository, the Consistency_Checker and any exporter or materialiser
SQL import it; no other module may hold its own copy (drift test (a) in
``tests/test_sql_fragments.py``). The Python reference is ``is_active_on`` in
``app/domain/status_rules.py`` (P3-05); the database parity test (drift test
(b), P3-11) compares the two on edge cases.

Fragments hold psycopg placeholders only. Nothing here formats a caller value
into SQL text. The subscription alias is ``s``.
"""

from typing import Final

# A subscription is active on UTC date D iff start_date <= D and the row has not
# ended before D (end_date inclusive) and no cancellation took effect on or
# before D (cancelled_at is the first inactive day).
ACTIVE_ON_DATE_SQL: Final = (
    "s.start_date <= %(day)s"
    " AND (s.end_date IS NULL OR s.end_date >= %(day)s)"
    " AND (s.cancelled_at IS NULL OR s.cancelled_at > %(day)s)"
)

# Exclusive effective end of a subscription row, for the overlap check.
EFF_END_SQL: Final = "COALESCE(LEAST(s.end_date + 1, s.cancelled_at), 'infinity'::date)"
_EFF_END_ALIASES: Final = frozenset({"s", "a", "b"})


def eff_end_sql(alias: str) -> str:
    """``EFF_END_SQL`` for another fixed alias (``a``/``b`` of the self-join)."""
    if alias not in _EFF_END_ALIASES:
        raise ValueError("unknown alias")
    return EFF_END_SQL.replace("s.", f"{alias}.")


# Canonical order by the numeric part of an id (ids widen beyond their minimum
# digits, so text order is not numeric order). The id formats are enforced by
# CHECK constraints, so the casts cannot fail; ``numeric`` has no digit limit
# (data dictionary section 3, design 3.1.1).
CUSTOMER_ID_ORDER_SQL: Final = "substr(c.id, 6)::numeric"
SUBSCRIPTION_ID_ORDER_SQL: Final = "substr(s.id, 5)::numeric"
TRANSACTION_ID_ORDER_SQL: Final = "substr(t.id, 5)::numeric"
