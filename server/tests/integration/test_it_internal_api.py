"""P6-04 on a reset-built test dataset: Dashboard_Repository, the new
Activity_Repository reads and the Internal_Data_Service end to end.

Destructive only on the guarded ``_test`` stores (the same reset build as the
other integration tests). Three churn predictions of a test-only model version
are inserted by the test Owner_Role and deleted again; reads run as the
read-only Analytics_Role and activity reader.
"""

from __future__ import annotations

import asyncio
from collections.abc import Iterator
from datetime import date, datetime, timedelta, timezone
from typing import Any, cast

import pytest

from app.repositories.activity import ActivityRepository
from app.repositories.connections import ComponentHealth
from app.repositories.customers import CustomerRepository
from app.repositories.dashboard import DashboardRepository
from app.repositories.errors import RepositoryValidationError
from app.repositories.metadata import MetadataRepository
from app.services.internal_api import InternalDataService
from tests.integration.conftest import Targets, connect_owner, mongo_db
from tests.test_rest_contract import INTERNAL, validator

pytestmark = pytest.mark.destructive

A = date(2026, 12, 23)
UTC = timezone.utc
VERSION = "it-dash-v1"
SCORES = (
    ("0.9000", "high", True),
    ("0.1500", "medium", False),
    ("0.0200", "low", False),
)


@pytest.fixture(scope="module")
def scored(built_dataset: Targets) -> Iterator[list[str]]:
    """Three non-churned customers with a stored prediction of ``VERSION``."""
    conn = connect_owner(built_dataset)
    try:
        rows = conn.execute(
            "SELECT c.id FROM customers c"
            " JOIN customer_metrics m ON m.customer_id = c.id"
            " WHERE c.status <> 'churned'"
            " ORDER BY substr(c.id, 6)::numeric LIMIT 3"
        ).fetchall()
        ids = [str(r[0]) for r in rows]
        assert len(ids) == 3
        with conn.transaction():
            for cid, (p, risk, will) in zip(ids, SCORES):
                conn.execute(
                    "INSERT INTO churn_predictions (customer_id, model_version,"
                    " churn_probability, churn_risk, will_churn, scored_at)"
                    " VALUES (%s, %s, %s::numeric, %s, %s, %s)",
                    (
                        cid,
                        VERSION,
                        p,
                        risk,
                        will,
                        datetime(2026, 12, 24, 1, tzinfo=UTC),
                    ),
                )
        yield ids
    finally:
        conn.execute(
            "DELETE FROM churn_predictions WHERE model_version = %s", (VERSION,)
        )
        conn.close()


@pytest.fixture(scope="module")
def dash(runtime: Any) -> DashboardRepository:
    return DashboardRepository(runtime)


def _owner_scalar(targets: Targets, sql: str) -> Any:
    conn = connect_owner(targets)
    try:
        row = conn.execute(sql).fetchone()
        return row[0] if row else None
    finally:
        conn.close()


def _list(dash: DashboardRepository, **params: object) -> tuple[list[Any], int]:
    rows, total, _ = dash.list_customers(
        as_of_date=A, model_version=VERSION, params=params
    )
    return rows, total


def test_per_customer_source_sort_and_no_invented_probability(
    dash: DashboardRepository, scored: list[str], built_dataset: Targets
) -> None:
    rows, total = _list(dash, sort="churnProbability", order="desc", pageSize=100)
    assert total == _owner_scalar(
        built_dataset, "SELECT count(*) FROM customer_metrics"
    )
    assert [r["customer_id"] for r in rows[:3]] == scored
    assert [r["churn_risk_source"] for r in rows[:3]] == ["model"] * 3
    assert [str(r["churn_probability"]) for r in rows[:3]] == [s[0] for s in SCORES]
    for r in rows[3:]:
        assert r["churn_risk_source"] == "rule" and r["churn_probability"] is None
        assert r["will_churn"] is None
    no_model, _, _ = dash.list_customers(
        as_of_date=A, model_version=None, params={"pageSize": 100}
    )
    assert {r["churn_risk_source"] for r in no_model} == {"rule"}


