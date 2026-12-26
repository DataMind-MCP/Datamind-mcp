"""P5-09 / P5-10: Prediction_Service and its wiring (no database).

The model is the session's verified model trained on synthetic facts; the
facts come from a fake Facts_Reader that records what it was asked for.
"""

from __future__ import annotations

import asyncio
from datetime import date, timedelta
from decimal import Decimal
from typing import Any, cast

import pytest

from app.config.settings import load_settings
from app.ml.artifact import LoadedModel
from app.ml.facts import CustomerFacts
from app.ml.features import build_row
from app.models.contract import PredictChurnArgs, PredictChurnOutput
from app.repositories.connections import DatabaseConnections
from app.repositories.errors import RepositoryError
from app.services.errors import ServiceError
from app.services.prediction import PredictionService
from app.services.runtime import (
    PREDICTION_STATEMENTS,
    build_tool_services,
    call_budget_s,
    load_active_model,
)
from tests.conftest import TEST_SECRET
from tests.contract_schema import contract_errors, contract_result
from tests.fake_services import SAMPLE_INFO
from tests.ml_factories import A, facts, sub
from tests.ml_trained import TrainedModel


class FakeMetadata:
    def __init__(self) -> None:
        self.error: Exception | None = None

    def get_dataset_info(self) -> Any:
        if self.error:
            raise self.error
        return SAMPLE_INFO


class FakeFacts:
    def __init__(self, known: dict[str, CustomerFacts]) -> None:
        self.known = known
        self.calls: list[tuple[object, list[str]]] = []
        self.error: Exception | None = None

    def load(self, cutoff: object, customer_ids: object) -> dict[str, CustomerFacts]:
        assert isinstance(customer_ids, list)
        self.calls.append((cutoff, list(customer_ids)))
        if self.error:
            raise self.error
        return {c: self.known[c] for c in customer_ids if c in self.known}


def _known() -> dict[str, CustomerFacts]:
    churned = sub(date(2026, 6, 1), 1, cancelled=date(2026, 11, 1))
    recent = A - timedelta(days=3)
    return {
        "CUST-0001": facts(A, customer_id="CUST-0001"),
        "CUST-0002": facts(A, customer_id="CUST-0002", seats=60, segment="growth"),
        "CUST-0003": facts(A, customer_id="CUST-0003", subscriptions=[churned]),
        "CUST-0004": facts(
            A, customer_id="CUST-0004", created_at=recent, subscriptions=[sub(recent)]
        ),
    }


@pytest.fixture
def model(trained_churn: TrainedModel) -> LoadedModel:
    return trained_churn.load()


def _service(model: LoadedModel) -> tuple[PredictionService, FakeFacts, FakeMetadata]:
    reader, meta = FakeFacts(_known()), FakeMetadata()
    return PredictionService(meta, reader, model), reader, meta


def test_scores_known_customers_and_reports_the_rest(model: LoadedModel) -> None:
    service, reader, _ = _service(model)
    ids = ["CUST-0002", "CUST-DOES-NOT-EXIST", "CUST-0003", "CUST-0001", "CUST-0004"]
    out = service.predict(ids)
    assert reader.calls == [(A, ids)]  # as-of date from dataset_metadata
    assert [p.customer_id for p in out.predictions] == [
        "CUST-0002",
        "CUST-0001",
        "CUST-0004",  # three days of history is still scored (OD-P5-13)
    ]
    assert out.not_found == ["CUST-DOES-NOT-EXIST", "CUST-0003"]  # unknown, churned
    assert out.model_version == model.model_version
    data = out.model_dump(mode="json")
    assert contract_errors(contract_result("predict_churn"), data) == []


def test_probabilities_bands_and_flags_follow_the_metadata(model: LoadedModel) -> None:
    service, _, _ = _service(model)
    out = service.predict(["CUST-0001", "CUST-0002", "CUST-0004"])
    rows = [build_row(_known()[p.customer_id]) for p in out.predictions]
    expected = model.score(rows)
    t, m = model.bands.threshold, model.bands.medium_from
    for p, s in zip(out.predictions, expected):
        q = Decimal(str(p.churn_probability))
        assert 0 <= q <= 1 and q == s.probability and q == q.quantize(Decimal("0.0001"))
        assert p.churn_risk == ("high" if q >= t else "medium" if q >= m else "low")
        assert p.will_churn is (q >= t)


def test_duplicates_are_answered_once_in_first_seen_order(model: LoadedModel) -> None:
    service, reader, _ = _service(model)
    out = service.predict(["CUST-0001", "X-1", "CUST-0001", "X-1", "CUST-0002"])
    assert reader.calls[0][1] == ["CUST-0001", "X-1", "CUST-0002"]
    assert [p.customer_id for p in out.predictions] == ["CUST-0001", "CUST-0002"]
    assert out.not_found == ["X-1"]


def test_repeated_calls_are_identical(model: LoadedModel) -> None:
    service, _, _ = _service(model)
    ids = ["CUST-0001", "CUST-0002", "CUST-0003", "CUST-0004"]
    assert service.predict(ids) == service.predict(ids) == service.predict(ids)


