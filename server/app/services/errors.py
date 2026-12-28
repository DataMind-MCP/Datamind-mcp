"""Service errors (design 12.5). Category and field name only, never a value."""

from __future__ import annotations

from typing import Literal

from app.repositories.errors import RepositoryError, RepositoryValidationError

ServiceErrorCategory = Literal[
    "validation",
    "no_dataset",
    "not_configured",
    "timeout",
    "unavailable",
    "database_error",
    "internal",
]


class ServiceError(Exception):
    def __init__(
        self, category: ServiceErrorCategory, field: str | None = None
    ) -> None:
        super().__init__(category if field is None else f"{category}: {field}")
        self.category: ServiceErrorCategory = category
        self.field = field

    def __str__(self) -> str:
        return self.category if not self.field else f"{self.category}: {self.field}"


def from_repository(exc: Exception) -> ServiceError:
    if isinstance(exc, RepositoryValidationError):
        return ServiceError("validation", exc.field)
    if isinstance(exc, RepositoryError):
        return ServiceError(exc.kind)
    return ServiceError("internal")


class SourceNotLoaded(Exception):
    """A verified ``dms`` names ``(id, cv, mv)`` this process has not loaded.

    Internal API: 503 ``SOURCE_NOT_LOADED``; MCP: ``TOOL_FAILED`` with the fixed
    message "The data source is not loaded" (MCP 1.3.0). Nothing is read.
    """
