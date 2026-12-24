"""Fake Tool_Services for MCP tests without a database.

Records every call (tool name and the arguments the service received) and
returns contract-valid sample outputs, or raises the configured error.
"""

from __future__ import annotations

import copy
from typing import Any

from app.models.contract import (
    ActivityLogsOutput,
    CustomerMetricsOutput,
    DomainContextOutput,
    GetCustomerMetricsArgs,
    RetrieveDomainContextArgs,
    SearchActivityLogsArgs,
)
from app.services.domain_context import DomainContextIndex
from tests.test_contract_models import SAMPLE_RESULTS

CONTEXT = DomainContextIndex.load()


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
