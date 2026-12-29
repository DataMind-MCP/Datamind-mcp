"""``search_activity_logs`` (P4-03): one account's activity events from MongoDB.

The wire ``user_id`` is the business customer id (D5); the Phase 3
Activity_Service maps it to ``customer_id`` and back, orders events newest
first with UTC ``Z`` timestamps, counts every matching event in
``event_counts``, and never returns ``event_id`` (D6). The token ``sub`` is
never a data filter. VIEWER is refused by the middleware before this runs (D1).
"""

from __future__ import annotations

from typing import Annotated, Any, Final

from fastmcp import FastMCP
from pydantic import Field

from app.mcp.identity import current_identity
from app.models.contract import (
    ActivityEventType,
    ActivityLogsOutput,
    EntityId,
    Limit,
    SearchActivityLogsArgs,
    TimestampRange,
    json_schema,
    omittable,
)
from app.services.runtime import ToolServicesPort
from app.tools._common import READ_ONLY, invoke, supplied

NAME: Final = "search_activity_logs"
DESCRIPTION: Final = (
    "Recent activity events (logins, page views, exports, support tickets...) "
    "for one account, from MongoDB."
)


def register(server: FastMCP, services: ToolServicesPort) -> None:
    async def search_activity_logs(
        user_id: Annotated[
            EntityId, Field(description="Account id, for example CUST-0001")
        ],
        event_types: list[ActivityEventType] = omittable(min_length=1, max_length=9),
        timestamp_range: TimestampRange = omittable(),
        limit: Limit = omittable("Events returned, 1-50 (default 50)"),
    ) -> dict[str, Any]:
        args = SearchActivityLogsArgs.model_validate(
            {
                "user_id": user_id,
                **supplied(
                    event_types=event_types,
                    timestamp_range=timestamp_range,
                    limit=limit,
                ),
            }
        )
        # A bound request reaches here only with Legacy_Profile (P9-21).
        source = current_identity().dms
        return await invoke(NAME, lambda: services.search_activity_logs(args, source))

    server.tool(
        search_activity_logs,
        name=NAME,
        description=DESCRIPTION,
        annotations=READ_ONLY,
        output_schema=json_schema(ActivityLogsOutput),
    )
