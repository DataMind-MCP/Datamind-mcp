"""Logging setup. Every line is redacted before it is written."""

import logging
import sys
from typing import TextIO

from app.config.settings import Settings
from app.security.redaction import RedactingFilter, RedactingFormatter

APP_LOGGER = "app"
DRIVER_LOGGERS = ("psycopg", "pymongo")
_HANDLER_MARK = "_datamind_handler"
LOG_FORMAT = "%(asctime)s %(levelname)s %(name)s: %(message)s"


def configure_logging(settings: Settings, stream: TextIO | None = None) -> None:
    """Attach one redacting handler to the ``app`` logger (safe to call twice)."""
    logger = logging.getLogger(APP_LOGGER)
    for handler in list(logger.handlers):
        if getattr(handler, _HANDLER_MARK, False):
            logger.removeHandler(handler)

    secrets = settings.secret_values()
    handler = logging.StreamHandler(stream or sys.stderr)
    setattr(handler, _HANDLER_MARK, True)
    handler.setFormatter(RedactingFormatter(LOG_FORMAT, secrets))
    handler.addFilter(RedactingFilter(secrets))

    logger.addHandler(handler)
    logger.setLevel(settings.log_level)
    logger.propagate = False

    # Driver loggers (connection errors, pool warnings) go through the same
    # redaction, at WARNING or above.
    driver_level = max(logging.getLevelName(settings.log_level), logging.WARNING)
    for name in DRIVER_LOGGERS:
        driver = logging.getLogger(name)
        for existing in list(driver.handlers):
            if getattr(existing, _HANDLER_MARK, False):
                driver.removeHandler(existing)
        driver.addHandler(handler)
        driver.setLevel(driver_level)
        driver.propagate = False
