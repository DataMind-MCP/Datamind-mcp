"""Activity_Repository: validated, read-only MongoDB queries (design 11.4).

One entry point takes a single mapping so unknown keys are detectable. The
filter is built only from validated values and constant operator names, on the
fixed fields ``customer_id``, ``event_type`` and ``timestamp``; no field path
is ever built from a metadata key. Reads only, as the activity reader.
"""

from __future__ import annotations

import base64
import json
import re
from collections.abc import Mapping, Sequence
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from typing import Any, Final

from bson.decimal128 import Decimal128
from pymongo.errors import PyMongoError

from app.domain.constants import (
    DEFAULT_ACTIVITY_LIMIT,
    ENTITY_ID_PATTERN,
    EVENT_TYPES,
    MAX_TOOL_LIMIT,
    TIMESTAMP_PATTERN,
)
from app.repositories.connections import DatabaseConnections
from app.repositories.errors import (
    RepositoryError,
    RepositoryValidationError,
    mongo_error,
)
from app.repositories.records import ActivityPage, ActivityRecord

COLLECTION: Final = "activity_events"
ALLOWED_KEYS: Final = frozenset(
    {"customer_id", "event_types", "timestamp_range", "limit", "as_of_date"}
)
RANGE_KEYS: Final = frozenset({"start", "end"})
_ENTITY: Final = re.compile(ENTITY_ID_PATTERN[1:-1])
_TS_CONTRACT: Final = re.compile(TIMESTAMP_PATTERN[1:-1])
_TS_PARTS: Final = re.compile(
    r"(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?"
    r"(Z|[+-]\d{2}:\d{2})?"
)
PROJECTION: Final = {
    "_id": 0,
    "customer_id": 1,
    "event_type": 1,
    "timestamp": 1,
    "metadata": 1,
}
DEFAULT_TIMEOUT_MS: Final = 5000


def parse_bound(value: object, field: str, *, is_start: bool) -> datetime:
    """A contract timestamp to an aware UTC datetime at millisecond precision.

    No offset means UTC. Sub-millisecond digits round a start up and an end
    down, so exactly the stored millisecond values inside the range match.
    """
    if type(value) is not str or not _TS_CONTRACT.fullmatch(str(value)):
        raise RepositoryValidationError(field)
    parts = _TS_PARTS.fullmatch(str(value))
    if parts is None:
        raise RepositoryValidationError(field)
    year, month, day, hour, minute = (int(parts.group(i)) for i in range(1, 6))
    second = int(parts.group(6) or 0)
    fraction = parts.group(7) or ""
    offset = parts.group(8)
    ms = int((fraction + "000")[:3])
    residue = fraction[3:].strip("0")
    try:
        result = datetime(year, month, day, hour, minute, second, tzinfo=timezone.utc)
    except ValueError:
        raise RepositoryValidationError(field) from None
    result += timedelta(milliseconds=ms)
    if residue and is_start:
        result += timedelta(milliseconds=1)
    if offset and offset != "Z":
        sign = 1 if offset[0] == "+" else -1
        delta = timedelta(hours=int(offset[1:3]), minutes=int(offset[4:6]))
        result -= sign * delta
    return result


def validate(arguments: object) -> dict[str, Any]:
    if not isinstance(arguments, Mapping):
        raise RepositoryValidationError("arguments")
    for key in arguments:
        if key not in ALLOWED_KEYS:
            raise RepositoryValidationError(
                str(key) if type(key) is str else "arguments"
            )
    customer_id = arguments.get("customer_id")
    if type(customer_id) is not str or not _ENTITY.fullmatch(str(customer_id)):
        raise RepositoryValidationError("customer_id")
    as_of = arguments.get("as_of_date")
    if isinstance(as_of, datetime) or not isinstance(as_of, date):
        raise RepositoryValidationError("as_of_date")
    event_types: list[str] | None = None
    if "event_types" in arguments and arguments["event_types"] is not None:
        raw = arguments["event_types"]
        if not isinstance(raw, (list, tuple)) or not 1 <= len(raw) <= len(EVENT_TYPES):
            raise RepositoryValidationError("event_types")
        event_types = []
        for item in raw:
            if type(item) is not str or item not in EVENT_TYPES:
                raise RepositoryValidationError("event_types")
            if item not in event_types:
                event_types.append(item)
    start = end = None
    window = arguments.get("timestamp_range")
    if window is not None and not isinstance(window, Mapping):
        raise RepositoryValidationError("timestamp_range")
    # ``{}`` has no bound, so it is the same as no range: full history up to the
    # As_Of_Date (D6, Phase 4 UI-2). A supplied bound is honoured on its own.
    has_range = isinstance(window, Mapping) and len(window) > 0
    if isinstance(window, Mapping) and has_range:
        for key in window:
            if key not in RANGE_KEYS:
                raise RepositoryValidationError("timestamp_range")
        if "start" in window:
            start = parse_bound(window["start"], "timestamp_range.start", is_start=True)
        if "end" in window:
            end = parse_bound(window["end"], "timestamp_range.end", is_start=False)
        if start is not None and end is not None and start > end:
            raise RepositoryValidationError("timestamp_range")
    limit = arguments.get("limit", DEFAULT_ACTIVITY_LIMIT)
    if limit is None:
        limit = DEFAULT_ACTIVITY_LIMIT
    if type(limit) is not int or not 1 <= limit <= MAX_TOOL_LIMIT:
        raise RepositoryValidationError("limit")
    return {
        "customer_id": customer_id,
        "event_types": event_types,
        "start": start,
        "end": end,
        "has_range": has_range,
        "limit": limit,
        "as_of": as_of,
    }


