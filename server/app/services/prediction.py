"""Prediction_Service behind ``predict_churn`` (P5-09, D3, OD-P5-13).

1. Duplicate ids are answered once, in first-seen order.
2. The As_Of_Date ``A`` comes from ``dataset_metadata`` (never the wall clock).
3. Facts at ``A`` for the requested ids come from the Facts_Reader; rows from
   the one Feature_Builder; probabilities from the verified Model_Pipeline.
4. An unknown id, or a customer with no subscription active at ``A`` (already
   churned), goes to ``not_found``. Every other customer is scored, however
   short their history (OD-P5-13). No id is dropped.
5. Rounding, bands and ``will_churn`` come from ``app.ml.scoring`` and the
   Model_Metadata, exactly as in the Batch_Scorer.

Nothing here logs an id, a feature value or a probability.
"""

from __future__ import annotations

from collections.abc import Sequence
from typing import Protocol

from pydantic import ValidationError

from app.ml.artifact import LoadedModel
from app.ml.facts import CustomerFacts
from app.ml.features import build_row, is_scorable
from app.repositories.errors import RepositoryError, RepositoryValidationError
from app.repositories.records import DatasetInfo
from app.models.contract import ChurnPredictionDTO, PredictChurnOutput
from app.services.errors import ServiceError, from_repository


class MetadataReader(Protocol):
    def get_dataset_info(self) -> DatasetInfo: ...


class FactsReader(Protocol):
    def load(
        self, cutoff: object, customer_ids: object
    ) -> dict[str, CustomerFacts]: ...


class PredictionService:
    def __init__(
        self, metadata: MetadataReader, facts: FactsReader, model: LoadedModel
    ) -> None:
        self._metadata = metadata
        self._facts = facts
        self._model = model

    @property
    def model(self) -> LoadedModel:
        return self._model

    @property
    def model_version(self) -> str:
        return self._model.model_version

    def predict(self, customer_ids: Sequence[str]) -> PredictChurnOutput:
        ids = list(dict.fromkeys(customer_ids))
        try:
            info = self._metadata.get_dataset_info()
            facts = self._facts.load(info.as_of_date, ids)
        except (RepositoryError, RepositoryValidationError) as exc:
            raise from_repository(exc) from None
        scorable = [cid for cid in ids if cid in facts and is_scorable(facts[cid])]
        try:
            scores = self._model.score([build_row(facts[cid]) for cid in scorable])
        except Exception:
            raise ServiceError("internal") from None
        chosen = set(scorable)
        try:
            return PredictChurnOutput(
                model_version=self._model.model_version,
                predictions=[
                    ChurnPredictionDTO(
                        customer_id=cid,
                        churn_probability=float(s.probability),
                        churn_risk=s.risk,
                        will_churn=s.will_churn,
                    )
                    for cid, s in zip(scorable, scores)
                ],
                not_found=[cid for cid in ids if cid not in chosen],
            )
        except ValidationError:
            raise ServiceError("internal") from None