def test_pages_cover_every_customer_once_in_id_order(
    dash: DashboardRepository, scored: list[str]
) -> None:
    seen: list[str] = []
    page = 1
    while True:
        rows, total = _list(dash, page=page, pageSize=37)
        if not rows:
            break
        seen += [r["customer_id"] for r in rows]
        page += 1
    assert len(seen) == len(set(seen)) == total
    assert seen == sorted(seen, key=lambda c: int(c[5:]))


def test_search_filters_and_parity_with_the_customer_repository(
    dash: DashboardRepository, runtime: Any, scored: list[str]
) -> None:
    rows, total = _list(dash, search="cust-000", pageSize=100)
    assert total == len(rows) and all(
        r["customer_id"].startswith("CUST-000") for r in rows
    )
    name = rows[0]["company_name"]
    fragment = name[1:5].upper()
    hits, _ = _list(dash, search=fragment, pageSize=100)
    assert all(
        fragment.lower() in h["company_name"].lower()
        or h["customer_id"].lower().startswith(fragment.lower())
        for h in hits
    )
    assert any(h["customer_id"] == rows[0]["customer_id"] for h in hits)
    assert _list(dash, search="%")[1] == 0 and _list(dash, search="_")[1] == 0
    phase3 = CustomerRepository(runtime)
    for tier in ("starter", "growth", "enterprise"):
        filtered, n = _list(dash, planTier=tier, pageSize=100)
        assert {r["plan_tier"] for r in filtered} <= {tier}
        summary = phase3.list_customers(
            as_of_date=A, filter_params={"plan_tier": tier}, limit=1
        ).summary
        assert n == summary.customers
    with pytest.raises(RepositoryValidationError):
        _list(dash, sort="contact_email")


def test_detail_exists_and_missing(
    dash: DashboardRepository, scored: list[str]
) -> None:
    row = dash.customer_detail(
        as_of_date=A, model_version=VERSION, customer_id=scored[0]
    )
    assert row is not None and row["churn_risk_source"] == "model"
    assert row["last_status"] in ("active", "cancelled", "expired")
    assert (
        dash.customer_detail(
            as_of_date=A, model_version=VERSION, customer_id="CUST-999999"
        )
        is None
    )
    assert dash.customer_exists(scored[0]) and not dash.customer_exists("CUST-999999")


def test_overview_and_churn_aggregates_are_consistent(
    dash: DashboardRepository, scored: list[str], built_dataset: Targets
) -> None:
    raw = dash.overview(as_of_date=A, model_version=VERSION, months=12)
    total = sum(int(r["n"]) for r in raw["statuses"])
    assert total == _owner_scalar(
        built_dataset, "SELECT count(*) FROM customer_metrics"
    )
    live = total - sum(int(r["n"]) for r in raw["statuses"] if r["status"] == "churned")
    assert sum(int(r["n"]) for r in raw["segments"]) == live
    assert sum(int(r["n"]) for r in raw["risks"]) == live
    model = sum(int(r["n"]) for r in raw["risks"] if r["churn_risk_source"] == "model")
    assert model == 3
    assert len(raw["months"]) == 12 and raw["months"][-1] == "2026-12"
    assert {r["month"] for r in raw["revenue"]} <= set(raw["months"])
    churn = dash.churn_overview(as_of_date=A, model_version=VERSION, top=2)
    assert len(churn["probabilities"]) == 3
    assert [r["customer_id"] for r in churn["top"]] == scored[:2]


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


def test_keyset_pages_walk_the_whole_history(
    runtime: Any, busy_customer: tuple[str, int]
) -> None:
    repo = ActivityRepository(runtime)
    customer, total = busy_customer
    args: dict[str, object] = {"customer_id": customer, "as_of_date": A, "limit": 7}
    walked: list[Any] = []
    counts: dict[str, int] = {}
    while True:
        events, counts, cursor = repo.page(args)
        walked += events
        if cursor is None:
            break
        assert len(events) == 7
        args["cursor"] = cursor
    assert len(walked) == total == sum(counts.values())
    keys = [e.timestamp for e in walked]
    assert keys == sorted(keys, reverse=True)
    first = repo.search({"customer_id": customer, "as_of_date": A, "limit": 50})
    assert list(first.events) == walked[:50]
    logins, login_counts, _ = repo.page(
        {"customer_id": customer, "as_of_date": A, "event_types": ["login"]}
    )
    assert set(login_counts) <= {"login"} and all(
        e.event_type == "login" for e in logins
    )


