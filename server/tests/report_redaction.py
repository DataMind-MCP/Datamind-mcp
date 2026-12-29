"""Secret redaction for pytest reports (credential-exposure remediation).

pytest prints fixture values, assertion operands and captured output when a
test fails. Any of these can hold a connection URL. Every report produced in
this test session passes through :func:`redact_report`, which replaces each
registered secret with ``***`` using ``app.security.redaction.redact_text``.

Secrets are registered automatically from the environment (database URL
variables and their passwords) and explicitly with :func:`register_secrets`
(for example by the integration ``targets`` fixture).
"""

from __future__ import annotations

import os
from collections.abc import Iterable
from typing import Any
from urllib.parse import unquote, urlsplit

from app.security.redaction import redact_text

SECRET_VARIABLE_PREFIXES = (
    "DATAMIND_DESTRUCTIVE_TEST_",
    "DATAMIND_TEST_",
    "BUSINESS_DB_",
    "MONGODB_",
    "INTERNAL_SERVICE_SECRET",
)
NOT_SECRET = {"DATAMIND_DESTRUCTIVE_TEST_TARGETS", "MONGODB_DB"}
MIN_SECRET_LENGTH = 4

_secrets: set[str] = set()


def secret_parts(value: str) -> set[str]:
    """The value itself plus the raw and decoded password of a URL."""
    parts = {value}
    try:
        password = urlsplit(value).password
    except ValueError:
        password = None
    if password:
        parts.update({password, unquote(password)})
    return {p for p in parts if len(p) >= MIN_SECRET_LENGTH}


def register_secrets(values: Iterable[str]) -> None:
    for value in values:
        if value:
            _secrets.update(secret_parts(value))


def register_environment() -> None:
    register_secrets(
        value
        for name, value in os.environ.items()
        if name.startswith(SECRET_VARIABLE_PREFIXES) and name not in NOT_SECRET
    )


def known_secrets() -> tuple[str, ...]:
    return tuple(sorted(_secrets, key=len, reverse=True))


def redact(text: str) -> str:
    return redact_text(text, known_secrets())


def redact_report(report: Any) -> None:
    """Replace the failure text and captured sections of a test report."""
    if report.longrepr is not None:
        text = str(report.longrepr)
        cleaned = redact(text)
        if cleaned != text:
            report.longrepr = cleaned
    report.sections = [(title, redact(body)) for title, body in report.sections]
