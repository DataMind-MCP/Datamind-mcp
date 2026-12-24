"""Generated dataset invariants, read back from the written files (task 8.5).

A 50-customer dataset is generated once per module. Every check parses the
canonical files, so the test covers the writer as well as the simulation.
"""

from __future__ import annotations

import csv
import inspect
import json
import re
from collections import defaultdict
from dataclasses import dataclass
from datetime import date, timedelta
from decimal import Decimal
from typing import Any

import pytest

from app.domain.constants import EVENT_TYPES
from app.domain.formats import parse_ts
from app.domain.ids import (
    CUSTOMER_PREFIX,
    EVENT_PREFIX,
    SUBSCRIPTION_PREFIX,
    TRANSACTION_PREFIX,
    id_sequence,
)
from app.domain.status_rules import (
    EventAccumulator,
    Windows,
    derive_customer,
    is_active_on,
    subscription_status,
)
from scripts.generate_dataset import generate
from scripts.gen.params import GeneratorParams
from scripts.gen.simulate import add_months, cancel_probability

A = date(2026, 12, 23)
CHANNEL_TYPES = {
    "login",
    "logout",
    "page_view",
    "dashboard_view",
    "report_export",
    "api_call",
}
LIFECYCLE = {"subscription_started", "renewed", "upgraded", "downgraded", "cancelled"}


@dataclass(frozen=True)
class Sub:
    id: str
    customer_id: str
    term_months: int
    monthly_price: Decimal
    start_date: date
    end_date: date | None
    status: str
    cancelled_at: date | None
    subscription_type: str

    @property
    def sequence(self) -> int:
        return id_sequence(SUBSCRIPTION_PREFIX, self.id)


@dataclass(frozen=True)
class Txn:
    id: str
    customer_id: str
    subscription_id: str
    amount: Decimal
    ts: str
    status: str

    @property
    def day(self) -> date:
        return parse_ts(self.ts).date()


def _d(text: str) -> date | None:
    return date.fromisoformat(text) if text else None


@pytest.fixture(scope="module")
def ds(tmp_path_factory: pytest.TempPathFactory) -> dict[str, Any]:
    out = tmp_path_factory.mktemp("sim") / "generated"
    generate(GeneratorParams.parse(20261223, A.isoformat(), 50), out)

    def read(name: str) -> list[dict[str, str]]:
        with (out / name).open(encoding="utf-8", newline="") as handle:
            return list(csv.DictReader(handle))

    subs = [
        Sub(
            r["id"], r["customer_id"], int(r["term_months"]),
            Decimal(r["monthly_price"]), date.fromisoformat(r["start_date"]),
            _d(r["end_date"]), r["status"], _d(r["cancelled_at"]),
            r["subscription_type"],
        )
        for r in read("subscriptions.csv")
    ]  # fmt: skip
    txns = [
        Txn(r["id"], r["customer_id"], r["subscription_id"], Decimal(r["amount"]),
            r["transaction_date"], r["transaction_status"])
        for r in read("transactions.csv")
    ]  # fmt: skip
    events = [
        json.loads(line, parse_float=Decimal)
        for line in (out / "activity_events.jsonl")
        .read_text(encoding="utf-8")
        .splitlines()
    ]
    return {
        "customers": read("customers.csv"),
        "subs": subs,
        "txns": txns,
        "events": events,
    }


def _gap_free(ids: list[str], prefix: str) -> bool:
    return [id_sequence(prefix, i) for i in ids] == list(range(1, len(ids) + 1))


def test_ids_are_valid_and_gap_free(ds: dict[str, Any]) -> None:
    assert _gap_free([c["id"] for c in ds["customers"]], CUSTOMER_PREFIX)
    assert _gap_free([s.id for s in ds["subs"]], SUBSCRIPTION_PREFIX)
    assert _gap_free([t.id for t in ds["txns"]], TRANSACTION_PREFIX)
    assert _gap_free([e["event_id"] for e in ds["events"]], EVENT_PREFIX)
    assert len(ds["customers"]) == 50


def test_references_resolve(ds: dict[str, Any]) -> None:
    customers = {c["id"] for c in ds["customers"]}
    subs = {s.id: s for s in ds["subs"]}
    txns = {t.id: t for t in ds["txns"]}
    assert all(s.customer_id in customers for s in ds["subs"])
    for t in ds["txns"]:
        assert subs[t.subscription_id].customer_id == t.customer_id
    assert {e["customer_id"] for e in ds["events"]} <= customers
    for e in ds["events"]:
        tid = e["metadata"].get("transaction_id")
        if tid is not None:
            assert txns[tid].customer_id == e["customer_id"]


