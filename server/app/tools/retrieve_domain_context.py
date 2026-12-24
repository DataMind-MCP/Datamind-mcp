"""``retrieve_domain_context`` (P4-04): approved business definitions (D4).

Matches come only from the curated files in ``app/domain_context/`` through the
deterministic matcher of ``app.services.domain_context``. Every role may call it
(D1). The churn topic describes Rule_V1 as an operational business rule and
states that no trained churn model is available in this version (OD-4, UI-5).
"""

from __future__ import annotations

from typing import Annotated, Any, Final

from fastmcp import FastMCP
from pydantic import Field

from app.models.contract import (
    MAX_QUERY_CHARS,
    DomainContextOutput,
    DomainTopic,
    RetrieveDomainContextArgs,
    json_schema,
    omittable,
)
from app.services.runtime import ToolServicesPort
from app.tools._common import READ_ONLY, invoke, supplied

NAME: Final = "retrieve_domain_context"
DESCRIPTION: Final = (
    "Business definitions: churn risk bands, schema fields, metric definitions "
    "and guardrails."
)


def register(server: FastMCP, services: ToolServicesPort) -> None:
    async def retrieve_domain_context(
        query: Annotated[
            str,
            Field(
                min_length=1,
                max_length=MAX_QUERY_CHARS,
                description="What to look up, in plain words",
            ),
        ],
        topic: DomainTopic = omittable(),
    ) -> dict[str, Any]:
        args = RetrieveDomainContextArgs.model_validate(
            {"query": query, **supplied(topic=topic)}
        )
        return await invoke(NAME, lambda: services.retrieve_domain_context(args))

    server.tool(
        retrieve_domain_context,
        name=NAME,
        description=DESCRIPTION,
        annotations=READ_ONLY,
        output_schema=json_schema(DomainContextOutput),
    )
