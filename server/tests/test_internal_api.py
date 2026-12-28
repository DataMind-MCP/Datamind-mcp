"""P6-04: the internal REST endpoints ``/internal/v1/*`` without a database.

The application is built by ``create_app``; its Internal_Data_Service is
replaced by one composed on in-memory fakes that apply the real repository
validation (``validate_list``, ``validate_page``). Every 200 body is validated
against the ``data`` schema of ``docs/contracts/rest-api-contract.json``.
Covers the service token, the role matrix, the VIEWER field rules, strict
query parsing, 404, timeout, unavailable and internal errors, the fixed error
texts, the correlation id, and the model metrics copied from the metadata.
"""

from __future__ import annotations

import asyncio
import json
import time
from collections.abc import Iterator, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import date, datetime, timezone
from decimal import Decimal
from pathlib import Path
from typing import Any, cast

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.api.internal import router as internal_router
from app.config.settings import load_settings
from app.main import create_app
from app.ml.artifact import read_metadata
from app.models.contract import ChurnPredictionDTO, PredictChurnOutput
from app.repositories.activity import decode_cursor, encode_cursor, validate_page
from app.repositories.connections import ComponentHealth
from app.repositories.dashboard import month_keys, validate_list
from app.repositories.errors import RepositoryError
from app.repositories.records import ActivityRecord, DatasetInfo
from app.services.internal_api import (
    InternalDataService,
    histogram,
    model_metrics,
)
from app.services.prediction import PredictionService
from tests.conftest import TEST_SECRET
from tests.test_rest_contract import ENDPOINTS, INTERNAL, validator
from tests.tokens import bearer, make_token

A = date(2026, 12, 23)
UTC = timezone.utc
MODEL_VERSION = "churn-rf-ds-6f4f387c9517-v1"
MODELS_DIR = Path(__file__).resolve().parents[1] / "models" / "churn"
ROLES = ("ADMIN", "DATA_ANALYST", "VIEWER")
PII = ("sam.kowalski@example.org", "Kowalski", "kim.lee@example.net")


def row(
    cid: str = "CUST-0003",
    *,
    source: str = "model",
    probability: str = "0.2991",
    risk: str = "high",
    status: str = "active",
    tier: str = "starter",
    name: str = "Example Logistics",
) -> dict[str, Any]:
    model = source == "model"
    return {
        "customer_id": cid,
        "company_name": name,
        "contact_name": "Sam Kowalski",
        "contact_email": "sam.kowalski@example.org",
        "industry": "logistics",
        "plan_tier": tier,
        "region": "apac",
        "status": status,
        "signup_date": date(2025, 7, 1),
        "churned_at": None,
        "seats": 3,
        "monthly_spend": Decimal("39.20"),
        "subscription_type": "monthly",
        "total_spending": Decimal("548.80"),
        "purchase_count": 14,
        "last_login_date": date(2026, 12, 20),
        "login_frequency": Decimal("0.70"),
        "support_requests": 5,
        "usage_score": Decimal("12.00"),
        "contract_months": 1,
        "last_type": "monthly",
        "last_term": 1,
        "last_price": Decimal("39.20"),
        "last_start": date(2026, 12, 1),
        "last_end": None,
        "last_status": "active",
        "churn_risk": risk,
        "churn_probability": Decimal(probability) if model else None,
        "will_churn": True if model else None,
        "scored_at": datetime(2026, 12, 24, 19, 30, 0, 123456, UTC) if model else None,
        "churn_risk_source": source,
    }


ROWS = [
    row(),
    row("CUST-0009", source="rule", risk="high", status="at_risk", tier="growth"),
]
ROWS[1]["contact_email"] = "kim.lee@example.net"


class Store:
    """Raises ``fail`` from every read when set; records the calls."""

    def __init__(self) -> None:
        self.fail: Exception | None = None
        self.delay_s = 0.0
        self.calls: list[str] = []

    def touch(self, name: str) -> None:
        self.calls.append(name)
        if self.delay_s:
            time.sleep(self.delay_s)
        if self.fail is not None:
            raise self.fail


