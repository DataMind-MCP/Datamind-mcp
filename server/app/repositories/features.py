"""Facts_Reader: raw facts at a cut-off date for the churn Feature_Builder.

Phase 5, design 3 (P5-01, P5-08). One reader serves training (cut-off ``T``),
batch scoring and ``predict_churn`` (cut-off ``A``), so all three see exactly
the same facts (Requirement 3.3).

Every statement filters on the cut-off (D8 control 1):

* customers who signed up on or before it, with the attributes drawn once at
  signup (segment, industry, region, seats);
* subscriptions that started on or before it, with an ``end_date`` or
  ``cancelled_at`` later than the cut-off read as NULL (the Active_Predicate at
  the cut-off is unchanged by that, and no later date is visible);
* transactions and events before the end of the cut-off day (UTC).

Never read: ``customers.status``, ``customers.churned_at``, ``customer_metrics``,
``churn_predictions`` and ``billing_update`` events with ``billing_action =
cancelled`` (D8 control 2). The SQL is constant text; values are bound
parameters. PostgreSQL runs in one read-only ``REPEATABLE READ`` transaction.

:func:`read_facts` takes a PostgreSQL connection and a MongoDB database, so the
``ml`` training package and ``scripts/score_batch.py`` call it with their own
connections; :class:`FeatureFactsRepository` runs it on the application's
read-only pool and client. This module is not one of the import-rule-1 query
repositories for that reason.
"""

from __future__ import annotations

import itertools
import re
from collections.abc import Iterable, Mapping, Sequence
from datetime import date, datetime, time, timedelta, timezone
from decimal import Decimal
from typing import Any, Final

import psycopg
from pymongo.database import Database
from pymongo.errors import PyMongoError

from app.domain.constants import ENTITY_ID_PATTERN
from app.domain.ids import subscription_sort_key
from app.domain.sql_fragments import CUSTOMER_ID_ORDER_SQL
from app.domain.status_rules import Windows
from app.ml.facts import ActivityFacts, CustomerFacts, SubscriptionFact, TransactionFact
from app.repositories.connections import DatabaseConnections
from app.repositories.errors import (
    RepositoryError,
    RepositoryValidationError,
    mongo_error,
    pg_error,
)

COLLECTION: Final = "activity_events"
DEFAULT_TIMEOUT_MS: Final = 5000
# Contract ids: an unknown id is a valid request and ends in not_found (D3).
_ENTITY_ID: Final = re.compile(
    ENTITY_ID_PATTERN.replace("^", r"\A").replace("$", r"\Z")
)

_IDS: Final = "(%(ids)s::text[] IS NULL OR {col} = ANY(%(ids)s::text[]))"
TRANSACTION_SQL: Final = "SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY"
CUSTOMERS_SQL: Final = (
    "SELECT c.id, c.created_at, c.segment, c.industry, c.region, c.seats"
    " FROM customers c WHERE c.created_at <= %(cutoff)s::date AND "
    + _IDS.format(col="c.id")
    + f" ORDER BY {CUSTOMER_ID_ORDER_SQL}"
)
SUBSCRIPTIONS_SQL: Final = (
    "SELECT s.customer_id, s.id, s.start_date,"
    " CASE WHEN s.end_date < %(cutoff)s::date THEN s.end_date END,"
    " CASE WHEN s.cancelled_at <= %(cutoff)s::date THEN s.cancelled_at END,"
    " s.term_months, s.monthly_price"
    " FROM subscriptions s WHERE s.start_date <= %(cutoff)s::date AND "
    + _IDS.format(col="s.customer_id")
)
TRANSACTIONS_SQL: Final = (
    "SELECT t.customer_id, t.amount, t.transaction_date, t.transaction_status"
    " FROM transactions t WHERE t.transaction_date < %(end)s AND "
    + _IDS.format(col="t.customer_id")
)
EVENT_PROJECTION: Final = {
    "_id": 0,
    "customer_id": 1,
    "event_type": 1,
    "timestamp": 1,
    "metadata.billing_action": 1,
    "metadata.priority": 1,
}


def end_of_day(cutoff: date) -> datetime:
    """The first instant after the cut-off day, UTC (exclusive bound)."""
    return datetime.combine(cutoff + timedelta(days=1), time.min, timezone.utc)


def utc_date(value: datetime) -> date:
    if value.tzinfo is None:
        value = value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc).date()


def validate_cutoff(value: object) -> date:
    if isinstance(value, datetime) or not isinstance(value, date):
        raise RepositoryValidationError("cutoff")
    return value


def validate_customer_ids(value: object) -> list[str] | None:
    if value is None:
        return None
    if not isinstance(value, (list, tuple)) or not value:
        raise RepositoryValidationError("customer_ids")
    ids: list[str] = []
    for item in value:
        if type(item) is not str or not _ENTITY_ID.match(str(item)):
            raise RepositoryValidationError("customer_ids")
        if item not in ids:
            ids.append(item)
    return ids


def event_filter(cutoff: date, ids: Sequence[str] | None) -> dict[str, Any]:
    flt: dict[str, Any] = {"timestamp": {"$lt": end_of_day(cutoff)}}
    if ids is not None:
        flt["customer_id"] = {"$in": list(ids)}
    return flt


