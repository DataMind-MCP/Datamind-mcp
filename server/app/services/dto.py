"""Contract v1.1.0 output DTOs (design 12.2), re-exported from ``app.models.contract``.

The single definition of every contract shape lives in ``app.models.contract``
(Phase 4 UI-3). This module keeps the Phase 3 import path for the services and
their tests. Field sets equal the contract objects exactly
(``tests/test_contract_dto_keys.py`` reads the frozen contract JSON). There is no
``churn_risk_source`` field: the source is returned beside the DTO (FC-01 is not
approved).
"""

from __future__ import annotations

from app.models.contract import (
    ActivityEventDTO,
    ActivityEventType,
    ActivityLogsOutput,
    ChurnRisk,
    CustomerDTO,
    CustomerFilters,
    CustomerMetricsOutput,
    CustomerStatus,
    DateRange,
    DateRangeDTO,
    Industry,
    MetadataValue,
    PlanTier,
    Region,
    SummaryDTO,
)

__all__ = [
    "ActivityEventDTO",
    "ActivityEventType",
    "ActivityLogsOutput",
    "ChurnRisk",
    "CustomerDTO",
    "CustomerFilters",
    "CustomerMetricsOutput",
    "CustomerStatus",
    "DateRange",
    "DateRangeDTO",
    "Industry",
    "MetadataValue",
    "PlanTier",
    "Region",
    "SummaryDTO",
]
