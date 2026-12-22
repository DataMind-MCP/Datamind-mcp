"""Application factory. The thin entry point is ``server/main.py``."""

import logging

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app import __version__
from app.api.health import router as health_router
from app.config.log_config import configure_logging
from app.config.settings import Settings, load_settings
from app.mcp.server import MCP_PATH, build_mcp_http_app, build_mcp_server

logger = logging.getLogger(__name__)

# Headers the MCP Streamable HTTP transport needs if a browser ever calls it.
MCP_REQUEST_HEADERS = ["Mcp-Session-Id", "Mcp-Protocol-Version", "Last-Event-ID"]


def create_app(settings: Settings | None = None) -> FastAPI:
    """Build the FastAPI application with the MCP endpoint mounted at ``/mcp``.

    Raises :class:`~app.config.settings.ConfigurationError` when the configuration
    is missing or malformed, so a misconfigured service never starts.
    """
    settings = settings or load_settings()
    configure_logging(settings)

    mcp_server = build_mcp_server()
    mcp_app = build_mcp_http_app(mcp_server)

    application = FastAPI(
        title="DataMind MCP Server",
        version=__version__,
        # The MCP session manager must run for the lifetime of the application.
        lifespan=mcp_app.lifespan,
        # Interactive docs are a development aid only.
        docs_url=None if settings.is_production else "/docs",
        redoc_url=None,
        openapi_url=None if settings.is_production else "/openapi.json",
    )
    application.state.settings = settings
    application.state.mcp_server = mcp_server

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

    # Explicit routes first; the MCP app is mounted last and serves only MCP_PATH.
    application.include_router(health_router)
    application.mount("/", mcp_app)

    logger.info(
        "Configuration loaded: %s; MCP endpoint at %s",
        settings.safe_summary(),
        MCP_PATH,
    )
    return application
