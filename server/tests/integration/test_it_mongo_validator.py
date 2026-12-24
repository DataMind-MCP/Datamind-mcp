"""Validator, indexes and user privileges on ``datamind_activity_test`` (task 9.6).

Destructive harness only. Each refused insert leaves the count unchanged;
each accepted document raises it by one. The module empties the collection at
start and end. Field-name facts for MongoDB 8.0.40 are asserted as observed
(``a.b``, ``$x`` and the empty key are stored; see the data dictionary).
"""

from __future__ import annotations

from collections.abc import Iterator
from datetime import datetime, timezone
from decimal import Decimal
from typing import Any

import pytest
from bson import Binary, ObjectId, Regex
from bson.decimal128 import Decimal128
from pymongo.errors import OperationFailure, WriteError

from scripts import mongo_setup
from tests.integration.conftest import (
    Targets,
    empty_activity,
    ensure_mongo_setup,
    mongo_db,
)

pytestmark = pytest.mark.destructive

TS = datetime(2026, 1, 1, 12, 0, tzinfo=timezone.utc)
_seq = iter(range(80_000_000, 81_000_000))


def doc(
    event_type: str = "login", metadata: dict[str, Any] | None = None, **top: Any
) -> dict[str, Any]:
    base: dict[str, Any] = {
        "event_id": f"EVT-{next(_seq)}",
        "customer_id": "CUST-0001",
        "event_type": event_type,
        "timestamp": TS,
        "metadata": {"channel": "web"} if metadata is None else metadata,
    }
    base.update(top)
    return base


@pytest.fixture(scope="module")
def setup_state(targets: Targets) -> Iterator[dict[str, Any]]:
    ensure_mongo_setup(targets)
    owner, odb = mongo_db(targets, "mongo_owner")
    first = (odb.command("listCollections", filter={"name": "activity_events"}), None)
    ensure_mongo_setup(targets)  # second run changes nothing
    second = odb.command("listCollections", filter={"name": "activity_events"})
    empty_activity(targets)
    info = {
        "options_first": first[0]["cursor"]["firstBatch"][0]["options"],
        "options_second": second["cursor"]["firstBatch"][0]["options"],
    }
    owner.close()
    yield info
    empty_activity(targets)


@pytest.fixture
def loader(setup_state: dict[str, Any], targets: Targets) -> Iterator[Any]:
    client, db = mongo_db(targets, "mongo_loader")
    try:
        yield db["activity_events"]
    finally:
        client.close()


def test_setup_is_idempotent(setup_state: dict[str, Any]) -> None:
    assert setup_state["options_first"] == setup_state["options_second"]
    options = setup_state["options_first"]
    assert (
        options["validationLevel"] == "strict"
        and options["validationAction"] == "error"
    )


LONG_KEY = "k" * 65
REFUSED = [
    ("key-65", doc(metadata={"channel": "web", LONG_KEY: "v"})),
    ("nested-object", doc(metadata={"channel": "web", "x": {"y": 1}})),
    ("array", doc(metadata={"channel": "web", "x": [1]})),
    ("string-201", doc(metadata={"channel": "web", "x": "s" * 201})),
    ("string-201-non-ascii", doc(metadata={"channel": "web", "x": "é" * 201})),
    ("key-65-non-ascii", doc(metadata={"channel": "web", "é" * 65: "v"})),
    ("date-value", doc(metadata={"channel": "web", "x": TS})),
    ("objectid-value", doc(metadata={"channel": "web", "x": ObjectId()})),
    ("binary-value", doc(metadata={"channel": "web", "x": Binary(b"\x00\x01")})),
    ("regex-value", doc(metadata={"channel": "web", "x": Regex("^a")})),
    ("login-no-channel", doc("login", {})),
    ("page-view-no-channel", doc("page_view", {"x": "y"})),
    ("ticket-no-priority", doc("support_ticket", {"ticket_category": "billing"})),
    ("billing-no-action", doc("billing_update", {})),
    (
        "purchase-no-amount",
        doc(
            "billing_update",
            {"billing_action": "purchase", "transaction_id": "TXN-000001"},
        ),
    ),
    ("feature-no-feature", doc("feature_usage", {"channel": "web"})),
    ("wrong-channel", doc("logout", {"channel": "email"})),
    (
        "wrong-priority",
        doc("support_ticket", {"ticket_category": "billing", "priority": "urgent"}),
    ),
    ("wrong-action", doc("billing_update", {"billing_action": "refund"})),
    (
        "purchase-no-txn",
        doc(
            "billing_update",
            {"billing_action": "purchase", "amount": Decimal128("1.00")},
        ),
    ),
    (
        "purchase-bad-txn",
        doc(
            "billing_update",
            {
                "billing_action": "purchase",
                "transaction_id": "TXN-12",
                "amount": Decimal128("1.00"),
            },
        ),
    ),
    (
        "purchase-txn-newline",
        doc(
            "billing_update",
            {
                "billing_action": "purchase",
                "transaction_id": "TXN-000001\n",
                "amount": Decimal128("1.00"),
            },
        ),
    ),
    (
        "purchase-double-amount",
        doc(
            "billing_update",
            {
                "billing_action": "purchase",
                "transaction_id": "TXN-000001",
                "amount": 12.5,
            },
        ),
    ),
    (
        "purchase-string-amount",
        doc(
            "billing_update",
            {
                "billing_action": "purchase",
                "transaction_id": "TXN-000001",
                "amount": "12.50",
            },
        ),
    ),
    ("event-id-7-digits", doc(event_id="EVT-1234567")),
    ("event-id-newline", doc(event_id="EVT-12345678\n")),
    ("customer-3-digits", doc(customer_id="CUST-001")),
    ("customer-lower", doc(customer_id="cust-0001")),
    ("customer-newline", doc(customer_id="CUST-0001\n")),
    ("timestamp-string", doc(timestamp="2026-01-01T12:00:00.000Z")),
    ("timestamp-number", doc(timestamp=1767268800000)),
    ("unknown-type", doc("purchase", {"billing_action": "purchase"})),
    ("extra-top-field", doc(extra="x")),
]
for _field in ("event_id", "customer_id", "event_type", "timestamp", "metadata"):
    _d = doc()
    del _d[_field]
    REFUSED.append((f"missing-{_field}", _d))


