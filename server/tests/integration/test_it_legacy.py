"""Legacy_Profile on real stores (P9-21).

The business test data (200 customers, their ``customer_metrics`` at the
as-of date, subscriptions and the MongoDB activity events) is copied into two
legacy-complete external layouts:

* schema ``legacy`` of the external PostgreSQL test database
  ``datamind_ext_crm_test`` (renamed columns, tier and lifecycle labels, fees
  in cents, a mapped churn-risk band), plus two views with one bad row each;
* collections ``legacy_accounts``, ``legacy_terms`` and ``legacy_events`` of
  the external MongoDB test database ``datamind_ext_shop_test`` (nested
  fields; the churn risk is derived with Rule_V1).

At the dataset's as-of date ``get_customer_metrics`` and
``search_activity_logs`` from either external source must equal the internal
services (no model is active, so the internal churn risk is Rule_V1 too); event
metadata is not mapped and is compared without it. Through the live MCP
endpoint: load reports the profile, the tools are listed and served only for
compatible bindings, results match the frozen 1.2.0 schemas, a mapping version
change and a retire take effect, and concurrent bound calls stay isolated.
"""

from __future__ import annotations

import copy
import datetime as dt
import io
import time
from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from contextlib import nullcontext
from dataclasses import dataclass
from typing import Any

import psycopg
import pytest
from pymongo import MongoClient

from app.datasources.connection import PinnedPostgres, mongo_client
from app.datasources.discovery import discover_mongo, discover_postgres
from app.repositories.activity import ActivityRepository
from app.repositories.customers import CustomerRepository
from app.repositories.metadata import MetadataRepository
from app.semantic.engine import MongoBackend, PostgresBackend
from app.semantic.legacy import Bad, legacy_report
from app.semantic.model import parse_mapping
from app.semantic.validate import validation_report
from app.services.activity import ActivityService, logs_output
from app.services.customers import CustomerService, metrics_result
from app.services.legacy_profile import LegacySource
from tests.contract_schema import contract_errors, contract_result
from tests.integration import test_it_semantic
from tests.integration.conftest import connect_owner, mongo_db
from tests.integration.test_it_binding import KEYS, Source, internal, seal_and_load
from tests.integration.test_it_semantic import (
    CRM_MAPPING,
    EXT_MONGO_DATABASE,
    STANDING_LABEL,
    STATUS_LABEL,
    TIERS,
    Stores,
    _inverse,
)
from tests.integration.test_it_sources import (
    LOOPBACK,
    mongo_settings_from_url,
    pg_settings_from_url,
)
from tests.mcp_client import McpTestClient, error_body, live_mcp
from tests.tokens import make_token

pytestmark = pytest.mark.destructive

stores = test_it_semantic.stores

AS_OF_DAY = dt.date(2026, 12, 23)
AS_OF = dt.datetime(2026, 12, 23, 23, 0, tzinfo=dt.timezone.utc)
HISTORY = {"earliest": "2024-12-01", "latest": "2026-12-23", "maxRangeDays": 365}
LEGACY_TOOLS = {"get_customer_metrics", "search_activity_logs"}
SEMANTIC_TOOLS = {"describe_data_source", "analyze_metric", "retrieve_domain_context"}
CONCEPTS = ("customer", "subscription", "transaction", "payment", "activity_event")


def _as_of() -> dict[str, Any]:
    return {
        "policy": "request_time",
        "field": None,
        "timeZone": "UTC",
        "timestampFields": ["activity_event.occurred_at"],
        "history": HISTORY,
    }


