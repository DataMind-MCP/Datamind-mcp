"""P5-02: Feature_Schema, Feature_Builder and preprocessing (no database)."""

from __future__ import annotations

import math
import re
import subprocess
import sys
from datetime import date, timedelta
from pathlib import Path

import numpy as np
import pytest
from sklearn.linear_model import LogisticRegression

from app.ml.features import (
    CATEGORICAL_INDICES,
    FEATURE_NAMES,
    FEATURE_SCHEMA_VERSION,
    FEATURES,
    NotScorableError,
    add_months,
    build_row,
    is_scorable,
    matrix,
)
from app.ml.pipeline import build_preprocessor, make_pipeline
from tests.ml_factories import A, T, facts, sub, txn

SERVER_DIR = Path(__file__).resolve().parents[1]
DOC = SERVER_DIR.parent / "docs" / "ml" / "features.md"
ROW = re.compile(r"^\| (\d+) \| `([a-z0-9_]+)` \| (categorical|numeric) \|")


def value(row: tuple[float, ...], name: str) -> float:
    return row[FEATURE_NAMES.index(name)]


def test_documented_allowlist_equals_the_code() -> None:
    documented = [
        (int(m.group(1)), m.group(2), m.group(3))
        for line in DOC.read_text(encoding="utf-8").splitlines()
        if (m := ROW.match(line))
    ]
    assert documented == [(i + 1, f.name, f.kind) for i, f in enumerate(FEATURES)]
    assert FEATURE_SCHEMA_VERSION in DOC.read_text(encoding="utf-8")


def test_no_excluded_source_is_a_feature() -> None:
    banned = ("status", "churn", "rule", "label", "customer_id", "email", "name")
    assert not [n for n in FEATURE_NAMES if any(b in n for b in banned)]
    assert len(set(FEATURE_NAMES)) == len(FEATURES) == 22


def full_facts() -> tuple[float, ...]:
    return build_row(
        facts(
            created_at=date(2025, 1, 10),
            segment="growth",
            industry="saas",
            region="apac",
            seats=20,
            subscriptions=[
                sub(date(2026, 8, 10), 1, "49.00", end=date(2026, 9, 9), seq=1),
                sub(date(2026, 9, 10), 1, "49.00", seq=2),
            ],
            transactions=[
                txn(date(2026, 9, 10)),
                txn(date(2026, 8, 10), "failed"),
                txn(date(2026, 5, 1)),
                txn(date(2026, 3, 1), "failed"),
                txn(date(2026, 9, 30)),  # after the cut-off: ignored
            ],
            events=[
                ("login", date(2026, 9, 20)),
                ("login", date(2026, 7, 1)),
                ("support_ticket", date(2026, 9, 1), None, "high"),
                ("support_ticket", date(2026, 7, 1), None, "low"),
                ("billing_update", date(2026, 8, 1), "downgraded"),
                ("feature_usage", date(2026, 9, 15)),
                ("page_view", date(2026, 9, 15)),
                ("billing_update", date(2026, 9, 22), "cancelled"),  # skipped
                ("login", date(2026, 10, 1)),  # after the cut-off: ignored
            ],
        )
    )


def test_every_feature_on_hand_built_facts() -> None:
    row = full_facts()
    expected = {
        "segment": 1.0,
        "industry": 6.0,
        "region": 2.0,
        "seats": 20.0,
        "history_days": float((T - date(2025, 1, 10)).days),
        "short_history": 0.0,
        "tenure_months": 20.0,
        "contract_months": 1.0,
        "monthly_price": 49.0,
        "days_to_renewal": float((date(2026, 10, 10) - T).days),
        "purchase_count": 2.0,
        "total_spending": 98.0,
        "failed_payments_90d": 1.0,
        "failed_payment_share": 0.5,
        "downgrades_90d": 1.0,
        "support_tickets_90d": 2.0,
        "high_priority_tickets_90d": 1.0,
        "logins_30d": 1.0,
        "last_login_days": 4.0,
        "usage_score": 6.25,
        "feature_usage_30d": 1.0,
        "days_since_last_activity": 4.0,
    }
    assert dict(zip(FEATURE_NAMES, row)) == expected


