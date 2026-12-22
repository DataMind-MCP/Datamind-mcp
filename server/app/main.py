"""Application factory. The thin entry point is ``server/main.py``."""

import logging

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app import __version__
from app.api.health import router as health_router
from app.config.log_config import configure_logging
from app.config.settings import Settings, load_settings

logger = logging.getLogger(__name__)


def create_app(settings: Settings | None = None) -> FastAPI:
    """Build the FastAPI application.

    Raises :class:`~app.config.settings.ConfigurationError` when the configuration
    is missing or malformed, so a misconfigured service never starts.
    """
    settings = settings or load_settings()
    configure_logging(settings)

    application = FastAPI(
        title="DataMind MCP Server",
        version=__version__,
        # Interactive docs are a development aid only.
        docs_url=None if settings.is_production else "/docs",
        redoc_url=None,
        openapi_url=None if settings.is_production else "/openapi.json",
    )
    application.state.settings = settings

    if settings.cors_origins:
        application.add_middleware(
            CORSMiddleware,
            allow_origins=list(settings.cors_origins),
            allow_methods=["GET", "POST", "DELETE", "OPTIONS"],
            allow_headers=["Authorization", "Content-Type", "X-Correlation-ID"],
            allow_credentials=False,
        )

    application.include_router(health_router)

    logger.info("Configuration loaded: %s", settings.safe_summary())
    return application
