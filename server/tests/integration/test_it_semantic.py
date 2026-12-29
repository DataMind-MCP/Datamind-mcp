"""Semantic analytics on real stores (P9-11, P9-12, P9-18, P9-19, P9-22).

Three physical schemas hold the same business data:

* ``public`` tables of ``datamind_business_test`` (the DataMind shape), read
  by the test analytics login;
* the ``crm`` schema of the separate external test database
  ``datamind_ext_crm_test``: renamed tables and columns, tier labels
  "Basic/Pro/Ent", amounts in cents, a "paid" state; written by its owner login
  and read by its read-only login;
* the ``accounts``, ``payments`` and ``contracts`` collections of the separate
  external test database ``datamind_ext_shop_test``: nested fields and their
  own labels; written by its writer login and read by its read-only login.

The external fixtures are copied from the business test data at module start,
so the semantic answers (revenue by month, customers per tier, transaction
counts, MRR) must agree across the three mappings and with direct SQL. The
external test stores are dedicated to these tests and the local showcase, so
the copied data stays in place afterwards.
"""

from __future__ import annotations

import datetime as dt
import os
from collections.abc import Iterator
from contextlib import nullcontext
from dataclasses import dataclass
from decimal import Decimal
from typing import Any

import psycopg
import pytest
from pymongo import MongoClient

from app.datasources.connection import PinnedPostgres, mongo_client
from app.datasources.discovery import discover_mongo, discover_postgres
from app.semantic.engine import MongoBackend, PostgresBackend, SemanticSource
from app.models.contract import AnalyzeMetricArgs
from app.semantic.model import parse_mapping
from app.semantic.validate import validation_report
from tests.integration.conftest import Targets, connect_owner
from tests.integration.test_it_sources import (
    LOOPBACK,
    mongo_settings_from_url,
    pg_settings,
    pg_settings_from_url,
)
from tests.test_rest_contract import INTERNAL, validator

pytestmark = pytest.mark.destructive

EXT_VARIABLES = (
    "DATAMIND_EXT_TEST_PG_OWNER_URL",
    "DATAMIND_EXT_TEST_PG_READER_URL",
    "DATAMIND_EXT_TEST_MONGO_WRITER_URI",
    "DATAMIND_EXT_TEST_MONGO_READER_URI",
)
EXT_PG_DATABASE = "datamind_ext_crm_test"
EXT_MONGO_DATABASE = "datamind_ext_shop_test"

AS_OF = dt.datetime(2026, 12, 23, 23, 0, tzinfo=dt.timezone.utc)
HISTORY = {"earliest": "2024-12-01", "latest": "2026-12-23", "maxRangeDays": 365}
TIERS = {"starter": "Basic", "growth": "Pro", "enterprise": "Ent"}
STATUS_LABEL = {"active": "live", "at_risk": "watch", "churned": "gone"}
STATE_LABEL = {"completed": "paid", "refunded": "returned", "failed": "declined"}
STANDING_LABEL = {"active": "running", "cancelled": "stopped", "expired": "lapsed"}


def _inverse(labels: dict[str, str]) -> dict[str, str]:
    return {v: k for k, v in labels.items()}


def _as_of(fields: list[str]) -> dict[str, Any]:
    return {
        "policy": "request_time",
        "field": None,
        "timeZone": "UTC",
        "timestampFields": fields,
        "history": HISTORY,
    }


