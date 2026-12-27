"""Internal_Data_Service behind the internal REST endpoints (P6-04, D10).

The Host calls ``/internal/v1/*`` with a per-request service token, the same
token as for ``/mcp`` (D1). The router (``app/api/internal.py``) checks the
token and the endpoint roles and parses the query; this service reads through
the Phase 3 repositories, the Dashboard_Repository and the Phase 5
Prediction_Service and shapes the camelCase ``data`` objects of
``docs/contracts/rest-api-contract.json``:

* every read uses the As_Of_Date from ``dataset_metadata``, never the clock;
* emails are masked and contact names shortened (data dictionary 13);
* the churn band of each customer is the stored prediction of the active model
  version when one exists, otherwise Rule_V1; ``churnRiskSource`` says which,
  per customer (OD-P6-11). A rule customer never gets a probability;
* VIEWER field rules: no churn probability, no ``willChurn``, no
  ``topAtRisk``, no sort by probability (403);
* model metrics are copied from the loaded, verified model metadata;
* errors are :class:`InternalApiError` with a fixed code and text. No SQL,
  driver message, URL, secret, path or stack trace ever reaches a response.

Nothing here logs a customer id, an email, a name or a value.
"""

from __future__ import annotations

import logging
import re
from collections.abc import Awaitable, Callable, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from typing import Any, Final, Protocol, TypeVar

from app.domain.constants import (
    CHURN_RISKS,
    CUSTOMER_ID_PATTERN,
    ENTITY_ID_PATTERN,
    PLAN_TIERS,
)
from app.domain.formats import fmt_date, fmt_ts
from app.domain.status_rules import last_login_days, tenure_months
from app.repositories.activity import ActivityRepository
from app.repositories.connections import (
    ComponentHealth,
    DatabaseConnections,
    run_blocking,
)
from app.repositories.dashboard import DashboardRepository
from app.repositories.errors import RepositoryError, RepositoryValidationError
from app.repositories.records import ActivityRecord, DatasetInfo
from app.services.errors import ServiceError, from_repository
from app.services.minimisation import (
    MinimisationError,
    mask_email,
    shorten_contact_name,
)
from app.services.prediction import PredictionService

T = TypeVar("T")
logger = logging.getLogger(__name__)

LABEL_DEFINITION: Final = (
    "churned within 90 days after the snapshot date T = as-of date - 90 days (D8)"
)
HISTOGRAM_BINS: Final = 10
METRIC_DECIMALS: Final = 4
MAX_PREDICT_IDS: Final = 50
VIEWER: Final = "VIEWER"
_CUSTOMER_ID: Final = re.compile(CUSTOMER_ID_PATTERN[1:-1])
_ENTITY_ID: Final = re.compile(ENTITY_ID_PATTERN[1:-1])


class InternalApiError(Exception):
    """A fixed internal error: HTTP status, contract code and safe text."""

    def __init__(
        self, status: int, code: str, message: str, reason: str | None = None
    ) -> None:
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message
        # A fixed SourceCheckStatus for SOURCE_* errors (REST 1.2.0), else None.
        self.reason = reason


def invalid(field: str) -> InternalApiError:
    return InternalApiError(400, "INVALID_ARGUMENTS", f"invalid {field}")


FORBIDDEN: Final = ("FORBIDDEN_ROLE", "role not allowed")
_CATEGORY: Final[dict[str, tuple[int, str, str]]] = {
    "no_dataset": (503, "UNAVAILABLE", "no dataset is loaded"),
    "not_configured": (503, "UNAVAILABLE", "store not configured"),
    "unavailable": (503, "UNAVAILABLE", "store unavailable"),
    "timeout": (504, "TIMEOUT", "query timed out"),
    "database_error": (500, "INTERNAL_ERROR", "internal error"),
    "internal": (500, "INTERNAL_ERROR", "internal error"),
}


def from_service(exc: ServiceError) -> InternalApiError:
    if exc.category == "validation":
        return invalid(exc.field or "arguments")
    status, code, message = _CATEGORY[exc.category]
    return InternalApiError(status, code, message)


def forbidden() -> InternalApiError:
    return InternalApiError(403, *FORBIDDEN)


# --- readers (fakes implement them in tests) -----------------------------------


class MetadataReader(Protocol):
    def get_dataset_info(self) -> DatasetInfo: ...