def _pg_customer(relation: str) -> dict[str, Any]:
    return {
        "relation": {"schema": "legacy", "name": relation},
        "primaryKey": "acct_ref",
        "fields": {
            "company_name": {"path": "company", "type": "text"},
            "contact_name": {"path": "contact", "type": "text", "pii": True},
            "contact_email": {"path": "email", "type": "email", "pii": True},
            "industry": {"path": "sector", "type": "enum"},
            "plan_tier": {"path": "tier", "type": "enum", "valueMap": _inverse(TIERS)},
            "region": {"path": "area", "type": "enum"},
            "status": {
                "path": "lifecycle",
                "type": "enum",
                "valueMap": _inverse(STATUS_LABEL),
            },
            "signup_at": {"path": "joined", "type": "date"},
            "last_login_at": {"path": "last_seen", "type": "date"},
            "churned_at": {"path": "left_on", "type": "date", "optional": True},
            "seats": {"path": "seat_count", "type": "integer"},
            "usage_score": {"path": "usage", "type": "number"},
            "support_tickets_90d": {"path": "tickets", "type": "integer"},
            "churn_risk": {"path": "risk", "type": "enum"},
        },
    }


LEGACY_PG: dict[str, Any] = {
    "mappingSchema": 1,
    "asOf": _as_of(),
    "currency": "USD",
    "concepts": {
        "customer": _pg_customer("accounts"),
        "subscription": {
            "relation": {"schema": "legacy", "name": "terms"},
            "primaryKey": "term_id",
            "relationships": {"customer": {"path": "acct_ref"}},
            "fields": {
                "monthly_price": {"path": "fee_cents", "type": "money", "scale": 100},
                "term_months": {"path": "months", "type": "integer"},
                "start_at": {"path": "began", "type": "date"},
                "end_at": {"path": "finished", "type": "date", "optional": True},
                "status": {
                    "path": "standing",
                    "type": "enum",
                    "valueMap": _inverse(STANDING_LABEL),
                },
            },
        },
        "activity_event": {
            "relation": {"schema": "legacy", "name": "events"},
            "primaryKey": "event_no",
            "relationships": {"customer": {"path": "acct_ref"}},
            "fields": {
                "event_type": {"path": "kind", "type": "enum"},
                "occurred_at": {"path": "at", "type": "timestamp"},
            },
        },
    },
}

LEGACY_MONGO: dict[str, Any] = {
    "mappingSchema": 1,
    "asOf": _as_of(),
    "currency": "USD",
    "concepts": {
        "customer": {
            "relation": {"schema": None, "name": "legacy_accounts"},
            "primaryKey": "ref",
            "fields": {
                "company_name": {"path": "org.name", "type": "text"},
                "contact_name": {"path": "person.name", "type": "text", "pii": True},
                "contact_email": {"path": "person.email", "type": "email", "pii": True},
                "industry": {"path": "sector", "type": "enum"},
                "plan_tier": {
                    "path": "plan.label",
                    "type": "enum",
                    "valueMap": _inverse(TIERS),
                },
                "region": {"path": "geo.region", "type": "enum"},
                "status": {
                    "path": "state",
                    "type": "enum",
                    "valueMap": _inverse(STATUS_LABEL),
                },
                "signup_at": {"path": "dates.joined", "type": "date"},
                "last_login_at": {"path": "dates.seen", "type": "date"},
                "churned_at": {"path": "dates.left", "type": "date", "optional": True},
                "seats": {"path": "seats", "type": "integer"},
                "usage_score": {"path": "scores.usage", "type": "number"},
                "support_tickets_90d": {"path": "scores.tickets", "type": "integer"},
                "churn_risk": {"derive": "rule_v1_churn_risk"},
            },
        },
        "subscription": {
            "relation": {"schema": None, "name": "legacy_terms"},
            "primaryKey": "term",
            "relationships": {"customer": {"path": "account"}},
            "fields": {
                "monthly_price": {"path": "fee.cents", "type": "money", "scale": 100},
                "term_months": {"path": "months", "type": "integer"},
                "start_at": {"path": "period.from", "type": "date"},
                "end_at": {"path": "period.to", "type": "date", "optional": True},
                "status": {
                    "path": "standing",
                    "type": "enum",
                    "valueMap": _inverse(STANDING_LABEL),
                },
            },
        },
        "activity_event": {
            "relation": {"schema": None, "name": "legacy_events"},
            "primaryKey": "event",
            "relationships": {"customer": {"path": "account"}},
            "fields": {
                "event_type": {"path": "kind", "type": "enum"},
                "occurred_at": {"path": "at", "type": "timestamp"},
            },
        },
    },
}


