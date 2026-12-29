"""Consistency_Checker: seven named cross-store checks (design 10.3, Req 13).

Usage (from ``server/``)::

    python -m scripts.check_consistency [--profile dev|test] [--statement-timeout-ms N]

Read-only: the Analytics_Role in one ``REPEATABLE READ READ ONLY`` transaction
and the activity reader. Output: one ``<name> <count>`` line per check in a
fixed order; exit 0 when all are zero, 1 otherwise (with at most 20 customer
ids per failing check, ascending by numeric id), 2 on an environment problem
or when no dataset is loaded. Comparison logic is in pure functions.
"""

from __future__ import annotations

import argparse
import os
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from datetime import date, datetime
from decimal import Decimal
from typing import Any, Final

import psycopg
from pymongo.database import Database
from pymongo.errors import PyMongoError

from app.domain.formats import ms_from_ts
from app.domain.ids import customer_sort_key
from app.domain.sql_fragments import ACTIVE_ON_DATE_SQL, eff_end_sql
from app.domain.status_rules import Windows
from scripts._cli_core import CommandFailure, ExitCode, run_cli
from scripts._config import PROFILES, load_credentials, parse_statement_timeout
from scripts._db import BUSINESS_STORE, classify_pg_error
from scripts._mongo import ACTIVITY_STORE, COLLECTION, classify_mongo_error
from scripts._report import Reporter
from scripts.materialize_metrics import open_stores

COMMAND: Final = "check_consistency"
MAX_IDS: Final = 20
CHECK_NAMES: Final = (
    "orphan-event",
    "transaction-to-event",
    "event-to-transaction",
    "support-ticket",
    "metrics-row",
    "subscription-status",
    "subscription-overlap",
)

COMPLETED_SQL: Final = (
    "SELECT id, customer_id, amount, transaction_date FROM transactions "
    "WHERE transaction_status = 'completed'"
)
METRICS_ROW_SQL: Final = (
    "SELECT c.id FROM customers c LEFT JOIN customer_metrics m ON m.customer_id = c.id "
    "GROUP BY c.id HAVING count(m.id) <> 1"
)
STATUS_SQL: Final = (
    "SELECT s.customer_id AS customer_id FROM subscriptions s "
    "WHERE s.status <> CASE "
    f"WHEN {ACTIVE_ON_DATE_SQL} THEN 'active' "
    "WHEN s.cancelled_at IS NOT NULL AND s.cancelled_at <= %(as_of)s THEN 'cancelled' "
    "ELSE 'expired' END "
    "UNION "
    "SELECT c.id FROM customers c "
    "LEFT JOIN LATERAL (SELECT s.cancelled_at FROM subscriptions s "
    "WHERE s.customer_id = c.id "
    "ORDER BY s.start_date DESC, substr(s.id, 5)::numeric DESC LIMIT 1) "
    "last_sub ON true "
    "WHERE c.churned_at IS DISTINCT FROM "
    "CASE WHEN last_sub.cancelled_at <= %(as_of)s THEN last_sub.cancelled_at END"
)
OVERLAP_SQL: Final = (
    "SELECT DISTINCT a.customer_id FROM subscriptions a "
    "JOIN subscriptions b ON b.customer_id = a.customer_id "
    "AND substr(a.id, 5)::numeric < substr(b.id, 5)::numeric "
    f"WHERE a.start_date < {eff_end_sql('a')} AND b.start_date < {eff_end_sql('b')} "
    f"AND a.start_date < {eff_end_sql('b')} AND b.start_date < {eff_end_sql('a')}"
)


@dataclass(frozen=True)
class Purchase:
    customer_id: str
    amount: Decimal
    ms: int


def sorted_ids(ids: Iterable[str]) -> list[str]:
    valid: list[str] = []
    for value in set(ids):
        try:
            customer_sort_key(value)
        except ValueError:
            continue
        valid.append(value)
    return sorted(valid, key=customer_sort_key)


def orphan_events(event_customers: Iterable[str], customers: Iterable[str]) -> set[str]:
    return set(event_customers) - set(customers)


def transaction_checks(
    transactions: Mapping[str, Purchase],
    events: Sequence[tuple[str, Purchase]],
) -> tuple[set[str], set[str]]:
    """(customers with a bad transaction, customers with a bad purchase event).

    ``events`` holds (transaction_id, event facts). A completed transaction is
    bad without exactly one event or when the amount (exact ``Decimal``) or the
    millisecond timestamp differs. An event is bad when its transaction is not
    completed or differs in amount or timestamp.
    """
    by_txn: dict[str, list[Purchase]] = {}
    for txn_id, event in events:
        by_txn.setdefault(txn_id, []).append(event)
    bad_txn: set[str] = set()
    for txn_id, txn in transactions.items():
        found = by_txn.get(txn_id, [])
        if len(found) != 1 or found[0].amount != txn.amount or found[0].ms != txn.ms:
            bad_txn.add(txn.customer_id)
    bad_event: set[str] = set()
    for txn_id, event in events:
        match = transactions.get(txn_id)
        if match is None or match.amount != event.amount or match.ms != event.ms:
            bad_event.add(event.customer_id)
    return bad_txn, bad_event