PUBLIC_MAPPING: dict[str, Any] = {
    "mappingSchema": 1,
    "asOf": _as_of(["transaction.occurred_at"]),
    "currency": "USD",
    "concepts": {
        "customer": {
            "relation": {"schema": "public", "name": "customers"},
            "primaryKey": "id",
            "fields": {
                "plan_tier": {"path": "segment", "type": "enum"},
                "region": {"path": "region", "type": "enum"},
                "status": {"path": "status", "type": "enum"},
                "signup_at": {"path": "created_at", "type": "date"},
                "contact_email": {"path": "email", "type": "email", "pii": True},
            },
        },
        "subscription": {
            "relation": {"schema": "public", "name": "subscriptions"},
            "primaryKey": "id",
            "relationships": {"customer": {"path": "customer_id"}},
            "fields": {
                "monthly_price": {"path": "monthly_price", "type": "money"},
                "start_at": {"path": "start_date", "type": "date"},
                "end_at": {"path": "end_date", "type": "date"},
                "status": {"path": "status", "type": "enum"},
            },
        },
        "transaction": {
            "relation": {"schema": "public", "name": "transactions"},
            "primaryKey": "id",
            "relationships": {"customer": {"path": "customer_id"}},
            "fields": {
                "amount": {"path": "amount", "type": "money"},
                "occurred_at": {"path": "transaction_date", "type": "timestamp"},
                "status": {"path": "transaction_status", "type": "enum"},
            },
        },
    },
}

CRM_MAPPING: dict[str, Any] = {
    "mappingSchema": 1,
    "asOf": _as_of(["transaction.occurred_at"]),
    "currency": "USD",
    "concepts": {
        "customer": {
            "relation": {"schema": "crm", "name": "clients"},
            "primaryKey": "client_ref",
            "fields": {
                "plan_tier": {
                    "path": "tier",
                    "type": "enum",
                    "valueMap": _inverse(TIERS),
                },
                "status": {
                    "path": "lifecycle",
                    "type": "enum",
                    "valueMap": _inverse(STATUS_LABEL),
                },
            },
        },
        "subscription": {
            "relation": {"schema": "crm", "name": "contracts"},
            "primaryKey": "contract_id",
            "relationships": {"customer": {"path": "client_ref"}},
            "fields": {
                "monthly_price": {"path": "fee_cents", "type": "money", "scale": 100},
                "start_at": {"path": "started", "type": "date"},
                "end_at": {"path": "ended", "type": "date"},
                "status": {
                    "path": "standing",
                    "type": "enum",
                    "valueMap": _inverse(STANDING_LABEL),
                },
            },
        },
        "transaction": {
            "relation": {"schema": "crm", "name": "invoices"},
            "primaryKey": "invoice_no",
            "relationships": {"customer": {"path": "client_ref"}},
            "fields": {
                "amount": {"path": "total_cents", "type": "money", "scale": 100},
                "occurred_at": {"path": "paid_on", "type": "timestamp"},
                "status": {
                    "path": "state",
                    "type": "enum",
                    "valueMap": _inverse(STATE_LABEL),
                },
            },
        },
    },
}

MONGO_MAPPING: dict[str, Any] = {
    "mappingSchema": 1,
    "asOf": _as_of(["payment.paid_at"]),
    "currency": "USD",
    "concepts": {
        "customer": {
            "relation": {"schema": None, "name": "accounts"},
            "primaryKey": "ref",
            "fields": {
                "plan_tier": {
                    "path": "plan.label",
                    "type": "enum",
                    "valueMap": _inverse(TIERS),
                },
                "status": {
                    "path": "state",
                    "type": "enum",
                    "valueMap": _inverse(STATUS_LABEL),
                },
            },
        },
        "subscription": {
            "relation": {"schema": None, "name": "contracts"},
            "primaryKey": "_id",
            "relationships": {"customer": {"path": "account"}},
            "fields": {
                "monthly_price": {"path": "fee.cents", "type": "money", "scale": 100},
                "start_at": {"path": "period.from", "type": "date"},
                "end_at": {"path": "period.to", "type": "date"},
                "status": {
                    "path": "standing",
                    "type": "enum",
                    "valueMap": _inverse(STANDING_LABEL),
                },
            },
        },
        "payment": {
            "relation": {"schema": None, "name": "payments"},
            "primaryKey": "_id",
            "relationships": {"customer": {"path": "account"}},
            "fields": {
                "amount": {"path": "money.cents", "type": "money", "scale": 100},
                "paid_at": {"path": "paid_on", "type": "timestamp"},
                "status": {
                    "path": "result",
                    "type": "enum",
                    "valueMap": _inverse(STATE_LABEL),
                },
            },
        },
    },
}


