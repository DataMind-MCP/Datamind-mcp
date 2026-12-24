"""Metrics_Materializer: ``customer_metrics`` and ``customers.status`` (design 10.1).

Usage (from ``server/``)::

    python -m scripts.materialize_metrics [--profile dev|test]
                                          [--statement-timeout-ms N]

Roles: the Loader_Role for PostgreSQL (read and upsert) and the activity
reader for MongoDB (events streamed in ``customer_id``/``timestamp`` index
order). Every value comes from ``status_rules.derive_customer``; Python
quantises, SQL only stores bound values. One PostgreSQL transaction: any
failure rolls back and names the store.
"""

from __future__ import annotations

import argparse
import itertools
import os
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from datetime import date, datetime, timezone
from decimal import Decimal
from typing import Any, Final

import psycopg
from pymongo.database import Database
from pymongo.errors import PyMongoError

from app.domain.ids import subscription_sort_key
from app.domain.sql_fragments import CUSTOMER_ID_ORDER_SQL
from app.domain.status_rules import (
    DerivedCustomer,
    EventAccumulator,
    Windows,
    derive_customer,
)
from scripts._cli_core import CommandFailure, ExitCode, run_cli
from scripts._config import (
    PROFILES,
    Credentials,
    assert_business_target,
    load_credentials,
    parse_statement_timeout,
)
from scripts._db import (
    BUSINESS_STORE,
    classify_pg_error,
    pg_connect,
    start_maintenance_session,
)
from scripts._mongo import (
    ACTIVITY_STORE,
    COLLECTION,
    classify_mongo_error,
    mongo_connect,
)
from scripts._report import Reporter

COMMAND: Final = "materialize_metrics"
APPLICATION_NAME: Final = "datamind-script-materialize"
BATCH: Final = 10_000
NO_DATASET: Final = "no dataset is loaded"

METADATA_SQL: Final = "SELECT as_of_date FROM dataset_metadata WHERE id = 1"
CUSTOMERS_SQL: Final = (
    "SELECT c.id, c.created_at, c.status FROM customers c "
    f"ORDER BY {CUSTOMER_ID_ORDER_SQL}"
)
SUBSCRIPTIONS_SQL: Final = (
    "SELECT customer_id, id, start_date, end_date, cancelled_at, term_months, "
    "monthly_price FROM subscriptions"
)
TRANSACTIONS_SQL: Final = (
    "SELECT customer_id, amount, transaction_date, transaction_status FROM transactions"
)
UPSERT_SQL: Final = (
    "INSERT INTO customer_metrics (customer_id, as_of_date, purchase_count, "
    "total_spending, last_activity_date, last_login_date, login_frequency, "
    "support_requests, usage_score, rule_churn_risk) "
    "VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s) "
    "ON CONFLICT (customer_id) DO UPDATE SET as_of_date = EXCLUDED.as_of_date, "
    "purchase_count = EXCLUDED.purchase_count, "
    "total_spending = EXCLUDED.total_spending, "
    "last_activity_date = EXCLUDED.last_activity_date, "
    "last_login_date = EXCLUDED.last_login_date, "
    "login_frequency = EXCLUDED.login_frequency, "
    "support_requests = EXCLUDED.support_requests, usage_score = EXCLUDED.usage_score, "
    "rule_churn_risk = EXCLUDED.rule_churn_risk"
)
STATUS_SQL: Final = "UPDATE customers SET status = %s WHERE id = %s AND status <> %s"
EVENT_PROJECTION: Final = {
    "_id": 0,
    "customer_id": 1,
    "event_type": 1,
    "timestamp": 1,
    "metadata.billing_action": 1,
}


@dataclass(frozen=True)
class SubFacts:
    start_date: date
    end_date: date | None
    cancelled_at: date | None
    sequence: int
    term_months: int
    monthly_price: Decimal


@dataclass(frozen=True)
class TxnFacts:
    amount: Decimal
    day: date
    status: str


def utc_date(value: datetime) -> date:
    if value.tzinfo is None:
        value = value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc).date()


def accumulate_events(
    documents: Iterable[Mapping[str, Any]], windows: Windows
) -> dict[str, EventAccumulator]:
    """One ``EventAccumulator`` per customer from a ``customer_id``-sorted stream."""
    result: dict[str, EventAccumulator] = {}
    for customer, group in itertools.groupby(documents, key=lambda d: d["customer_id"]):
        acc = result.setdefault(str(customer), EventAccumulator(windows))
        for doc in group:
            action = (doc.get("metadata") or {}).get("billing_action")
            acc.add(
                str(doc["event_type"]),
                utc_date(doc["timestamp"]),
                action if isinstance(action, str) else None,
            )
    return result


