"""``describe_data_source`` and ``analyze_metric`` for one request (MCP 1.3.0).

The source comes from the verified ``dms`` claim of the request, never from a
tool argument (D1):

* no claim: the internal stores through the built-in internal mapping
  (``customers``, ``subscriptions`` and ``transactions`` in the business
  database, ``activity_events`` in MongoDB), as of the dataset's as-of date;
* a claim: the loaded external source ``(id, cv, mv)`` over one fresh,
  egress-checked connection (:meth:`SourceService.with_source`); an unknown
  claim raises :class:`SourceNotLoaded` and nothing is read.

Every query is a fixed template compiled from the mapping (``app.semantic``);
no model-written SQL or pipeline is run.
"""

from __future__ import annotations

import datetime as dt
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from typing import Any, Final, TypeVar

from app.domain.constants import HISTORY_MONTHS
from app.models.contract import (
    ActivityLogsOutput,
    AnalyzeMetricArgs,
    AnalyzeMetricOutput,
    CustomerMetricsOutput,
    DescribeDataSourceOutput,
)
from app.repositories.connections import DatabaseConnections, run_blocking
from app.repositories.errors import RepositoryValidationError
from app.security.service_token import SourceClaim
from app.semantic.engine import Backend, MongoBackend, PostgresBackend, SemanticSource
from app.semantic.legacy import Bad
from app.services.legacy_profile import LegacySource
from app.semantic.model import MappingDocument, parse_mapping
from app.services.activity import logs_output
from app.services.customers import metrics_result
from app.services.errors import ServiceError, SourceNotLoaded
from app.services.sources import SourceService

T = TypeVar("T")

INTERNAL_LABEL: Final = "DataMind internal dataset"

INTERNAL_MAPPING: Final[dict[str, Any]] = {
    "mappingSchema": 1,
    "asOf": {
        "policy": "request_time",
        "field": None,
        "timeZone": "UTC",
        "timestampFields": ["transaction.occurred_at", "activity_event.occurred_at"],
        "history": {"earliest": None, "latest": None, "maxRangeDays": 365},
    },
    "currency": "USD",
    "concepts": {
        "customer": {
            "relation": {"schema": "public", "name": "customers"},
            "primaryKey": "id",
            "fields": {
                "company_name": {"path": "name", "type": "text"},
                "plan_tier": {"path": "segment", "type": "enum"},
                "industry": {"path": "industry", "type": "enum"},
                "region": {"path": "region", "type": "enum"},
                "status": {"path": "status", "type": "enum"},
                "signup_at": {"path": "created_at", "type": "date"},
                "seats": {"path": "seats", "type": "integer"},
                "churned_at": {"path": "churned_at", "type": "date", "optional": True},
            },
        },
        "subscription": {
            "relation": {"schema": "public", "name": "subscriptions"},
            "primaryKey": "id",
            "relationships": {"customer": {"path": "customer_id"}},
            "fields": {
                "monthly_price": {"path": "monthly_price", "type": "money"},
                "start_at": {"path": "start_date", "type": "date"},
                "end_at": {"path": "end_date", "type": "date", "optional": True},
                "status": {"path": "status", "type": "enum"},
                "term_months": {"path": "term_months", "type": "integer"},
                "subscription_type": {"path": "subscription_type", "type": "enum"},
            },
        },
        "transaction": {
            "relation": {"schema": "public", "name": "transactions"},
            "primaryKey": "id",
            "relationships": {"customer": {"path": "customer_id"}},
            "fields": {
                "amount": {"path": "amount", "type": "money"},
                "occurred_at": {"path": "transaction_date", "type": "timestamp"},
                "status": {"path": "transaction_status", "type": "enum"},
                "subscription_id": {"path": "subscription_id", "type": "id"},
            },
        },
        "activity_event": {
            "relation": {"schema": None, "name": "activity_events"},
            "primaryKey": "event_id",
            "relationships": {"customer": {"path": "user_id"}},
            "fields": {
                "event_type": {"path": "event_type", "type": "enum"},
                "occurred_at": {"path": "timestamp", "type": "timestamp"},
            },
        },
    },
}