@dataclass
class FakeMetadata:
    store: Store

    def get_dataset_info(self) -> DatasetInfo:
        self.store.touch("metadata")
        return DatasetInfo(
            as_of_date=A,
            dataset_version="ds-6f4f387c9517",
            generator_version="gen",
            seed=1,
            snapshot_date=date(2026, 9, 24),
            customer_count=2,
            dataset_checksum="0" * 64,
            generated_at=datetime(2026, 12, 23, tzinfo=UTC),
        )


@dataclass
class FakeDashboard:
    store: Store
    rows: list[dict[str, Any]] = field(default_factory=lambda: list(ROWS))
    seen: list[dict[str, object]] = field(default_factory=list)

    def list_customers(
        self, *, as_of_date: object, model_version: object, params: Mapping[str, object]
    ) -> tuple[list[dict[str, Any]], int, dict[str, object]]:
        self.store.touch("list")
        query = validate_list(params)
        self.seen.append({"model_version": model_version, **query})
        offset, limit = int(str(query["offset"])), int(str(query["limit"]))
        return self.rows[offset : offset + limit], len(self.rows), query

    def customer_detail(
        self, *, as_of_date: object, model_version: object, customer_id: object
    ) -> dict[str, Any] | None:
        self.store.touch("detail")
        return next((r for r in self.rows if r["customer_id"] == customer_id), None)

    def customer_exists(self, customer_id: object) -> bool:
        self.store.touch("exists")
        return any(r["customer_id"] == customer_id for r in self.rows)

    def overview(
        self, *, as_of_date: object, model_version: object, months: object
    ) -> dict[str, Any]:
        self.store.touch("overview")
        return {
            "statuses": [
                {"status": "active", "n": 1, "inactive": 0},
                {"status": "at_risk", "n": 1, "inactive": 1},
                {"status": "churned", "n": 3, "inactive": 0},
            ],
            "segments": [
                {"plan_tier": "starter", "n": 1, "mrr": Decimal("39.20")},
                {"plan_tier": "growth", "n": 1, "mrr": Decimal("180.00")},
            ],
            "risks": self._risks(),
            "revenue": [{"month": "2026-12", "revenue": Decimal("219.20")}],
            "months": month_keys(A, int(str(months))),
        }

    def _risks(self) -> list[dict[str, Any]]:
        return [
            {
                "plan_tier": "starter",
                "churn_risk": "high",
                "churn_risk_source": "model",
                "n": 1,
                "will_churn": 1,
                "scored_at": datetime(2026, 12, 24, 19, 30, 0, 123456, UTC),
            },
            {
                "plan_tier": "growth",
                "churn_risk": "high",
                "churn_risk_source": "rule",
                "n": 1,
                "will_churn": 0,
                "scored_at": None,
            },
        ]

    def churn_overview(
        self, *, as_of_date: object, model_version: object, top: object
    ) -> dict[str, Any]:
        self.store.touch("churn")
        return {
            "risks": self._risks(),
            "probabilities": [{"churn_probability": Decimal("0.2991")}],
            "top": [
                {
                    "customer_id": "CUST-0003",
                    "company_name": "Example Logistics",
                    "plan_tier": "starter",
                    "churn_risk": "high",
                    "churn_probability": Decimal("0.2991"),
                }
            ],
        }


@dataclass
class FakeActivity:
    store: Store
    seen: list[dict[str, Any]] = field(default_factory=list)

    def page(
        self, arguments: Mapping[str, object]
    ) -> tuple[tuple[ActivityRecord, ...], dict[str, int], str | None]:
        self.store.touch("page")
        v = validate_page(arguments)
        self.seen.append(v)
        events = (
            ActivityRecord(
                "CUST-0003",
                "login",
                datetime(2026, 12, 22, 14, 3, tzinfo=UTC),
                {"channel": "web"},
            ),
            ActivityRecord(
                "CUST-0003",
                "billing_update",
                datetime(2026, 12, 20, 10, 11, tzinfo=UTC),
                {"amount": Decimal("39.20"), "action": "renewed"},
            ),
        )[: v["limit"]]
        cursor = encode_cursor(events[-1].timestamp, "EVT-00000002")
        return events, {"login": 212, "billing_update": 9}, cursor

    def last_activity(
        self, customer_ids: Sequence[str], as_of: date
    ) -> dict[str, datetime]:
        self.store.touch("last")
        return {"CUST-0003": datetime(2026, 12, 22, 14, 3, tzinfo=UTC)}

    def daily_counts(self, as_of: date, days: int) -> list[tuple[str, str, int]]:
        self.store.touch("daily")
        return [("2026-12-23", "login", 410), ("2026-12-23", "page_view", 900)]