@pytest.mark.parametrize(("case", "document"), REFUSED, ids=[c for c, _ in REFUSED])
def test_validator_refuses(loader: Any, case: str, document: dict[str, Any]) -> None:
    before = loader.count_documents({})
    with pytest.raises(WriteError) as info:
        loader.insert_one(dict(document))
    assert info.value.code == 121, case
    assert loader.count_documents({}) == before


ACCEPTED = [
    ("key-64", doc(metadata={"channel": "web", "k" * 64: "v"})),
    ("string-200", doc(metadata={"channel": "web", "x": "s" * 200})),
    ("key-dash", doc(metadata={"channel": "web", "a-b": "v"})),
    ("key-space", doc(metadata={"channel": "web", "a b": "v"})),
    ("key-cyrillic", doc(metadata={"channel": "web", "ключ": "v"})),
    ("key-japanese", doc(metadata={"channel": "web", "キー": "v"})),
    ("key-64-non-ascii", doc(metadata={"channel": "web", "é" * 64: "v"})),
    ("key-64-kana", doc(metadata={"channel": "web", "キ" * 64: "v"})),
    ("key-64-emoji", doc(metadata={"channel": "web", "\U0001f600" * 64: "v"})),
    ("string-200-non-ascii", doc(metadata={"channel": "web", "x": "é" * 200})),
    ("key-dot", doc(metadata={"channel": "web", "a.b": "v"})),
    ("key-dollar", doc(metadata={"channel": "web", "$x": "v"})),
    ("key-empty", doc(metadata={"channel": "web", "": "v"})),
    (
        "primitive-types",
        doc(
            metadata={
                "channel": "web",
                "i": 1,
                "f": 1.5,
                "b": True,
                "n": None,
                "l": 2**40,
            }
        ),
    ),
    ("login", doc("login", {"channel": "web"})),
    ("logout", doc("logout", {"channel": "mobile"})),
    ("page_view", doc("page_view", {"channel": "web"})),
    ("dashboard_view", doc("dashboard_view", {"channel": "web"})),
    ("report_export", doc("report_export", {"channel": "web"})),
    ("api_call", doc("api_call", {"channel": "api"})),
    ("feature_usage", doc("feature_usage", {"feature": "alerts", "channel": "web"})),
    (
        "support_ticket",
        doc("support_ticket", {"ticket_category": "outage", "priority": "high"}),
    ),
    (
        "purchase",
        doc(
            "billing_update",
            {
                "billing_action": "purchase",
                "transaction_id": "TXN-000001",
                "amount": Decimal128(Decimal("99.50")),
            },
        ),
    ),
] + [
    (f"billing-{a}", doc("billing_update", {"billing_action": a}))
    for a in ("subscription_started", "renewed", "upgraded", "downgraded", "cancelled")
]


@pytest.mark.parametrize(("case", "document"), ACCEPTED, ids=[c for c, _ in ACCEPTED])
def test_validator_accepts(loader: Any, case: str, document: dict[str, Any]) -> None:
    before = loader.count_documents({})
    loader.insert_one(dict(document))
    assert loader.count_documents({}) == before + 1
    back = loader.find_one({"event_id": document["event_id"]}, {"_id": 0})
    assert back["metadata"] == document["metadata"], case


def test_purchase_amount_keeps_decimal128_scale(loader: Any) -> None:
    d = doc(
        "billing_update",
        {
            "billing_action": "purchase",
            "transaction_id": "TXN-000002",
            "amount": Decimal128(Decimal("100.00")),
        },
    )
    loader.insert_one(d)
    back = loader.find_one({"event_id": d["event_id"]})
    assert isinstance(back["metadata"]["amount"], Decimal128)
    assert str(back["metadata"]["amount"].to_decimal()) == "100.00"


