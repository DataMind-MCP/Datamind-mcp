"""Fake Tool_Services for MCP tests without a database.

Records every call (tool name and the arguments the service received) and
returns contract-valid sample outputs, or raises the configured error.

``FakeToolServices()`` is the no-model state (``predict_churn`` not offered);
``FakeToolServices(model)`` with a verified ``LoadedModel`` is the model state
(Phase 5): ``predict_churn`` is offered, the metadata resource and the churn
domain context describe that model.
"""

from __future__ import annotations

import copy
from datetime import date, datetime, timezone
from typing import Any

from app.ml.artifact import LoadedModel, public_metadata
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
from app.repositories.records import DatasetInfo
from app.security.service_token import SourceClaim
from app.services.errors import SourceNotLoaded
from app.services.domain_context import DomainContextIndex, model_context_values
from app.services.resources import (
    render_model_metadata,
    render_mongo_schema,
    render_postgres_schema,
)
from tests.test_contract_models import SAMPLE_RESULTS

CONTEXT = DomainContextIndex.load()
SAMPLE_INFO = DatasetInfo(
    as_of_date=date(2026, 12, 23),
    dataset_version="ds-6f4f387c9517",
    generator_version="datamind-gen-1.0.0+hist24+rng-mt19937-gb-sha256sub-v1",
    seed=20261223,
    snapshot_date=date(2026, 9, 24),
    customer_count=2000,
    dataset_checksum="6f4f387c95176fbcd383a77be7490ae77a7a9573ed5a5f48b63940b1673bbae5",
    generated_at=datetime(2026, 12, 24, tzinfo=timezone.utc),
)


class FakeToolServices:
    def __init__(self, model: LoadedModel | None = None) -> None:
        self.calls: list[tuple[str, dict[str, Any]]] = []
        self.error: BaseException | None = None
        self.results: dict[str, dict[str, Any]] = copy.deepcopy(SAMPLE_RESULTS)
        self.model = model
        # (id, cv, mv) the fake treats as loaded; the sources each call received.
        self.loaded: set[tuple[str, int, int]] = set()
        self.sources_seen: list[SourceClaim | None] = []
        # Loaded bindings whose Legacy_Profile is available (P9-21).
        self.legacy: set[tuple[str, int, int]] = set()
        self.context = (
            DomainContextIndex.load(model=model_context_values(model.metadata))
            if model is not None
            else CONTEXT
        )
        if model is not None:
            self.results["predict_churn"]["model_version"] = model.model_version

    @property
    def prediction_available(self) -> bool:
        return self.model is not None

    def _record(self, tool: str, args: Any) -> None:
        self.calls.append((tool, args.model_dump(mode="json", exclude_unset=True)))
        if self.error is not None:
            raise self.error

    async def get_customer_metrics(
        self, args: GetCustomerMetricsArgs, source: SourceClaim | None = None
    ) -> CustomerMetricsOutput:
        self.sources_seen.append(source)
        self._check_loaded(source)
        self._record("get_customer_metrics", args)
        return CustomerMetricsOutput.model_validate(
            self.results["get_customer_metrics"]
        )

    async def search_activity_logs(
        self, args: SearchActivityLogsArgs, source: SourceClaim | None = None
    ) -> ActivityLogsOutput:
        self.sources_seen.append(source)
        self._check_loaded(source)
        self._record("search_activity_logs", args)
        return ActivityLogsOutput.model_validate(self.results["search_activity_logs"])

    async def predict_churn(self, args: PredictChurnArgs) -> PredictChurnOutput:
        self._record("predict_churn", args)
        return PredictChurnOutput.model_validate(self.results["predict_churn"])

    async def retrieve_domain_context(
        self, args: RetrieveDomainContextArgs
    ) -> DomainContextOutput:
        """The real curated content and matcher (pure, no I/O)."""
        self._record("retrieve_domain_context", args)
        return self.context.search(args)

    async def describe_data_source(
        self, source: SourceClaim | None
    ) -> DescribeDataSourceOutput:
        self.sources_seen.append(source)
        self._check_loaded(source)
        self.calls.append(("describe_data_source", {}))
        if self.error is not None:
            raise self.error
        return DescribeDataSourceOutput.model_validate(
            self.results["describe_data_source"]
        )

    async def analyze_metric(
        self, args: AnalyzeMetricArgs, source: SourceClaim | None
    ) -> AnalyzeMetricOutput:
        self.sources_seen.append(source)
        self._check_loaded(source)
        self._record("analyze_metric", args)
        return AnalyzeMetricOutput.model_validate(self.results["analyze_metric"])

    def source_loaded(self, source: SourceClaim) -> bool:
        return (source.id, source.cv, source.mv) in self.loaded

    def source_legacy(self, source: SourceClaim) -> bool | None:
        key = (source.id, source.cv, source.mv)
        if key not in self.loaded:
            return None
        return key in self.legacy

    def _check_loaded(self, source: SourceClaim | None) -> None:
        if source is not None and not self.source_loaded(source):
            raise SourceNotLoaded()

    def _resource(self, uri: str) -> None:
        self.calls.append(("resource", {"uri": uri}))
        if self.error is not None:
            raise self.error

    async def read_postgres_schema(self) -> str:
        self._resource("datamind://schema/postgresql")
        return render_postgres_schema(
            SAMPLE_INFO, self.model.model_version if self.model else None
        )

    async def read_mongo_schema(self) -> str:
        self._resource("datamind://schema/mongodb")
        return render_mongo_schema()

    async def read_model_metadata(self) -> str:
        self._resource("datamind://models/churn/metadata")
        return render_model_metadata(
            public_metadata(self.model.metadata) if self.model else None
        )