@dataclass
class FakeHealth:
    components: dict[str, ComponentHealth] = field(
        default_factory=lambda: {
            "postgres": ComponentHealth("up", 22),
            "mongodb": ComponentHealth("not_configured"),
        }
    )

    async def check(self) -> dict[str, ComponentHealth]:
        return dict(self.components)


@dataclass
class FakeModel:
    metadata: Any


class FakePrediction:
    def __init__(self, store: Store | None = None) -> None:
        self.store = store
        self.model = FakeModel(read_metadata(MODELS_DIR, MODEL_VERSION))
        self.model_version = MODEL_VERSION
        self.calls: list[list[str]] = []

    def predict(self, customer_ids: Sequence[str]) -> PredictChurnOutput:
        self.calls.append(list(customer_ids))
        if self.store is not None:
            self.store.touch("predict")
        return PredictChurnOutput(
            model_version=MODEL_VERSION,
            predictions=[
                ChurnPredictionDTO(
                    customer_id="CUST-0003",
                    churn_probability=0.2991,
                    churn_risk="high",
                    will_churn=True,
                )
            ],
            not_found=[c for c in customer_ids if c != "CUST-0003"],
        )


@dataclass
class World:
    app: FastAPI
    client: TestClient
    store: Store
    dashboard: FakeDashboard
    activity: FakeActivity
    health: FakeHealth

    def use(self, *, model: bool = True, budget_s: float = 5.0) -> None:
        self.app.state.internal_service = InternalDataService(
            metadata=FakeMetadata(self.store),
            dashboard=self.dashboard,
            activity=self.activity,
            health=self.health,
            budget_s=budget_s,
            prediction=(
                cast(PredictionService, FakePrediction(self.store)) if model else None
            ),
            prediction_budget_s=budget_s,
        )

    def get(
        self, path: str, role: str = "ADMIN", **kwargs: Any
    ) -> Any:  # httpx.Response
        headers = {**bearer(make_token(role=role)), **kwargs.pop("headers", {})}
        return self.client.get(f"/internal/v1{path}", headers=headers, **kwargs)

    def post(self, path: str, body: object, role: str = "ADMIN") -> Any:
        return self.client.post(
            f"/internal/v1{path}",
            headers={
                **bearer(make_token(role=role)),
                "Content-Type": "application/json",
            },
            content=json.dumps(body),
        )


def build_world() -> World:
    """Build the app now, so its log handler writes to the current stderr."""
    app = create_app(load_settings(_env_file=None))
    store = Store()
    w = World(
        app,
        TestClient(app),
        store,
        FakeDashboard(store),
        FakeActivity(store),
        FakeHealth(),
    )
    w.use()
    return w


@pytest.fixture
def world(valid_env: pytest.MonkeyPatch) -> Iterator[World]:
    yield build_world()


def valid(name: str, data: Any) -> None:
    errors = list(validator(INTERNAL[name]["data"]).iter_errors(data))
    assert errors == [], (name, errors[:1])


def assert_error(response: Any, status: int, code: str) -> dict[str, Any]:
    assert response.status_code == status, response.text
    body: dict[str, Any] = response.json()
    assert set(body) == {"code", "message"} and body["code"] == code
    assert response.headers["cache-control"] == "no-store"
    return body


# --- every endpoint, every allowed role -------------------------------------------

CALLS = {
    "internal.overview": ("GET", "/overview?months=2&activityDays=7"),
    "internal.customers.list": ("GET", "/customers?pageSize=2"),
    "internal.customers.detail": ("GET", "/customers/CUST-0003"),
    "internal.customers.activity": ("GET", "/customers/CUST-0003/activity?limit=2"),
    "internal.churn.predict": ("POST", "/churn/predict"),
    "internal.churn.overview": ("GET", "/churn/overview?top=5"),
    "internal.models.churnMetrics": ("GET", "/models/churn/metrics"),
    "internal.status": ("GET", "/status"),
}


def call(world: World, name: str, role: str) -> Any:
    method, path = CALLS[name]
    if method == "POST":
        return world.post(path, {"customerIds": ["CUST-0003", "CUST-9999"]}, role)
    return world.get(path, role)


