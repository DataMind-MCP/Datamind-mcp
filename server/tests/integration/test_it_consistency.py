"""Consistency_Checker on a reset-built dataset, one broken fact at a time (task 15.4).

Each test breaks one fact, runs the checker, and restores the fact in
``finally`` (the deleted document is re-inserted, the changed status is set
back, the inserted rows are deleted), so the next test sees a clean store.
"""

from __future__ import annotations

from collections.abc import Callable
from datetime import datetime, timezone
from typing import Any

import pytest

from scripts import check_consistency
from tests.integration.conftest import Targets, connect_owner, mongo_db

pytestmark = pytest.mark.destructive


def _check(
    targets: Targets, capsys: pytest.CaptureFixture[str]
) -> tuple[int, list[str]]:
    code = check_consistency.main(["--profile", "test"], env=targets.env)
    return code, capsys.readouterr().out.splitlines()


def _failing(lines: list[str], name: str) -> list[str]:
    index = lines.index(next(line for line in lines if line.startswith(f"{name} ")))
    assert lines[index] != f"{name} 0", lines
    return lines[index + 1].removeprefix("  customers: ").split(", ")


def test_clean_dataset_passes(
    built_dataset: Targets, capsys: pytest.CaptureFixture[str]
) -> None:
    code, lines = _check(built_dataset, capsys)
    assert code == 0 and lines == [f"{n} 0" for n in check_consistency.CHECK_NAMES]


def _with_mongo(targets: Targets, action: Callable[[Any], Any]) -> Any:
    client, db = mongo_db(targets, "mongo_loader")
    try:
        return action(db["activity_events"])
    finally:
        client.close()


def test_orphan_event(
    built_dataset: Targets, capsys: pytest.CaptureFixture[str]
) -> None:
    event = {
        "event_id": "EVT-99999998",
        "customer_id": "CUST-9999",
        "event_type": "login",
        "timestamp": datetime(2026, 12, 1, tzinfo=timezone.utc),
        "metadata": {"channel": "web"},
    }
    _with_mongo(built_dataset, lambda c: c.insert_one(dict(event)))
    try:
        code, lines = _check(built_dataset, capsys)
        assert code == 1 and _failing(lines, "orphan-event") == ["CUST-9999"]
    finally:
        _with_mongo(built_dataset, lambda c: c.delete_one({"event_id": "EVT-99999998"}))


def test_deleted_purchase_event(
    built_dataset: Targets, capsys: pytest.CaptureFixture[str]
) -> None:
    doc = _with_mongo(
        built_dataset,
        lambda c: c.find_one({"metadata.billing_action": "purchase"}, {"_id": 0}),
    )
    _with_mongo(built_dataset, lambda c: c.delete_one({"event_id": doc["event_id"]}))
    try:
        code, lines = _check(built_dataset, capsys)
        assert code == 1 and _failing(lines, "transaction-to-event") == [
            doc["customer_id"]
        ]
        assert "event-to-transaction 0" in lines
    finally:
        _with_mongo(built_dataset, lambda c: c.insert_one(dict(doc)))


def test_changed_subscription_status(
    built_dataset: Targets, capsys: pytest.CaptureFixture[str]
) -> None:
    owner = connect_owner(built_dataset)
    row: Any = owner.execute(
        "SELECT id, customer_id, status FROM subscriptions "
        "WHERE status = 'expired' LIMIT 1"
    ).fetchone()
    owner.execute("UPDATE subscriptions SET status = 'active' WHERE id = %s", (row[0],))
    try:
        code, lines = _check(built_dataset, capsys)
        assert code == 1 and _failing(lines, "subscription-status") == [row[1]]
    finally:
        owner.execute(
            "UPDATE subscriptions SET status = %s WHERE id = %s", (row[2], row[0])
        )
        owner.close()


def test_overlapping_subscription(
    built_dataset: Targets, capsys: pytest.CaptureFixture[str]
) -> None:
    owner = connect_owner(built_dataset)
    row: Any = owner.execute(
        "SELECT customer_id, start_date FROM subscriptions WHERE status = 'active' "
        "ORDER BY substr(id, 5)::numeric LIMIT 1"
    ).fetchone()
    owner.execute(
        "INSERT INTO subscriptions VALUES ('SUB-999999', %s, 'monthly', 1, 49.00, %s, "
        "NULL, 'active', NULL)",
        (row[0], row[1]),
    )
    try:
        code, lines = _check(built_dataset, capsys)
        assert code == 1 and _failing(lines, "subscription-overlap") == [row[0]]
    finally:
        owner.execute("DELETE FROM subscriptions WHERE id = 'SUB-999999'")
        owner.close()
    code, _ = _check(built_dataset, capsys)
    assert code == 0