def derive_all(
    conn: psycopg.Connection[Any], db: Database[dict[str, Any]], as_of: date
) -> list[tuple[str, str, DerivedCustomer]]:
    """(customer id, stored status, derived values) for every customer, id order."""
    windows = Windows(as_of)
    customers = conn.execute(CUSTOMERS_SQL).fetchall()
    subs: dict[str, list[SubFacts]] = {}
    for cid, sid, start, end, cancel, term, price in conn.execute(SUBSCRIPTIONS_SQL):
        subs.setdefault(cid, []).append(
            SubFacts(start, end, cancel, subscription_sort_key(sid), term, price)
        )
    txns: dict[str, list[TxnFacts]] = {}
    for cid, amount, ts, status in conn.execute(TRANSACTIONS_SQL):
        txns.setdefault(cid, []).append(TxnFacts(amount, utc_date(ts), status))
    cursor = (
        db[COLLECTION]
        .find({}, EVENT_PROJECTION)
        .sort([("customer_id", 1), ("timestamp", -1)])
        .batch_size(BATCH)
    )
    events = accumulate_events(cursor, windows)
    rows: list[tuple[str, str, DerivedCustomer]] = []
    for cid, created_at, status in customers:
        acc = events.get(cid) or EventAccumulator(windows)
        derived = derive_customer(created_at, subs.get(cid, []), txns.get(cid, []), acc)
        rows.append((cid, status, derived))
    return rows


def materialize(
    conn: psycopg.Connection[Any], db: Database[dict[str, Any]]
) -> tuple[int, int]:
    """The materialiser transaction; returns (rows written, status changes)."""
    store = BUSINESS_STORE
    try:
        with conn.transaction():
            row = conn.execute(METADATA_SQL).fetchone()
            has_customer = conn.execute(
                "SELECT EXISTS (SELECT 1 FROM customers)"
            ).fetchone()
            if row is None or not (has_customer and has_customer[0]):
                raise CommandFailure(NO_DATASET)
            as_of: date = row[0]
            store = ACTIVITY_STORE
            derived = derive_all(conn, db, as_of)
            store = BUSINESS_STORE
            with conn.cursor() as cur:
                cur.executemany(
                    UPSERT_SQL,
                    [
                        (
                            cid,
                            as_of,
                            d.purchase_count,
                            d.total_spending,
                            d.last_activity_date,
                            d.last_login_date,
                            d.login_frequency,
                            d.support_requests,
                            d.usage_score,
                            d.rule_churn_risk,
                        )
                        for cid, _, d in derived
                    ],
                )
            changes = 0
            for cid, stored, d in derived:
                if stored != d.status:
                    cur2 = conn.execute(STATUS_SQL, (d.status, cid, d.status))
                    changes += cur2.rowcount
            return len(derived), changes
    except psycopg.Error as exc:
        raise CommandFailure(
            f"{store}: {classify_pg_error(exc)}", ExitCode.FAILURE
        ) from None
    except PyMongoError as exc:
        raise CommandFailure(
            f"{ACTIVITY_STORE}: {classify_mongo_error(exc)}", ExitCode.FAILURE
        ) from None


def open_stores(
    creds: Credentials,
    timeout_ms: int,
    *,
    pg_role: str = "loader",
    app: str = APPLICATION_NAME,
) -> tuple[psycopg.Connection[Any], Any, Database[dict[str, Any]]]:
    """PostgreSQL connection (pinned, target checked) and the reader's database."""
    url = creds.require(pg_role)  # type: ignore[arg-type]
    conn = pg_connect(url, application_name=app)
    try:
        start_maintenance_session(conn, timeout_ms)
        row = conn.execute("SELECT current_database()").fetchone()
        assert_business_target(creds, str(row[0]) if row else "")
        configured = creds.get("MONGODB_DB") if creds.profile.name == "dev" else None
        client, db = mongo_connect(
            creds.require("mongo_reader"), creds, configured_db=configured, app_name=app
        )
    except psycopg.Error as exc:
        conn.close()
        raise CommandFailure(
            f"{BUSINESS_STORE}: {classify_pg_error(exc)}", ExitCode.FAILURE
        ) from None
    except BaseException:
        conn.close()
        raise
    return conn, client, db


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="python -m scripts.materialize_metrics")
    parser.add_argument("--profile", choices=sorted(PROFILES), default="dev")
    parser.add_argument("--statement-timeout-ms", default=None)
    return parser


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
        conn, client, db = open_stores(creds, timeout_ms)
        try:
            rows, changes = materialize(conn, db)
        finally:
            conn.close()
            client.close()
        state["reporter"].info(f"customer_metrics rows written: {rows}")
        state["reporter"].info(f"customer status changes: {changes}")
        return int(ExitCode.OK)

    return run_cli(COMMAND, body, lambda line: state["reporter"].error(line))


if __name__ == "__main__":
    raise SystemExit(main())
