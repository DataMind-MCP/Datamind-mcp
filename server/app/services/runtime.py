"""Tool_Services: the one object the MCP tools and resources read through (design 4).

``build_tool_services`` composes the Phase 3 repositories and services on the
application's single ``DatabaseConnections`` (read-only runtime logins, D9). It
is the only place outside ``app/services`` code that knows about repositories,
so the MCP adapters never import ``app.repositories`` (import rule 2), and
``app/main.py`` imports only this module and ``connections`` (rule 3).

The Phase 3 services are synchronous (psycopg pool, PyMongo). Every data call
runs in a worker thread through :func:`run_blocking`, bounded by a budget
derived from the database settings. When the budget expires the caller gets
``ServiceError("timeout")`` at once. The worker thread is not killed: it ends
when its driver timeout fires (``statement_timeout``, ``max_time_ms``, pool and
server-selection timeouts), which bound every statement it can run. Cancelling
the awaiting task (for example a Host disconnect) is propagated, not swallowed.

Phase 5 (P5-09, OD-P5-10): when ``CHURN_MODEL_VERSION`` names a model that the
Model_Loader verifies, a :class:`PredictionService` is composed here, the
Customer_Service reads model bands for that version (D7), the metadata resource
and the churn domain context describe the model, and ``predict_churn`` is
registered. Any load failure leaves all of that in the no-model state, with one
log line naming the failed check; there is no fallback to another version.

Nothing here takes a token, ``sub`` or role (D5): RBAC stays in the MCP
middleware.
"""

from __future__ import annotations

import logging
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from typing import Protocol, TypeVar

from app.config.settings import Settings
from app.ml.artifact import LoadedModel, ModelLoadError, load_model, public_metadata
from app.models.contract import (
    ActivityLogsOutput,
    AnalyzeMetricArgs,
    AnalyzeMetricOutput,
    CustomerMetricsOutput,
    DescribeDataSourceOutput,
    DomainContextOutput,
    GetCustomerMetricsArgs,
    PredictChurnArgs,
    PredictChurnOutput,
    RetrieveDomainContextArgs,
    SearchActivityLogsArgs,
)
from app.security.service_token import SourceClaim
from app.services.semantic_tools import SemanticTools
from app.services.sources import SourceService
from app.repositories.activity import ActivityRepository
from app.repositories.connections import DatabaseConnections, run_blocking
from app.repositories.customers import CustomerRepository
from app.repositories.features import FeatureFactsRepository
from app.repositories.metadata import MetadataRepository
from app.services.activity import ActivityService
from app.repositories.errors import RepositoryError, RepositoryValidationError
from app.repositories.records import DatasetInfo
from app.services.customers import CustomerService
from app.services.domain_context import DomainContextIndex, model_context_values
from app.services.errors import ServiceError, from_repository
from app.services.prediction import PredictionService
from app.services.resources import (
    render_model_metadata,
    render_mongo_schema,
    render_postgres_schema,
)

T = TypeVar("T")
logger = logging.getLogger(__name__)

# Statements one customer call can run: dataset_metadata, page, summary.
STATEMENTS_PER_CALL = 3
# predict_churn: dataset_metadata, customers, subscriptions, transactions, events.
PREDICTION_STATEMENTS = 5
# analyze_metric on the internal stores: dataset_metadata and one aggregate.
SEMANTIC_STATEMENTS = 2


def call_budget_s(settings: Settings, statements: int = STATEMENTS_PER_CALL) -> float:
    """Seconds one tool call may take before ``ServiceError("timeout")``.

    The longest wait for a connection or server, plus one statement timeout per
    statement, plus one second (design 4.1). With the default settings this is
    21 s for a customer call and 31 s for ``predict_churn``.
    """
    wait_ms = max(
        settings.db_pool_timeout_ms,
        settings.db_connect_timeout_ms,
        settings.mongodb_server_selection_timeout_ms,
    )
    return (wait_ms + statements * settings.db_query_timeout_ms) / 1000 + 1