def _variant(base: dict[str, Any], **customer_fields: Any) -> dict[str, Any]:
    out = copy.deepcopy(base)
    fields = out["concepts"]["customer"]["fields"]
    for name, value in customer_fields.items():
        if value is None:
            fields.pop(name)
        else:
            fields[name] = value
    return out


@dataclass(frozen=True)
class LegacyData:
    stores: Stores
    customers: list[tuple[Any, ...]]
    events_by_customer: dict[str, int]


def _utc(day: dt.date | None) -> dt.datetime | None:
    if day is None:
        return None
    return dt.datetime(day.year, day.month, day.day, tzinfo=dt.timezone.utc)


CUSTOMER_SQL = (
    "SELECT c.id, c.name, c.contact_name, c.email, c.industry, c.segment, c.region,"
    " c.status, c.created_at, cm.last_login_date, c.churned_at, c.seats,"
    " cm.usage_score, cm.support_requests, cm.rule_churn_risk"
    " FROM public.customers c JOIN public.customer_metrics cm"
    " ON cm.customer_id = c.id AND cm.as_of_date = %s"
)
TERM_SQL = (
    "SELECT id, customer_id, (monthly_price * 100)::bigint, term_months, start_date,"
    " end_date, status FROM public.subscriptions"
)


def _seed_pg(url: str, reader: str, customers: Any, terms: Any, events: Any) -> None:
    with psycopg.connect(url, connect_timeout=5) as conn:
        conn.execute("DROP SCHEMA IF EXISTS legacy CASCADE")
        conn.execute("CREATE SCHEMA legacy")
        conn.execute(
            "CREATE TABLE legacy.accounts (acct_ref text PRIMARY KEY, company text,"
            " contact text, email text, sector text, tier text, area text,"
            " lifecycle text, joined date, last_seen date, left_on date,"
            " seat_count integer, usage numeric(5,2), tickets integer, risk text)"
        )
        conn.execute(
            "CREATE TABLE legacy.terms (term_id text PRIMARY KEY, acct_ref text,"
            " fee_cents bigint, months integer, began date, finished date,"
            " standing text)"
        )
        conn.execute(
            "CREATE TABLE legacy.events (event_no text PRIMARY KEY, acct_ref text,"
            " kind text, at timestamptz)"
        )
        with conn.cursor() as cur:
            cur.executemany(
                "INSERT INTO legacy.accounts VALUES "
                "(%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)",
                [
                    (c[0], c[1], c[2], c[3], c[4], TIERS[c[5]], c[6])
                    + (STATUS_LABEL[c[7]],)
                    + tuple(c[8:])
                    for c in customers
                ],
            )
            cur.executemany(
                "INSERT INTO legacy.terms VALUES (%s,%s,%s,%s,%s,%s,%s)",
                [t[:6] + (STANDING_LABEL[t[6]],) for t in terms],
            )
            buffer = io.StringIO()
            for e in events:
                buffer.write(
                    f"{e['event_id']}\t{e['customer_id']}\t{e['event_type']}\t"
                    f"{e['timestamp'].isoformat()}\n"
                )
            with cur.copy("COPY legacy.events FROM STDIN") as copy_:
                copy_.write(buffer.getvalue())
        # One bad row each: a NULL email, a region outside the DataMind values.
        first = customers[0][0]
        conn.execute(
            "CREATE VIEW legacy.accounts_nullmail AS SELECT acct_ref, company,"
            " contact, CASE WHEN acct_ref = %s THEN NULL ELSE email END AS email,"
            " sector, tier, area, lifecycle, joined, last_seen, left_on, seat_count,"
            " usage, tickets, risk FROM legacy.accounts".replace("%s", f"'{first}'")
        )
        conn.execute(
            "CREATE VIEW legacy.accounts_badregion AS SELECT acct_ref, company,"
            " contact, email, sector, tier,"
            " CASE WHEN acct_ref = %s THEN 'mars' ELSE area END AS area,"
            " lifecycle, joined, last_seen, left_on, seat_count, usage, tickets,"
            " risk FROM legacy.accounts".replace("%s", f"'{first}'")
        )
        conn.execute(f'GRANT USAGE ON SCHEMA legacy TO "{reader}"')
        conn.execute(f'GRANT SELECT ON ALL TABLES IN SCHEMA legacy TO "{reader}"')
        conn.commit()