def test_short_history_and_missing_values() -> None:
    signup = A - timedelta(days=10)
    row = build_row(facts(A, created_at=signup, subscriptions=[sub(signup, 12)]))
    assert value(row, "history_days") == 10.0 and value(row, "short_history") == 1.0
    assert value(row, "tenure_months") == 0.0
    assert value(row, "last_login_days") == 10.0  # signup fallback
    assert math.isnan(value(row, "failed_payment_share"))
    assert math.isnan(value(row, "days_since_last_activity"))
    assert value(row, "days_to_renewal") == float((add_months(signup, 12) - A).days)


def test_unknown_vocabulary_value_is_minus_one() -> None:
    row = build_row(facts(segment="platinum", region="mars"))
    assert value(row, "segment") == -1.0 and value(row, "region") == -1.0


def test_not_scorable_without_an_active_subscription() -> None:
    ended = facts(subscriptions=[sub(date(2026, 1, 1), 1, end=T - timedelta(days=1))])
    assert not is_scorable(ended)
    with pytest.raises(NotScorableError):
        build_row(ended)
    assert is_scorable(facts())


def test_rows_are_deterministic_and_matrix_is_float64() -> None:
    assert full_facts() == full_facts()
    data = matrix([full_facts(), full_facts()])
    assert data.dtype == np.float64 and data.shape == (2, len(FEATURES))
    assert matrix([]).shape == (0, len(FEATURES))


def test_add_months_clamps_the_day() -> None:
    assert add_months(date(2026, 1, 31), 1) == date(2026, 2, 28)
    assert add_months(date(2026, 11, 15), 3) == date(2027, 2, 15)


def test_pipeline_fits_imputes_and_encodes_unknowns() -> None:
    rng = np.random.default_rng(0)
    rows = rng.normal(size=(60, len(FEATURES)))
    for i in CATEGORICAL_INDICES:
        rows[:, i] = rng.integers(0, len(FEATURES[i].vocabulary), size=60)
    rows[::7, FEATURE_NAMES.index("failed_payment_share")] = np.nan
    labels = (rng.random(60) < 0.3).astype(int)
    labels[:2] = [0, 1]
    model = make_pipeline(LogisticRegression(max_iter=500)).fit(rows, labels)
    probe = rows[:3].copy()
    probe[:, CATEGORICAL_INDICES[0]] = -1.0
    probe[:, FEATURE_NAMES.index("days_since_last_activity")] = np.nan
    p = model.predict_proba(probe)[:, 1]
    assert np.all((p >= 0) & (p <= 1)) and list(model.classes_) == [0, 1]
    width = build_preprocessor().fit(rows).transform(rows).shape[1]
    numeric = len(FEATURES) - len(CATEGORICAL_INDICES)
    one_hot = sum(len(FEATURES[i].vocabulary) for i in CATEGORICAL_INDICES)
    assert width == numeric + 1 + one_hot  # one missing indicator


BLOCK_TRAINING_LIBRARIES = """
import sys
import importlib.abc

class Block(importlib.abc.MetaPathFinder):
    def find_spec(self, name, path=None, target=None):
        if name.split('.')[0] in ('pandas', 'matplotlib', 'ml'):
            raise ModuleNotFoundError(f'blocked: {name}')
        return None

sys.meta_path.insert(0, Block())
"""


def test_runtime_works_without_training_only_libraries() -> None:
    """OD-P5-11: the runtime imports, fits and predicts with pandas, matplotlib
    and the ``ml`` package unavailable. (scikit-learn imports pandas on its own
    when it happens to be installed; that optional import is not ours.)"""
    code = BLOCK_TRAINING_LIBRARIES + (
        "import numpy as np\n"
        "import app.main, app.ml.features, app.ml.pipeline, app.ml.facts\n"
        "from sklearn.ensemble import RandomForestClassifier\n"
        "from app.ml.features import FEATURES, CATEGORICAL_INDICES\n"
        "x = np.zeros((20, len(FEATURES)))\n"
        "for i in CATEGORICAL_INDICES:\n"
        "    x[:, i] = 0.0\n"
        "x[:, 5] = np.arange(20)\n"
        "y = np.array([0, 1] * 10)\n"
        "m = app.ml.pipeline.make_pipeline(RandomForestClassifier(n_estimators=5))\n"
        "m.fit(x, y)\n"
        "assert m.predict_proba(x).shape == (20, 2)\n"
        "print('ok')\n"
    )
    result = subprocess.run(
        [sys.executable, "-c", code],
        cwd=SERVER_DIR,
        capture_output=True,
        text=True,
        timeout=120,
    )
    assert result.returncode == 0, result.stdout + result.stderr