def build_filter(v: Mapping[str, Any]) -> dict[str, Any]:
    flt: dict[str, Any] = {"customer_id": v["customer_id"]}
    if v["event_types"] is not None:
        flt["event_type"] = {"$in": list(v["event_types"])}
    ts: dict[str, datetime] = {}
    if v["start"] is not None:
        ts["$gte"] = v["start"]
    if v["end"] is not None:
        ts["$lte"] = v["end"]
    if not v["has_range"]:
        a: date = v["as_of"]
        ts["$lte"] = datetime(
            a.year, a.month, a.day, 23, 59, 59, 999000, tzinfo=timezone.utc
        )
    if ts:
        flt["timestamp"] = ts
    return flt


def _plain(value: object) -> object:
    if isinstance(value, Decimal128):
        return value.to_decimal()
    if value is None or isinstance(value, (str, bool, int, float, Decimal)):
        return value
    raise RepositoryError("database_error")


def _utc(value: object) -> datetime:
    if not isinstance(value, datetime):
        raise RepositoryError("database_error")
    return (
        value.replace(tzinfo=timezone.utc)
        if value.tzinfo is None
        else value.astimezone(timezone.utc)
    )


PAGE_KEYS: Final = frozenset(
    {"customer_id", "event_types", "from", "to", "limit", "cursor", "as_of_date"}
)
PAGE_PROJECTION: Final = {**PROJECTION, "event_id": 1}
MAX_PAGE_LIMIT: Final = 100
DEFAULT_PAGE_LIMIT: Final = 50
MAX_CURSOR: Final = 200
MAX_LAST_ACTIVITY_IDS: Final = 100
MAX_DAILY_DAYS: Final = 90
_CURSOR_EVENT: Final = re.compile(r"[A-Za-z0-9_-]{1,64}")


def end_of_day(day: date) -> datetime:
    """The last stored millisecond of the UTC date ``day``."""
    return datetime(
        day.year, day.month, day.day, 23, 59, 59, 999000, tzinfo=timezone.utc
    )


def encode_cursor(timestamp: datetime, event_id: str) -> str:
    """Opaque keyset cursor: the sort key of the last returned event."""
    ms = int(_utc(timestamp).timestamp() * 1000)
    raw = json.dumps({"t": ms, "e": event_id}, separators=(",", ":"))
    return base64.urlsafe_b64encode(raw.encode("ascii")).decode("ascii").rstrip("=")


def decode_cursor(value: object) -> tuple[datetime, str]:
    if type(value) is not str or not 1 <= len(str(value)) <= MAX_CURSOR:
        raise RepositoryValidationError("cursor")
    text = str(value)
    try:
        raw = base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))
        data = json.loads(raw.decode("ascii"))
    except (ValueError, UnicodeDecodeError):
        raise RepositoryValidationError("cursor") from None
    if not isinstance(data, dict) or set(data) != {"t", "e"}:
        raise RepositoryValidationError("cursor")
    ms, event_id = data["t"], data["e"]
    if (
        isinstance(ms, bool)
        or not isinstance(ms, int)
        or not 0 <= ms <= 253402300799999
        or type(event_id) is not str
        or not _CURSOR_EVENT.fullmatch(event_id)
    ):
        raise RepositoryValidationError("cursor")
    stamp = datetime(1970, 1, 1, tzinfo=timezone.utc) + timedelta(milliseconds=ms)
    return stamp, event_id


