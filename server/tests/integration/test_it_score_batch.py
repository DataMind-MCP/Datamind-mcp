"""P5-09 / P5-10: Batch_Scorer on the test stores (OD-P5-9), destructive.

Writes ``churn_predictions`` of the reset-built test dataset through the test
Scoring_Role, with the session's model trained on synthetic facts. Checks the
target guard, idempotency, agreement with the shared scoring path, and the
``get_customer_metrics`` source switch (D7).
"""

from __future__ import annotations

from collections.abc import Iterator
from datetime import date
from decimal import Decimal
from typing import Any

import pytest

from app.domain.status_rules import is_active_on
from app.ml.features import build_row, is_scorable
from app.repositories.customers import CustomerRepository
from app.repositories.features import read_facts
from scripts import score_batch
from tests.integration.conftest import Targets, connect_owner, connect_role, mongo_db
from tests.ml_trained import TrainedModel

pytestmark = pytest.mark.destructive

A = date(2026, 12, 23)


def _argv(targets: Targets, trained: TrainedModel, *extra: str) -> list[str]:
    return [
        "--profile",
        "test",
        "--model-version",
        trained.version,
        "--confirm-business-db",
        targets.database,
        "--models-dir",
        str(trained.models_dir),
        "--artifacts-dir",
        str(trained.artifacts_dir),
        *extra,
    ]


@pytest.fixture(scope="module")
def owner(built_dataset: Targets) -> Iterator[Any]:
    conn = connect_owner(built_dataset)
    try:
        yield conn
    finally:
        conn.close()


def _predictions(owner: Any, version: str) -> dict[str, tuple[Decimal, str, bool]]:
    rows = owner.execute(
        "SELECT customer_id, churn_probability, churn_risk, will_churn"
        " FROM churn_predictions WHERE model_version = %s",
        (version,),
    ).fetchall()
    return {str(r[0]): (r[1], str(r[2]), bool(r[3])) for r in rows}


def _scorable(owner: Any) -> set[str]:
    class Sub:
        def __init__(self, row: tuple[Any, ...]) -> None:
            self.start_date, self.end_date, self.cancelled_at = row

    active: set[str] = set()
    for cid, start, end, cancel in owner.execute(
        "SELECT customer_id, start_date, end_date, cancelled_at FROM subscriptions"
    ):
        if is_active_on(Sub((start, end, cancel)), A):
            active.add(str(cid))
    return active


def test_refusals_write_nothing(
    built_dataset: Targets,
    trained_churn: TrainedModel,
    owner: Any,
    capsys: pytest.CaptureFixture[str],
) -> None:
    argv = _argv(built_dataset, trained_churn)
    wrong_db = [*argv[:5], "datamind_business", *argv[6:]]
    assert score_batch.main(wrong_db, env=built_dataset.env) == 1
    unknown = [*argv[:3], "churn-unknown-v1", *argv[4:]]
    assert score_batch.main(unknown, env=built_dataset.env) == 1
    err = capsys.readouterr().err
    assert "refused database" in err and "model not loaded: metadata_missing" in err
    assert _predictions(owner, trained_churn.version) == {}


def test_dry_run_writes_nothing(
    built_dataset: Targets, trained_churn: TrainedModel, owner: Any
) -> None:
    argv = _argv(built_dataset, trained_churn, "--dry-run")
    assert score_batch.main(argv, env=built_dataset.env) == 0
    assert _predictions(owner, trained_churn.version) == {}


def test_scores_every_scorable_customer_once_and_is_idempotent(
    built_dataset: Targets,
    trained_churn: TrainedModel,
    owner: Any,
    capsys: pytest.CaptureFixture[str],
) -> None:
    argv = _argv(built_dataset, trained_churn)
    assert score_batch.main(argv, env=built_dataset.env) == 0
    first = capsys.readouterr().out
    stored = _predictions(owner, trained_churn.version)
    scorable = _scorable(owner)
    assert set(stored) == scorable and len(scorable) > 100
    assert f"inserted: {len(scorable)}; updated: 0; unchanged: 0" in first
    assert "CUST-" not in first  # counts only
    assert score_batch.main(argv, env=built_dataset.env) == 0
    second = capsys.readouterr().out
    assert f"inserted: 0; updated: 0; unchanged: {len(scorable)}" in second
    assert _predictions(owner, trained_churn.version) == stored
    limited = _argv(built_dataset, trained_churn, "--limit", "5")
    assert score_batch.main(limited, env=built_dataset.env) == 0
    assert "inserted: 0; updated: 0; unchanged: 5" in capsys.readouterr().out


def test_stored_values_equal_the_shared_scoring_path(
    built_dataset: Targets, trained_churn: TrainedModel, owner: Any
) -> None:
    stored = _predictions(owner, trained_churn.version)
    model = trained_churn.load()
    conn = connect_role(built_dataset, "analytics")
    client, db = mongo_db(built_dataset, "mongo_reader")
    try:
        facts = read_facts(conn, db, A, timeout_ms=60_000)
    finally:
        conn.close()
        client.close()
    ids = [c for c, f in facts.items() if is_scorable(f)]
    scores = model.score([build_row(facts[c]) for c in ids])
    assert {c: (s.probability, s.risk, s.will_churn) for c, s in zip(ids, scores)} == (
        stored
    )
    t, m = model.bands.threshold, model.bands.medium_from
    for p, risk, will in stored.values():
        assert risk == ("high" if p >= t else "medium" if p >= m else "low")
        assert will is (p >= t)


def test_customer_metrics_read_model_bands_for_the_active_version(
    runtime: Any, trained_churn: TrainedModel, owner: Any
) -> None:
    stored = _predictions(owner, trained_churn.version)
    repo = CustomerRepository(runtime)
    page = repo.list_customers(
        as_of_date=A, limit=50, active_model_version=trained_churn.version
    )
    for record in page.customers:
        if record.customer_id in stored:
            assert record.churn_risk_source == "model"
            assert record.churn_risk == stored[record.customer_id][1]
        else:
            assert record.status == "churned" and record.churn_risk_source == "rule"
    rule_only = repo.list_customers(as_of_date=A, limit=50)
    assert {r.churn_risk_source for r in rule_only.customers} == {"rule"}