class DashboardReader(Protocol):
    def list_customers(
        self, *, as_of_date: object, model_version: object, params: Mapping[str, object]
    ) -> tuple[list[dict[str, Any]], int, dict[str, object]]: ...

    def customer_detail(
        self, *, as_of_date: object, model_version: object, customer_id: object
    ) -> dict[str, Any] | None: ...

    def customer_exists(self, customer_id: object) -> bool: ...

    def overview(
        self, *, as_of_date: object, model_version: object, months: object
    ) -> dict[str, Any]: ...

    def churn_overview(
        self, *, as_of_date: object, model_version: object, top: object
    ) -> dict[str, Any]: ...


class ActivityReader(Protocol):
    def page(
        self, arguments: Mapping[str, object]
    ) -> tuple[tuple[ActivityRecord, ...], dict[str, int], str | None]: ...

    def last_activity(
        self, customer_ids: Sequence[str], as_of: date
    ) -> dict[str, datetime]: ...

    def daily_counts(self, as_of: date, days: int) -> list[tuple[str, str, int]]: ...


class HealthChecker(Protocol):
    def check(self) -> Awaitable[dict[str, ComponentHealth]]: ...


# --- value helpers -----------------------------------------------------------------


def _num(value: Decimal | int | float) -> float:
    return float(value)


def _metric(value: float) -> float:
    return round(float(value), METRIC_DECIMALS)


