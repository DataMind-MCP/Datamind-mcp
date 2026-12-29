"""Activity_Repository and Activity_Service on a reset-built dataset (task 15.3)."""

from __future__ import annotations

from datetime import date, datetime, timezone
from typing import Any

import pytest

from app.repositories.activity import ActivityRepository
from app.repositories.errors import RepositoryValidationError
from app.repositories.metadata import MetadataRepository
from app.services.activity import ActivityService
from tests.integration.conftest import Targets, mongo_db

pytestmark = pytest.mark.destructive

A = date(2026, 12, 23)


class NoStore:
    """A connections stand-in whose store access fails the test."""

    mongo_db_name = "datamind_activity_test"

    @property
    def mongo(self) -> Any:
        raise AssertionError("a query reached the database")


@pytest.fixture(scope="module")
def repo(runtime: Any) -> ActivityRepository:
    return ActivityRepository(runtime)


@pytest.fixture(scope="module")
def busy_customer(built_dataset: Targets) -> tuple[str, int]:
    client, db = mongo_db(built_dataset, "mongo_reader")
    try:
        top = next(
            db["activity_events"].aggregate(
                [
                    {"$group": {"_id": "$customer_id", "n": {"$sum": 1}}},
                    {"$sort": {"n": -1}},
                    {"$limit": 1},
                ]
            )
        )
    finally:
        client.close()
    return str(top["_id"]), int(top["n"])


@pytest.mark.parametrize(
    "value", [{"$ne": None}, {"$where": "1"}, {"$gt": ""}, [{"$gt": ""}], "$where"]
)
def test_injection_values_never_reach_the_database(value: object) -> None:
    repo = ActivityRepository(NoStore())  # type: ignore[arg-type]
    with pytest.raises(RepositoryValidationError) as info:
        repo.search({"customer_id": value, "as_of_date": A})
    assert info.value.field == "customer_id"


def test_order_default_limit_and_full_counts(
    repo: ActivityRepository, busy_customer: tuple[str, int]
) -> None:
    customer, total = busy_customer
    assert total > 50
    page = repo.search({"customer_id": customer, "as_of_date": A})
    stamps = [e.timestamp for e in page.events]
    assert len(page.events) == 50 and stamps == sorted(stamps, reverse=True)
    assert sum(page.event_counts.values()) == total
    for n in (1, 7, 50):
        sized = repo.search({"customer_id": customer, "as_of_date": A, "limit": n})
        assert len(sized.events) == n and sum(sized.event_counts.values()) == total
    for bad in (0, 51):
        with pytest.raises(RepositoryValidationError):
            repo.search({"customer_id": customer, "as_of_date": A, "limit": bad})


def test_event_type_filter_and_offsets(
    repo: ActivityRepository, busy_customer: tuple[str, int]
) -> None:
    customer, _ = busy_customer
    logins = repo.search(
        {"customer_id": customer, "as_of_date": A, "event_types": ["login"]}
    )
    assert set(logins.event_counts) <= {"login"} and all(
        e.event_type == "login" for e in logins.events
    )
    base = {"customer_id": customer, "as_of_date": A, "limit": 50}
    with_z = repo.search(
        {
            **base,
            "timestamp_range": {
                "start": "2026-06-01T00:00:00Z",
                "end": "2026-07-01T00:00:00Z",
            },
        }
    )
    no_offset = repo.search(
        {
            **base,
            "timestamp_range": {
                "start": "2026-06-01T00:00:00",
                "end": "2026-07-01T00:00:00",
            },
        }
    )
    shifted = repo.search(
        {
            **base,
            "timestamp_range": {
                "start": "2026-06-01T02:00:00+02:00",
                "end": "2026-07-01T02:00:00+02:00",
            },
        }
    )
    assert with_z == no_offset == shifted
    empty = repo.search(
        {
            **base,
            "timestamp_range": {
                "start": "2001-01-01T00:00:00Z",
                "end": "2001-01-02T00:00:00Z",
            },
        }
    )
    assert empty.events == () and dict(empty.event_counts) == {}


def test_as_of_cap_and_explicit_range(
    repo: ActivityRepository, built_dataset: Targets
) -> None:
    client, db = mongo_db(built_dataset, "mongo_loader")
    future = {
        "event_id": "EVT-99999999",
        "customer_id": "CUST-0001",
        "event_type": "login",
        "timestamp": datetime(2027, 1, 5, 12, 0, tzinfo=timezone.utc),
        "metadata": {"channel": "web"},
    }
    try:
        db["activity_events"].insert_one(dict(future))
        capped = repo.search(
            {"customer_id": "CUST-0001", "as_of_date": A, "event_types": ["login"]}
        )
        assert all(e.timestamp.date() <= A for e in capped.events)
        ranged = repo.search(
            {
                "customer_id": "CUST-0001",
                "as_of_date": A,
                "event_types": ["login"],
                "timestamp_range": {"start": "2027-01-01T00:00:00Z"},
            }
        )
        assert [e.timestamp for e in ranged.events] == [future["timestamp"]]
    finally:
        db["activity_events"].delete_one({"event_id": "EVT-99999999"})
        client.close()


def test_activity_service_end_to_end(
    runtime: Any, busy_customer: tuple[str, int]
) -> None:
    customer, total = busy_customer
    service = ActivityService(MetadataRepository(runtime), ActivityRepository(runtime))
    out = service.search_activity_logs(user_id=customer, limit=10).model_dump()
    assert out["user_id"] == customer and out["returned"] == 10 == len(out["events"])
    assert out["returned"] == min(10, sum(out["event_counts"].values()))
    assert sum(out["event_counts"].values()) == total
    for event in out["events"]:
        assert event["timestamp"].endswith("Z") and event["user_id"] == customer
        assert "event_id" not in event
        for value in event["metadata"].values():
            assert value is None or isinstance(value, (str, int, float, bool))
    purchases = service.search_activity_logs(
        user_id=customer, event_types=["billing_update"], limit=50
    )
    amounts = [e.metadata["amount"] for e in purchases.events if "amount" in e.metadata]
    assert amounts and all(isinstance(a, float) for a in amounts)