@dataclass(frozen=True)
class Stores:
    targets: Targets
    pg_owner: str
    pg_reader: str
    mongo_writer: str
    mongo_reader: str


def _ext_urls() -> dict[str, str]:
    urls = {name: os.environ.get(name, "") for name in EXT_VARIABLES}
    missing = [name for name, value in urls.items() if not value]
    if missing:
        pytest.skip(f"external source tests need {', '.join(missing)}")
    if EXT_PG_DATABASE not in urls["DATAMIND_EXT_TEST_PG_OWNER_URL"]:
        pytest.fail("the external PostgreSQL owner URL is not the test database")
    if EXT_MONGO_DATABASE not in urls["DATAMIND_EXT_TEST_MONGO_WRITER_URI"]:
        pytest.fail("the external MongoDB writer URI is not the test database")
    return urls


def _utc(day: dt.date | None) -> dt.datetime | None:
    if day is None:
        return None
    return dt.datetime(day.year, day.month, day.day, tzinfo=dt.timezone.utc)


def _seed_crm(url: str, reader: str, data: dict[str, list[Any]]) -> None:
    with psycopg.connect(url, connect_timeout=5) as conn:
        conn.execute("DROP SCHEMA IF EXISTS crm CASCADE")
        conn.execute("CREATE SCHEMA crm")
        conn.execute(
            "CREATE TABLE crm.clients (client_ref text PRIMARY KEY, "
            "tier text NOT NULL, lifecycle text NOT NULL)"
        )
        conn.execute(
            "CREATE TABLE crm.contracts (contract_id text PRIMARY KEY, "
            "client_ref text NOT NULL REFERENCES crm.clients, "
            "fee_cents bigint NOT NULL, started date NOT NULL, ended date, "
            "standing text NOT NULL)"
        )
        conn.execute(
            "CREATE TABLE crm.invoices (invoice_no text PRIMARY KEY, "
            "client_ref text NOT NULL REFERENCES crm.clients, "
            "total_cents bigint NOT NULL, paid_on timestamptz NOT NULL, "
            "state text NOT NULL)"
        )
        with conn.cursor() as cur:
            cur.executemany(
                "INSERT INTO crm.clients VALUES (%s, %s, %s)",
                [(c[0], TIERS[c[1]], STATUS_LABEL[c[2]]) for c in data["customers"]],
            )
            cur.executemany(
                "INSERT INTO crm.contracts VALUES (%s, %s, %s, %s, %s, %s)",
                [
                    (s[0], s[1], int(s[2]), s[3], s[4], STANDING_LABEL[s[5]])
                    for s in data["subscriptions"]
                ],
            )
            cur.executemany(
                "INSERT INTO crm.invoices VALUES (%s, %s, %s, %s, %s)",
                [
                    (p[0], p[1], int(p[2]), p[3], STATE_LABEL[p[4]])
                    for p in data["transactions"]
                ],
            )
        conn.execute(f'GRANT USAGE ON SCHEMA crm TO "{reader}"')
        conn.execute(f'GRANT SELECT ON ALL TABLES IN SCHEMA crm TO "{reader}"')
        conn.commit()