def _seed_mongo(uri: str, customers: Any, terms: Any, events: Any) -> None:
    client: MongoClient[dict[str, Any]] = MongoClient(
        uri, serverSelectionTimeoutMS=5000
    )
    try:
        db = client.get_default_database()
        assert db.name == EXT_MONGO_DATABASE
        for name in ("legacy_accounts", "legacy_terms", "legacy_events"):
            db.drop_collection(name)
        db["legacy_accounts"].insert_many(
            [
                {
                    "ref": c[0],
                    "org": {"name": c[1]},
                    "person": {"name": c[2], "email": c[3]},
                    "sector": c[4],
                    "plan": {"label": TIERS[c[5]]},
                    "geo": {"region": c[6]},
                    "state": STATUS_LABEL[c[7]],
                    "dates": {
                        "joined": _utc(c[8]),
                        "seen": _utc(c[9]),
                        "left": _utc(c[10]),
                    },
                    "seats": c[11],
                    "scores": {"usage": float(c[12]), "tickets": c[13]},
                }
                for c in customers
            ]
        )
        db["legacy_terms"].insert_many(
            [
                {
                    "term": t[0],
                    "account": t[1],
                    "fee": {"cents": int(t[2])},
                    "months": t[3],
                    "period": {"from": _utc(t[4]), "to": _utc(t[5])},
                    "standing": STANDING_LABEL[t[6]],
                }
                for t in terms
            ]
        )
        db["legacy_events"].insert_many(
            [
                {
                    "event": e["event_id"],
                    "account": e["customer_id"],
                    "kind": e["event_type"],
                    "at": e["timestamp"],
                }
                for e in events
            ]
        )
    finally:
        client.close()


@pytest.fixture(scope="module")
def legacy(stores: Stores) -> LegacyData:
    reader = pg_settings_from_url(stores.pg_reader)[0].username
    with connect_owner(stores.targets) as conn:
        customers = conn.execute(CUSTOMER_SQL, (AS_OF_DAY,)).fetchall()
        terms = conn.execute(TERM_SQL).fetchall()
    client, db = mongo_db(stores.targets, "mongo_reader")
    try:
        events = list(
            db["activity_events"].find(
                {},
                {
                    "_id": 0,
                    "event_id": 1,
                    "customer_id": 1,
                    "event_type": 1,
                    "timestamp": 1,
                },
            )
        )
    finally:
        client.close()
    assert len(customers) == 200 and terms and events
    _seed_pg(stores.pg_owner, reader, customers, terms, events)
    _seed_mongo(stores.mongo_writer, customers, terms, events)
    counts: dict[str, int] = {}
    for e in events:
        counts[e["customer_id"]] = counts.get(e["customer_id"], 0) + 1
    return LegacyData(stores, list(customers), counts)


@pytest.fixture
def pg(legacy: LegacyData) -> Iterator[tuple[dict[str, Any], list[dict[str, Any]]]]:
    settings, password = pg_settings_from_url(legacy.stores.pg_reader)
    conn = PinnedPostgres(settings, password, LOOPBACK).connect()
    try:
        backend = PostgresBackend(
            connection=lambda: nullcontext(conn), timeout_ms=20_000
        )
        yield {c: backend for c in CONCEPTS}, discover_postgres(conn)["items"]
    finally:
        conn.close()


