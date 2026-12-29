"""The three read-only MCP resources of D4 (P4-05).

Exactly these URIs, with the D4 MIME types; ``datamind://business/rules`` is
not exposed (FC-02 not approved). Every read needs a verified identity whose role
may read resources (all three roles, OD-8), checked by the contract middleware.
A failure returns a fixed message and no partial content.
"""

from __future__ import annotations

import logging
from collections.abc import Awaitable, Callable
from typing import Final

from fastmcp import FastMCP
from fastmcp.exceptions import ResourceError

from app.mcp.identity import current_correlation_id
from app.services.errors import ServiceError
from app.services.runtime import ToolServicesPort

logger = logging.getLogger(__name__)

POSTGRES_SCHEMA_URI: Final = "datamind://schema/postgresql"
MONGO_SCHEMA_URI: Final = "datamind://schema/mongodb"
MODEL_METADATA_URI: Final = "datamind://models/churn/metadata"
REGISTERED_RESOURCES: Final = (
    POSTGRES_SCHEMA_URI,
    MONGO_SCHEMA_URI,
    MODEL_METADATA_URI,
)
UNAVAILABLE: Final = "Resource unavailable"


async def _read(uri: str, read: Callable[[], Awaitable[str]]) -> str:
    try:
        return await read()
    except ServiceError as exc:
        logger.error(
            "Resource %s unavailable: %s (correlation %s)",
            uri,
            exc.category,
            current_correlation_id(),
        )
        raise ResourceError(UNAVAILABLE) from None
    except Exception as exc:
        logger.error(
            "Resource %s failed: %s (correlation %s)",
            uri,
            type(exc).__name__,
            current_correlation_id(),
        )
        raise ResourceError(UNAVAILABLE) from None


def register_resources(server: FastMCP, services: ToolServicesPort) -> None:
    @server.resource(
        POSTGRES_SCHEMA_URI,
        name="postgresql-schema",
        description=(
            "Business fields exposed by the tools, allowed filter values, derived "
            "field rules, the dataset as-of date and the active churn_risk source."
        ),
        mime_type="text/markdown",
    )
    async def postgres_schema() -> str:
        return await _read(POSTGRES_SCHEMA_URI, services.read_postgres_schema)

    @server.resource(
        MONGO_SCHEMA_URI,
        name="mongodb-schema",
        description=(
            "Activity event fields, the nine event types, metadata keys per type, "
            "timestamp rules and the user_id to customer_id mapping."
        ),
        mime_type="text/markdown",
    )
    async def mongo_schema() -> str:
        return await _read(MONGO_SCHEMA_URI, services.read_mongo_schema)

    @server.resource(
        MODEL_METADATA_URI,
        name="churn-model-metadata",
        description=(
            "Churn model metadata: the active model's public metadata (synthetic "
            "data), or status not_trained when no model is active."
        ),
        mime_type="application/json",
    )
    async def model_metadata() -> str:
        return await _read(MODEL_METADATA_URI, services.read_model_metadata)