def test_duplicate_event_id_is_refused(loader: Any) -> None:
    d = doc()
    loader.insert_one(dict(d))
    before = loader.count_documents({})
    with pytest.raises(WriteError) as info:
        loader.insert_one(dict(d))
    assert info.value.code == 11000
    assert loader.count_documents({}) == before


def test_indexes_and_query_plan(setup_state: dict[str, Any], targets: Targets) -> None:
    client, db = mongo_db(targets, "mongo_reader")
    try:
        info = db["activity_events"].index_information()
        assert sorted(info) == [
            "_id_",
            "customer_id_1_timestamp_-1",
            "event_id_1",
            "event_type_1_timestamp_-1",
        ]
        assert info["event_id_1"].get("unique") is True
        plan = (
            db["activity_events"]
            .find({"customer_id": "CUST-0001"})
            .sort([("timestamp", -1)])
            .explain()["queryPlanner"]["winningPlan"]
        )
        stages = _stages(plan)
        assert "IXSCAN" in stages and "COLLSCAN" not in stages and "SORT" not in stages
        assert _index_names(plan) == {"customer_id_1_timestamp_-1"}
    finally:
        client.close()


def _stages(plan: Any) -> list[str]:
    found: list[str] = []
    if isinstance(plan, dict):
        if "stage" in plan:
            found.append(plan["stage"])
        for value in plan.values():
            found += _stages(value)
    elif isinstance(plan, list):
        for value in plan:
            found += _stages(value)
    return found


def _index_names(plan: Any) -> set[str]:
    names: set[str] = set()
    if isinstance(plan, dict):
        if "indexName" in plan:
            names.add(plan["indexName"])
        for value in plan.values():
            names |= _index_names(value)
    elif isinstance(plan, list):
        for value in plan:
            names |= _index_names(value)
    return names


def _refused(action: Any) -> int:
    with pytest.raises(OperationFailure) as info:
        action()
    return int(info.value.code or 0)


def test_reader_cannot_write(
    setup_state: dict[str, Any], targets: Targets, loader: Any
) -> None:
    loader.insert_one(doc())
    before = loader.count_documents({})
    client, db = mongo_db(targets, "mongo_reader")
    try:
        col = db["activity_events"]
        assert _refused(lambda: col.insert_one(doc())) == 13
        assert (
            _refused(lambda: col.update_many({}, {"$set": {"metadata.channel": "api"}}))
            == 13
        )
        assert _refused(lambda: col.delete_many({})) == 13
        assert (
            _refused(lambda: db.command("collMod", "activity_events", validator={}))
            == 13
        )
    finally:
        client.close()
    assert loader.count_documents({}) == before


def test_loader_cannot_change_structure(
    setup_state: dict[str, Any], targets: Targets, loader: Any
) -> None:
    loader.insert_one(doc())
    before = loader.count_documents({})
    client, db = mongo_db(targets, "mongo_loader")
    owner, odb = mongo_db(targets, "mongo_owner")
    try:
        options = odb.command("listCollections", filter={"name": "activity_events"})
        col = db["activity_events"]
        assert (
            _refused(lambda: db.command("collMod", "activity_events", validator={}))
            == 13
        )
        assert (
            _refused(lambda: col.create_index([("metadata.channel", 1)], name="probe"))
            == 13
        )
        assert _refused(lambda: col.drop_index("event_id_1")) == 13
        assert _refused(lambda: db.command("drop", "activity_events")) == 13
        after = odb.command("listCollections", filter={"name": "activity_events"})
        assert after["cursor"]["firstBatch"] == options["cursor"]["firstBatch"]
        assert len(odb["activity_events"].index_information()) == 4
    finally:
        client.close()
        owner.close()
    assert loader.count_documents({}) == before


def test_owner_administers_but_cannot_read_or_write(
    setup_state: dict[str, Any],
    targets: Targets,
    loader: Any,
    capsys: pytest.CaptureFixture[str],
) -> None:
    loader.insert_one(doc())
    before = loader.count_documents({})
    owner, odb = mongo_db(targets, "mongo_owner")
    try:
        col = odb["activity_events"]
        assert _refused(lambda: col.insert_one(doc())) == 13
        assert _refused(lambda: col.find_one({})) == 13
        # A different validator on a populated collection keeps every event.
        odb.command(
            "collMod",
            "activity_events",
            validator={"$jsonSchema": {"bsonType": "object"}},
        )
        col.create_index([("metadata.channel", 1)], name="probe_extra")
    finally:
        owner.close()
    assert loader.count_documents({}) == before
    assert mongo_setup.main(["--profile", "test"], env=targets.env) == 0
    out = capsys.readouterr().out
    assert "dropped unexpected index probe_extra" in out
    assert loader.count_documents({}) == before
    with pytest.raises(WriteError):
        loader.insert_one(
            doc(metadata={"channel": "email"})
        )  # strict validator is back