DATA_ENDPOINTS = {
    name: entry
    for name, entry in INTERNAL.items()
    if not name.startswith("internal.sources.")
}


def test_calls_cover_every_internal_endpoint() -> None:
    # internal.sources.* have their own router and tests (test_sources_*.py).
    assert set(CALLS) == set(DATA_ENDPOINTS)
    for name, (method, path) in CALLS.items():
        template = INTERNAL[name]["path"].replace("{customerId}", "CUST-0003")
        assert (method, f"/internal/v1{path.split('?')[0]}") == (
            INTERNAL[name]["method"],
            template,
        )


@pytest.mark.parametrize("name", sorted(CALLS))
@pytest.mark.parametrize("role", ROLES)
def test_role_matrix_and_contract_shape(world: World, name: str, role: str) -> None:
    response = call(world, name, role)
    if role in INTERNAL[name]["roles"]:
        assert response.status_code == 200, response.text
        valid(name, response.json())
        assert response.headers["cache-control"] == "no-store"
        text = response.text
        for value in PII:
            assert value not in text
    else:
        assert_error(response, 403, "FORBIDDEN_ROLE")


@pytest.mark.parametrize("name", sorted(CALLS))
def test_forbidden_role_reads_nothing(world: World, name: str) -> None:
    if "VIEWER" in INTERNAL[name]["roles"]:
        pytest.skip("VIEWER is allowed")
    assert call(world, name, "VIEWER").status_code == 403
    assert world.store.calls == []


# --- service token ------------------------------------------------------------------


@pytest.mark.parametrize(
    "headers",
    [
        {},
        {"Authorization": "Basic abc"},
        {"Authorization": "Bearer "},
        bearer(make_token("another-secret-0123456789-abcdefghijklmn")),
        bearer(make_token(aud="someone-else")),
        bearer(make_token(iss="someone-else")),
        bearer(make_token(iat=time.time() - 600)),
        bearer(make_token(role="ROOT")),
    ],
)
def test_bad_service_tokens_are_401(world: World, headers: dict[str, str]) -> None:
    response = world.client.get("/internal/v1/overview", headers=headers)
    body = assert_error(response, 401, "UNAUTHORIZED")
    assert body["message"] == "invalid service token"
    assert response.headers["www-authenticate"].startswith("Bearer")
    assert world.store.calls == []


def test_a_replayed_token_is_refused(world: World) -> None:
    token = make_token(role="VIEWER")
    first = world.client.get("/internal/v1/overview", headers=bearer(token))
    again = world.client.get("/internal/v1/overview", headers=bearer(token))
    assert first.status_code == 200
    assert_error(again, 401, "UNAUTHORIZED")


def test_authentication_runs_before_query_validation(world: World) -> None:
    response = world.client.get("/internal/v1/overview?months=abc")
    assert_error(response, 401, "UNAUTHORIZED")


def test_the_test_secret_is_the_configured_one(world: World) -> None:
    assert world.get("/overview", headers=bearer(make_token(TEST_SECRET))).is_success


# --- strict input ----------------------------------------------------------------


@pytest.mark.parametrize(
    ("path", "field"),
    [
        ("/overview?months=0", "months"),
        ("/overview?months=25", "months"),
        ("/overview?months=-1", "months"),
        ("/overview?months=1.5", "months"),
        ("/overview?activityDays=6", "activityDays"),
        ("/overview?months=2&months=3", "query"),
        ("/overview?unknown=1", "query"),
        ("/customers?pageSize=101", "pageSize"),
        ("/customers?page=0", "page"),
        ("/customers?sort=contactEmail", "sort"),
        ("/customers?order=up", "order"),
        ("/customers?planTier=platinum", "planTier"),
        ("/customers?search=" + "x" * 101, "search"),
        ("/customers?search=", "search"),
        ("/customers/CUST-0003?x=1", "query"),
        ("/customers/cust-3", "customerId"),
        ("/customers/CUST-0003/activity?limit=0", "limit"),
        ("/customers/CUST-0003/activity?limit=101", "limit"),
        ("/customers/CUST-0003/activity?eventTypes=purchase", "eventTypes"),
        ("/customers/CUST-0003/activity?eventTypes=login,login", "eventTypes"),
        ("/customers/CUST-0003/activity?eventTypes=", "eventTypes"),
        ("/customers/CUST-0003/activity?from=2026-12-01", "from"),
        ("/customers/CUST-0003/activity?to=2026-12-01T00:00:00", "to"),
        (
            "/customers/CUST-0003/activity?from=2026-12-02T00:00:00Z"
            "&to=2026-12-01T00:00:00Z",
            "from",
        ),
        ("/customers/CUST-0003/activity?cursor=not-a-cursor", "cursor"),
        ("/churn/overview?top=51", "top"),
        ("/models/churn/metrics?x=1", "query"),
        ("/status?x=1", "query"),
    ],
)
def test_invalid_input_is_400(world: World, path: str, field: str) -> None:
    body = assert_error(world.get(path), 400, "INVALID_ARGUMENTS")
    assert body["message"] == f"invalid {field}"


