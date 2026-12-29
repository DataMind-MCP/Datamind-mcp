"""P5-08 / Checkpoint B: train/serve parity and post-``T`` invariance (D8 control 3).

On a reset-built test dataset (200 customers, the development seed and dates):

* the runtime ``FeatureFactsRepository`` (read-only pool and client) and the
  training reader ``read_facts`` (script connections) give identical feature
  rows at ``T`` and at ``A``;
* the rows at ``A`` agree with the Phase 3 ``customer_metrics`` values that the
  same Status_Rules produced;
* changing, then deleting, every row dated after ``T`` (and the excluded
  sources ``status``, ``churned_at`` and ``customer_metrics``) leaves every
  feature row at ``T`` unchanged, while the rows at ``A`` do change.

The mutation test runs last in this module; the next module rebuilds the data.
"""

from __future__ import annotations

from collections.abc import Iterator
from datetime import date, datetime, timedelta, timezone
from typing import Any

import numpy as np
import pytest

from app.domain.status_rules import last_login_days
from app.ml.features import FEATURE_NAMES, FeatureRow, build_row, is_scorable
from app.repositories.features import FeatureFactsRepository, read_facts
from tests.integration.conftest import Targets, connect_owner, connect_role, mongo_db

pytestmark = pytest.mark.destructive

T = date(2026, 9, 24)
A = date(2026, 12, 23)
END_T = datetime(2026, 9, 25, tzinfo=timezone.utc)


@pytest.fixture(scope="module")
def stores(built_dataset: Targets) -> Iterator[tuple[Any, Any]]:
    conn = connect_role(built_dataset, "analytics")
    client, db = mongo_db(built_dataset, "mongo_reader")
    try:
        yield conn, db
    finally:
        conn.close()
        client.close()


def rows_at(stores: tuple[Any, Any], day: date) -> dict[str, FeatureRow]:
    conn, db = stores
    facts = read_facts(conn, db, day, timeout_ms=60_000)
    return {cid: build_row(f) for cid, f in facts.items() if is_scorable(f)}


def same(a: FeatureRow, b: FeatureRow) -> bool:
    return bool(np.array_equal(np.array(a), np.array(b), equal_nan=True))


@pytest.mark.parametrize("day", [T, A])
def test_serving_repository_equals_the_training_reader(
    runtime: Any, stores: tuple[Any, Any], day: date
) -> None:
    training = rows_at(stores, day)
    sample = sorted(training)[:: max(1, len(training) // 30)]
    assert len(sample) >= 20
    served = FeatureFactsRepository(runtime, query_timeout_ms=60_000).load(
        day, [*sample, "CUST-DOES-NOT-EXIST"]
    )
    assert "CUST-DOES-NOT-EXIST" not in served
    for cid in sample:
        assert same(build_row(served[cid]), training[cid]), cid


def test_rows_at_a_agree_with_customer_metrics(stores: tuple[Any, Any]) -> None:
    conn, _ = stores
    rows = rows_at(stores, A)
    metrics = {
        str(r[0]): r[1:]
        for r in conn.execute(
            "SELECT m.customer_id, m.support_requests, m.usage_score,"
            " m.last_login_date, m.purchase_count, m.total_spending, c.created_at"
            " FROM customer_metrics m JOIN customers c ON c.id = m.customer_id"
        )
    }
    assert len(rows) > 100
    col = {name: i for i, name in enumerate(FEATURE_NAMES)}
    for cid, row in rows.items():
        support, usage, last_login, purchases, spending, created = metrics[cid]
        assert row[col["support_tickets_90d"]] == support, cid
        assert row[col["usage_score"]] == float(usage), cid
        assert row[col["last_login_days"]] == last_login_days(A, last_login, created)
        assert row[col["purchase_count"]] == purchases, cid
        assert row[col["total_spending"]] == float(spending), cid


def _mongo_post_t(targets: Targets) -> int:
    client, db = mongo_db(targets, "mongo_reader")
    try:
        return int(
            db["activity_events"].count_documents({"timestamp": {"$gte": END_T}})
        )
    finally:
        client.close()


def test_post_t_changes_and_deletions_do_not_move_features_at_t(
    built_dataset: Targets, stores: tuple[Any, Any]
) -> None:
    before_t = rows_at(stores, T)
    before_a = rows_at(stores, A)
    assert len(before_t) > 50
    owner = connect_owner(built_dataset)
    try:
        # 1. Change: rows dated after T and the excluded sources.
        changed = [
            owner.execute(
                "UPDATE transactions SET transaction_status = 'failed', amount = 1.00"
                " WHERE transaction_date >= %s",
                (END_T,),
            ).rowcount,
            owner.execute(
                "UPDATE subscriptions SET monthly_price = monthly_price + 1"
                " WHERE start_date > %s",
                (T,),
            ).rowcount,
            owner.execute(
                "UPDATE customers SET status = 'active', churned_at = NULL"
            ).rowcount,
            owner.execute(
                "UPDATE customer_metrics SET rule_churn_risk = 'low', usage_score = 0,"
                " support_requests = 0"
            ).rowcount,
        ]
        assert all(n > 0 for n in changed), changed
        after_change = rows_at(stores, T)
        assert after_change.keys() == before_t.keys()
        assert all(same(after_change[c], before_t[c]) for c in before_t)

        # 2. Delete: every transaction, subscription and event after T; later
        # end and cancel dates of rows started by T are removed as well.
        deleted = [
            owner.execute(
                "DELETE FROM transactions WHERE transaction_date >= %s", (END_T,)
            ).rowcount,
            owner.execute(
                "DELETE FROM subscriptions WHERE start_date > %s", (T,)
            ).rowcount,
            owner.execute(
                "UPDATE subscriptions SET end_date = NULL WHERE end_date >= %s", (T,)
            ).rowcount,
            owner.execute(
                "UPDATE subscriptions SET cancelled_at = NULL, status = 'active'"
                " WHERE cancelled_at > %s",
                (T,),
            ).rowcount,
        ]
        assert all(n > 0 for n in deleted), deleted
    finally:
        owner.close()
    assert _mongo_post_t(built_dataset) > 0
    client, db = mongo_db(built_dataset, "mongo_loader")
    try:
        removed = db["activity_events"].delete_many({"timestamp": {"$gte": END_T}})
        assert removed.deleted_count > 0
    finally:
        client.close()
    assert _mongo_post_t(built_dataset) == 0

    after_delete = rows_at(stores, T)
    assert after_delete.keys() == before_t.keys()
    assert all(same(after_delete[c], before_t[c]) for c in before_t)
    # The mutation was real: features at A did move.
    after_a = rows_at(stores, A)
    moved = [c for c in before_a if c in after_a and not same(after_a[c], before_a[c])]
    assert moved


def test_reader_sees_no_row_after_the_cutoff(stores: tuple[Any, Any]) -> None:
    conn, db = stores
    facts = read_facts(conn, db, T - timedelta(days=200), timeout_ms=60_000)
    for f in facts.values():
        assert f.created_at <= f.cutoff
        assert all(s.start_date <= f.cutoff for s in f.subscriptions)
        assert all(s.end_date is None or s.end_date < f.cutoff for s in f.subscriptions)
        assert all(t.day <= f.cutoff for t in f.transactions)
        acc = f.activity.events
        assert acc.last_activity is None or acc.last_activity <= f.cutoff
