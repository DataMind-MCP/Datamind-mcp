"""Application factory. The thin entry point is ``server/main.py``."""

import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastmcp import FastMCP

from app import __version__
from app.api.health import router as health_router
from app.api.internal import install as install_internal_api
from app.api.sources import install as install_source_api
from app.config.log_config import configure_logging
from app.config.settings import Settings, load_settings
from app.mcp.server import MCP_PATH, build_contract_server, build_mcp_http_app
from app.repositories.connections import DatabaseConnections
from app.security.guard import ServiceTokenGuard
from app.security.service_token import ReplayGuard, ServiceTokenVerifier
from app.services.internal_api import build_internal_service
from app.services.runtime import build_tool_services, call_budget_s
from app.services.loaded_sources import LoadedSources
from app.services.sources import SourceService


def build_source_service(settings: Settings) -> SourceService:
    return SourceService(
        policy=settings.egress_policy,
        keyring=settings.source_keyring(),
        ca_dir=settings.data_source_ca_bundle_dir,
        loaded=LoadedSources(max_loaded=settings.data_source_max_loaded),
    )


logger = logging.getLogger(__name__)

# The longest internal REST call (analytics overview): dataset_metadata, four
# business statements and one activity aggregation.
INTERNAL_STATEMENTS = 6

# Headers the MCP Streamable HTTP transport needs if a browser ever calls it.
MCP_REQUEST_HEADERS = ["Mcp-Session-Id", "Mcp-Protocol-Version", "Last-Event-ID"]


def create_app(
    settings: Settings | None = None, mcp_server: FastMCP | None = None
) -> FastAPI:
    """Build the FastAPI application with the guarded MCP endpoint at ``/mcp``.

    ``mcp_server`` lets tests pass a server with extra test-only tools.
    Raises :class:`~app.config.settings.ConfigurationError` when the configuration
    is missing or malformed, so a misconfigured service never starts.
    """
    settings = settings or load_settings()
    configure_logging(settings)

    # One set of connections for the process (P3-08); the tools read through the
    # services composed on it (Phase 4, design 4.2).
    connections = DatabaseConnections(settings)
    # External Data Sources Extension: source operations for the Host registry
    # and the loaded-source registry the semantic tools read per request.
    # Python alone holds DATA_SOURCE_MASTER_KEYS; without them sealing and
    # opening fail closed with SOURCE_STORAGE_UNAVAILABLE.
    source_service = build_source_service(settings)
    tool_services = build_tool_services(connections, settings, sources=source_service)

    mcp_server = mcp_server or build_contract_server(tool_services)
    mcp_app = build_mcp_http_app(mcp_server)
    verifier = ServiceTokenVerifier(
        settings.internal_service_secret.get_secret_value(),
        replay_guard=ReplayGuard(),
    )

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        # Pools open once at start-up and close at shutdown (P3-08). Opening never
        # waits for a database, so an outage cannot stop the service starting.
        connections.open()
        try:
            # The MCP session manager must run for the lifetime of the application.
            async with mcp_app.lifespan(app):
                yield
        finally:
            connections.close()

    application = FastAPI(
        title="DataMind MCP Server",
        version=__version__,
        lifespan=lifespan,
        # Interactive docs are a development aid only.
        docs_url=None if settings.is_production else "/docs",
        redoc_url=None,
        openapi_url=None if settings.is_production else "/openapi.json",
    )
    application.state.settings = settings
    application.state.mcp_server = mcp_server
    application.state.connections = connections
    application.state.tool_services = tool_services

    if settings.cors_origins:
        application.add_middleware(
            CORSMiddleware,
            allow_origins=list(settings.cors_origins),
            allow_methods=["GET", "POST", "DELETE", "OPTIONS"],
            allow_headers=[
                "Authorization",
                "Content-Type",
                "X-Correlation-ID",
                *MCP_REQUEST_HEADERS,
            ],
            expose_headers=["Mcp-Session-Id"],
            allow_credentials=False,
        )

    # Explicit routes first. The MCP app is mounted last; every request to
    # MCP_PATH must carry a valid Host service token (P2-06).
    application.include_router(health_router)
    # Internal REST for the Host dashboard (P6-04): same service token and
    # replay guard as /mcp, checked per request by the router.
    install_internal_api(
        application,
        build_internal_service(
            connections,
            metadata=tool_services.metadata,
            prediction=tool_services.prediction,
            budget_s=call_budget_s(settings, INTERNAL_STATEMENTS),
            prediction_budget_s=tool_services.prediction_budget_s,
            query_timeout_ms=settings.db_query_timeout_ms,
        ),
        verifier,
    )
    install_source_api(application, source_service)
    application.mount("/", ServiceTokenGuard(mcp_app, verifier, MCP_PATH))

    logger.info(
        "Configuration loaded: %s; MCP endpoint at %s (service token required)",
        settings.safe_summary(),
        MCP_PATH,
    )
    return application