def _seed_shop(uri: str, data: dict[str, list[Any]]) -> None:
    client: MongoClient[dict[str, Any]] = MongoClient(
        uri, serverSelectionTimeoutMS=5000
    )
    try:
        db = client.get_default_database()
        assert db.name == EXT_MONGO_DATABASE
        for name in ("accounts", "payments", "contracts"):
            db.drop_collection(name)
        db["accounts"].insert_many(
            [
                {
                    "ref": c[0],
                    "plan": {"label": TIERS[c[1]]},
                    "state": STATUS_LABEL[c[2]],
                }
                for c in data["customers"]
            ]
        )
        db["contracts"].insert_many(
            [
                {
                    "account": s[1],
                    "fee": {"cents": int(s[2])},
                    "period": {"from": _utc(s[3]), "to": _utc(s[4])},
                    "standing": STANDING_LABEL[s[5]],
                    "contract": s[0],
                }
                for s in data["subscriptions"]
            ]
        )
        db["payments"].insert_many(
            [
                {
                    "account": p[1],
                    "money": {"cents": int(p[2])},
                    "paid_on": p[3],
                    "result": STATE_LABEL[p[4]],
                    "txn": p[0],
                }
                for p in data["transactions"]
            ]
        )
    finally:
        client.close()


@pytest.fixture(scope="module")
def stores(built_dataset: Targets) -> Iterator[Stores]:
    urls = _ext_urls()
    reader = pg_settings_from_url(urls["DATAMIND_EXT_TEST_PG_READER_URL"])[0].username
    with connect_owner(built_dataset) as conn:
        data = {
            "customers": conn.execute(
                "SELECT id, segment, status FROM public.customers"
            ).fetchall(),
            "subscriptions": conn.execute(
                "SELECT id, customer_id, (monthly_price * 100)::bigint, start_date, "
                "end_date, status FROM public.subscriptions"
            ).fetchall(),
            "transactions": conn.execute(
                "SELECT id, customer_id, (amount * 100)::bigint, transaction_date, "
                "transaction_status FROM public.transactions"
            ).fetchall(),
        }
    _seed_crm(urls["DATAMIND_EXT_TEST_PG_OWNER_URL"], reader, data)
    _seed_shop(urls["DATAMIND_EXT_TEST_MONGO_WRITER_URI"], data)
    yield Stores(
        built_dataset,
        urls["DATAMIND_EXT_TEST_PG_OWNER_URL"],
        urls["DATAMIND_EXT_TEST_PG_READER_URL"],
        urls["DATAMIND_EXT_TEST_MONGO_WRITER_URI"],
        urls["DATAMIND_EXT_TEST_MONGO_READER_URI"],
    )


CONCEPTS = ("customer", "subscription", "transaction", "payment")


def pg_source(stores: Stores, mapping: dict[str, Any]) -> tuple[SemanticSource, Any]:
    """Public mappings read the business test store, CRM ones the external one."""
    if mapping is PUBLIC_MAPPING:
        settings, password = pg_settings(stores.targets)
    else:
        settings, password = pg_settings_from_url(stores.pg_reader)
    conn = PinnedPostgres(settings, password, LOOPBACK).connect()
    backend = PostgresBackend(connection=lambda: nullcontext(conn), timeout_ms=10_000)
    source = SemanticSource(
        "external",
        "pg",
        parse_mapping(mapping),
        1,
        {c: backend for c in CONCEPTS},
        lambda: AS_OF,
    )
    return source, conn


def mongo_source(stores: Stores) -> tuple[SemanticSource, Any]:
    settings, password = mongo_settings_from_url(stores.mongo_reader)
    client, _ = mongo_client(settings, password, LOOPBACK)
    backend = MongoBackend(client=client, database=settings.database, timeout_ms=10_000)
    return (
        SemanticSource(
            "external",
            "mongo",
            parse_mapping(MONGO_MAPPING),
            1,
            {c: backend for c in CONCEPTS},
            lambda: AS_OF,
        ),
        client,
    )


def every_source(stores: Stores) -> Iterator[tuple[str, SemanticSource]]:
    for name, mapping in (("public", PUBLIC_MAPPING), ("crm", CRM_MAPPING)):
        source, conn = pg_source(stores, mapping)
        try:
            yield name, source
        finally:
            conn.close()
    source, client = mongo_source(stores)
    try:
        yield "mongo", source
    finally:
        client.close()


def args(**values: Any) -> AnalyzeMetricArgs:
    return AnalyzeMetricArgs.model_validate(values)


