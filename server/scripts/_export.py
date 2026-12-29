"""Canonical exporters (design 10.4, Req 8.7, 10.4).

The exported files are written with the same formatting functions as the
Generator, rows in the canonical order, so a correct round trip reproduces the
file digests and the Dataset_Checksum. Reads only.
"""

from __future__ import annotations

from collections.abc import Callable, Iterable
from datetime import date, datetime, timezone
from decimal import Decimal
from pathlib import Path
from typing import Any, Final

import psycopg

from app.domain.dataset_files import CSV_FILES, EVENTS_FILE, HashingWriter
from app.domain.formats import (
    csv_row,
    event_line,
    fmt_date,
    fmt_int,
    fmt_money,
    fmt_ts,
)
from app.domain.ids import event_sort_key
from app.domain.sql_fragments import (
    CUSTOMER_ID_ORDER_SQL,
    SUBSCRIPTION_ID_ORDER_SQL,
    TRANSACTION_ID_ORDER_SQL,
)
from scripts.gen.assemble import (
    CUSTOMER_COLUMNS,
    SUBSCRIPTION_COLUMNS,
    TRANSACTION_COLUMNS,
)

EXPORT_QUERIES: Final = {
    "customers.csv": (
        CUSTOMER_COLUMNS,
        "SELECT c.id, c.name, c.contact_name, c.email, c.segment, c.industry, "
        "c.region, c.seats, c.status, c.created_at, c.churned_at "
        f"FROM customers c ORDER BY {CUSTOMER_ID_ORDER_SQL}",
    ),
    "subscriptions.csv": (
        SUBSCRIPTION_COLUMNS,
        "SELECT s.id, s.customer_id, s.subscription_type, s.term_months, "
        "s.monthly_price, s.start_date, s.end_date, s.status, s.cancelled_at "
        f"FROM subscriptions s ORDER BY {SUBSCRIPTION_ID_ORDER_SQL}",
    ),
    "transactions.csv": (
        TRANSACTION_COLUMNS,
        "SELECT t.id, t.customer_id, t.subscription_id, t.amount, "
        "t.transaction_date, t.transaction_status "
        f"FROM transactions t ORDER BY {TRANSACTION_ID_ORDER_SQL}",
    ),
}


def fmt_value(value: object) -> str | None:
    """A database value in canonical file text."""
    if value is None:
        return None
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, Decimal):
        return fmt_money(value)
    if isinstance(value, int):
        return fmt_int(value)
    if isinstance(value, datetime):
        return fmt_ts(value)
    if isinstance(value, date):
        return fmt_date(value)
    if isinstance(value, str):
        return value
    raise TypeError(f"unexpected value type {type(value).__name__}")


def _write(path: Path, lines: Iterable[str]) -> str:
    writer = HashingWriter(path)
    try:
        for line in lines:
            writer.write(line)
    except BaseException:
        writer.abort()
        raise
    return writer.close()


def export_business(conn: psycopg.Connection[Any], directory: Path) -> dict[str, str]:
    """Write the three CSV files from PostgreSQL; return their SHA-256 digests.

    Runs in one ``REPEATABLE READ READ ONLY`` transaction so the three files
    come from one snapshot.
    """
    if not conn.autocommit:
        raise ValueError("export_business needs an autocommit connection")
    directory.mkdir(parents=True, exist_ok=True)
    sha: dict[str, str] = {}
    conn.execute("SET TIME ZONE 'UTC'")
    with conn.transaction():
        conn.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
        for name in CSV_FILES:
            columns, query = EXPORT_QUERIES[name]

            def rows(q: str = query, cols: tuple[str, ...] = columns) -> Iterable[str]:
                yield csv_row(cols)
                with conn.cursor() as cur:
                    cur.execute(q.encode())
                    for record in cur:
                        yield csv_row(tuple(fmt_value(v) for v in record))

            sha[name] = _write(directory / name, rows())
    return sha


def export_events(
    documents: Iterable[dict[str, Any]],
    directory: Path,
    to_decimal: Callable[[Any], Decimal],
) -> str:
    """Write ``activity_events.jsonl`` from MongoDB documents; return its digest.

    ``documents`` must be sorted by ``timestamp``; equal timestamps are ordered
    by the numeric ``event_id`` here. ``to_decimal`` converts a stored
    ``Decimal128`` amount (``Decimal128.to_decimal``) without a float step.
    """
    directory.mkdir(parents=True, exist_ok=True)

    def canonical(doc: dict[str, Any]) -> dict[str, object]:
        meta = dict(doc["metadata"])
        if "amount" in meta:
            meta["amount"] = to_decimal(meta["amount"])
        ts = doc["timestamp"]
        if isinstance(ts, datetime) and ts.tzinfo is None:
            ts = ts.replace(tzinfo=timezone.utc)  # PyMongo returns naive UTC
        return {
            "customer_id": doc["customer_id"],
            "event_id": doc["event_id"],
            "event_type": doc["event_type"],
            "metadata": meta,
            "timestamp": fmt_ts(ts),
        }

    def lines() -> Iterable[str]:
        group: list[dict[str, Any]] = []
        current: object = None
        for doc in documents:
            if group and doc["timestamp"] != current:
                for item in sorted(group, key=lambda d: event_sort_key(d["event_id"])):
                    yield event_line(canonical(item))
                group = []
            current = doc["timestamp"]
            group.append(doc)
        for item in sorted(group, key=lambda d: event_sort_key(d["event_id"])):
            yield event_line(canonical(item))

    return _write(directory / EVENTS_FILE, lines())