@pytest.fixture
def mongo(legacy: LegacyData) -> Iterator[tuple[dict[str, Any], list[dict[str, Any]]]]:
    settings, password = mongo_settings_from_url(legacy.stores.mongo_reader)
    client, _ = mongo_client(settings, password, LOOPBACK)
    try:
        backend = MongoBackend(
            client=client, database=settings.database, timeout_ms=20_000
        )
        items = discover_mongo(client, settings.database, 5000)["items"]
        yield {c: backend for c in CONCEPTS}, items
    finally:
        client.close()


CUSTOMER_ARGS: list[dict[str, Any]] = [
    {},
    {"limit": 50},
    {"filter_params": {"plan_tier": "enterprise"}, "limit": 50},
    {"filter_params": {"status": "at_risk"}},
    {"filter_params": {"churn_risk": "high", "region": "europe"}},
    {"filter_params": {"industry": "saas", "status": "active"}, "limit": 5},
    {"date_range": {"start": "2025-01-01", "end": "2025-12-31"}, "limit": 50},
    {"date_range": {"start": "2026-06-01"}},
    {"date_range": {}},
]


def internal_customers(runtime: Any, call: dict[str, Any]) -> dict[str, Any]:
    service = CustomerService(MetadataRepository(runtime), CustomerRepository(runtime))
    result = service.get_customer_metrics(**call)
    dumped: dict[str, Any] = result.output.model_dump(mode="json")
    return dumped


def external_customers(
    mapping: dict[str, Any], backends: dict[str, Any], call: dict[str, Any]
) -> dict[str, Any]:
    source = LegacySource(parse_mapping(mapping), backends, lambda: AS_OF)
    dumped: dict[str, Any] = metrics_result(
        source.customer_page(**call)
    ).output.model_dump(mode="json")
    return dumped


def test_compatible_sources_validate_as_legacy_profile(
    pg: tuple[dict[str, Any], list[dict[str, Any]]],
    mongo: tuple[dict[str, Any], list[dict[str, Any]]],
) -> None:
    for mapping, (backends, items) in ((LEGACY_PG, pg), (LEGACY_MONGO, mongo)):
        report = validation_report(parse_mapping(mapping), items, backends)
        assert report["blocking"] == [], report["blocking"]
        assert report["legacyProfile"] is True, report["warnings"]
        test_it_semantic.contract_valid("internal.sources.validate", "data", report)


def test_external_customer_metrics_equal_the_internal_service(
    runtime: Any,
    pg: tuple[dict[str, Any], list[dict[str, Any]]],
    mongo: tuple[dict[str, Any], list[dict[str, Any]]],
) -> None:
    for call in CUSTOMER_ARGS:
        truth = internal_customers(runtime, call)
        assert contract_errors(contract_result("get_customer_metrics"), truth) == []
        for name, mapping, backends in (
            ("pg", LEGACY_PG, pg[0]),
            ("mongo", LEGACY_MONGO, mongo[0]),
        ):
            got = external_customers(mapping, backends, call)
            assert contract_errors(contract_result("get_customer_metrics"), got) == []
            assert got == truth, (name, call)
    assert truth["summary"]["customers"] > 0


def test_external_activity_logs_equal_the_internal_service(
    runtime: Any,
    legacy: LegacyData,
    pg: tuple[dict[str, Any], list[dict[str, Any]]],
    mongo: tuple[dict[str, Any], list[dict[str, Any]]],
) -> None:
    busiest = sorted(
        legacy.events_by_customer, key=lambda c: -legacy.events_by_customer[c]
    )
    service = ActivityService(MetadataRepository(runtime), ActivityRepository(runtime))
    calls: list[dict[str, Any]] = [
        {},
        {"limit": 50},
        {"event_types": ["login", "support_ticket"], "limit": 50},
        {"timestamp_range": {"start": "2026-11-01T00:00:00Z"}, "limit": 50},
        {
            "timestamp_range": {
                "start": "2026-01-01T00:00:00Z",
                "end": "2026-06-30T23:59:59.999Z",
            },
            "limit": 3,
        },
        {"timestamp_range": {}},
    ]
    sources = (
        ("pg", LegacySource(parse_mapping(LEGACY_PG), pg[0], lambda: AS_OF)),
        ("mongo", LegacySource(parse_mapping(LEGACY_MONGO), mongo[0], lambda: AS_OF)),
    )
    for customer in [*busiest[:4], "CUST-99999"]:
        for call in calls:
            truth = service.search_activity_logs(user_id=customer, **call).model_dump(
                mode="json"
            )
            for event in truth["events"]:
                event["metadata"] = {}  # not mapped for the external layouts
            for name, source in sources:
                got = logs_output(
                    customer, source.activity_page({"customer_id": customer, **call})
                ).model_dump(mode="json")
                assert (
                    contract_errors(contract_result("search_activity_logs"), got) == []
                )
                assert got == truth, (name, customer, call)