REVENUE_Q4 = {
    "metric": "revenue",
    "group_by": "period",
    "period": "month",
    "date_range": {"start": "2026-10-01", "end": "2026-12-23"},
}


def truth_revenue(targets: Targets) -> dict[str, float]:
    with connect_owner(targets) as conn:
        rows = conn.execute(
            "SELECT to_char(date_trunc('month', transaction_date AT TIME ZONE 'UTC'), "
            "'YYYY-MM'), sum(amount) FROM public.transactions "
            "WHERE transaction_status = 'completed' "
            "AND transaction_date >= '2026-10-01T00:00:00Z' "
            "AND transaction_date < '2026-12-24T00:00:00Z' GROUP BY 1 ORDER BY 1"
        ).fetchall()
    return {r[0]: float(r[1]) for r in rows if isinstance(r[1], Decimal | float | int)}


def contract_valid(name: str, part: str, value: Any) -> None:
    schema = INTERNAL[name][part]
    if part == "body":
        schema = schema["properties"]["mapping"]
    errors = list(validator(schema).iter_errors(value))
    assert errors == [], (name, part, [e.message for e in errors[:2]])


def test_the_mappings_are_contract_documents() -> None:
    for mapping in (PUBLIC_MAPPING, CRM_MAPPING, MONGO_MAPPING):
        contract_valid("internal.sources.validate", "body", mapping)


def test_the_external_stores_are_separate_and_read_only(stores: Stores) -> None:
    settings, _ = pg_settings_from_url(stores.pg_reader)
    assert settings.database == EXT_PG_DATABASE
    assert mongo_settings_from_url(stores.mongo_reader)[0].database == (
        EXT_MONGO_DATABASE
    )
    source, conn = pg_source(stores, CRM_MAPPING)
    try:
        with pytest.raises(psycopg.errors.ReadOnlySqlTransaction):
            conn.execute("CREATE TABLE crm.nope (id int)")
        conn.rollback()
    finally:
        conn.close()


def test_revenue_by_month_matches_sql_on_three_physical_schemas(
    stores: Stores,
) -> None:
    truth = truth_revenue(stores.targets)
    assert truth, "the test dataset has Q4 revenue"
    results = {name: s.analyze(args(**REVENUE_Q4)) for name, s in every_source(stores)}
    assert set(results) == {"public", "crm", "mongo"}
    for name, result in results.items():
        assert result.available, (name, result.unavailable_reason)
        got = {r.key: r.value for r in result.rows}
        assert got.keys() == truth.keys(), name
        for key, value in truth.items():
            assert got[key] == pytest.approx(value, abs=0.01), (name, key)
        assert result.unit == "currency" and result.currency == "USD"
        assert result.date_range is not None and result.date_range.end == "2026-12-23"


def test_customers_per_tier_and_status_agree(stores: Stores) -> None:
    with connect_owner(stores.targets) as conn:
        truth = dict(
            conn.execute(
                "SELECT segment, count(*) FROM public.customers GROUP BY 1"
            ).fetchall()
        )
        active = conn.execute(
            "SELECT count(*) FROM public.customers WHERE status = 'active'"
        ).fetchone()
    assert active is not None
    for name, source in every_source(stores):
        by_tier = source.analyze(args(metric="customer_count", group_by="plan_tier"))
        active_result = source.analyze(args(metric="active_customers"))
        assert {r.key: int(r.value) for r in by_tier.rows} == {
            k: int(v) for k, v in truth.items()
        }, name
        assert active_result.total is not None, name
        assert int(active_result.total.value) == int(active[0]), name


