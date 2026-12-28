"""Activity_Service (design 12.4, Req 23).

Owns the ``user_id`` to ``customer_id`` mapping. Gets the As_Of_Date from the
Metadata_Repository and never from a token: no parameter carries a token,
``sub``, role or user context. ``returned`` is ``len(events)``; ``event_counts``
covers every matching event. A ``Decimal`` metadata value becomes a JSON
number (``float``) here and only here.
"""

from __future__ import annotations

from collections.abc import Mapping
from decimal import Decimal
from typing import Protocol

from pydantic import ValidationError

from app.domain.formats import fmt_ts
from app.repositories.errors import RepositoryError, RepositoryValidationError
from app.repositories.records import ActivityPage, DatasetInfo
from app.services.dto import ActivityEventDTO, ActivityLogsOutput, MetadataValue
from app.services.errors import ServiceError, from_repository


class MetadataReader(Protocol):
    def get_dataset_info(self) -> DatasetInfo: ...


class ActivityReader(Protocol):
    def search(self, arguments: Mapping[str, object]) -> ActivityPage: ...


def _wire(value: object) -> MetadataValue:
    if isinstance(value, Decimal):
        return float(value)
    if value is None or isinstance(value, (str, bool, int, float)):
        return value
    raise ServiceError("internal")


class ActivityService:
    def __init__(self, metadata: MetadataReader, activity: ActivityReader) -> None:
        self._metadata = metadata
        self._activity = activity

    def search_activity_logs(
        self,
        *,
        user_id: object,
        event_types: object = None,
        timestamp_range: object = None,
        limit: object = None,
    ) -> ActivityLogsOutput:
        try:
            info = self._metadata.get_dataset_info()
            arguments: dict[str, object] = {
                "customer_id": user_id,
                "as_of_date": info.as_of_date,
            }
            for key, value in (
                ("event_types", event_types),
                ("timestamp_range", timestamp_range),
                ("limit", limit),
            ):
                if value is not None:
                    arguments[key] = value
            page = self._activity.search(arguments)
        except (RepositoryError, RepositoryValidationError) as exc:
            raise from_repository(exc) from None
        return logs_output(user_id, page)


def logs_output(user_id: object, page: ActivityPage) -> ActivityLogsOutput:
    """Shape one repository page into the contract result (also Legacy_Profile)."""
    if isinstance(user_id, str) and any(r.customer_id != user_id for r in page.events):
        raise ServiceError("internal")
    try:
        events = [
            ActivityEventDTO(
                user_id=r.customer_id,
                event_type=r.event_type,  # type: ignore[arg-type]
                timestamp=fmt_ts(r.timestamp),
                metadata={k: _wire(v) for k, v in r.metadata.items()},
            )
            for r in page.events
        ]
        return ActivityLogsOutput(
            user_id=str(user_id),
            returned=len(events),
            event_counts=dict(page.event_counts),  # type: ignore[arg-type]
            events=events,
        )
    except ValidationError:
        raise ServiceError("internal") from None
