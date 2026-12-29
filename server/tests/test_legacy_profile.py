"""Legacy_Profile (P9-21) without a database: requirements, conversion, the
tool pages, fail-closed behaviour and the MCP gate for bound requests.
"""

from __future__ import annotations

import copy
import datetime as dt
from collections.abc import Iterator, Sequence
from decimal import Decimal
from typing import Any

import pytest

from app.datasources.errors import SourceError
from app.mcp.server import build_contract_server
from app.repositories.errors import RepositoryValidationError
from app.security.rbac import LEGACY_PROFILE_TOOLS, allowed_for_binding
from app.semantic.model import ConceptMap
from app.semantic.legacy import (
    Bad,
    key_order,
    legacy_report,
    read_customers,
    reference_day,
    static_issues,
)
from app.semantic.model import parse_mapping
from app.services.activity import logs_output
from app.services.customers import metrics_result
from app.services.legacy_profile import LegacySource
from tests.contract_schema import contract_errors, contract_result
from tests.fake_services import FakeToolServices
from tests.mcp_client import McpTestClient, error_body, live_mcp
from tests.tokens import make_token

NOW = dt.datetime(2026, 12, 23, 12, 0, tzinfo=dt.timezone.utc)
UTC = dt.timezone.utc

MAPPING: dict[str, Any] = {
    "mappingSchema": 1,
    "asOf": {
        "policy": "request_time",
        "field": None,
        "timeZone": "UTC",
        "timestampFields": ["activity_event.occurred_at"],
        "history": {
            "earliest": "2025-01-01",
            "latest": "2026-12-23",
            "maxRangeDays": 365,
        },
    },
    "currency": "USD",
    "concepts": {
        "customer": {
            "relation": {"schema": None, "name": "accounts"},
            "primaryKey": "ref",
            "fields": {
                "company_name": {"path": "company", "type": "text"},
                "contact_name": {"path": "contact", "type": "text", "pii": True},
                "contact_email": {"path": "email", "type": "email", "pii": True},
                "industry": {"path": "sector", "type": "enum"},
                "plan_tier": {
                    "path": "tier",
                    "type": "enum",
                    "valueMap": {
                        "Basic": "starter",
                        "Pro": "growth",
                        "Ent": "enterprise",
                    },
                },
                "region": {"path": "area", "type": "enum"},
                "status": {"path": "state", "type": "enum"},
                "signup_at": {"path": "joined", "type": "date"},
                "last_login_at": {"path": "seen", "type": "timestamp"},
                "churned_at": {"path": "left", "type": "date", "optional": True},
                "seats": {"path": "seats", "type": "integer"},
                "usage_score": {"path": "usage", "type": "number"},
                "support_tickets_90d": {"path": "tickets", "type": "integer"},
                "churn_risk": {"derive": "rule_v1_churn_risk"},
            },
        },
        "subscription": {
            "relation": {"schema": None, "name": "terms"},
            "primaryKey": "id",
            "relationships": {"customer": {"path": "account"}},
            "fields": {
                "monthly_price": {"path": "cents", "type": "money", "scale": 100},
                "term_months": {"path": "months", "type": "integer"},
                "start_at": {"path": "from", "type": "date"},
                "end_at": {"path": "to", "type": "date", "optional": True},
                "status": {"path": "standing", "type": "enum"},
            },
        },
        "activity_event": {
            "relation": {"schema": None, "name": "events"},
            "primaryKey": "id",
            "relationships": {"customer": {"path": "account"}},
            "fields": {
                "event_type": {"path": "kind", "type": "enum"},
                "occurred_at": {"path": "at", "type": "timestamp"},
            },
        },
    },
}


def account(ref: str, **values: Any) -> dict[str, Any]:
    row: dict[str, Any] = {
        "ref": ref,
        "company": f"Company {ref}",
        "contact": "Priya Sharma",
        "email": "priya.sharma@example.com",
        "sector": "retail",
        "tier": "Pro",
        "area": "europe",
        "state": "active",
        "joined": dt.date(2024, 3, 15),
        "seen": dt.datetime(2026, 12, 20, 9, 30, tzinfo=UTC),
        "left": None,
        "seats": 12,
        "usage": Decimal("55.5"),
        "tickets": 1,
    }
    row.update(values)
    return row


