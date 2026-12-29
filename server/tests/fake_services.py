"""Fake Tool_Services for MCP tests without a database.

Records every call (tool name and the arguments the service received) and
returns contract-valid sample outputs, or raises the configured error.
"""

from __future__ import annotations

import copy
from datetime import date, datetime, timezone
from typing import Any

from app.models.contract import (
    ActivityLogsOutput,
    CustomerMetricsOutput,
    DomainContextOutput,
    GetCustomerMetricsArgs,
    RetrieveDomainContextArgs,
    SearchActivityLogsArgs,
)
from app.repositories.records import DatasetInfo
from app.services.domain_context import DomainContextIndex
from app.services.resources import (
    MODEL_METADATA_NOT_TRAINED,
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
    def __init__(self) -> None:
        self.calls: list[tuple[str, dict[str, Any]]] = []
        self.error: BaseException | None = None
        self.results: dict[str, dict[str, Any]] = copy.deepcopy(SAMPLE_RESULTS)

    def _record(self, tool: str, args: Any) -> None:
        self.calls.append((tool, args.model_dump(mode="json", exclude_unset=True)))
        if self.error is not None:
            raise self.error

    async def get_customer_metrics(
        self, args: GetCustomerMetricsArgs
    ) -> CustomerMetricsOutput:
        self._record("get_customer_metrics", args)
        return CustomerMetricsOutput.model_validate(
            self.results["get_customer_metrics"]
        )

    async def search_activity_logs(
        self, args: SearchActivityLogsArgs
    ) -> ActivityLogsOutput:
        self._record("search_activity_logs", args)
        return ActivityLogsOutput.model_validate(self.results["search_activity_logs"])

    async def retrieve_domain_context(
        self, args: RetrieveDomainContextArgs
    ) -> DomainContextOutput:
        """The real curated content and matcher (pure, no I/O)."""
        self._record("retrieve_domain_context", args)
        return CONTEXT.search(args)

    def _resource(self, uri: str) -> None:
        self.calls.append(("resource", {"uri": uri}))
        if self.error is not None:
            raise self.error

    async def read_postgres_schema(self) -> str:
        self._resource("datamind://schema/postgresql")
        return render_postgres_schema(SAMPLE_INFO)

    async def read_mongo_schema(self) -> str:
        self._resource("datamind://schema/mongodb")
        return render_mongo_schema()

    async def read_model_metadata(self) -> str:
        self._resource("datamind://models/churn/metadata")
        return MODEL_METADATA_NOT_TRAINED