@pytest.mark.parametrize(
    "body",
    [
        {},
        {"customerIds": []},
        {"customerIds": "CUST-0003"},
        {"customerIds": ["CUST-0003", "CUST-0003"]},
        {"customerIds": [f"CUST-{i:04d}" for i in range(51)]},
        {"customerIds": ["CUST-0003"], "features": {"seats": 1}},
        {"customerIds": [{"$ne": None}]},
        {"customerIds": ["bad id"]},
        ["CUST-0003"],
    ],
)
def test_bad_predict_bodies_are_400(world: World, body: object) -> None:
    assert_error(world.post("/churn/predict", body), 400, "INVALID_ARGUMENTS")


def test_predict_refuses_non_json(world: World) -> None:
    token = bearer(make_token())
    plain = world.client.post(
        "/internal/v1/churn/predict",
        headers={**token, "Content-Type": "text/plain"},
        content=b'{"customerIds":["CUST-0003"]}',
    )
    assert_error(plain, 400, "INVALID_ARGUMENTS")
    broken = world.client.post(
        "/internal/v1/churn/predict",
        headers={**bearer(make_token()), "Content-Type": "application/json"},
        content=b"{not json",
    )
    assert_error(broken, 400, "INVALID_ARGUMENTS")


def test_query_values_reach_the_repository_validated(world: World) -> None:
    response = world.get(
        "/customers?search=50%25_off&planTier=growth&sort=monthlySpend&order=desc"
        "&page=2&pageSize=10"
    )
    assert response.status_code == 200
    seen = world.dashboard.seen[-1]
    assert seen["search_name"] == "%50\\%\\_off%" and seen["planTier"] == "growth"
    assert (seen["sort"], seen["order"], seen["offset"], seen["limit"]) == (
        "monthlySpend",
        "desc",
        10,
        10,
    )
    assert seen["model_version"] == MODEL_VERSION
    assert response.json()["page"] == 2 and response.json()["pageSize"] == 10


def test_activity_arguments_and_cursor(world: World) -> None:
    first = world.get(
        "/customers/CUST-0003/activity?eventTypes=login,billing_update&limit=2"
        "&from=2026-12-01T00:00:00Z",
        role="DATA_ANALYST",
    ).json()
    v = world.activity.seen[-1]
    assert v["event_types"] == ["login", "billing_update"] and v["limit"] == 2
    assert v["end"] == datetime(2026, 12, 23, 23, 59, 59, 999000, UTC)  # As_Of cap
    assert first["items"][1]["metadata"] == {"amount": 39.2, "action": "renewed"}
    assert "EVT-" not in json.dumps(first["items"])
    cursor = first["nextCursor"]
    assert decode_cursor(cursor) == (
        datetime(2026, 12, 20, 10, 11, tzinfo=UTC),
        "EVT-00000002",
    )
    world.get(f"/customers/CUST-0003/activity?cursor={cursor}")
    assert world.activity.seen[-1]["after"] == decode_cursor(cursor)


@pytest.mark.parametrize(
    "cursor",
    [
        "eyJ0IjoxfQ",  # {"t":1}
        "eyJ0IjotMSwiZSI6IkVWVC0xIn0",  # negative time
        "eyJ0IjoxLCJlIjoiJG5lIn0",  # event id with $
        "x" * 201,
    ],
)
def test_bad_cursors_are_refused(world: World, cursor: str) -> None:
    response = world.get(f"/customers/CUST-0003/activity?cursor={cursor}")
    assert_error(response, 400, "INVALID_ARGUMENTS")