def history_start(as_of_date: dt.date) -> dt.date:
    """First day of the history: HISTORY_MONTHS months before the as-of month."""
    months = as_of_date.year * 12 + (as_of_date.month - 1) - HISTORY_MONTHS
    return dt.date(months // 12, months % 12 + 1, 1)


def internal_mapping(as_of_date: dt.date) -> MappingDocument:
    """The built-in mapping, with the dataset's history boundaries (EDS-3)."""
    data = {
        **INTERNAL_MAPPING,
        "asOf": {
            **INTERNAL_MAPPING["asOf"],
            "history": {
                **INTERNAL_MAPPING["asOf"]["history"],
                "earliest": history_start(as_of_date).isoformat(),
                "latest": as_of_date.isoformat(),
            },
        },
    }
    return parse_mapping(data)


def end_of_day(day: dt.date) -> dt.datetime:
    return dt.datetime.combine(day, dt.time(23, 59, 59), tzinfo=dt.timezone.utc)


@dataclass(frozen=True)
class SemanticTools:
    connections: DatabaseConnections
    as_of_date: Callable[[], dt.date]
    sources: SourceService
    budget_s: float
    query_timeout_ms: int

    def _internal(self, work: Callable[[SemanticSource], T]) -> T:
        pool = self.connections.postgres
        mongo = self.connections.mongo
        if pool is None or mongo is None:
            raise ServiceError("unavailable")
        as_of_date = self.as_of_date()
        pg = PostgresBackend(
            connection=pool.connection, timeout_ms=self.query_timeout_ms
        )
        activity = MongoBackend(
            client=mongo,
            database=self.connections.mongo_db_name,
            timeout_ms=self.query_timeout_ms,
        )
        backends: dict[str, Backend] = {
            "customer": pg,
            "subscription": pg,
            "transaction": pg,
            "activity_event": activity,
        }
        source = SemanticSource(
            kind="internal",
            label=INTERNAL_LABEL,
            mapping=internal_mapping(as_of_date),
            mapping_version=None,
            backends=backends,
            as_of=lambda: end_of_day(as_of_date),
            as_of_policy="dataset",
        )
        return work(source)

    async def _run(
        self, claim: SourceClaim | None, work: Callable[[SemanticSource], T]
    ) -> T:
        if claim is not None:
            return await self.sources.with_source((claim.id, claim.cv, claim.mv), work)
        try:
            return await run_blocking(lambda: self._internal(work), self.budget_s)
        except TimeoutError:
            raise ServiceError("timeout") from None

    async def describe(self, claim: SourceClaim | None) -> DescribeDataSourceOutput:
        return await self._run(claim, lambda source: source.describe())

    async def analyze(
        self, args: AnalyzeMetricArgs, claim: SourceClaim | None
    ) -> AnalyzeMetricOutput:
        return await self._run(claim, lambda source: source.analyze(args))

    def is_loaded(self, claim: SourceClaim) -> bool:
        return self.sources.is_loaded((claim.id, claim.cv, claim.mv))

    def legacy(self, claim: SourceClaim) -> bool | None:
        """Legacy_Profile of the bound source; None when it is not loaded."""
        return self.sources.legacy((claim.id, claim.cv, claim.mv))

    # --- Legacy_Profile (P9-21): the original tools over the bound source ------

    async def _legacy(self, claim: SourceClaim, work: Callable[[LegacySource], T]) -> T:
        state = self.legacy(claim)
        if state is None:
            raise SourceNotLoaded()
        if not state:
            # The middleware refuses these calls first; never read internal data.
            raise ServiceError("unavailable")

        def run(source: SemanticSource) -> T:
            legacy = LegacySource(source.mapping, source.backends, source.as_of)
            try:
                return work(legacy)
            except Bad:
                raise ServiceError("database_error") from None
            except RepositoryValidationError as exc:
                raise ServiceError("validation", exc.field) from None

        return await self.sources.with_source((claim.id, claim.cv, claim.mv), run)

    async def legacy_customer_metrics(
        self,
        claim: SourceClaim,
        *,
        filter_params: Mapping[str, object] | None,
        date_range: Mapping[str, object] | None,
        limit: int | None,
    ) -> CustomerMetricsOutput:
        return await self._legacy(
            claim,
            lambda legacy: metrics_result(
                legacy.customer_page(
                    filter_params=filter_params, date_range=date_range, limit=limit
                )
            ).output,
        )

    async def legacy_activity_logs(
        self, claim: SourceClaim, arguments: Mapping[str, object]
    ) -> ActivityLogsOutput:
        return await self._legacy(
            claim,
            lambda legacy: logs_output(
                arguments["customer_id"], legacy.activity_page(arguments)
            ),
        )