def _ts(value: datetime | None) -> str | None:
    """Canonical UTC text at millisecond precision (sub-ms digits dropped)."""
    if value is None:
        return None
    if value.tzinfo is None:
        value = value.replace(tzinfo=timezone.utc)
    return fmt_ts(value.replace(microsecond=value.microsecond // 1000 * 1000))


def _rate(numerator: int, denominator: int) -> float | None:
    return None if denominator == 0 else _metric(numerator / denominator)


def _summary(
    row: Mapping[str, Any], as_of: date, last: datetime | None, role: str
) -> dict[str, Any]:
    probability = row["churn_probability"]
    model = row["churn_risk_source"] == "model"
    return {
        "customerId": row["customer_id"],
        "companyName": row["company_name"],
        "contactName": shorten_contact_name(row["contact_name"]),
        "contactEmail": mask_email(row["contact_email"]),
        "industry": row["industry"],
        "planTier": row["plan_tier"],
        "region": row["region"],
        "status": row["status"],
        "subscriptionType": row["subscription_type"],
        "signupDate": fmt_date(row["signup_date"]),
        "seats": int(row["seats"]),
        "monthlySpend": _num(row["monthly_spend"]),
        "totalSpending": _num(row["total_spending"]),
        "lastActivityAt": _ts(last),
        "lastLoginDays": last_login_days(
            as_of, row["last_login_date"], row["signup_date"]
        ),
        "loginFrequency": _num(row["login_frequency"]),
        "supportTickets90d": int(row["support_requests"]),
        "usageScore": _num(row["usage_score"]),
        "churnRisk": row["churn_risk"],
        "churnRiskSource": row["churn_risk_source"],
        "churnProbability": (
            _num(probability)
            if model and probability is not None and role != VIEWER
            else None
        ),
    }


def _detail(
    row: Mapping[str, Any], as_of: date, last: datetime | None, role: str
) -> dict[str, Any]:
    customer = _summary(row, as_of, last, role)
    customer.update(
        tenureMonths=tenure_months(row["signup_date"], row["churned_at"], as_of),
        contractMonths=int(row["contract_months"]),
        purchaseCount=int(row["purchase_count"]),
        subscription={
            "subscriptionType": row["last_type"],
            "termMonths": int(row["last_term"]),
            "monthlyPrice": _num(row["last_price"]),
            "startDate": fmt_date(row["last_start"]),
            "endDate": fmt_date(row["last_end"]) if row["last_end"] else None,
            "status": row["last_status"],
        },
    )
    return customer


def _tiers() -> dict[str, dict[str, int]]:
    return {tier: dict.fromkeys(CHURN_RISKS, 0) for tier in PLAN_TIERS}


@dataclass(frozen=True)
class RiskSummary:
    distribution: dict[str, int]
    by_tier: dict[str, dict[str, int]]
    source_counts: dict[str, int]
    scored_at: datetime | None
    will_churn: int


def summarise_risks(rows: Sequence[Mapping[str, Any]]) -> RiskSummary:
    distribution = dict.fromkeys(CHURN_RISKS, 0)
    by_tier = _tiers()
    sources = {"model": 0, "rule": 0}
    scored: datetime | None = None
    will_churn = 0
    for row in rows:
        n = int(row["n"])
        risk, tier, source = (
            row["churn_risk"],
            row["plan_tier"],
            row["churn_risk_source"],
        )
        if risk not in distribution or tier not in by_tier or source not in sources:
            raise ServiceError("database_error")
        distribution[risk] += n
        by_tier[tier][risk] += n
        sources[source] += n
        if source == "model":
            will_churn += int(row["will_churn"])
            if row["scored_at"] is not None and (
                scored is None or row["scored_at"] > scored
            ):
                scored = row["scored_at"]
    return RiskSummary(distribution, by_tier, sources, scored, will_churn)


def histogram(probabilities: Sequence[Decimal | float]) -> list[dict[str, Any]]:
    """Ten bins of width 0.1; a bin holds ``from <= p < to``, the last ``p <= 1``."""
    counts = [0] * HISTOGRAM_BINS
    for value in probabilities:
        p = float(value)
        if not 0 <= p <= 1:
            raise ServiceError("database_error")
        counts[min(HISTOGRAM_BINS - 1, int(Decimal(str(p)) * HISTOGRAM_BINS))] += 1
    return [
        {"from": i / HISTOGRAM_BINS, "to": (i + 1) / HISTOGRAM_BINS, "customers": n}
        for i, n in enumerate(counts)
    ]


def model_metrics(prediction: PredictionService | None) -> dict[str, Any]:
    """Copied from the verified model metadata; ``not_trained`` without a model."""
    if prediction is None:
        return {
            "status": "not_trained",
            "modelVersion": None,
            "trainedAt": None,
            "algorithm": None,
            "datasetVersion": None,
            "syntheticData": None,
            "labelDefinition": None,
            "split": None,
            "thresholds": None,
            "testMetrics": None,
            "confusionMatrix": None,
            "candidates": [],
            "featureImportance": [],
        }
    meta = prediction.model.metadata
    h = meta.holdout_metrics
    cm = meta.confusion_matrix
    method = meta.feature_importance.method
    return {
        "status": "trained",
        "modelVersion": meta.model_version,
        "trainedAt": meta.trained_at,
        "algorithm": meta.model_type,
        "datasetVersion": meta.dataset.dataset_version,
        "syntheticData": meta.synthetic_data,
        "labelDefinition": LABEL_DEFINITION,
        "split": {
            "train": meta.training.train_size,
            "test": meta.training.test_size,
            "cvFolds": meta.training.cv_folds,
        },
        "thresholds": {
            "decision": meta.bands.threshold,
            "mediumFrom": meta.bands.medium_from,
            "highFrom": meta.bands.threshold,
        },
        "testMetrics": {
            "accuracy": _metric(h.accuracy),
            "precision": _metric(h.precision),
            "recall": _metric(h.recall),
            "f1": _metric(h.f1),
            "rocAuc": _metric(h.roc_auc),
            "prAuc": _metric(h.pr_auc),
        },
        "confusionMatrix": {"tp": cm.tp, "fp": cm.fp, "tn": cm.tn, "fn": cm.fn},
        "candidates": [
            {
                "name": name,
                "crossValidation": {
                    "prAucMean": _metric(cv.pr_auc_mean),
                    "prAucStd": _metric(cv.pr_auc_std),
                    "rocAucMean": _metric(cv.roc_auc_mean),
                    "rocAucStd": _metric(cv.roc_auc_std),
                    "threshold": cv.threshold,
                    "accuracy": _metric(cv.at_threshold.accuracy),
                    "precision": _metric(cv.at_threshold.precision),
                    "recall": _metric(cv.at_threshold.recall),
                    "f1": _metric(cv.at_threshold.f1),
                },
            }
            for name, cv in meta.cv_metrics.items()
        ],
        # Ranked names and the method only: the metadata records no values.
        "featureImportance": [
            {"feature": feature, "rank": rank, "method": method}
            for rank, feature in enumerate(meta.feature_importance.top_features, 1)
        ],
    }


def _ms_ts(value: datetime) -> str:
    return fmt_ts(value.replace(microsecond=value.microsecond // 1000 * 1000))


class HealthHistory:
    """Server-side check times per component (REST 1.2.0 ``ComponentState``).

    ``checkedAt`` is the time of the latest check and ``lastUpAt`` the time of
    the latest successful one, both kept in this process (null until then), so
    "last successful check" no longer depends on a browser session (P9-01).
    """

    def __init__(self, clock: Callable[[], datetime] | None = None) -> None:
        self._clock = clock or (lambda: datetime.now(timezone.utc))
        self._last_up: dict[str, datetime] = {}

    def record(self, name: str, health: ComponentHealth | None) -> dict[str, Any]:
        now = self._clock()
        if health is None:
            last = self._last_up.get(name)
            return {
                "status": "unknown",
                "latencyMs": None,
                "checkedAt": None,
                "lastUpAt": _ms_ts(last) if last else None,
            }
        if health.status == "up":
            self._last_up[name] = now
        last = self._last_up.get(name)
        latency = None if health.status == "not_configured" else health.latency_ms
        return {
            "status": health.status,
            "latencyMs": latency,
            "checkedAt": _ms_ts(now),
            "lastUpAt": _ms_ts(last) if last else None,
        }


EMPTY_DATASET: Final[dict[str, Any]] = {
    "asOfDate": None,
    "datasetVersion": None,
    "generatorVersion": None,
    "seed": None,
    "customerCount": None,
    "generatedAt": None,
}


# --- the service -------------------------------------------------------------------


@dataclass(frozen=True)
class InternalDataService:
    metadata: MetadataReader
    dashboard: DashboardReader
    activity: ActivityReader
    health: HealthChecker
    budget_s: float
    prediction: PredictionService | None = None
    prediction_budget_s: float = 0.0
    history: HealthHistory = field(default_factory=HealthHistory)

    @property
    def model_version(self) -> str | None:
        return self.prediction.model_version if self.prediction else None

    async def _run(self, func: Callable[[], T], budget_s: float | None = None) -> T:
        """Blocking reads in a worker thread, every failure mapped to a fixed error."""
        try:
            return await run_blocking(func, budget_s or self.budget_s)
        except TimeoutError:
            raise from_service(ServiceError("timeout")) from None
        except (RepositoryError, RepositoryValidationError) as exc:
            raise from_service(from_repository(exc)) from None
        except ServiceError as exc:
            raise from_service(exc) from None
        except MinimisationError:
            raise from_service(ServiceError("internal")) from None
        except Exception as exc:  # never a driver message or a value
            logger.error("Internal read failed: %s", type(exc).__name__)
            raise from_service(ServiceError("internal")) from None

    def _as_of(self) -> date:
        return self.metadata.get_dataset_info().as_of_date

    async def overview(
        self, role: str, *, months: int, activity_days: int
    ) -> dict[str, Any]:
        def call() -> dict[str, Any]:
            as_of = self._as_of()
            raw = self.dashboard.overview(
                as_of_date=as_of, model_version=self.model_version, months=months
            )
            daily = self.activity.daily_counts(as_of, activity_days)
            return {"as_of": as_of, "raw": raw, "daily": daily}

        result = await self._run(call)
        as_of: date = result["as_of"]
        raw = result["raw"]
        by_status = {"active": 0, "at_risk": 0, "churned": 0}
        inactive = 0
        for row in raw["statuses"]:
            if row["status"] not in by_status:
                raise from_service(ServiceError("database_error"))
            by_status[row["status"]] += int(row["n"])
            inactive += int(row["inactive"])
        tier_customers = dict.fromkeys(PLAN_TIERS, 0)
        tier_mrr = dict.fromkeys(PLAN_TIERS, Decimal("0.00"))
        for row in raw["segments"]:
            if row["plan_tier"] not in tier_customers:
                raise from_service(ServiceError("database_error"))
            tier_customers[row["plan_tier"]] = int(row["n"])
            tier_mrr[row["plan_tier"]] = Decimal(row["mrr"])
        revenue = {row["month"]: row["revenue"] for row in raw["revenue"]}
        try:
            risks = summarise_risks(raw["risks"])
        except ServiceError as exc:
            raise from_service(exc) from None
        days = [
            fmt_date(as_of - timedelta(days=back))
            for back in range(activity_days - 1, -1, -1)
        ]
        counts: dict[str, dict[str, int]] = {day: {} for day in days}
        for day, event_type, n in result["daily"]:
            if day in counts:
                counts[day][event_type] = n
        model = self.model_version
        return {
            "dataMode": "live",
            "asOfDate": fmt_date(as_of),
            "customers": {
                "total": sum(by_status.values()),
                "active": by_status["active"],
                "atRisk": by_status["at_risk"],
                "churned": by_status["churned"],
                "inactive": inactive,
            },
            "revenue": {
                "currency": "USD",
                "currentMrr": _num(sum(tier_mrr.values(), Decimal("0.00"))),
                "monthly": [
                    {"month": m, "revenue": _num(revenue.get(m, Decimal("0.00")))}
                    for m in raw["months"]
                ],
            },
            "segments": [
                {
                    "planTier": tier,
                    "customers": tier_customers[tier],
                    "mrr": _num(tier_mrr[tier]),
                }
                for tier in PLAN_TIERS
            ],
            "activity": {
                "days": activity_days,
                "daily": [{"date": day, "counts": counts[day]} for day in days],
            },
            "churn": {
                "source": "model" if model else "rule",
                "modelVersion": model,
                "scoredAt": _ts(risks.scored_at) if model else None,
                "distribution": risks.distribution,
                "sourceCounts": risks.source_counts,
                "predictedChurnRate": (
                    _rate(risks.will_churn, risks.source_counts["model"])
                    if model
                    else None
                ),
            },
        }

    async def customers(
        self, role: str, params: Mapping[str, object]
    ) -> dict[str, Any]:
        if role == VIEWER and params.get("sort") == "churnProbability":
            raise forbidden()

        def call() -> tuple[date, list[dict[str, Any]], int, dict[str, object], Any]:
            as_of = self._as_of()
            rows, total, query = self.dashboard.list_customers(
                as_of_date=as_of, model_version=self.model_version, params=params
            )
            ids = [str(r["customer_id"]) for r in rows]
            return as_of, rows, total, query, self.activity.last_activity(ids, as_of)

        as_of, rows, total, query, last = await self._run(call)
        try:
            items = [
                _summary(r, as_of, last.get(str(r["customer_id"])), role) for r in rows
            ]
        except MinimisationError:
            raise from_service(ServiceError("internal")) from None
        return {
            "dataMode": "live",
            "asOfDate": fmt_date(as_of),
            "items": items,
            "page": query["page"],
            "pageSize": query["pageSize"],
            "total": total,
        }

    async def customer(self, role: str, customer_id: str) -> dict[str, Any]:
        if type(customer_id) is not str or not _CUSTOMER_ID.fullmatch(customer_id):
            raise invalid("customerId")

        def call() -> tuple[date, dict[str, Any] | None, dict[str, datetime]]:
            as_of = self._as_of()
            row = self.dashboard.customer_detail(
                as_of_date=as_of,
                model_version=self.model_version,
                customer_id=customer_id,
            )
            last = self.activity.last_activity([customer_id], as_of) if row else {}
            return as_of, row, last

        as_of, row, last = await self._run(call)
        if row is None:
            raise InternalApiError(404, "NOT_FOUND", "customer not found")
        try:
            customer = _detail(row, as_of, last.get(customer_id), role)
        except MinimisationError:
            raise from_service(ServiceError("internal")) from None
        model = row["churn_risk_source"] == "model"
        return {
            "dataMode": "live",
            "asOfDate": fmt_date(as_of),
            "customer": customer,
            "churn": {
                "source": row["churn_risk_source"],
                "risk": row["churn_risk"],
                "probability": customer["churnProbability"],
                "willChurn": (
                    bool(row["will_churn"])
                    if model and role != VIEWER and row["will_churn"] is not None
                    else None
                ),
                "modelVersion": self.model_version if model else None,
                "scoredAt": _ts(row["scored_at"]) if model else None,
            },
        }

    async def customer_activity(
        self, role: str, customer_id: str, params: Mapping[str, object]
    ) -> dict[str, Any]:
        if role == VIEWER:
            raise forbidden()
        if type(customer_id) is not str or not _CUSTOMER_ID.fullmatch(customer_id):
            raise invalid("customerId")

        def call() -> Any:
            as_of = self._as_of()
            if not self.dashboard.customer_exists(customer_id):
                return None
            return self.activity.page(
                {**params, "customer_id": customer_id, "as_of_date": as_of}
            )

        result = await self._run(call)
        if result is None:
            raise InternalApiError(404, "NOT_FOUND", "customer not found")
        events, counts, cursor = result
        return {
            "dataMode": "live",
            "customerId": customer_id,
            "eventCounts": dict(counts),
            "items": [
                {
                    "eventType": e.event_type,
                    "timestamp": _ts(e.timestamp),
                    "metadata": {
                        k: (float(v) if isinstance(v, Decimal) else v)
                        for k, v in e.metadata.items()
                    },
                }
                for e in events
            ],
            "nextCursor": cursor,
        }

    async def predict(self, role: str, customer_ids: object) -> dict[str, Any]:
        if role == VIEWER:
            raise forbidden()
        if (
            not isinstance(customer_ids, list)
            or not 1 <= len(customer_ids) <= MAX_PREDICT_IDS
            or any(
                type(i) is not str or not _ENTITY_ID.fullmatch(i) for i in customer_ids
            )
            or len(set(customer_ids)) != len(customer_ids)
        ):
            raise invalid("customerIds")
        prediction = self.prediction
        if prediction is None:
            raise InternalApiError(503, "MODEL_UNAVAILABLE", "no churn model is active")
        ids = [str(i) for i in customer_ids]
        output = await self._run(
            lambda: prediction.predict(ids), self.prediction_budget_s
        )
        return {
            "dataMode": "live",
            "modelVersion": output.model_version,
            "predictions": [
                {
                    "customerId": p.customer_id,
                    "churnProbability": p.churn_probability,
                    "churnRisk": p.churn_risk,
                    "willChurn": p.will_churn,
                }
                for p in output.predictions
            ],
            "notFound": list(output.not_found),
        }

    async def churn_overview(self, role: str, *, top: int) -> dict[str, Any]:
        def call() -> tuple[date, dict[str, Any]]:
            as_of = self._as_of()
            return as_of, self.dashboard.churn_overview(
                as_of_date=as_of, model_version=self.model_version, top=top
            )

        as_of, raw = await self._run(call)
        try:
            risks = summarise_risks(raw["risks"])
            bins = histogram([r["churn_probability"] for r in raw["probabilities"]])
        except ServiceError as exc:
            raise from_service(exc) from None
        model = self.model_version
        return {
            "dataMode": "live",
            "asOfDate": fmt_date(as_of),
            "source": "model" if model else "rule",
            "modelVersion": model,
            "scoredAt": _ts(risks.scored_at) if model else None,
            "distribution": risks.distribution,
            "sourceCounts": risks.source_counts,
            "byPlanTier": [
                {"planTier": tier, **counts} for tier, counts in risks.by_tier.items()
            ],
            "probabilityHistogram": bins if model else None,
            "predictedChurnRate": (
                _rate(risks.will_churn, risks.source_counts["model"]) if model else None
            ),
            "topAtRisk": (
                [
                    {
                        "customerId": r["customer_id"],
                        "companyName": r["company_name"],
                        "planTier": r["plan_tier"],
                        "churnRisk": r["churn_risk"],
                        "churnProbability": _num(r["churn_probability"]),
                    }
                    for r in raw["top"]
                ]
                if model and role != VIEWER
                else None
            ),
        }

    async def model_metrics(self, role: str) -> dict[str, Any]:
        return model_metrics(self.prediction)

    async def status(self, role: str) -> dict[str, Any]:
        """Component state, dataset and model; never an error text (ADMIN only)."""
        if role != "ADMIN":
            raise forbidden()
        components = await self.health.check()
        dataset: dict[str, Any] = dict(EMPTY_DATASET)
        try:
            info = await self._run(self.metadata.get_dataset_info)
            dataset = {
                "asOfDate": fmt_date(info.as_of_date),
                "datasetVersion": info.dataset_version,
                "generatorVersion": info.generator_version,
                "seed": info.seed,
                "customerCount": info.customer_count,
                "generatedAt": _ms_ts(info.generated_at),
            }
        except InternalApiError:
            pass  # the component states already show the outage
        history = self.history
        return {
            "components": {
                "businessPostgres": history.record(
                    "postgres", components.get("postgres")
                ),
                "mongodb": history.record("mongodb", components.get("mongodb")),
            },
            "dataset": dataset,
            "model": {
                "status": "trained" if self.prediction else "not_trained",
                "modelVersion": self.model_version,
            },
        }


def build_internal_service(
    connections: DatabaseConnections,
    *,
    metadata: MetadataReader,
    prediction: PredictionService | None,
    budget_s: float,
    prediction_budget_s: float,
    query_timeout_ms: int,
) -> InternalDataService:
    """Compose the service on the application's single set of connections."""
    return InternalDataService(
        metadata=metadata,
        dashboard=DashboardRepository(connections),
        activity=ActivityRepository(connections, query_timeout_ms=query_timeout_ms),
        health=connections,
        budget_s=budget_s,
        prediction=prediction,
        prediction_budget_s=prediction_budget_s,
    )