# --- field rules and churn source ------------------------------------------------


def test_viewer_field_rules(world: World) -> None:
    items = world.get("/customers", role="VIEWER").json()["items"]
    assert [i["churnProbability"] for i in items] == [None, None]
    assert [i["churnRiskSource"] for i in items] == ["model", "rule"]
    detail = world.get("/customers/CUST-0003", role="VIEWER").json()
    assert detail["customer"]["churnProbability"] is None
    assert detail["churn"]["probability"] is None
    assert detail["churn"]["willChurn"] is None
    assert detail["churn"]["source"] == "model"
    assert world.get("/churn/overview", role="VIEWER").json()["topAtRisk"] is None
    sort = world.get("/customers?sort=churnProbability", role="VIEWER")
    assert_error(sort, 403, "FORBIDDEN_ROLE")
    assert world.get("/customers?sort=churnProbability", role="DATA_ANALYST").is_success


def test_per_customer_source_and_no_invented_probability(world: World) -> None:
    items = world.get("/customers", role="DATA_ANALYST").json()["items"]
    model, rule = items
    assert (model["churnRiskSource"], model["churnProbability"]) == ("model", 0.2991)
    assert (rule["churnRiskSource"], rule["churnProbability"]) == ("rule", None)
    assert rule["churnRisk"] == "high"
    detail = world.get("/customers/CUST-0009", role="ADMIN").json()
    assert detail["churn"] == {
        "source": "rule",
        "risk": "high",
        "probability": None,
        "willChurn": None,
        "modelVersion": None,
        "scoredAt": None,
    }
    scored = world.get("/customers/CUST-0003", role="ADMIN").json()["churn"]
    assert scored["willChurn"] is True and scored["modelVersion"] == MODEL_VERSION
    assert scored["scoredAt"] == "2026-12-24T19:30:00.123Z"


def test_customer_values_are_masked_and_derived(world: World) -> None:
    item = world.get("/customers").json()["items"][0]
    assert item["contactEmail"] == "s***@example.org"
    assert item["contactName"] == "Sam K."
    assert item["lastLoginDays"] == 3 and item["lastActivityAt"].endswith("Z")
    assert world.get("/customers").json()["items"][1]["lastActivityAt"] is None
    detail = world.get("/customers/CUST-0003").json()["customer"]
    assert detail["tenureMonths"] == 17 and detail["purchaseCount"] == 14
    assert detail["subscription"]["endDate"] is None


def test_overview_values(world: World) -> None:
    data = world.get("/overview?months=2&activityDays=7").json()
    assert data["customers"] == {
        "total": 5,
        "active": 1,
        "atRisk": 1,
        "churned": 3,
        "inactive": 1,
    }
    assert data["revenue"]["monthly"] == [
        {"month": "2026-11", "revenue": 0.0},
        {"month": "2026-12", "revenue": 219.2},
    ]
    assert data["revenue"]["currentMrr"] == 219.2
    assert [s["planTier"] for s in data["segments"]] == [
        "starter",
        "growth",
        "enterprise",
    ]
    daily = data["activity"]["daily"]
    assert len(daily) == 7 and daily[0]["date"] == "2026-12-17"
    assert daily[-1] == {
        "date": "2026-12-23",
        "counts": {"login": 410, "page_view": 900},
    }
    churn = data["churn"]
    assert churn["sourceCounts"] == {"model": 1, "rule": 1}
    assert churn["distribution"] == {"low": 0, "medium": 0, "high": 2}
    assert churn["predictedChurnRate"] == 1.0 and churn["source"] == "model"


def test_without_a_model_everything_is_rule(world: World) -> None:
    world.use(model=False)
    overview = world.get("/churn/overview").json()
    valid("internal.churn.overview", overview)
    assert overview["source"] == "rule" and overview["modelVersion"] is None
    assert overview["probabilityHistogram"] is None and overview["topAtRisk"] is None
    assert overview["predictedChurnRate"] is None and overview["scoredAt"] is None
    assert world.dashboard.seen == []
    world.get("/customers")
    assert world.dashboard.seen[-1]["model_version"] is None
    predict = world.post("/churn/predict", {"customerIds": ["CUST-0003"]})
    body = assert_error(predict, 503, "MODEL_UNAVAILABLE")
    assert body["message"] == "no churn model is active"
    metrics = world.get("/models/churn/metrics").json()
    assert metrics == ENDPOINTS["churn.modelMetrics"]["examples"][1]["data"]
    status = world.get("/status").json()
    assert status["model"] == {"status": "not_trained", "modelVersion": None}


