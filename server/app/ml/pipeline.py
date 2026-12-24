"""Preprocessing inside the Model_Pipeline (P5-02, D8 control 4).

The pipeline takes the ``float64`` matrix of :func:`app.ml.features.matrix`:

* numeric columns: median imputation with missing indicators, then standard
  scaling;
* categorical columns (vocabulary indices): one-hot encoding against the fixed
  vocabulary, an unknown index giving an all-zero vector.

Everything that learns from data (medians, means, scales) is fitted by
``Pipeline.fit``, so cross-validation refits it inside every training fold and
the final model learns it from the training split only.
"""

from __future__ import annotations

from typing import Any, Final

import numpy as np
from sklearn.compose import ColumnTransformer
from sklearn.impute import SimpleImputer
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder, StandardScaler

from app.ml.features import CATEGORICAL_INDICES, FEATURES, NUMERIC_INDICES

PREPROCESSING_DESCRIPTION: Final = (
    "ColumnTransformer: numeric features -> SimpleImputer(median, add_indicator) "
    "-> StandardScaler; categorical vocabulary indices -> OneHotEncoder(fixed "
    "categories, handle_unknown=ignore). Fitted on training data only."
)


def build_preprocessor() -> ColumnTransformer:
    categories = [
        np.arange(len(FEATURES[i].vocabulary), dtype=np.float64)
        for i in CATEGORICAL_INDICES
    ]
    numeric = Pipeline(
        [
            ("impute", SimpleImputer(strategy="median", add_indicator=True)),
            ("scale", StandardScaler()),
        ]
    )
    return ColumnTransformer(
        [
            ("num", numeric, list(NUMERIC_INDICES)),
            (
                "cat",
                OneHotEncoder(
                    categories=categories,
                    handle_unknown="ignore",
                    sparse_output=False,
                ),
                list(CATEGORICAL_INDICES),
            ),
        ],
        remainder="drop",
    )


def make_pipeline(estimator: Any) -> Pipeline:
    return Pipeline([("pre", build_preprocessor()), ("model", estimator)])
