"""``describe_data_source`` (MCP 1.3.0): the source of this conversation.

No arguments: the source is the request's verified ``dms`` claim (D1), absent
for the internal dataset. The result holds business names, capabilities, the
as-of time and history boundaries only; never a source id, host or physical
name. Every role may call it.
"""

from __future__ import annotations

from typing import Any, Final

from fastmcp import FastMCP

from app.mcp.identity import current_identity
from app.models.contract import DescribeDataSourceOutput, json_schema
from app.services.runtime import ToolServicesPort
from app.tools._common import READ_ONLY, invoke

NAME: Final = "describe_data_source"
DESCRIPTION: Final = (
    "Describe the data source of this conversation: DataMind's internal dataset "
    "or an external source, its as-of time, time zone and history boundaries, "
    "which analyses are available and which data is missing. Call it before "
    "answering questions about revenue, trends or segments, or when a question "
    "may not be supported. Takes no arguments; the Host fixes the source for the "
    "conversation."
)


def register(server: FastMCP, services: ToolServicesPort) -> None:
    async def describe_data_source() -> dict[str, Any]:
        source = current_identity().dms
        return await invoke(NAME, lambda: services.describe_data_source(source))

    server.tool(
        describe_data_source,
        name=NAME,
        description=DESCRIPTION,
        annotations=READ_ONLY,
        output_schema=json_schema(DescribeDataSourceOutput),
    )