def test_predict_scores_and_reports_not_found(world: World) -> None:
    data = world.post(
        "/churn/predict", {"customerIds": ["CUST-0003", "CUST-DOES-NOT-EXIST"]}
    ).json()
    assert data == {
        "dataMode": "live",
        "modelVersion": MODEL_VERSION,
        "predictions": [
            {
                "customerId": "CUST-0003",
                "churnProbability": 0.2991,
                "churnRisk": "high",
                "willChurn": True,
            }
        ],
        "notFound": ["CUST-DOES-NOT-EXIST"],
    }


def test_histogram_bins() -> None:
    bins = histogram([Decimal("0"), Decimal("0.0999"), Decimal("0.1"), Decimal("1")])
    assert [b["customers"] for b in bins] == [2, 1, 0, 0, 0, 0, 0, 0, 0, 1]
    assert bins[0]["from"] == 0.0 and bins[-1]["to"] == 1.0


# --- model metrics -------------------------------------------------------------------


def test_model_metrics_match_the_contract_example() -> None:
    data = model_metrics(cast(PredictionService, FakePrediction()))
    example = ENDPOINTS["churn.modelMetrics"]["examples"][0]["data"]
    key = "name"
    assert sorted(data["candidates"], key=lambda c: c[key]) == sorted(
        example["candidates"], key=lambda c: c[key]
    )
    assert {k: v for k, v in data.items() if k != "candidates"} == {
        k: v for k, v in example.items() if k != "candidates"
    }
    assert data["split"] == {"train": 958, "test": 240, "cvFolds": 5}
    assert all(
        set(f) == {"feature", "rank", "method"} for f in data["featureImportance"]
    )


# --- missing records and failures -------------------------------------------------


def test_missing_customers_are_404(world: World) -> None:
    body = assert_error(world.get("/customers/CUST-7777"), 404, "NOT_FOUND")
    assert body["message"] == "customer not found"
    activity = world.get("/customers/CUST-7777/activity")
    assert_error(activity, 404, "NOT_FOUND")
    assert "page" not in world.store.calls


@pytest.mark.parametrize(
    ("error", "status", "code", "message"),
    [
        (RepositoryError("unavailable"), 503, "UNAVAILABLE", "store unavailable"),
        (RepositoryError("no_dataset"), 503, "UNAVAILABLE", "no dataset is loaded"),
        (RepositoryError("not_configured"), 503, "UNAVAILABLE", "store not configured"),
        (RepositoryError("timeout"), 504, "TIMEOUT", "query timed out"),
        (RepositoryError("database_error"), 500, "INTERNAL_ERROR", "internal error"),
    ],
)
@pytest.mark.parametrize("name", sorted(set(CALLS) - {"internal.models.churnMetrics"}))
def test_store_failures_map_to_fixed_errors(
    world: World,
    name: str,
    error: Exception,
    status: int,
    code: str,
    message: str,
) -> None:
    world.store.fail = error
    response = call(world, name, "ADMIN")
    if name == "internal.status":
        # Status still answers; the dataset is unknown, never an error text.
        assert response.status_code == 200
        assert response.json()["dataset"] == {
            "asOfDate": None,
            "datasetVersion": None,
            "generatorVersion": None,
            "seed": None,
            "customerCount": None,
            "generatedAt": None,
        }
        return
    body = assert_error(response, status, code)
    assert body["message"] == message


def test_unexpected_value_errors_are_internal(world: World) -> None:
    world.dashboard.rows = [dict(ROWS[0], contact_email="no-at-sign")]
    body = assert_error(world.get("/customers"), 500, "INTERNAL_ERROR")
    assert "no-at-sign" not in json.dumps(body)


def test_the_call_budget_gives_a_timeout(world: World) -> None:
    world.use(budget_s=0.05)
    world.store.delay_s = 0.3
    assert_error(world.get("/overview"), 504, "TIMEOUT")