class ToolServicesPort(Protocol):
    """What the MCP tools and resources need (fakes implement it in tests)."""

    @property
    def prediction_available(self) -> bool: ...

    # ``source``: the verified dms claim. Set only when the middleware found the
    # bound source's Legacy_Profile available (P9-21); None = internal stores.

    async def get_customer_metrics(
        self, args: GetCustomerMetricsArgs, source: SourceClaim | None = None
    ) -> CustomerMetricsOutput: ...

    async def search_activity_logs(
        self, args: SearchActivityLogsArgs, source: SourceClaim | None = None
    ) -> ActivityLogsOutput: ...

    async def predict_churn(self, args: PredictChurnArgs) -> PredictChurnOutput: ...

    async def retrieve_domain_context(
        self, args: RetrieveDomainContextArgs
    ) -> DomainContextOutput: ...

    async def read_postgres_schema(self) -> str: ...

    async def read_mongo_schema(self) -> str: ...

    async def read_model_metadata(self) -> str: ...

    # MCP 1.3.0: the source is the request's verified dms claim (None = internal).

    async def describe_data_source(
        self, source: SourceClaim | None
    ) -> DescribeDataSourceOutput: ...

    async def analyze_metric(
        self, args: AnalyzeMetricArgs, source: SourceClaim | None
    ) -> AnalyzeMetricOutput: ...

    def source_loaded(self, source: SourceClaim) -> bool: ...

    def source_legacy(self, source: SourceClaim) -> bool | None:
        """Legacy_Profile of a loaded binding; None when it is not loaded."""
        ...


class MetadataReader(Protocol):
    def get_dataset_info(self) -> DatasetInfo: ...


@dataclass(frozen=True)
class ToolServices:
    customers: CustomerService
    activity: ActivityService
    domain_context: DomainContextIndex
    metadata: MetadataReader
    budget_s: float
    prediction: PredictionService | None = None
    prediction_budget_s: float = 0.0
    semantic: SemanticTools | None = None

    @property
    def prediction_available(self) -> bool:
        return self.prediction is not None

    def _semantic(self) -> SemanticTools:
        if self.semantic is None:
            raise ServiceError("not_configured")
        return self.semantic

    async def describe_data_source(
        self, source: SourceClaim | None
    ) -> DescribeDataSourceOutput:
        return await self._semantic().describe(source)

    async def analyze_metric(
        self, args: AnalyzeMetricArgs, source: SourceClaim | None
    ) -> AnalyzeMetricOutput:
        return await self._semantic().analyze(args, source)

    def source_loaded(self, source: SourceClaim) -> bool:
        return self.semantic is not None and self.semantic.is_loaded(source)

    def source_legacy(self, source: SourceClaim) -> bool | None:
        return None if self.semantic is None else self.semantic.legacy(source)

    @property
    def model_version(self) -> str | None:
        return self.prediction.model_version if self.prediction else None

    async def read_postgres_schema(self) -> str:
        """Schema text with the live as-of date and dataset version (P4-05)."""
        try:
            info = await self._run(self.metadata.get_dataset_info)
        except (RepositoryError, RepositoryValidationError) as exc:
            raise from_repository(exc) from None
        return render_postgres_schema(info, self.model_version)

    async def read_mongo_schema(self) -> str:
        return render_mongo_schema()

    async def read_model_metadata(self) -> str:
        """``{"status":"not_trained"}`` without a model, else its public metadata."""
        if self.prediction is None:
            return render_model_metadata(None)
        return render_model_metadata(public_metadata(self.prediction.model.metadata))

    async def retrieve_domain_context(
        self, args: RetrieveDomainContextArgs
    ) -> DomainContextOutput:
        """Pure in-memory matching: no I/O, no worker thread."""
        return self.domain_context.search(args)

    async def _run(self, func: Callable[[], T], budget_s: float | None = None) -> T:
        try:
            return await run_blocking(func, budget_s or self.budget_s)
        except TimeoutError:
            raise ServiceError("timeout") from None

    async def get_customer_metrics(
        self, args: GetCustomerMetricsArgs, source: SourceClaim | None = None
    ) -> CustomerMetricsOutput:
        given = args.model_fields_set
        filter_params: Mapping[str, object] | None = (
            args.filter_params.model_dump() if "filter_params" in given else None
        )
        date_range: Mapping[str, object] | None = (
            args.date_range.model_dump() if "date_range" in given else None
        )
        limit = args.limit if "limit" in given else None
        if source is not None:
            # A bound request never falls back to the internal stores.
            return await self._semantic().legacy_customer_metrics(
                source, filter_params=filter_params, date_range=date_range, limit=limit
            )

        def call() -> CustomerMetricsOutput:
            result = self.customers.get_customer_metrics(
                filter_params=filter_params, date_range=date_range, limit=limit
            )
            # churn_risk_sources stays beside the DTO and is dropped here (FC-01).
            return result.output

        return await self._run(call)

    async def search_activity_logs(
        self, args: SearchActivityLogsArgs, source: SourceClaim | None = None
    ) -> ActivityLogsOutput:
        given = args.model_fields_set
        event_types = list(args.event_types) if "event_types" in given else None
        timestamp_range = (
            args.timestamp_range.model_dump() if "timestamp_range" in given else None
        )
        limit = args.limit if "limit" in given else None
        if source is not None:
            # The same arguments as the internal Activity_Service passes on.
            arguments: dict[str, object] = {"customer_id": args.user_id}
            for key, value in (
                ("event_types", event_types),
                ("timestamp_range", timestamp_range),
                ("limit", limit),
            ):
                if value is not None:
                    arguments[key] = value
            return await self._semantic().legacy_activity_logs(source, arguments)

        def call() -> ActivityLogsOutput:
            return self.activity.search_activity_logs(
                user_id=args.user_id,
                event_types=event_types,
                timestamp_range=timestamp_range,
                limit=limit,
            )

        return await self._run(call)

    async def predict_churn(self, args: PredictChurnArgs) -> PredictChurnOutput:
        prediction = self.prediction
        if prediction is None:  # never registered without a model; defensive
            raise ServiceError("not_configured")
        ids = list(args.customer_ids)
        return await self._run(
            lambda: prediction.predict(ids), self.prediction_budget_s
        )


