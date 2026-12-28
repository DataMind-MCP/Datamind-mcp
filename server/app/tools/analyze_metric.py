"""``analyze_metric`` (MCP 1.3.0): one aggregate over this conversation's source.

The source is the request's verified ``dms`` claim (D1), never an argument. The
metric, grouping, period, range and filters are compiled into a fixed query
template (``app.semantic``); a combination the source cannot support returns
``available=false`` with a reason and the missing fields, never an estimate.
Aggregates only. Every role may call it.
"""

from __future__ import annotations

from typing import Annotated, Any, Final

from fastmcp import FastMCP
from pydantic import Field

from app.mcp.identity import current_identity
from app.models.contract import (
    AnalyzeMetricArgs,
    AnalyzeMetricOutput,
    CustomerFilters,
    DateRange,
    json_schema,
    omittable,
)
from app.semantic.model import DEFAULT_GROUPS, MAX_GROUPS, GroupBy, Metric, Period
from app.services.runtime import ToolServicesPort
from app.tools._common import READ_ONLY, invoke, supplied

NAME: Final = "analyze_metric"
DESCRIPTION: Final = (
    "Compute one aggregate metric over this conversation's data source, "
    "optionally grouped by period or by a customer attribute and limited to a "
    "date range inside the source's history. When the source cannot support the "
    "request the result has available=false, a reason and the missing data: say "
    "so instead of estimating. Never returns individual customer records."
)


def register(server: FastMCP, services: ToolServicesPort) -> None:
    async def analyze_metric(
        metric: Annotated[Metric, Field(description="The aggregate to compute")],
        group_by: GroupBy = omittable(
            "Group the metric by period or by a customer attribute"
        ),
        period: Period = omittable(
            "Bucket size; required when group_by is period, refused otherwise"
        ),
        date_range: DateRange = omittable(
            "Metric window (inclusive dates), at most 365 days"
        ),
        filters: CustomerFilters = omittable(
            "Exact-match customer filters; whitelisted values only"
        ),
        limit: int = omittable(
            f"Groups returned, 1-{MAX_GROUPS} (default {DEFAULT_GROUPS})",
            ge=1,
            le=MAX_GROUPS,
        ),
    ) -> dict[str, Any]:
        args = AnalyzeMetricArgs.model_validate(
            {
                "metric": metric,
                **supplied(
                    group_by=group_by,
                    period=period,
                    date_range=date_range,
                    filters=filters,
                    limit=limit,
                ),
            }
        )
        source = current_identity().dms
        return await invoke(NAME, lambda: services.analyze_metric(args, source))

    server.tool(
        analyze_metric,
        name=NAME,
        description=DESCRIPTION,
        annotations=READ_ONLY,
        output_schema=json_schema(AnalyzeMetricOutput),
    )