def support_mismatches(
    counted: Mapping[str, int], stored: Mapping[str, int], customers: Iterable[str]
) -> set[str]:
    return {c for c in customers if counted.get(c, 0) != stored.get(c, 0)} | (
        set(counted) - set(stored)
    )


def report_lines(results: Mapping[str, set[str]]) -> tuple[list[str], bool]:
    lines: list[str] = []
    ok = True
    for name in CHECK_NAMES:
        bad = results[name]
        lines.append(f"{name} {len(bad)}")
        if bad:
            ok = False
            ids = sorted_ids(bad)
            lines.append("  customers: " + ", ".join(ids[:MAX_IDS]))
    return lines, ok


def _ms(value: datetime) -> int:
    return ms_from_ts(value)


def run_checks(
    conn: psycopg.Connection[Any], db: Database[dict[str, Any]]
) -> dict[str, set[str]]:
    """All seven checks on one PostgreSQL snapshot. Raises ``CommandFailure``."""
    with conn.transaction():
        conn.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
        row = conn.execute(
            "SELECT as_of_date FROM dataset_metadata WHERE id = 1"
        ).fetchone()
        if row is None:
            raise CommandFailure("no dataset is loaded", ExitCode.FAILURE)
        as_of: date = row[0]
        windows = Windows(as_of)
        customers = [r[0] for r in conn.execute("SELECT id FROM customers")]
        txns = {
            tid: Purchase(cid, amount, _ms(ts))
            for tid, cid, amount, ts in conn.execute(COMPLETED_SQL)
        }
        stored_support = dict(
            conn.execute(
                "SELECT customer_id, support_requests FROM customer_metrics"
            ).fetchall()
        )
        metrics_bad = {r[0] for r in conn.execute(METRICS_ROW_SQL)}
        params = {"day": as_of, "as_of": as_of}
        status_bad = {r[0] for r in conn.execute(STATUS_SQL, params)}
        overlap_bad = {r[0] for r in conn.execute(OVERLAP_SQL)}
    col = db[COLLECTION]
    event_customers = [
        d["_id"] for d in col.aggregate([{"$group": {"_id": "$customer_id"}}])
    ]
    purchases = [
        (
            str(d["metadata"].get("transaction_id")),
            Purchase(
                str(d["customer_id"]),
                d["metadata"]["amount"].to_decimal(),
                _ms(d["timestamp"]),
            ),
        )
        for d in col.find(
            {"event_type": "billing_update", "metadata.billing_action": "purchase"},
            {"_id": 0, "customer_id": 1, "timestamp": 1, "metadata": 1},
        )
    ]
    counted = {
        d["_id"]: int(d["n"])
        for d in col.aggregate(
            [
                {
                    "$match": {
                        "event_type": "support_ticket",
                        "timestamp": {
                            "$gte": windows.utc_90_start,
                            "$lt": windows.utc_end_exclusive,
                        },
                    }
                },
                {"$group": {"_id": "$customer_id", "n": {"$sum": 1}}},
            ]
        )
    }
    bad_txn, bad_event = transaction_checks(txns, purchases)
    return {
        "orphan-event": orphan_events(event_customers, customers),
        "transaction-to-event": bad_txn,
        "event-to-transaction": bad_event,
        "support-ticket": support_mismatches(counted, stored_support, customers),
        "metrics-row": metrics_bad,
        "subscription-status": status_bad,
        "subscription-overlap": overlap_bad,
    }


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="python -m scripts.check_consistency")
    parser.add_argument("--profile", choices=sorted(PROFILES), default="dev")
    parser.add_argument("--statement-timeout-ms", default=None)
    return parser


def check(creds: Any, timeout_ms: int) -> tuple[list[str], bool]:
    conn, client, db = open_stores(creds, timeout_ms, pg_role="analytics", app=COMMAND)
    try:
        results = run_checks(conn, db)
    except psycopg.Error as exc:
        raise CommandFailure(
            f"{BUSINESS_STORE}: {classify_pg_error(exc)}", ExitCode.FAILURE
        ) from None
    except PyMongoError as exc:
        raise CommandFailure(
            f"{ACTIVITY_STORE}: {classify_mongo_error(exc)}", ExitCode.FAILURE
        ) from None
    finally:
        conn.close()
        client.close()
    return report_lines(results)


def main(
    argv: Sequence[str] | None = None, *, env: Mapping[str, str] | None = None
) -> int:
    args = build_parser().parse_args(argv)
    environment = dict(os.environ) if env is None else dict(env)
    state = {"reporter": Reporter()}

    def body() -> int:
        timeout_ms = parse_statement_timeout(args.statement_timeout_ms, environment)
        creds = load_credentials(PROFILES[args.profile], env=environment)
        state["reporter"] = Reporter(creds.secrets())
        lines, ok = check(creds, timeout_ms)
        for line in lines:
            state["reporter"].info(line)
        return int(ExitCode.OK if ok else ExitCode.REFUSED)

    return run_cli(COMMAND, body, lambda line: state["reporter"].error(line))


if __name__ == "__main__":
    raise SystemExit(main())
