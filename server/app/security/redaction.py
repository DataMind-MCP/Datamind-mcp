"""Helpers that keep secrets and database credentials out of logs and messages."""

import logging
import re
from collections.abc import Iterable
from urllib.parse import urlsplit

REDACTED = "***"

# scheme://user:password@host  ->  scheme://***@host
_URL_CREDENTIALS = re.compile(r"(?P<scheme>[A-Za-z][A-Za-z0-9+.\-]*://)[^/\s@]+@")


def redact_text(text: str, secrets: Iterable[str] = ()) -> str:
    """Hide known secret values and URL credentials in ``text``."""
    for secret in secrets:
        if secret:
            text = text.replace(secret, REDACTED)
    return _URL_CREDENTIALS.sub(rf"\g<scheme>{REDACTED}@", text)


def safe_url(url: str) -> str:
    """Return ``scheme://host[:port][/path]`` without credentials or query string.

    Safe to log. Never raises: an unparsable value is reported as ``<invalid>``.
    """
    try:
        parts = urlsplit(url)
    except ValueError:
        return "<invalid>"
    hosts = parts.netloc.rpartition("@")[2]
    if not parts.scheme or not hosts:
        return "<invalid>"
    return f"{parts.scheme}://{hosts}{parts.path}"


class RedactingFormatter(logging.Formatter):
    """Formatter that also redacts tracebacks and any text added by other filters."""

    def __init__(self, fmt: str, secrets: Iterable[str] = ()) -> None:
        super().__init__(fmt)
        self._secrets = tuple(secret for secret in secrets if secret)

    def format(self, record: logging.LogRecord) -> str:
        return redact_text(super().format(record), self._secrets)


class RedactingFilter(logging.Filter):
    """Logging filter that applies :func:`redact_text` to every record."""

    def __init__(self, secrets: Iterable[str] = ()) -> None:
        super().__init__()
        self._secrets = tuple(secret for secret in secrets if secret)

    def filter(self, record: logging.LogRecord) -> bool:
        record.msg = redact_text(record.getMessage(), self._secrets)
        record.args = None
        return True