def load_active_model(settings: Settings) -> LoadedModel | None:
    """The verified model named by ``CHURN_MODEL_VERSION``, or None (logged)."""
    version = settings.churn_model_version
    if version is None:
        return None
    try:
        model = load_model(
            version, settings.churn_model_dir, settings.churn_artifact_dir
        )
    except ModelLoadError as exc:
        logger.warning("Churn model not loaded: %s", exc.reason)
        return None
    logger.info("Churn model loaded: %s", model.model_version)
    return model


def build_tool_services(
    connections: DatabaseConnections,
    settings: Settings,
    model: LoadedModel | None = None,
    sources: SourceService | None = None,
) -> ToolServices:
    metadata = MetadataRepository(connections)
    semantic = (
        SemanticTools(
            connections=connections,
            as_of_date=lambda: metadata.get_dataset_info().as_of_date,
            sources=sources,
            budget_s=call_budget_s(settings, SEMANTIC_STATEMENTS),
            query_timeout_ms=settings.db_query_timeout_ms,
        )
        if sources is not None
        else None
    )
    model = model if model is not None else load_active_model(settings)
    prediction = (
        PredictionService(
            metadata,
            FeatureFactsRepository(
                connections, query_timeout_ms=settings.db_query_timeout_ms
            ),
            model,
        )
        if model is not None
        else None
    )
    return ToolServices(
        metadata=metadata,
        customers=CustomerService(
            metadata,
            CustomerRepository(connections),
            active_model_version=model.model_version if model else None,
        ),
        activity=ActivityService(
            metadata,
            ActivityRepository(
                connections, query_timeout_ms=settings.db_query_timeout_ms
            ),
        ),
        domain_context=DomainContextIndex.load(
            model=model_context_values(model.metadata) if model else None
        ),
        budget_s=call_budget_s(settings),
        prediction=prediction,
        prediction_budget_s=call_budget_s(settings, PREDICTION_STATEMENTS),
        semantic=semantic,
    )