def term(id_: str, acct: str, **values: Any) -> dict[str, Any]:
    row: dict[str, Any] = {
        "id": id_,
        "account": acct,
        "cents": 9900,
        "months": 12,
        "from": dt.date(2026, 1, 1),
        "to": None,
        "standing": "active",
    }
    row.update(values)
    return row


def event(id_: str, acct: str, kind: str, at: dt.datetime) -> dict[str, Any]:
    return {"id": id_, "account": acct, "kind": kind, "at": at}


def tables() -> dict[str, list[dict[str, Any]]]:
    return {
        "accounts": [
            account("CUST-10"),
            account("CUST-9", tier="Ent", tickets=9, seen=None),
            account("CUST-2", state="churned", left=dt.date(2026, 6, 1)),
            account("CUST-3"),  # no subscription: excluded, like the internal join
            account("CUST-4", joined=dt.date(2027, 1, 5)),  # after the reference day
        ],
        "terms": [
            term("T-1", "CUST-10"),
            term(
                "T-2", "CUST-10", cents=4900, months=1, **{"from": dt.date(2025, 1, 1)}
            ),
            term("T-3", "CUST-9", cents=150000, months=24),
            term("T-4", "CUST-2", standing="cancelled", to=dt.date(2026, 6, 1)),
            term("T-5", "CUST-4"),
        ],
        "events": [
            event(
                "E-2", "CUST-10", "login", dt.datetime(2026, 12, 20, 9, 30, tzinfo=UTC)
            ),
            event(
                "E-1", "CUST-10", "login", dt.datetime(2026, 12, 20, 9, 30, tzinfo=UTC)
            ),
            event("E-3", "CUST-10", "page_view", dt.datetime(2026, 12, 21, tzinfo=UTC)),
            event(
                "E-4", "CUST-10", "support_ticket", dt.datetime(2026, 11, 1, tzinfo=UTC)
            ),
            event("E-5", "CUST-10", "login", dt.datetime(2026, 12, 24, 1, tzinfo=UTC)),
            event("E-6", "CUST-9", "login", dt.datetime(2026, 12, 1, tzinfo=UTC)),
        ],
    }


class MemoryBackend:
    """``fetch`` and ``count`` over in-memory rows (the Legacy_Profile reads)."""

    kind = "mongodb"

    def __init__(self, data: dict[str, list[dict[str, Any]]]) -> None:
        self.data = data
        self.reads: list[tuple[str, tuple[str, str] | None]] = []

    def fetch(
        self,
        concept: ConceptMap,
        paths: Sequence[str],
        equals: tuple[str, str] | None,
        limit: int,
    ) -> list[dict[str, Any]]:
        self.reads.append((concept.relation.name, equals))
        rows = self.data[concept.relation.name]
        if equals is not None:
            rows = [r for r in rows if str(r.get(equals[0])) == equals[1]]
        return [{p: r.get(p) for p in paths} for r in rows[:limit]]

    def count(self, concept: ConceptMap) -> int:
        return len(self.data[concept.relation.name])


def backends(data: dict[str, list[dict[str, Any]]] | None = None) -> dict[str, Any]:
    backend = MemoryBackend(data or tables())
    return {c: backend for c in ("customer", "subscription", "activity_event")}


def with_field(concept: str, name: str, value: Any) -> dict[str, Any]:
    mapping = copy.deepcopy(MAPPING)
    fields = mapping["concepts"][concept]["fields"]
    if value is None:
        fields.pop(name)
    else:
        fields[name] = value
    return mapping


def source(data: dict[str, list[dict[str, Any]]] | None = None) -> LegacySource:
    return LegacySource(parse_mapping(MAPPING), backends(data), lambda: NOW)