def test_last_activity_and_daily_counts(
    runtime: Any, built_dataset: Targets, busy_customer: tuple[str, int]
) -> None:
    repo = ActivityRepository(runtime)
    customer, _ = busy_customer
    last = repo.last_activity([customer, "CUST-999999"], A)
    client, db = mongo_db(built_dataset, "mongo_reader")
    try:
        newest = next(
            db["activity_events"]
            .find({"customer_id": customer}, {"timestamp": 1})
            .sort("timestamp", -1)
            .limit(1)
        )["timestamp"]
        start = datetime(2026, 11, 24, tzinfo=UTC)
        window = db["activity_events"].count_documents(
            {"timestamp": {"$gte": start, "$lt": datetime(2026, 12, 24, tzinfo=UTC)}}
        )
    finally:
        client.close()
    assert set(last) == {customer}
    assert last[customer] == newest.replace(tzinfo=UTC)
    daily = repo.daily_counts(A, 30)
    assert sum(n for _, _, n in daily) == window
    assert {d for d, _, _ in daily} <= {
        (A - timedelta(days=i)).isoformat() for i in range(30)
    }


class Health:
    async def check(self) -> dict[str, ComponentHealth]:
        return {
            "postgres": ComponentHealth("up", 1),
            "mongodb": ComponentHealth("up", 1),
        }


class VersionOnly:
    """The service needs only ``model_version`` for the reads tested here."""

    model_version = VERSION


def test_service_end_to_end_matches_the_contract(
    runtime: Any, scored: list[str], busy_customer: tuple[str, int]
) -> None:
    service = InternalDataService(
        metadata=MetadataRepository(runtime),
        dashboard=DashboardRepository(runtime),
        activity=ActivityRepository(runtime),
        health=Health(),
        budget_s=30,
        prediction=cast(Any, VersionOnly()),
    )

    def valid(name: str, data: Any) -> Any:
        errors = list(validator(INTERNAL[name]["data"]).iter_errors(data))
        assert errors == [], (name, errors[:1])
        return data

    async def run() -> None:
        overview = valid(
            "internal.overview",
            await service.overview("VIEWER", months=12, activity_days=30),
        )
        assert overview["churn"]["sourceCounts"]["model"] == 3
        assert overview["churn"]["predictedChurnRate"] == round(1 / 3, 4)
        listing = valid(
            "internal.customers.list",
            await service.customers(
                "DATA_ANALYST", {"sort": "churnProbability", "order": "desc"}
            ),
        )
        assert [i["churnProbability"] for i in listing["items"][:3]] == [
            0.9,
            0.15,
            0.02,
        ]
        assert all(i["churnProbability"] is None for i in listing["items"][3:])
        viewer = valid("internal.customers.list", await service.customers("VIEWER", {}))
        assert all(i["churnProbability"] is None for i in viewer["items"])
        for item in listing["items"]:
            assert "***@" in item["contactEmail"]
        detail = valid(
            "internal.customers.detail", await service.customer("ADMIN", scored[0])
        )
        assert detail["churn"]["willChurn"] is True
        customer, _ = busy_customer
        page = valid(
            "internal.customers.activity",
            await service.customer_activity("DATA_ANALYST", customer, {"limit": 5}),
        )
        assert len(page["items"]) == 5 and page["nextCursor"]
        churn = valid(
            "internal.churn.overview", await service.churn_overview("ADMIN", top=3)
        )
        assert [t["customerId"] for t in churn["topAtRisk"]] == scored
        assert sum(b["customers"] for b in churn["probabilityHistogram"]) == 3
        status = valid("internal.status", await service.status("ADMIN"))
        assert status["dataset"]["asOfDate"] == "2026-12-23"

    asyncio.run(run())