def test_all_unknown_gives_empty_predictions(model: LoadedModel) -> None:
    service, _, _ = _service(model)
    out = service.predict(["CUST-9999", "CUST-9998"])
    assert out.predictions == [] and out.not_found == ["CUST-9999", "CUST-9998"]


@pytest.mark.parametrize(
    ("where", "error", "category"),
    [
        ("metadata", RepositoryError("no_dataset"), "no_dataset"),
        ("facts", RepositoryError("timeout"), "timeout"),
        ("facts", RepositoryError("unavailable"), "unavailable"),
    ],
)
def test_store_failures_map_to_service_errors(
    model: LoadedModel, where: str, error: Exception, category: str
) -> None:
    service, reader, meta = _service(model)
    (meta if where == "metadata" else reader).error = error
    with pytest.raises(ServiceError) as caught:
        service.predict(["CUST-0001"])
    assert caught.value.category == category


def test_a_model_failure_is_internal(model: LoadedModel) -> None:
    class Broken:
        model_version = model.model_version

        def score(self, rows: Any) -> Any:
            raise RuntimeError("secret detail")

    service = PredictionService(
        FakeMetadata(), FakeFacts(_known()), cast(Any, Broken())
    )
    with pytest.raises(ServiceError) as caught:
        service.predict(["CUST-0001"])
    assert caught.value.category == "internal" and "secret" not in str(caught.value)


def _settings(**values: Any) -> Any:
    return load_settings(_env_file=None, internal_service_secret=TEST_SECRET, **values)


def test_build_tool_services_with_and_without_a_model(
    trained_churn: TrainedModel,
    capfd: pytest.CaptureFixture[str],
    clean_env: pytest.MonkeyPatch,
) -> None:
    # clean_env: a CHURN_MODEL_VERSION exported in the shell (for example for a
    # server run) would otherwise load the local model for the "no model" case.
    none = build_tool_services(DatabaseConnections(_settings()), _settings())
    assert not none.prediction_available and none.model_version is None
    assert asyncio.run(none.read_model_metadata()) == '{"status":"not_trained"}'
    with pytest.raises(ServiceError):
        asyncio.run(none.predict_churn(PredictChurnArgs(customer_ids=["CUST-0001"])))

    settings = _settings(
        churn_model_version=trained_churn.version,
        churn_model_dir=trained_churn.models_dir,
        churn_artifact_dir=trained_churn.artifacts_dir,
    )
    active = build_tool_services(DatabaseConnections(settings), settings)
    assert active.prediction_available
    assert active.model_version == trained_churn.version
    assert active.customers._active_model_version == trained_churn.version
    assert active.prediction_budget_s == call_budget_s(settings, PREDICTION_STATEMENTS)
    assert active.prediction_budget_s > active.budget_s
    assert '"status":"active"' in asyncio.run(active.read_model_metadata())


@pytest.mark.parametrize(
    ("change", "reason"),
    [
        ({"churn_model_version": "churn-unknown-v1"}, "metadata_missing"),
        ({"churn_model_version": "../escape"}, "invalid_version"),
        ({"churn_artifact_dir_empty": True}, "artifact_missing"),
    ],
)
def test_load_failures_leave_the_no_model_state_with_one_log_line(
    trained_churn: TrainedModel,
    tmp_path: Any,
    capfd: pytest.CaptureFixture[str],
    change: dict[str, Any],
    reason: str,
) -> None:
    from app.config.log_config import configure_logging

    values: dict[str, Any] = {
        "churn_model_version": trained_churn.version,
        "churn_model_dir": trained_churn.models_dir,
        "churn_artifact_dir": trained_churn.artifacts_dir,
    }
    if change.pop("churn_artifact_dir_empty", False):
        values["churn_artifact_dir"] = tmp_path
    values.update(change)
    settings = _settings(**values)
    configure_logging(settings)
    capfd.readouterr()
    assert load_active_model(settings) is None
    err = capfd.readouterr().err
    assert err.count("Churn model not loaded") == 1
    assert f"Churn model not loaded: {reason}" in err
    assert str(tmp_path) not in err and str(trained_churn.models_dir) not in err


def test_tool_services_predict_runs_in_a_worker(trained_churn: TrainedModel) -> None:
    from app.services.runtime import ToolServices

    model = trained_churn.load()
    service, _, _ = _service(model)
    base = build_tool_services(DatabaseConnections(_settings()), _settings())
    services = ToolServices(
        customers=base.customers,
        activity=base.activity,
        domain_context=base.domain_context,
        metadata=FakeMetadata(),
        budget_s=5,
        prediction=service,
        prediction_budget_s=5,
    )
    out = asyncio.run(
        services.predict_churn(PredictChurnArgs(customer_ids=["CUST-0001", "Q-1"]))
    )
    assert isinstance(out, PredictChurnOutput) and out.not_found == ["Q-1"]
    schema = asyncio.run(services.read_postgres_schema())
    assert f"`{model.model_version}`" in schema