@pytest.mark.parametrize(
    ("change", "code", "field"),
    [
        ({"seats": None}, "missing_required_field", "seats"),
        ({"seats": {"path": "seat_count", "type": "text"}}, "type_mismatch", "seats"),
        (
            {
                "region": {
                    "path": "area",
                    "type": "enum",
                    "valueMap": {"europe": "europe"},
                }
            },
            "unmapped_values",
            "region",
        ),
        ({"churn_risk": {"derive": "usage_score"}}, "unverified_check", "churn_risk"),
    ],
)
def test_incomplete_or_wrong_mappings_are_not_legacy(
    pg: tuple[dict[str, Any], list[dict[str, Any]]],
    change: dict[str, Any],
    code: str,
    field: str,
) -> None:
    backends, items = pg
    report = validation_report(
        parse_mapping(_variant(LEGACY_PG, **change)), items, backends
    )
    assert report["legacyProfile"] is False
    assert any(
        w["code"] == code and w["concept"] == "customer" and w["field"] == field
        for w in report["warnings"]
    ), report["warnings"]
    # Semantic analysis stays available.
    caps = {c["id"]: c["available"] for c in report["capabilities"]}
    assert caps["customer.list"] and caps["subscription.mrr"]


@pytest.mark.parametrize(
    ("relation", "code", "field"),
    [
        ("accounts_nullmail", "null_values", "contact_email"),
        ("accounts_badregion", "unmapped_values", "region"),
    ],
)
def test_one_bad_row_in_the_data_makes_it_unavailable(
    pg: tuple[dict[str, Any], list[dict[str, Any]]],
    relation: str,
    code: str,
    field: str,
) -> None:
    backends, items = pg
    mapping = copy.deepcopy(LEGACY_PG)
    mapping["concepts"]["customer"] = _pg_customer(relation)
    report = validation_report(parse_mapping(mapping), items, backends)
    assert report["blocking"] == []
    assert report["legacyProfile"] is False
    found = [w for w in report["warnings"] if (w["code"], w["field"]) == (code, field)]
    assert found and found[-1]["count"] == 1, report["warnings"]
    # At query time the same row fails the call instead of being guessed.
    source = LegacySource(parse_mapping(mapping), backends, lambda: AS_OF)
    with pytest.raises(Bad) as caught:
        source.customer_page()
    assert (caught.value.code, caught.value.field) == (code, field)


def test_the_semantic_crm_mapping_is_not_legacy(stores: Stores) -> None:
    settings, password = pg_settings_from_url(stores.pg_reader)
    conn = PinnedPostgres(settings, password, LOOPBACK).connect()
    try:
        backend = PostgresBackend(
            connection=lambda: nullcontext(conn), timeout_ms=10_000
        )
        report = legacy_report(
            parse_mapping(CRM_MAPPING), {c: backend for c in CONCEPTS}
        )
    finally:
        conn.close()
    assert report.available is False
    missing = {
        i["field"] for i in report.issues if i["code"] == "missing_required_field"
    }
    assert {"company_name", "contact_email", "seats", "churn_risk"} <= missing
    assert ("missing_required_field", "activity_event", None) in {
        (i["code"], i["concept"], i["field"]) for i in report.issues
    }