# --- requirements -------------------------------------------------------------------


def test_a_complete_mapping_with_clean_data_is_legacy() -> None:
    report = legacy_report(parse_mapping(MAPPING), backends(), NOW)
    assert report.available is True and report.issues == []


def test_without_data_the_profile_is_not_claimed() -> None:
    report = legacy_report(parse_mapping(MAPPING), None, NOW)
    assert report.available is False
    assert report.issues == [
        {"code": "unverified_check", "concept": None, "field": None, "count": None}
    ]


@pytest.mark.parametrize(
    ("concept", "name", "value", "code"),
    [
        ("customer", "seats", None, "missing_required_field"),
        ("customer", "contact_email", None, "missing_required_field"),
        ("customer", "seats", {"path": "seats", "type": "text"}, "type_mismatch"),
        ("customer", "status", {"derive": "status_rules"}, "unverified_check"),
        ("customer", "churn_risk", None, "missing_required_field"),
        ("customer", "churn_risk", {"derive": "usage_score"}, "unverified_check"),
        (
            "customer",
            "region",
            {"path": "area", "type": "enum", "valueMap": {"EU": "mars"}},
            "unmapped_values",
        ),
        ("subscription", "term_months", None, "missing_required_field"),
        ("activity_event", "occurred_at", None, "missing_required_field"),
    ],
)
def test_one_missing_requirement_makes_it_unavailable(
    concept: str, name: str, value: Any, code: str
) -> None:
    mapping = parse_mapping(with_field(concept, name, value))
    issues = static_issues(mapping)
    assert {"code": code, "concept": concept, "field": name, "count": None} in issues
    report = legacy_report(mapping, backends(), NOW)
    assert report.available is False


def test_missing_concepts_links_and_history_are_reasons() -> None:
    data = copy.deepcopy(MAPPING)
    del data["concepts"]["activity_event"]
    del data["concepts"]["subscription"]["relationships"]
    data["asOf"]["history"]["latest"] = None
    codes = {
        (i["code"], i["concept"], i["field"])
        for i in static_issues(parse_mapping(data))
    }
    assert ("missing_required_field", "activity_event", None) in codes
    assert ("missing_required_field", "subscription", "customer") in codes
    assert ("history_boundary", None, None) in codes


@pytest.mark.parametrize(
    ("table", "index", "change", "code", "concept", "field"),
    [
        ("accounts", 0, {"email": None}, "null_values", "customer", "contact_email"),
        (
            "accounts",
            0,
            {"email": "no-at-sign"},
            "type_mismatch",
            "customer",
            "contact_email",
        ),
        ("accounts", 1, {"area": "mars"}, "unmapped_values", "customer", "region"),
        ("accounts", 1, {"tier": "Gold"}, "unmapped_values", "customer", "plan_tier"),
        ("accounts", 0, {"seats": "12"}, "type_mismatch", "customer", "seats"),
        ("accounts", 0, {"seats": None}, "null_values", "customer", "seats"),
        ("accounts", 0, {"usage": 140}, "type_mismatch", "customer", "usage_score"),
        (
            "accounts",
            0,
            {"joined": "yesterday"},
            "invalid_timestamp",
            "customer",
            "signup_at",
        ),
        ("accounts", 0, {"ref": "bad ref!"}, "type_mismatch", "customer", None),
        ("accounts", 1, {"ref": "CUST-10"}, "duplicate_keys", "customer", None),
        ("terms", 0, {"months": 48}, "type_mismatch", "subscription", "term_months"),
        (
            "terms",
            0,
            {"standing": "paused"},
            "unmapped_values",
            "subscription",
            "status",
        ),
        (
            "events",
            0,
            {"kind": "click"},
            "unmapped_values",
            "activity_event",
            "event_type",
        ),
        ("events", 0, {"at": None}, "null_values", "activity_event", "occurred_at"),
    ],
)
def test_one_bad_value_makes_it_unavailable_with_its_reason(
    table: str,
    index: int,
    change: dict[str, Any],
    code: str,
    concept: str,
    field: str | None,
) -> None:
    data = tables()
    data[table][index].update(change)
    report = legacy_report(parse_mapping(MAPPING), backends(data), NOW)
    assert report.available is False
    assert {
        "code": code,
        "concept": concept,
        "field": field,
        "count": 1,
    } in report.issues


