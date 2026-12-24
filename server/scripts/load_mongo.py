"""Event_Loader: load ``activity_events`` as the loader user (design 9.2, Req 10).

Usage (from ``server/``)::

    python -m scripts.load_mongo [--profile dev|test] [--dataset-dir PATH]
                                 [--batch-size 5000]

1. Verify the five files (digests, checksum, counts) before connecting.
2. Connect as ``activity_loader`` (or ``activity_test_loader``), ``ping``,
   check the default database against the profile.
3. Refuse when the collection holds any event (no override flag exists).
4. Validation pass over the JSONL file, parsed without binary floating point.
5. Ordered ``insert_many`` batches. On any failure the events of this run are
   deleted by their ``event_id`` set (delete operations only) and the command
   prints the first refused ``event_id`` and a fixed reason.

It never drops the collection or an index and never creates an index.
"""

from __future__ import annotations

import argparse
import json
import os
import re
from collections.abc import Iterator, Mapping, Sequence
from decimal import Decimal
from pathlib import Path
from typing import Any, Final

from bson.decimal128 import Decimal128
from pymongo.collection import Collection
from pymongo.errors import BulkWriteError, PyMongoError

from app.domain.constants import EVENT_TYPES
from app.domain.dataset_files import EVENTS_FILE, DatasetFileError, verify_dataset_dir
from app.domain.formats import parse_ts
from app.domain.ids import CUSTOMER_PREFIX, EVENT_PREFIX, is_valid_id
from scripts._cli_core import CommandFailure, ExitCode, run_cli
from scripts._config import PROFILES, load_credentials
from scripts._dataset_dir import resolve_dataset_dir
from scripts._mongo import (
    ACTIVITY_STORE,
    COLLECTION,
    classify_mongo_error,
    mongo_connect,
)
from scripts._report import Reporter

COMMAND: Final = "load_mongo"
DEFAULT_BATCH: Final = 5000
DELETE_CHUNK: Final = 5000
LINE_KEYS: Final = frozenset(
    {"customer_id", "event_id", "event_type", "metadata", "timestamp"}
)
MONEY_TEXT: Final = re.compile(r"\A[0-9]+\.[0-9]{2}\Z")
REASONS: Final = {121: "validator", 11000: "duplicate event_id"}


class EventLineError(ValueError):
    """A bad line; the message holds the ``event_id`` or the line number only."""


def _reject(where: str) -> EventLineError:
    return EventLineError(f"invalid event {where}")


def parse_event_line(text: str, number: int) -> dict[str, Any]:
    """Parse and check one JSONL line; return the document to insert."""
    try:
        obj = json.loads(text, parse_float=Decimal)
    except ValueError:
        raise _reject(f"at line {number}") from None
    if not isinstance(obj, dict) or set(obj) != LINE_KEYS:
        raise _reject(f"at line {number}")
    event_id = obj["event_id"]
    if not isinstance(event_id, str) or not is_valid_id(EVENT_PREFIX, event_id):
        raise _reject(f"at line {number}")
    where = event_id
    customer = obj["customer_id"]
    if not isinstance(customer, str) or not is_valid_id(CUSTOMER_PREFIX, customer):
        raise _reject(where)
    event_type = obj["event_type"]
    if event_type not in EVENT_TYPES:
        raise _reject(where)
    metadata = obj["metadata"]
    if not isinstance(metadata, dict):
        raise _reject(where)
    timestamp = obj["timestamp"]
    if not isinstance(timestamp, str):
        raise _reject(where)
    try:
        when = parse_ts(timestamp)
    except ValueError:
        raise _reject(where) from None
    stored: dict[str, Any] = {}
    purchase = (
        event_type == "billing_update" and metadata.get("billing_action") == "purchase"
    )
    for key, value in metadata.items():
        if isinstance(value, Decimal):
            if not (purchase and key == "amount" and MONEY_TEXT.match(str(value))):
                raise _reject(where)
            stored[key] = Decimal128(value)
        elif value is None or isinstance(value, (str, bool, int)):
            stored[key] = value
        else:
            raise _reject(where)
    if purchase and not isinstance(stored.get("amount"), Decimal128):
        raise _reject(where)
    return {
        "event_id": event_id,
        "customer_id": customer,
        "event_type": event_type,
        "timestamp": when,
        "metadata": stored,
    }


def iter_events(path: Path) -> Iterator[dict[str, Any]]:
    with path.open("r", encoding="utf-8", newline="") as handle:
        for number, line in enumerate(handle, 1):
            if not line.endswith("\n"):
                raise _reject(f"at line {number}")
            yield parse_event_line(line[:-1], number)