# --- through the live MCP endpoint ----------------------------------------------------


@pytest.fixture(scope="module")
def live(legacy: LegacyData) -> Iterator[tuple[McpTestClient, str]]:
    with live_mcp(
        data_source_master_keys=KEYS,
        data_source_allow_loopback_for_tests=True,
        app_env="test",
    ) as client:
        yield client, client.url.rsplit("/mcp", 1)[0]


def load(
    base: str, source: Source, settings: Any, password: str, mapping: Any, mv: int
) -> dict[str, Any]:
    """Load another mapping version of an already sealed source."""
    sealed = internal(
        base,
        "seal",
        {
            "sourceId": source.id,
            "connectionVersion": source.cv,
            "settings": settings.model_dump(mode="json"),
            "password": password,
        },
    ).json()["sealed"]
    response = internal(
        base,
        "load",
        {
            "sourceId": source.id,
            "connectionVersion": source.cv,
            "mappingVersion": mv,
            "settings": settings.model_dump(mode="json"),
            "sealed": sealed,
            "mapping": mapping,
        },
    )
    assert response.status_code == 200, response.text
    data: dict[str, Any] = response.json()
    return data


@dataclass
class LiveSources:
    pg: Source
    mongo: Source
    crm: Source
    pg_settings: Any
    pg_password: str


@pytest.fixture(scope="module")
def bound(live: tuple[McpTestClient, str], legacy: LegacyData) -> LiveSources:
    _, base = live
    pg_settings, pg_password = pg_settings_from_url(legacy.stores.pg_reader)
    mongo_settings, mongo_password = mongo_settings_from_url(legacy.stores.mongo_reader)
    pg_secret = pg_password.get_secret_value()
    return LiveSources(
        seal_and_load(base, pg_settings, pg_secret, LEGACY_PG),
        seal_and_load(
            base, mongo_settings, mongo_password.get_secret_value(), LEGACY_MONGO
        ),
        seal_and_load(base, pg_settings, pg_secret, CRM_MAPPING),
        pg_settings,
        pg_secret,
    )


def claim_token(
    source: Source, mv: int | None = None, role: str = "DATA_ANALYST"
) -> str:
    claim = source.claim() if mv is None else {**source.claim(), "mv": mv}
    return make_token(role=role, sub=f"user-{source.id[:4]}", overrides={"dms": claim})


def structured(result: dict[str, Any]) -> dict[str, Any]:
    assert result.get("isError") is not True, result
    data: dict[str, Any] = result["structuredContent"]
    return data


def test_load_reports_the_profile_and_tools_follow_it(
    live: tuple[McpTestClient, str], bound: LiveSources
) -> None:
    client, base = live
    again = load(base, bound.pg, bound.pg_settings, bound.pg_password, LEGACY_PG, 1)
    assert again["legacyProfile"] is True
    crm = load(base, bound.crm, bound.pg_settings, bound.pg_password, CRM_MAPPING, 1)
    assert crm["legacyProfile"] is False
    for source, expected in (
        (bound.pg, SEMANTIC_TOOLS | LEGACY_TOOLS),
        (bound.mongo, SEMANTIC_TOOLS | LEGACY_TOOLS),
        (bound.crm, SEMANTIC_TOOLS),
    ):
        assert {t["name"] for t in client.tools(token=claim_token(source))} == expected


def test_live_results_are_the_frozen_schemas_from_the_bound_source(
    live: tuple[McpTestClient, str], bound: LiveSources, legacy: LegacyData
) -> None:
    client, _ = live
    busiest = max(legacy.events_by_customer, key=lambda c: legacy.events_by_customer[c])
    answers = []
    for source in (bound.pg, bound.mongo):
        metrics = structured(
            client.call(
                "get_customer_metrics",
                {"filter_params": {"plan_tier": "growth"}, "limit": 50},
                token=claim_token(source),
            )
        )
        assert contract_errors(contract_result("get_customer_metrics"), metrics) == []
        assert metrics["summary"]["customers"] > 0
        logs = structured(
            client.call(
                "search_activity_logs",
                {"user_id": busiest, "limit": 10},
                token=claim_token(source),
            )
        )
        assert contract_errors(contract_result("search_activity_logs"), logs) == []
        assert logs["user_id"] == busiest and logs["returned"] == 10
        answers.append((metrics, logs))
    # The same business data in both layouts: identical answers.
    assert answers[0] == answers[1]
    text = str(answers)
    for physical in ("legacy.", "acct_ref", "fee_cents", "127.0.0.1", bound.pg.id):
        assert physical not in text