def validate_page(arguments: Mapping[str, object]) -> dict[str, Any]:
    """Arguments of one activity page for the REST screens (P6-04)."""
    if not set(arguments) <= PAGE_KEYS:
        raise RepositoryValidationError("query")
    customer_id = arguments.get("customer_id")
    if type(customer_id) is not str or not _ENTITY.fullmatch(str(customer_id)):
        raise RepositoryValidationError("customerId")
    as_of = arguments.get("as_of_date")
    if isinstance(as_of, datetime) or not isinstance(as_of, date):
        raise RepositoryValidationError("as_of_date")
    event_types: list[str] | None = None
    raw = arguments.get("event_types")
    if raw is not None:
        if not isinstance(raw, (list, tuple)) or not 1 <= len(raw) <= len(EVENT_TYPES):
            raise RepositoryValidationError("eventTypes")
        if any(type(t) is not str or t not in EVENT_TYPES for t in raw):
            raise RepositoryValidationError("eventTypes")
        if len(set(raw)) != len(raw):
            raise RepositoryValidationError("eventTypes")
        event_types = list(raw)
    start = end = None
    if arguments.get("from") is not None:
        start = parse_bound(arguments["from"], "from", is_start=True)
    if arguments.get("to") is not None:
        end = parse_bound(arguments["to"], "to", is_start=False)
    if start is not None and end is not None and start > end:
        raise RepositoryValidationError("from")
    if end is None:
        end = end_of_day(as_of)
    limit = arguments.get("limit", DEFAULT_PAGE_LIMIT)
    if limit is None:
        limit = DEFAULT_PAGE_LIMIT
    if type(limit) is not int or not 1 <= limit <= MAX_PAGE_LIMIT:
        raise RepositoryValidationError("limit")
    after = (
        decode_cursor(arguments["cursor"])
        if arguments.get("cursor") is not None
        else None
    )
    return {
        "customer_id": customer_id,
        "event_types": event_types,
        "start": start,
        "end": end,
        "limit": limit,
        "after": after,
    }


def page_filter(v: Mapping[str, Any]) -> dict[str, Any]:
    flt: dict[str, Any] = {"customer_id": v["customer_id"]}
    if v["event_types"] is not None:
        flt["event_type"] = {"$in": list(v["event_types"])}
    ts: dict[str, datetime] = {"$lte": v["end"]}
    if v["start"] is not None:
        ts["$gte"] = v["start"]
    flt["timestamp"] = ts
    return flt


def _record(d: Mapping[str, Any]) -> ActivityRecord:
    return ActivityRecord(
        customer_id=str(d["customer_id"]),
        event_type=str(d["event_type"]),
        timestamp=_utc(d["timestamp"]),
        metadata={str(k): _plain(val) for k, val in (d.get("metadata") or {}).items()},
    )