def test_a_null_last_login_falls_back_to_signup_and_is_allowed() -> None:
    data = tables()
    for row in data["accounts"]:
        row["seen"] = None
    assert legacy_report(parse_mapping(MAPPING), backends(data), NOW).available


def test_a_source_error_during_the_check_fails_closed() -> None:
    class Broken(MemoryBackend):
        def fetch(self, *args: Any, **kwargs: Any) -> list[dict[str, Any]]:
            raise SourceError("timeout")

    broken = Broken(tables())
    concepts: dict[str, Any] = {
        c: broken for c in ("customer", "subscription", "activity_event")
    }
    report = legacy_report(
        parse_mapping(MAPPING),
        concepts,
        NOW,
    )
    assert report.available is False


# --- the pages ------------------------------------------------------------------------


def test_reference_day_is_the_earlier_of_today_and_history() -> None:
    mapping = parse_mapping(MAPPING)
    assert reference_day(mapping, NOW) == dt.date(2026, 12, 23)
    later = dt.datetime(2027, 2, 1, tzinfo=UTC)
    assert reference_day(mapping, later) == dt.date(2026, 12, 23)
    earlier = dt.datetime(2026, 12, 1, tzinfo=UTC)
    assert reference_day(mapping, earlier) == dt.date(2026, 12, 1)


def test_customer_records_follow_the_internal_rules() -> None:
    records = read_customers(parse_mapping(MAPPING), backends(), dt.date(2026, 12, 23))
    # Natural id order; no subscription and future signups are left out.
    assert [r.customer_id for r in records] == ["CUST-2", "CUST-9", "CUST-10"]
    by_id = {r.customer_id: r for r in records}
    ten = by_id["CUST-10"]
    assert ten.monthly_spend == Decimal("99.00")  # the active, latest term
    assert ten.contract_months == 12  # the latest term by start date
    assert ten.last_login_days == 3
    assert ten.tenure_months == 33
    assert ten.churn_risk == "low" and ten.churn_risk_source == "rule"
    nine = by_id["CUST-9"]
    assert nine.plan_tier == "enterprise"
    # No login: days since signup.
    assert nine.last_login_days == (dt.date(2026, 12, 23) - dt.date(2024, 3, 15)).days
    assert nine.churn_risk == "high"  # Rule_V1: tickets >= 8
    two = by_id["CUST-2"]
    assert two.monthly_spend == Decimal("0.00")  # cancelled: no active term
    assert two.tenure_months == 26  # up to churned_at


def test_get_customer_metrics_result_is_the_frozen_schema() -> None:
    page = source().customer_page(filter_params={"plan_tier": "growth"}, limit=1)
    out = metrics_result(page).output.model_dump(mode="json")
    assert contract_errors(contract_result("get_customer_metrics"), out) == []
    assert out["filters"] == {"plan_tier": "growth"}
    assert out["limit"] == 1 and len(out["customers"]) == 1
    assert out["summary"]["customers"] == 2
    assert out["summary"]["by_status"] == {"active": 1, "at_risk": 0, "churned": 1}
    assert out["customers"][0]["contact_email"] == "p***@example.com"
    assert out["customers"][0]["contact_name"] == "Priya S."
    assert out["date_range"] is None


def test_signup_window_and_validation_are_the_internal_ones() -> None:
    page = source().customer_page(
        date_range={"start": "2024-01-01", "end": "2024-12-31"}
    )
    assert page.summary.customers == 3
    assert page.date_range == (dt.date(2024, 1, 1), dt.date(2024, 12, 31))
    later = source().customer_page(date_range={"start": "2025-01-01"})
    assert later.summary.customers == 0 and later.customers == ()
    with pytest.raises(RepositoryValidationError):
        source().customer_page(filter_params={"region": "mars"})
    with pytest.raises(RepositoryValidationError):
        source().customer_page(limit=51)