def test_non_legacy_bindings_and_predict_churn_are_refused(
    live: tuple[McpTestClient, str], bound: LiveSources
) -> None:
    client, _ = live
    body = error_body(
        client.call("get_customer_metrics", {"limit": 1}, token=claim_token(bound.crm))
    )
    assert body["code"] == "UNKNOWN_TOOL" and "Legacy_Profile" in body["message"]
    body = error_body(
        client.call(
            "predict_churn",
            {"customer_ids": ["CUST-0001"]},
            token=claim_token(bound.pg),
        )
    )
    assert body["code"] == "UNKNOWN_TOOL"


def test_a_mapping_version_change_is_checked_again(
    live: tuple[McpTestClient, str], bound: LiveSources
) -> None:
    client, base = live
    bad = copy.deepcopy(LEGACY_PG)
    bad["concepts"]["customer"] = _pg_customer("accounts_nullmail")
    v2 = load(base, bound.pg, bound.pg_settings, bound.pg_password, bad, 2)
    assert v2["legacyProfile"] is False
    body = error_body(
        client.call(
            "get_customer_metrics", {"limit": 1}, token=claim_token(bound.pg, 2)
        )
    )
    assert body["code"] == "UNKNOWN_TOOL"
    assert {t["name"] for t in client.tools(token=claim_token(bound.pg, 2))} == (
        SEMANTIC_TOOLS
    )
    # A run that started on version 1 keeps it.
    structured(
        client.call("get_customer_metrics", {"limit": 1}, token=claim_token(bound.pg))
    )


def test_concurrent_bound_sessions_stay_isolated(
    live: tuple[McpTestClient, str], bound: LiveSources
) -> None:
    _, base = live
    clients = [McpTestClient(base) for _ in range(4)]
    plan = [bound.pg, bound.mongo, bound.crm] * 8
    try:

        def one(i: int) -> tuple[str, Any, float]:
            source = plan[i]
            started = time.perf_counter()
            result = clients[i % len(clients)].call(
                "get_customer_metrics",
                {"filter_params": {"region": "apac"}, "limit": 50},
                token=claim_token(source),
            )
            return source.id, result, time.perf_counter() - started

        with ThreadPoolExecutor(max_workers=8) as pool:
            results = list(pool.map(one, range(len(plan))))
    finally:
        for c in clients:
            c.close()
    by_source: dict[str, list[Any]] = {}
    for source_id, result, _ in results:
        by_source.setdefault(source_id, []).append(result)
    for result in by_source[bound.crm.id]:
        assert error_body(result)["code"] == "UNKNOWN_TOOL"
    pg_answers = [structured(r) for r in by_source[bound.pg.id]]
    mongo_answers = [structured(r) for r in by_source[bound.mongo.id]]
    assert all(a == pg_answers[0] for a in pg_answers + mongo_answers)
    assert pg_answers[0]["filters"] == {"region": "apac"}
    assert all(c["region"] == "apac" for c in pg_answers[0]["customers"])


def test_retire_unloads_every_version(
    live: tuple[McpTestClient, str], bound: LiveSources
) -> None:
    client, base = live
    assert internal(base, "retire", {"sourceId": bound.mongo.id}).status_code == 200
    body = error_body(
        client.call(
            "search_activity_logs",
            {"user_id": "CUST-0001"},
            token=claim_token(bound.mongo),
        )
    )
    assert body == {"code": "TOOL_FAILED", "message": "The data source is not loaded"}