def accumulate(
    documents: Iterable[Mapping[str, Any]], windows: Windows
) -> dict[str, ActivityFacts]:
    """One ``ActivityFacts`` per customer from a ``customer_id``-sorted stream."""
    result: dict[str, ActivityFacts] = {}
    for customer, group in itertools.groupby(documents, key=lambda d: d["customer_id"]):
        acc = result.setdefault(str(customer), ActivityFacts(windows))
        for doc in group:
            meta = doc.get("metadata") or {}
            action = meta.get("billing_action")
            priority = meta.get("priority")
            acc.add(
                str(doc["event_type"]),
                utc_date(doc["timestamp"]),
                action if isinstance(action, str) else None,
                priority if isinstance(priority, str) else None,
            )
    return result


def read_postgres(
    conn: psycopg.Connection[Any], cutoff: date, ids: Sequence[str] | None
) -> tuple[
    list[tuple[Any, ...]],
    dict[str, list[SubscriptionFact]],
    dict[str, list[TransactionFact]],
]:
    params = {"cutoff": cutoff, "end": end_of_day(cutoff), "ids": ids}
    with conn.transaction():
        conn.execute(TRANSACTION_SQL)
        customers = [tuple(r) for r in conn.execute(CUSTOMERS_SQL, params).fetchall()]
        subs: dict[str, list[SubscriptionFact]] = {}
        for cid, sid, start, end, cancel, term, price in conn.execute(
            SUBSCRIPTIONS_SQL, params
        ):
            subs.setdefault(str(cid), []).append(
                SubscriptionFact(
                    start,
                    end,
                    cancel,
                    subscription_sort_key(sid),
                    int(term),
                    Decimal(price),
                )
            )
        txns: dict[str, list[TransactionFact]] = {}
        for cid, amount, ts, status in conn.execute(TRANSACTIONS_SQL, params):
            txns.setdefault(str(cid), []).append(
                TransactionFact(Decimal(amount), utc_date(ts), str(status))
            )
    return customers, subs, txns


def read_events(
    db: Database[dict[str, Any]],
    cutoff: date,
    ids: Sequence[str] | None,
    timeout_ms: int,
) -> dict[str, ActivityFacts]:
    cursor = (
        db[COLLECTION]
        .find(event_filter(cutoff, ids), EVENT_PROJECTION, max_time_ms=timeout_ms)
        .sort([("customer_id", 1), ("timestamp", 1)])
        .batch_size(10_000)
    )
    return accumulate(cursor, Windows(cutoff))


def assemble(
    day: date,
    customers: Sequence[tuple[Any, ...]],
    subs: Mapping[str, list[SubscriptionFact]],
    txns: Mapping[str, list[TransactionFact]],
    events: Mapping[str, ActivityFacts],
) -> dict[str, CustomerFacts]:
    """``CustomerFacts`` per id, in the (numeric id) order of ``customers``."""
    windows = Windows(day)
    facts: dict[str, CustomerFacts] = {}
    for cid, created_at, segment, industry, region, seats in customers:
        key = str(cid)
        facts[key] = CustomerFacts(
            customer_id=key,
            created_at=created_at,
            segment=str(segment),
            industry=str(industry),
            region=str(region),
            seats=int(seats),
            cutoff=day,
            subscriptions=tuple(subs.get(key, ())),
            transactions=tuple(txns.get(key, ())),
            activity=events.get(key) or ActivityFacts(windows),
        )
    return facts


def read_facts(
    conn: psycopg.Connection[Any],
    db: Database[dict[str, Any]],
    cutoff: object,
    customer_ids: object = None,
    *,
    timeout_ms: int = DEFAULT_TIMEOUT_MS,
) -> dict[str, CustomerFacts]:
    """Facts at ``cutoff`` per customer id, in numeric id order.

    ``customer_ids=None`` reads every customer. Driver exceptions propagate;
    callers map them to their own error vocabulary.
    """
    day = validate_cutoff(cutoff)
    ids = validate_customer_ids(customer_ids)
    customers, subs, txns = read_postgres(conn, day, ids)
    present = [str(row[0]) for row in customers]
    if ids is not None and not present:
        return {}
    events = read_events(db, day, present if ids is not None else None, timeout_ms)
    return assemble(day, customers, subs, txns, events)


class FeatureFactsRepository:
    """:func:`read_facts` on the application's read-only pool and client."""

    def __init__(
        self,
        connections: DatabaseConnections,
        *,
        query_timeout_ms: int = DEFAULT_TIMEOUT_MS,
    ) -> None:
        self._connections = connections
        self._timeout_ms = query_timeout_ms

    def load(self, cutoff: object, customer_ids: object) -> dict[str, CustomerFacts]:
        day = validate_cutoff(cutoff)
        ids = validate_customer_ids(customer_ids)
        if ids is None:
            raise RepositoryValidationError("customer_ids")
        pool = self._connections.postgres
        client = self._connections.mongo
        if pool is None or client is None:
            raise RepositoryError("not_configured")
        db = client[self._connections.mongo_db_name]
        try:
            with pool.connection() as conn:
                customers, subs, txns = read_postgres(conn, day, ids)
        except psycopg.Error as exc:
            raise pg_error(exc) from None
        except Exception as exc:  # pool timeout
            raise pg_error(exc) from None
        present = [str(row[0]) for row in customers]
        try:
            events = read_events(db, day, present, self._timeout_ms) if present else {}
        except PyMongoError as exc:
            raise mongo_error(exc) from None
        return assemble(day, customers, subs, txns, events)