def test_mrr_agrees_with_sql_on_three_physical_schemas(stores: Stores) -> None:
    with connect_owner(stores.targets) as conn:
        row = conn.execute(
            "SELECT coalesce(sum(monthly_price), 0) FROM public.subscriptions "
            "WHERE status = 'active' AND start_date::timestamptz <= %s "
            "AND (end_date IS NULL OR end_date::timestamptz > %s)",
            (AS_OF, AS_OF),
        ).fetchone()
    assert row is not None and float(row[0]) > 0
    for name, source in every_source(stores):
        result = source.analyze(args(metric="mrr"))
        assert result.available, (name, result.unavailable_reason)
        assert result.total is not None, name
        assert result.total.value == pytest.approx(float(row[0]), abs=0.01), name


def test_filters_join_the_customer_and_grouping_is_capability_gated(
    stores: Stores,
) -> None:
    source, conn = pg_source(stores, CRM_MAPPING)
    try:
        enterprise = source.analyze(
            args(metric="transaction_count", filters={"plan_tier": "enterprise"})
        )
        everyone = source.analyze(args(metric="transaction_count"))
        assert enterprise.available and everyone.available
        assert enterprise.total is not None and everyone.total is not None
        assert 0 < enterprise.total.value < everyone.total.value
        events = source.analyze(args(metric="event_count", group_by="event_type"))
        assert events.available is False
        assert events.unavailable_reason == "capability_unavailable"
        region = source.analyze(args(metric="customer_count", group_by="region"))
        assert region.available is False
        assert region.unavailable_reason == "unsupported_grouping"
    finally:
        conn.close()


def test_outside_history_is_refused_never_estimated(stores: Stores) -> None:
    source, conn = pg_source(stores, CRM_MAPPING)
    try:
        before = source.analyze(
            args(
                metric="revenue",
                date_range={"start": "2023-01-01", "end": "2023-03-31"},
            )
        )
        future = source.analyze(
            args(
                metric="revenue",
                date_range={"start": "2026-12-01", "end": "2027-01-31"},
            )
        )
    finally:
        conn.close()
    for result in (before, future):
        assert result.available is False
        assert result.unavailable_reason == "outside_history"
        assert result.rows == [] and result.total is None


def test_validation_reports_mismatches_and_unmapped_values(stores: Stores) -> None:
    settings, password = pg_settings_from_url(stores.pg_reader)
    conn = PinnedPostgres(settings, password, LOOPBACK).connect()
    try:
        items = discover_postgres(conn)["items"]
        backend = PostgresBackend(
            connection=lambda: nullcontext(conn), timeout_ms=10_000
        )
        backends = {c: backend for c in CONCEPTS}
        good = validation_report(parse_mapping(CRM_MAPPING), items, backends)
        assert good["blocking"] == [], good["blocking"]
        contract_valid("internal.sources.validate", "data", good)
        caps = {c["id"]: c["available"] for c in good["capabilities"]}
        assert caps["revenue.by_period"] and caps["customer.segment_compare"]
        assert caps["subscription.mrr"] and not caps["churn.prediction"]
        partial = {
            **CRM_MAPPING,
            "concepts": {
                **CRM_MAPPING["concepts"],
                "customer": {
                    **CRM_MAPPING["concepts"]["customer"],
                    "fields": {
                        "plan_tier": {
                            "path": "tier",
                            "type": "enum",
                            "valueMap": {"Basic": "starter"},
                        }
                    },
                },
            },
        }
        report = validation_report(parse_mapping(partial), items, backends)
        unmapped = [w for w in report["warnings"] if w["code"] == "unmapped_values"]
        assert unmapped and unmapped[0]["count"] == 2  # "Pro" and "Ent"
        wrong = {
            **CRM_MAPPING,
            "concepts": {
                "customer": CRM_MAPPING["concepts"]["customer"],
                "transaction": {
                    **CRM_MAPPING["concepts"]["transaction"],
                    "fields": {
                        "amount": {"path": "paid_on", "type": "money"},
                        "occurred_at": {"path": "no_such", "type": "timestamp"},
                    },
                },
            },
        }
        bad = validation_report(parse_mapping(wrong), items, backends)
        contract_valid("internal.sources.validate", "data", report)
        contract_valid("internal.sources.validate", "data", bad)
        codes = {b["code"] for b in bad["blocking"]}
        assert {"type_mismatch", "unknown_field"} <= codes
        assert not any(c["available"] for c in bad["capabilities"])
    finally:
        conn.close()


