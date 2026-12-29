"""A small synthetic training set and a model trained on it, for tests.

The rows are hand-built facts (no database). The label leans on the time to
renewal and on logins, so every candidate learns something. Used by the
training, loader, prediction-service and model-mode MCP tests.
"""

from __future__ import annotations

import random
from dataclasses import dataclass
from datetime import timedelta
from pathlib import Path

from app.ml.artifact import LoadedModel, load_model
from app.ml.features import add_months
from ml.dataset import Snapshot, TrainingSet
from ml.train import Outcome, train, write_outputs
from tests.ml_factories import A, Event, T, facts, sub, txn

SNAPSHOT = Snapshot(
    as_of_date=A,
    snapshot_date=T,
    dataset_version="ds-test00000000",
    dataset_checksum="0" * 64,
    seed=7,
    generator_version="test-generator",
    customer_count=260,
)


def synthetic_training_set(n: int = 260, seed: int = 7) -> TrainingSet:
    rng = random.Random(seed)
    rows = []
    labels = []
    for i in range(1, n + 1):
        term = rng.choice((1, 12, 12, 24))
        start = T - timedelta(days=rng.randint(0, 27 if term == 1 else 300))
        created = min(start, T - timedelta(days=rng.randint(40, 700)))
        logins = rng.randint(0, 12)
        events: list[Event] = [
            ("login", T - timedelta(days=rng.randint(0, 29))) for _ in range(logins)
        ]
        events += [
            ("support_ticket", T - timedelta(days=rng.randint(0, 89)), None, "high")
            for _ in range(rng.randint(0, 3))
        ]
        txns = [txn(start, rng.choice(("completed", "completed", "failed")))]
        days_to_renewal = (add_months(start, term) - T).days
        p = 0.55 if days_to_renewal <= 90 and logins < 6 else 0.04
        labels.append(1 if rng.random() < p else 0)
        rows.append(
            facts(
                customer_id=f"CUST-{i:04d}",
                created_at=created,
                segment=rng.choice(("starter", "growth", "enterprise")),
                industry=rng.choice(("retail", "saas", "fintech")),
                region=rng.choice(("europe", "apac")),
                seats=rng.randint(1, 80),
                subscriptions=[sub(start, term, rng.choice(("49.00", "199.00")))],
                transactions=txns,
                events=events,
            )
        )
    return TrainingSet(SNAPSHOT, tuple(rows), tuple(labels), 0, 0, 0, n)


@dataclass(frozen=True)
class TrainedModel:
    outcome: Outcome
    models_dir: Path
    artifacts_dir: Path
    docs_dir: Path

    @property
    def version(self) -> str:
        return self.outcome.metadata.model_version

    def load(self) -> LoadedModel:
        return load_model(self.version, self.models_dir, self.artifacts_dir)


def train_small(base: Path) -> TrainedModel:
    models, artifacts, docs = base / "models", base / "artifacts", base / "docs"
    outcome = train(
        synthetic_training_set(),
        artifacts,
        docs / "figures",
        importance_repeats=2,
        bootstrap_resamples=50,
    )
    write_outputs(outcome, models, docs)
    return TrainedModel(outcome, models, artifacts, docs)