def test_dates_within_history_and_nothing_after_as_of(ds: dict[str, Any]) -> None:
    w0 = add_months(A, -24)
    for c in ds["customers"]:
        assert w0 <= date.fromisoformat(c["created_at"]) <= A
    for s in ds["subs"]:
        assert w0 <= s.start_date <= A
        assert s.subscription_type == {1: "monthly", 12: "annual"}.get(
            s.term_months, "multi_year"
        )
        for d in (s.end_date, s.cancelled_at):
            assert d is None or d <= A
    assert all(w0 <= t.day <= A for t in ds["txns"])
    stamps = [e["timestamp"] for e in ds["events"]]
    assert all(w0 <= parse_ts(ts).date() <= A for ts in stamps)
    keys = [
        (e["timestamp"], id_sequence(EVENT_PREFIX, e["event_id"])) for e in ds["events"]
    ]
    assert keys == sorted(keys)


def test_lifecycle_invariants(ds: dict[str, Any]) -> None:
    by_customer: dict[str, list[Sub]] = defaultdict(list)
    for s in ds["subs"]:
        by_customer[s.customer_id].append(s)
    for c in ds["customers"]:
        rows = by_customer[c["id"]]
        start = min(r.start_date for r in rows)
        day = start
        while day <= A:  # at most one active row on every date
            assert sum(is_active_on(r, day) for r in rows) <= 1
            day += timedelta(days=1)
        for r in rows:
            assert r.status == subscription_status(r, A)
        last = max(rows, key=lambda r: (r.start_date, r.sequence))
        expected = (
            last.cancelled_at if last.cancelled_at and last.cancelled_at <= A else None
        )
        assert _d(c["churned_at"]) == expected
        assert sum(r.cancelled_at is not None for r in rows) <= 1


def test_one_billing_update_per_change_and_purchase_per_completed(
    ds: dict[str, Any],
) -> None:
    lifecycle: dict[str, int] = defaultdict(int)
    purchases: dict[str, dict[str, Any]] = {}
    for e in ds["events"]:
        if e["event_type"] == "billing_update":
            action = e["metadata"]["billing_action"]
            if action == "purchase":
                assert e["metadata"]["transaction_id"] not in purchases
                purchases[e["metadata"]["transaction_id"]] = e
            else:
                assert action in LIFECYCLE
                lifecycle[e["customer_id"]] += 1
    rows: dict[str, int] = defaultdict(int)
    for s in ds["subs"]:
        rows[s.customer_id] += 1 + (1 if s.cancelled_at else 0)
    assert lifecycle == rows
    for t in ds["txns"]:
        if t.status == "completed":
            e = purchases.pop(t.id)
            assert e["metadata"]["amount"] == t.amount and e["timestamp"] == t.ts
            assert re.fullmatch(r"[0-9]+\.[0-9]{2}", str(e["metadata"]["amount"]))
        else:
            assert t.id not in purchases
    assert purchases == {}


def test_metadata_rules_and_no_free_text(ds: dict[str, Any]) -> None:
    for e in ds["events"]:
        assert set(e) == {
            "customer_id",
            "event_id",
            "event_type",
            "metadata",
            "timestamp",
        }
        t, m = e["event_type"], e["metadata"]
        assert t in EVENT_TYPES
        if t in CHANNEL_TYPES:
            assert set(m) == {"channel"} and m["channel"] in {"web", "api", "mobile"}
            if t == "api_call":
                assert m["channel"] == "api"
        elif t == "feature_usage":
            assert set(m) == {"feature", "channel"}
        elif t == "support_ticket":
            assert set(m) == {"ticket_category", "priority"}
            assert m["priority"] in {"low", "medium", "high"}
        else:
            assert m["billing_action"] in LIFECYCLE | {"purchase"}
        for key, value in m.items():
            assert len(key) <= 64
            assert isinstance(value, (str, Decimal)) and len(str(value)) <= 200


def test_customers_are_synthetic(ds: dict[str, Any]) -> None:
    for c in ds["customers"]:
        assert c["email"].rsplit("@", 1)[1] in {
            "example.com",
            "example.org",
            "example.net",
        }
        assert len(c["contact_name"].split()) == 2 and len(c["name"]) <= 200


def test_hazard_takes_exactly_the_enumerated_inputs() -> None:
    params = list(inspect.signature(cancel_probability).parameters)
    assert params == [
        "latent",
        "plan_tier",
        "industry",
        "term_months",
        "renewal_index",
        "noise",
    ]
    assert 0 < cancel_probability(0.5, "growth", "saas", 12, 1, 0.5) <= 0.5


def test_status_equals_derive_customer_on_the_files(ds: dict[str, Any]) -> None:
    w = Windows(A)
    acc: dict[str, EventAccumulator] = defaultdict(lambda: EventAccumulator(w))
    for e in ds["events"]:
        action = e["metadata"].get("billing_action")
        acc[e["customer_id"]].add(
            e["event_type"], parse_ts(e["timestamp"]).date(), action
        )
    subs: dict[str, list[Sub]] = defaultdict(list)
    txns: dict[str, list[Txn]] = defaultdict(list)
    for s in ds["subs"]:
        subs[s.customer_id].append(s)
    for t in ds["txns"]:
        txns[t.customer_id].append(t)
    for c in ds["customers"]:
        derived = derive_customer(
            date.fromisoformat(c["created_at"]),
            subs[c["id"]],
            txns[c["id"]],
            acc[c["id"]],
        )
        assert derived.status == c["status"]