def test_probes_and_describe(stores: Stores) -> None:
    source, conn = pg_source(stores, CRM_MAPPING)
    try:
        probes = {
            p["capability"]: p
            for p in (
                source.probe(c)
                for c in ("customer.list", "revenue.by_period", "activity.trend")
            )
        }
        description = source.describe()
    finally:
        conn.close()
    contract_valid("internal.sources.probe", "data", {"probes": list(probes.values())})
    assert probes["customer.list"]["status"] == "ok"
    assert probes["customer.list"]["count"] == 200
    assert probes["revenue.by_period"]["status"] == "ok"
    assert probes["activity.trend"]["status"] == "skipped"
    assert description.source.kind == "external"
    assert description.source.history.max_range_days == 365
    assert [c.id for c in description.capabilities][-1] == "data_quality"
    text = description.model_dump_json()
    for physical in ("crm.", "client_ref", "total_cents", "fee_cents"):
        assert physical not in text


def test_mongo_discovery_sees_the_nested_fields(stores: Stores) -> None:
    settings, password = mongo_settings_from_url(stores.mongo_reader)
    client, _ = mongo_client(settings, password, LOOPBACK)
    try:
        items = discover_mongo(client, settings.database, 5000)["items"]
        payments = next(i for i in items if i["relation"]["name"] == "payments")
        assert {"money.cents", "paid_on", "account"} <= {
            f["path"] for f in payments["fields"]
        }
        backend = MongoBackend(
            client=client, database=settings.database, timeout_ms=10_000
        )
        report = validation_report(
            parse_mapping(MONGO_MAPPING), items, {c: backend for c in CONCEPTS}
        )
        assert report["blocking"] == [], report["blocking"]
    finally:
        client.close()


def test_the_internal_source_uses_the_built_in_mapping(
    runtime: Any, stores: Stores
) -> None:
    """No dms: the internal stores, as of the dataset date, with the same answers."""
    import asyncio

    from app.repositories.metadata import MetadataRepository
    from app.services.semantic_tools import SemanticTools
    from app.services.sources import SourceService
    from app.datasources.egress import EgressPolicy

    metadata = MetadataRepository(runtime)
    tools = SemanticTools(
        connections=runtime,
        as_of_date=lambda: metadata.get_dataset_info().as_of_date,
        sources=SourceService(policy=EgressPolicy(), keyring=None),
        budget_s=30,
        query_timeout_ms=10_000,
    )
    described = asyncio.run(tools.describe(None))
    assert described.source.kind == "internal"
    assert described.source.as_of_policy == "dataset"
    assert described.source.history.earliest is not None
    before = asyncio.run(
        tools.analyze(
            args(
                metric="revenue",
                date_range={"start": "2000-01-01", "end": "2000-01-31"},
            ),
            None,
        )
    )
    assert before.available is False and before.unavailable_reason == "outside_history"
    caps = {c.id: c.available for c in described.capabilities}
    assert caps["revenue.by_period"] and caps["activity.trend"]
    assert not caps["churn.prediction"]
    truth = truth_revenue(stores.targets)
    revenue = asyncio.run(tools.analyze(args(**REVENUE_Q4), None))
    assert revenue.available, revenue.unavailable_reason
    got = {r.key: r.value for r in revenue.rows}
    for key, value in truth.items():
        assert got[key] == pytest.approx(value, abs=0.01)
    events = asyncio.run(
        tools.analyze(args(metric="event_count", group_by="event_type"), None)
    )
    assert events.available and events.total is not None and events.total.value > 0
    mixed = asyncio.run(
        tools.analyze(
            args(metric="event_count", filters={"plan_tier": "enterprise"}), None
        )
    )
    assert mixed.available is False  # no join across PostgreSQL and MongoDB