def test_activity_page_order_bounds_and_counts() -> None:
    page = source().activity_page({"customer_id": "CUST-10", "limit": 2})
    out = logs_output("CUST-10", page).model_dump(mode="json")
    assert contract_errors(contract_result("search_activity_logs"), out) == []
    # E-5 is after the reference day: not counted without a range.
    assert out["event_counts"] == {"login": 2, "page_view": 1, "support_ticket": 1}
    assert out["returned"] == 2
    assert [e["timestamp"] for e in out["events"]] == [
        "2026-12-21T00:00:00.000Z",
        "2026-12-20T09:30:00.000Z",
    ]
    assert all(e["metadata"] == {} for e in out["events"])
    same_time = source().activity_page(
        {"customer_id": "CUST-10", "event_types": ["login"]}
    )
    assert [e.timestamp for e in same_time.events][0] == dt.datetime(
        2026, 12, 20, 9, 30, tzinfo=UTC
    )
    ranged = source().activity_page(
        {"customer_id": "CUST-10", "timestamp_range": {"start": "2026-12-22T00:00:00Z"}}
    )
    assert ranged.event_counts == {"login": 1}  # an explicit range is honoured as given
    nobody = source().activity_page({"customer_id": "CUST-77"})
    assert nobody.events == () and nobody.event_counts == {}


def test_keys_sort_in_natural_order_like_internal_ids() -> None:
    assert key_order("E-1") < key_order("E-2") < key_order("E-10")
    assert key_order("CUST-0009") < key_order("CUST-0010") < key_order("CUST-10000")
    assert sorted(["b", "a", "CUST-2"], key=key_order) == ["CUST-2", "a", "b"]


def test_one_bad_row_at_query_time_fails_the_call() -> None:
    data = tables()
    data["accounts"][2]["area"] = "mars"
    with pytest.raises(Bad):
        source(data).customer_page()
    data = tables()
    data["events"][0]["kind"] = "click"
    with pytest.raises(Bad):
        source(data).activity_page({"customer_id": "CUST-10"})


def test_too_many_rows_fail_closed() -> None:
    data = tables()
    data["accounts"] = [account(f"CUST-{i}") for i in range(1, 30)]
    with pytest.raises(SourceError) as caught:
        read_customers(
            parse_mapping(MAPPING), backends(data), dt.date(2026, 12, 23), limit=10
        )
    assert caught.value.code == "capacity"


def test_activity_reads_only_the_requested_account() -> None:
    backend = MemoryBackend(tables())
    concepts: dict[str, Any] = {
        c: backend for c in ("customer", "subscription", "activity_event")
    }
    legacy = LegacySource(
        parse_mapping(MAPPING),
        concepts,
        lambda: NOW,
    )
    legacy.activity_page({"customer_id": "CUST-9"})
    assert backend.reads == [("events", ("account", "CUST-9"))]


# --- the MCP gate ---------------------------------------------------------------

A = "3f2b8c1e-7a4d-4e9b-8c21-5d6e7f8a9b0c"
B = "9a1b2c3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d"
LEGACY_CLAIM = {"id": A, "cv": 1, "mv": 1}
SEMANTIC_CLAIM = {"id": B, "cv": 1, "mv": 1}


def test_the_binding_rule() -> None:
    for tool in LEGACY_PROFILE_TOOLS:
        assert allowed_for_binding(tool, False)
        assert allowed_for_binding(tool, True, True)
        assert not allowed_for_binding(tool, True, False)
        assert not allowed_for_binding(tool, True, None)
    for legacy in (True, False, None):
        assert not allowed_for_binding("predict_churn", True, legacy)