def test_status_shows_state_and_latency_only(world: World) -> None:
    world.health.components = {
        "postgres": ComponentHealth("down", 5003, "timeout"),
        "mongodb": ComponentHealth("up", 12),
    }
    data = world.get("/status").json()
    valid("internal.status", data)
    components = data["components"]
    assert components["businessPostgres"]["status"] == "down"
    assert components["businessPostgres"]["latencyMs"] == 5003
    assert components["businessPostgres"]["lastUpAt"] is None
    assert components["businessPostgres"]["checkedAt"] is not None
    assert components["mongodb"]["status"] == "up"
    assert components["mongodb"]["latencyMs"] == 12
    assert components["mongodb"]["lastUpAt"] == components["mongodb"]["checkedAt"]
    assert "timeout" not in json.dumps(data)
    assert data["dataset"]["asOfDate"] == "2026-12-23"
    assert data["dataset"]["datasetVersion"] == "ds-6f4f387c9517"
    assert set(data["dataset"]) == {
        "asOfDate",
        "datasetVersion",
        "generatorVersion",
        "seed",
        "customerCount",
        "generatedAt",
    }


def test_status_keeps_the_last_successful_check(world: World) -> None:
    """P9-01: lastUpAt is server-side and survives a later failure."""
    world.health.components = {
        "postgres": ComponentHealth("up", 4),
        "mongodb": ComponentHealth("not_configured"),
    }
    first = world.get("/status").json()["components"]
    assert first["mongodb"] == {
        "status": "not_configured",
        "latencyMs": None,
        "checkedAt": first["mongodb"]["checkedAt"],
        "lastUpAt": None,
    }
    up_at = first["businessPostgres"]["lastUpAt"]
    assert up_at is not None
    world.health.components = {
        "postgres": ComponentHealth("down", 5003, "timeout"),
        "mongodb": ComponentHealth("not_configured"),
    }
    second = world.get("/status").json()["components"]
    assert second["businessPostgres"]["status"] == "down"
    assert second["businessPostgres"]["lastUpAt"] == up_at


def test_correlation_id_is_echoed_and_logged(
    valid_env: pytest.MonkeyPatch, capfd: pytest.CaptureFixture[str]
) -> None:
    world = build_world()
    ok = world.get("/overview", headers={"X-Correlation-ID": "corr-123"})
    assert ok.headers["x-correlation-id"] == "corr-123"
    refused = world.get(
        "/customers/CUST-0003/activity",
        role="VIEWER",
        headers={"X-Correlation-ID": "corr-456"},
    )
    assert refused.headers["x-correlation-id"] == "corr-456"
    logged = capfd.readouterr()
    text = logged.out + logged.err
    assert "corr-456" in text and "FORBIDDEN_ROLE" in text
    assert "CUST-0003" not in text and TEST_SECRET not in text


def test_error_bodies_never_leak(
    valid_env: pytest.MonkeyPatch, capfd: pytest.CaptureFixture[str]
) -> None:
    world = build_world()
    world.store.fail = RuntimeError("driver said: pw hunter2 on db.internal")
    response = world.get("/overview")
    body = assert_error(response, 500, "INTERNAL_ERROR")
    assert body["message"] == "internal error"
    logged = capfd.readouterr()
    for text in (response.text, logged.out, logged.err):
        assert "hunter2" not in text and "db.internal" not in text


def test_router_is_read_only_and_registered_before_the_mcp_mount(world: World) -> None:
    routes: list[tuple[str, set[str]]] = [
        (str(getattr(r, "path", "")), set(getattr(r, "methods", set())))
        for r in internal_router.routes
    ]
    assert {(next(iter(m - {"HEAD"})), p) for p, m in routes} == {
        (e["method"], e["path"].replace("{customerId}", "{customer_id}"))
        for e in DATA_ENDPOINTS.values()
    }
    for path, methods in routes:
        assert methods <= {"GET", "HEAD"} or path.endswith("/churn/predict")
    # The MCP app is mounted at "/" last, so it never shadows these routes.
    assert type(world.app.routes[-1]).__name__ == "Mount"
    assert world.get("/models/churn/metrics").status_code == 200


def test_async_service_is_awaitable_directly(world: World) -> None:
    service: InternalDataService = world.app.state.internal_service
    data = asyncio.run(service.model_metrics("VIEWER"))
    assert data["status"] == "trained"
