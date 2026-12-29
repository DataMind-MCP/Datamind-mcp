"""Semantic layer without a database (P9-11, P9-12).

Mapping parsing, capability gating, history boundaries, parameterized SQL,
allowlisted MongoDB stages, and the validate/probe endpoints over a fake
backend.
"""

from __future__ import annotations

import copy
import datetime as dt
from typing import Any

import pytest
from fastapi.testclient import TestClient
from pydantic import SecretStr, ValidationError

from app.config.settings import load_settings
from app.datasources.errors import SourceError
from app.datasources.sealing import parse_keyring
from app.main import create_app
from app.semantic.capabilities import evaluate, legacy_profile
from app.semantic.engine import (
    MongoBackend,
    PostgresBackend,
    Unavailable,
    check_pipeline,
    plan,
)
from app.models.contract import AnalyzeMetricArgs
from app.semantic.model import parse_mapping
from tests.test_sources_security import KEY1, PG, SOURCE, post

AS_OF = dt.datetime(2026, 12, 23, 12, 0, tzinfo=dt.timezone.utc)

MAPPING: dict[str, Any] = {
    "mappingSchema": 1,
    "asOf": {
        "policy": "request_time",
        "field": None,
        "timeZone": "UTC",
        "timestampFields": ["transaction.occurred_at"],
        "history": {"earliest": "2025-01-01", "latest": None, "maxRangeDays": 365},
    },
    "currency": "USD",
    "concepts": {
        "customer": {
            "relation": {"schema": "crm", "name": "clients"},
            "primaryKey": "client_ref",
            "fields": {
                "plan_tier": {
                    "path": "tier",
                    "type": "enum",
                    "valueMap": {"O'Basic": "starter", "Pro": "growth"},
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
            },
        },
    },
}


def mapping(**changes: Any) -> dict[str, Any]:
    doc = copy.deepcopy(MAPPING)
    doc.update(changes)
    return doc


def args(**values: Any) -> AnalyzeMetricArgs:
    return AnalyzeMetricArgs.model_validate(values)


def test_a_valid_mapping_parses() -> None:
    doc = parse_mapping(MAPPING)
    found = doc.field("transaction.amount")
    assert found is not None and found[1].path == "total_cents"


@pytest.mark.parametrize(
    "change",
    [
        # an unknown business field
        lambda d: d["concepts"]["customer"]["fields"].update(
            {"shoe_size": {"path": "x", "type": "number"}}
        ),
        # value-map targets are lowercase DataMind values
        lambda d: d["concepts"]["customer"]["fields"]["plan_tier"].update(
            {"valueMap": {"Gold": "Starter"}}
        ),
        # a path that is not a plain field path
        lambda d: d["concepts"]["transaction"]["fields"]["amount"].update(
            {"path": "total_cents; DROP TABLE x"}
        ),
        lambda d: d["concepts"]["transaction"]["fields"]["amount"].update(
            {"path": "$where"}
        ),
        # mapped_field needs a field
        lambda d: d["asOf"].update({"policy": "mapped_field", "field": None}),
        # unknown keys are refused
        lambda d: d.update({"sql": "SELECT 1"}),
    ],
)
def test_invalid_mappings_are_refused(change: Any) -> None:
    doc = copy.deepcopy(MAPPING)
    change(doc)
    with pytest.raises((ValidationError, ValueError)):
        parse_mapping(doc)


def test_capabilities_follow_the_mapped_fields_and_churn_is_never_external() -> None:
    states = {s.id: s for s in evaluate(parse_mapping(MAPPING), external=True)}
    assert states["customer.list"].available
    assert states["revenue.by_period"].available
    assert not states["churn.prediction"].available
    assert not states["subscription.mrr"].available
    assert "subscription.monthly_price" in states["subscription.mrr"].missing
    assert legacy_profile(parse_mapping(MAPPING)) is False
    assert not any(s.available for s in evaluate(None, external=True))


@pytest.mark.parametrize(
    "date_range",
    [
        {"start": "2024-06-01", "end": "2024-06-30"},  # before the history
        {"start": "2026-12-01", "end": "2026-12-31"},  # after the as-of day
        {"end": "2024-12-31"},  # ends before the history starts
    ],
)
def test_ranges_outside_the_history_are_unavailable(date_range: dict[str, str]) -> None:
    with pytest.raises(Unavailable) as caught:
        plan(
            args(metric="revenue", date_range=date_range),
            parse_mapping(MAPPING),
            AS_OF,
            external=True,
            same_store=lambda a, b: True,
        )
    assert caught.value.reason == "outside_history"


def test_a_range_wider_than_365_days_is_refused_by_the_arguments() -> None:
    with pytest.raises(ValidationError):
        args(metric="revenue", date_range={"start": "2025-01-01", "end": "2026-06-30"})


def test_an_unmapped_metric_is_capability_unavailable() -> None:
    with pytest.raises(Unavailable) as caught:
        plan(
            args(metric="mrr"),
            parse_mapping(MAPPING),
            AS_OF,
            external=True,
            same_store=lambda a, b: True,
        )
    assert caught.value.reason == "capability_unavailable"


def test_postgres_queries_quote_identifiers_and_bind_every_value() -> None:
    p = plan(
        args(
            metric="revenue",
            filters={"plan_tier": "starter"},
            date_range={"start": "2026-10-01", "end": "2026-12-23"},
        ),
        parse_mapping(MAPPING),
        AS_OF,
        external=True,
        same_store=lambda a, b: True,
    )
    backend = PostgresBackend(connection=lambda: None, timeout_ms=1000)
    query, params = backend.compile(p, grouped=False)
    text = query.as_string(None)
    assert '"crm"."invoices"' in text and '"total_cents"' in text
    assert "O'Basic" not in text and "2026-10-01" not in text
    assert "O'Basic" in [v for param in params for v in _flat(param)]


def _flat(value: Any) -> list[Any]:
    if isinstance(value, list | tuple):
        return [v for item in value for v in _flat(item)]
    return [value]


def test_mongo_pipelines_use_allowlisted_stages_only() -> None:
    p = plan(
        args(metric="revenue", group_by="period", period="month"),
        parse_mapping(MAPPING),
        AS_OF,
        external=True,
        same_store=lambda a, b: True,
    )
    no_client: Any = None
    backend = MongoBackend(client=no_client, database="shop", timeout_ms=1000)
    pipeline = backend.compile(p, grouped=True)
    check_pipeline(pipeline)
    assert "$where" not in repr(pipeline) and "$function" not in repr(pipeline)
    for bad in (
        [{"$out": "copy"}],
        [{"$merge": {"into": "x"}}],
        [{"$match": {}, "$out": "x"}],
    ):
        with pytest.raises(SourceError):
            check_pipeline(bad)


class FakeBackend:
    kind = "postgresql"

    def __init__(self) -> None:
        self.calls: list[str] = []

    def usable(self) -> bool:
        return True

    def __getattr__(self, name: str) -> Any:
        def call(*_: Any, **__: Any) -> Any:
            self.calls.append(name)
            if name == "aggregate":
                raise SourceError("timeout")
            return 0

        return call


def test_validate_and_probe_endpoints(
    valid_env: pytest.MonkeyPatch, monkeypatch: pytest.MonkeyPatch
) -> None:
    valid_env.setenv("DATA_SOURCE_MASTER_KEYS", KEY1)
    client = TestClient(create_app(load_settings(_env_file=None)))
    sealed = (
        parse_keyring(KEY1)
        .seal(SecretStr("pw-for-tests"), SOURCE, 1, "postgresql")
        .to_wire()
    )
    backend = FakeBackend()
    seen: list[str] = []

    def fake(self: Any, settings: Any, password: SecretStr, work: Any) -> Any:
        seen.append(password.get_secret_value())
        return work(backend)

    monkeypatch.setattr("app.services.sources.SourceService.with_backend", fake)
    ref = {"sourceId": SOURCE, "connectionVersion": 1, "settings": PG, "sealed": sealed}
    discovery = [
        {
            "relation": {"schema": "crm", "name": "clients"},
            "kind": "table",
            "estimatedRows": 10,
            "fields": [
                {
                    "path": "client_ref",
                    "type": "text",
                    "nullable": False,
                    "primaryKey": True,
                    "presence": None,
                },
                {
                    "path": "tier",
                    "type": "text",
                    "nullable": False,
                    "primaryKey": False,
                    "presence": None,
                },
            ],
            "foreignKeys": [],
            "indexes": [],
        }
    ]
    report = post(
        client, "validate", {**ref, "mapping": MAPPING, "discovery": discovery}
    )
    assert report.status_code == 200, report.json()
    codes = {b["code"] for b in report.json()["blocking"]}
    assert "unknown_relation" in codes  # crm.invoices was not discovered
    probes = post(client, "probe", {**ref, "mapping": MAPPING})
    assert probes.status_code == 200, probes.json()
    body = probes.json()["probes"]
    assert 0 < len(body) <= 10
    assert {p["status"] for p in body} <= {"ok", "failed", "skipped"}
    assert any(p["status"] == "skipped" for p in body)  # unmapped capabilities
    assert seen == ["pw-for-tests", "pw-for-tests"]
    refused = post(client, "probe", {**ref, "mapping": {**MAPPING, "currency": "usd"}})
    assert refused.status_code == 422
    assert refused.json()["code"] == "MAPPING_INVALID"
    for role in ("DATA_ANALYST", "VIEWER"):
        assert (
            post(client, "probe", {**ref, "mapping": MAPPING}, role).status_code == 403
        )


def test_the_internal_history_starts_24_months_before_the_as_of_month() -> None:
    from app.services.semantic_tools import history_start, internal_mapping

    assert history_start(dt.date(2026, 12, 23)) == dt.date(2024, 12, 1)
    assert history_start(dt.date(2026, 1, 5)) == dt.date(2024, 1, 1)
    history = internal_mapping(dt.date(2026, 12, 23)).asOf.history
    assert (history.earliest, history.latest) == (
        dt.date(2024, 12, 1),
        dt.date(2026, 12, 23),
    )