@pytest.fixture(scope="module")
def fake() -> FakeToolServices:
    services = FakeToolServices()
    services.loaded = {(A, 1, 1), (B, 1, 1)}
    services.legacy = {(A, 1, 1)}
    return services


@pytest.fixture(scope="module")
def mcp(fake: FakeToolServices) -> Iterator[McpTestClient]:
    with live_mcp(build_contract_server(fake)) as client:
        yield client


def token(claim: dict[str, Any] | None, role: str = "DATA_ANALYST") -> str:
    return make_token(role=role, overrides={"dms": claim} if claim else None)


def test_a_legacy_source_lists_the_original_data_tools(mcp: McpTestClient) -> None:
    legacy = {t["name"] for t in mcp.tools(token=token(LEGACY_CLAIM))}
    assert legacy == {
        "describe_data_source",
        "analyze_metric",
        "retrieve_domain_context",
        "get_customer_metrics",
        "search_activity_logs",
    }
    semantic = {t["name"] for t in mcp.tools(token=token(SEMANTIC_CLAIM))}
    assert semantic == {
        "describe_data_source",
        "analyze_metric",
        "retrieve_domain_context",
    }
    unloaded = {t["name"] for t in mcp.tools(token=token({**LEGACY_CLAIM, "mv": 9}))}
    assert "get_customer_metrics" not in unloaded


def test_a_legacy_source_serves_the_tools_with_its_own_claim(
    mcp: McpTestClient, fake: FakeToolServices
) -> None:
    fake.sources_seen.clear()
    for tool, args in (
        ("get_customer_metrics", {"limit": 2}),
        ("search_activity_logs", {"user_id": "CUST-1"}),
    ):
        result = mcp.call(tool, args, token=token(LEGACY_CLAIM))
        assert result.get("isError") is not True, result
        assert contract_errors(contract_result(tool), result["structuredContent"]) == []
    assert [(s.id, s.cv, s.mv) for s in fake.sources_seen if s] == [(A, 1, 1)] * 2
    # Without dms the same tools read the internal stores (source None).
    fake.sources_seen.clear()
    mcp.call("get_customer_metrics", {"limit": 2}, token=token(None))
    assert fake.sources_seen == [None]


@pytest.mark.parametrize("tool", ["get_customer_metrics", "search_activity_logs"])
def test_a_non_legacy_source_refuses_with_a_reason_and_reads_nothing(
    mcp: McpTestClient, fake: FakeToolServices, tool: str
) -> None:
    before = len(fake.calls)
    args: dict[str, Any] = (
        {"limit": 2} if tool == "get_customer_metrics" else {"user_id": "C-1"}
    )
    body = error_body(mcp.call(tool, args, token=token(SEMANTIC_CLAIM)))
    assert body["code"] == "UNKNOWN_TOOL"
    assert "Legacy_Profile" in body["message"]
    assert len(fake.calls) == before


def test_an_unloaded_binding_asks_the_host_to_load_it(
    mcp: McpTestClient, fake: FakeToolServices
) -> None:
    before = len(fake.calls)
    body = error_body(
        mcp.call(
            "get_customer_metrics", {"limit": 2}, token=token({**LEGACY_CLAIM, "mv": 9})
        )
    )
    assert body == {"code": "TOOL_FAILED", "message": "The data source is not loaded"}
    assert len(fake.calls) == before


def test_predict_churn_is_never_offered_for_an_external_source(
    mcp: McpTestClient,
) -> None:
    body = error_body(
        mcp.call(
            "predict_churn", {"customer_ids": ["CUST-1"]}, token=token(LEGACY_CLAIM)
        )
    )
    assert body["code"] == "UNKNOWN_TOOL"


def test_viewers_still_cannot_read_activity_on_a_legacy_source(
    mcp: McpTestClient,
) -> None:
    body = error_body(
        mcp.call(
            "search_activity_logs",
            {"user_id": "CUST-1"},
            token=token(LEGACY_CLAIM, "VIEWER"),
        )
    )
    assert body["code"] == "FORBIDDEN_ROLE"
