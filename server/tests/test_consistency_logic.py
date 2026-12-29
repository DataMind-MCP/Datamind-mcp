"""Pure comparison logic of the checker, verify and materialiser (task 10.5)."""

from __future__ import annotations

from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from pathlib import Path

import pytest

from app.domain.status_rules import Windows
from scripts.check_consistency import (
    CHECK_NAMES,
    Purchase,
    orphan_events,
    report_lines,
    sorted_ids,
    support_mismatches,
    transaction_checks,
)
from scripts.gen.assemble import build_dataset, reference_metrics
from scripts.gen.params import GeneratorParams
from scripts.materialize_metrics import accumulate_events
from scripts.verify_dataset import compare


def test_orphans_and_sorted_ids_with_cap() -> None:
    assert orphan_events(["CUST-0001", "CUST-0009"], ["CUST-0001"]) == {"CUST-0009"}
    ids = [f"CUST-{i:04d}" for i in range(30, 0, -1)] + ["CUST-10000", "bogus"]
    ordered = sorted_ids(ids)
    assert (
        ordered[0] == "CUST-0001"
        and ordered[-1] == "CUST-10000"
        and "bogus" not in ordered
    )
    results: dict[str, set[str]] = {name: set() for name in CHECK_NAMES}
    results["metrics-row"] = set(ids)
    lines, ok = report_lines(results)
    assert not ok and lines[4] == "metrics-row 32"
    assert (
        lines[5].startswith("  customers: CUST-0001, CUST-0002")
        and lines[5].count(",") == 19
    )
    lines, ok = report_lines({name: set() for name in CHECK_NAMES})
    assert ok and lines == [f"{n} 0" for n in CHECK_NAMES]


def test_transaction_event_comparison() -> None:
    t = {
        "TXN-000001": Purchase("CUST-0001", Decimal("10.00"), 1000),
        "TXN-000002": Purchase("CUST-0002", Decimal("20.00"), 2000),
        "TXN-000003": Purchase("CUST-0003", Decimal("30.00"), 3000),
    }
    events = [
        ("TXN-000001", Purchase("CUST-0001", Decimal("10.00"), 1000)),
        ("TXN-000002", Purchase("CUST-0002", Decimal("20.01"), 2000)),  # amount differs
        ("TXN-000002", Purchase("CUST-0002", Decimal("20.00"), 2000)),  # duplicate
        ("TXN-000009", Purchase("CUST-0004", Decimal("1.00"), 1)),  # no transaction
    ]
    bad_txn, bad_event = transaction_checks(t, events)
    assert bad_txn == {"CUST-0002", "CUST-0003"}
    assert bad_event == {"CUST-0002", "CUST-0004"}
    assert Decimal("10.0") == Decimal("10.00")  # exact value equality, no rounding


def test_support_mismatches() -> None:
    customers = ["CUST-0001", "CUST-0002", "CUST-0003"]
    assert (
        support_mismatches(
            {"CUST-0001": 2}, {"CUST-0001": 2, "CUST-0002": 0}, customers
        )
        == set()
    )
    assert support_mismatches({"CUST-0002": 1}, {"CUST-0002": 0}, customers) == {
        "CUST-0002"
    }
    assert support_mismatches({}, {"CUST-0003": 4}, customers) == {"CUST-0003"}


def test_verify_compare_lines() -> None:
    names = ("customers.csv", "subscriptions.csv", "transactions.csv")
    sha = {n: "a" * 64 for n in (*names, "activity_events.jsonl")}
    from app.domain.dataset_files import dataset_checksum

    lines, ok = compare(sha, dataset_checksum(sha), dict(sha), None)
    assert ok and all(line.startswith("PASS") for line in lines)
    lines, ok = compare(
        sha, "0" * 64, None, "generator version differs (stored x, current y)"
    )
    assert not ok and lines == [
        "FAIL export checksum equals dataset_metadata",
        "FAIL generator version differs (stored x, current y)",
    ]


def _epoch(value: object) -> float:
    assert isinstance(value, datetime)
    return value.timestamp()


@pytest.mark.parametrize("seed", [3, 20261223])
def test_materialiser_equals_the_generator_reference(seed: int) -> None:
    """Model-based check of Req 11.8: stream accumulation equals the reference."""
    as_of = date(2026, 12, 23)
    dataset = build_dataset(GeneratorParams(seed, as_of, 50))
    docs = sorted(
        (
            {
                "customer_id": f"CUST-{index:04d}",
                "event_type": event_type,
                "timestamp": datetime(1970, 1, 1, tzinfo=timezone.utc)
                + timedelta(milliseconds=ts),
                "metadata": {"billing_action": meta.get("billing_action")},
            }
            for ts, index, _o, event_type, meta in dataset.events
        ),
        key=lambda d: (str(d["customer_id"]), -_epoch(d["timestamp"])),
    )
    accumulators = accumulate_events(docs, Windows(as_of))
    reference = reference_metrics(dataset)
    for customer, derived in reference.items():
        acc = accumulators[customer]
        assert acc.support_90 == derived.support_requests
        assert acc.last_login == derived.last_login_date
        assert acc.last_activity == derived.last_activity_date
    assert all(d.login_frequency.as_tuple().exponent == -2 for d in reference.values())
    assert all(d.usage_score.as_tuple().exponent == -2 for d in reference.values())


def test_reset_has_no_override_and_requires_seed_and_as_of(tmp_path: Path) -> None:
    from scripts import reset_dataset

    options = {a.dest: a.required for a in reset_dataset.build_parser()._actions}
    for name in ("seed", "as_of", "confirm_business_db", "confirm_activity_db"):
        assert options[name] is True
    for word in ("force", "overwrite", "replace", "skip"):
        assert not any(word in o for o in options)