def validate_file(path: Path) -> dict[str, int]:
    counts = dict.fromkeys(EVENT_TYPES, 0)
    for doc in iter_events(path):
        counts[doc["event_type"]] += 1
    return counts


def cleanup(collection: Collection[dict[str, Any]], ids: Sequence[str]) -> bool:
    """Delete this run's events by ``event_id``; True when none is left."""
    for start in range(0, len(ids), DELETE_CHUNK):
        collection.delete_many(
            {"event_id": {"$in": list(ids[start : start + DELETE_CHUNK])}}
        )
    return collection.find_one({}, projection={"_id": 1}) is None


def insert_all(
    collection: Collection[dict[str, Any]], path: Path, batch_size: int
) -> dict[str, int]:
    counts = dict.fromkeys(EVENT_TYPES, 0)
    attempted: list[str] = []
    batch: list[dict[str, Any]] = []

    def flush() -> None:
        attempted.extend(d["event_id"] for d in batch)
        collection.insert_many(batch, ordered=True)
        for d in batch:
            counts[d["event_type"]] += 1
        batch.clear()

    try:
        for doc in iter_events(path):
            batch.append(doc)
            if len(batch) >= batch_size:
                flush()
        if batch:
            flush()
    except BulkWriteError as exc:
        errors = exc.details.get("writeErrors") or [{}]
        first = errors[0]
        index = int(first.get("index", 0))
        failed = batch[index]["event_id"] if index < len(batch) else "unknown"
        reason = REASONS.get(int(first.get("code", 0)), "other")
        empty = cleanup(collection, attempted)
        suffix = "" if empty else " (cleanup incomplete)"
        raise CommandFailure(
            f"first refused event_id {failed}: {reason}{suffix}"
        ) from None
    except PyMongoError as exc:
        kind = classify_mongo_error(exc)
        try:
            empty = cleanup(collection, attempted)
        except PyMongoError:
            empty = False
        suffix = "" if empty else " (cleanup incomplete)"
        raise CommandFailure(
            f"{ACTIVITY_STORE}: {kind}{suffix}", ExitCode.FAILURE
        ) from None
    return counts


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="python -m scripts.load_mongo")
    parser.add_argument("--profile", choices=sorted(PROFILES), default="dev")
    parser.add_argument("--dataset-dir")
    parser.add_argument("--batch-size", type=int, default=DEFAULT_BATCH)
    return parser


def main(
    argv: Sequence[str] | None = None, *, env: Mapping[str, str] | None = None
) -> int:
    args = build_parser().parse_args(argv)
    environment = dict(os.environ) if env is None else dict(env)
    state = {"reporter": Reporter()}

    def body() -> int:
        if not 1 <= args.batch_size <= 100_000:
            raise CommandFailure("invalid batch size", ExitCode.FAILURE)
        directory = resolve_dataset_dir(args.dataset_dir, environment)
        try:
            dataset = verify_dataset_dir(directory)
            expected = validate_file(directory / EVENTS_FILE)
        except (DatasetFileError, EventLineError) as exc:
            raise CommandFailure(str(exc)) from None
        if expected != dataset.manifest["event_counts"]:
            raise CommandFailure(f"event count mismatch: {EVENTS_FILE}")
        creds = load_credentials(PROFILES[args.profile], env=environment)
        state["reporter"] = Reporter(creds.secrets())
        uri = creds.require("mongo_loader")
        configured = creds.get("MONGODB_DB") if args.profile == "dev" else None
        client, db = mongo_connect(
            uri, creds, configured_db=configured, app_name=COMMAND
        )
        try:
            collection = db[COLLECTION]
            try:
                if collection.find_one({}, projection={"_id": 1}) is not None:
                    raise CommandFailure(
                        "activity collection is not empty (no override exists)"
                    )
            except PyMongoError as exc:
                raise CommandFailure(
                    f"{ACTIVITY_STORE}: {classify_mongo_error(exc)}", ExitCode.FAILURE
                ) from None
            counts = insert_all(collection, directory / EVENTS_FILE, args.batch_size)
        finally:
            client.close()
        for event_type in sorted(counts):
            state["reporter"].info(f"loaded {event_type}: {counts[event_type]}")
        total = sum(counts.values())
        state["reporter"].info(f"loaded activity_events: {total}")
        if counts != expected:
            raise CommandFailure("loaded counts differ from the manifest")
        return int(ExitCode.OK)

    return run_cli(COMMAND, body, lambda line: state["reporter"].error(line))


if __name__ == "__main__":
    raise SystemExit(main())