class ActivityRepository:
    def __init__(
        self,
        connections: DatabaseConnections,
        *,
        query_timeout_ms: int = DEFAULT_TIMEOUT_MS,
    ) -> None:
        self._connections = connections
        self._timeout_ms = query_timeout_ms

    def search(self, arguments: Mapping[str, object]) -> ActivityPage:
        v = validate(arguments)
        client = self._connections.mongo
        if client is None:
            raise RepositoryError("not_configured")
        flt = build_filter(v)
        try:
            coll = client[self._connections.mongo_db_name][COLLECTION]
            docs = list(
                coll.find(flt, PROJECTION, max_time_ms=self._timeout_ms)
                .sort([("timestamp", -1), ("event_id", 1)])
                .limit(v["limit"])
            )
            counts = {
                str(d["_id"]): int(d["n"])
                for d in coll.aggregate(
                    [
                        {"$match": flt},
                        {"$group": {"_id": "$event_type", "n": {"$sum": 1}}},
                    ],
                    maxTimeMS=self._timeout_ms,
                )
            }
        except PyMongoError as exc:
            raise mongo_error(exc) from None
        events = tuple(_record(d) for d in docs)
        return ActivityPage(events, counts, v["limit"])

    def _collection(self) -> Any:
        client = self._connections.mongo
        if client is None:
            raise RepositoryError("not_configured")
        return client[self._connections.mongo_db_name][COLLECTION]

    def page(
        self, arguments: Mapping[str, object]
    ) -> tuple[tuple[ActivityRecord, ...], dict[str, int], str | None]:
        """One keyset page, newest first, with counts over the whole filter.

        Sorted by timestamp descending, then event id ascending (the same order
        as ``search``). The next cursor is the sort key of the last returned
        event; the event id itself never leaves this module.
        """
        v = validate_page(arguments)
        flt = page_filter(v)
        query = dict(flt)
        if v["after"] is not None:
            stamp, event_id = v["after"]
            query = {
                "$and": [
                    flt,
                    {
                        "$or": [
                            {"timestamp": {"$lt": stamp}},
                            {"timestamp": stamp, "event_id": {"$gt": event_id}},
                        ]
                    },
                ]
            }
        try:
            coll = self._collection()
            docs = list(
                coll.find(query, PAGE_PROJECTION, max_time_ms=self._timeout_ms)
                .sort([("timestamp", -1), ("event_id", 1)])
                .limit(v["limit"] + 1)
            )
            counts = {
                str(d["_id"]): int(d["n"])
                for d in coll.aggregate(
                    [
                        {"$match": flt},
                        {"$group": {"_id": "$event_type", "n": {"$sum": 1}}},
                    ],
                    maxTimeMS=self._timeout_ms,
                )
            }
        except PyMongoError as exc:
            raise mongo_error(exc) from None
        more = len(docs) > v["limit"]
        docs = docs[: v["limit"]]
        cursor = None
        if more and docs:
            last = docs[-1]
            if type(last.get("event_id")) is not str:
                raise RepositoryError("database_error")
            cursor = encode_cursor(_utc(last["timestamp"]), str(last["event_id"]))
        return tuple(_record(d) for d in docs), counts, cursor

    def last_activity(
        self, customer_ids: Sequence[str], as_of: date
    ) -> dict[str, datetime]:
        """Latest event time per customer, up to the end of the As_Of_Date."""
        if not isinstance(customer_ids, (list, tuple)) or len(customer_ids) > (
            MAX_LAST_ACTIVITY_IDS
        ):
            raise RepositoryValidationError("customer_ids")
        if any(type(i) is not str or not _ENTITY.fullmatch(i) for i in customer_ids):
            raise RepositoryValidationError("customer_ids")
        if isinstance(as_of, datetime) or not isinstance(as_of, date):
            raise RepositoryValidationError("as_of_date")
        if not customer_ids:
            return {}
        try:
            rows = list(
                self._collection().aggregate(
                    [
                        {
                            "$match": {
                                "customer_id": {"$in": list(customer_ids)},
                                "timestamp": {"$lte": end_of_day(as_of)},
                            }
                        },
                        {
                            "$group": {
                                "_id": "$customer_id",
                                "t": {"$max": "$timestamp"},
                            }
                        },
                    ],
                    maxTimeMS=self._timeout_ms,
                )
            )
        except PyMongoError as exc:
            raise mongo_error(exc) from None
        return {str(r["_id"]): _utc(r["t"]) for r in rows}

    def daily_counts(self, as_of: date, days: int) -> list[tuple[str, str, int]]:
        """``(YYYY-MM-DD, event_type, n)`` for the ``days`` UTC days ending at A."""
        if isinstance(as_of, datetime) or not isinstance(as_of, date):
            raise RepositoryValidationError("as_of_date")
        if type(days) is not int or not 1 <= days <= MAX_DAILY_DAYS:
            raise RepositoryValidationError("activityDays")
        first = as_of - timedelta(days=days - 1)
        start = datetime(first.year, first.month, first.day, tzinfo=timezone.utc)
        try:
            rows = list(
                self._collection().aggregate(
                    [
                        {
                            "$match": {
                                "timestamp": {
                                    "$gte": start,
                                    "$lte": end_of_day(as_of),
                                }
                            }
                        },
                        {
                            "$group": {
                                "_id": {
                                    "d": {
                                        "$dateToString": {
                                            "format": "%Y-%m-%d",
                                            "date": "$timestamp",
                                            "timezone": "UTC",
                                        }
                                    },
                                    "t": "$event_type",
                                },
                                "n": {"$sum": 1},
                            }
                        },
                    ],
                    maxTimeMS=self._timeout_ms,
                )
            )
        except PyMongoError as exc:
            raise mongo_error(exc) from None
        return [(str(r["_id"]["d"]), str(r["_id"]["t"]), int(r["n"])) for r in rows]
