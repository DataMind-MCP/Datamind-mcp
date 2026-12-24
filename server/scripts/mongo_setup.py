"""Mongo_Setup_Command: validator and indexes of ``activity_events`` (design 9.3).

Usage (from ``server/``)::

    python -m scripts.mongo_setup [--profile dev|test]

Runs as the database's ``dbAdmin`` user only (``activity_owner`` or
``activity_test_owner``), never as the provisioning administrator. Creates the
collection with the validator, or replaces the validator with ``collMod``.
Leaves exactly the four expected indexes. Never drops the collection and never
reads or writes documents. Idempotent.
"""

from __future__ import annotations

import argparse
import json
import os
from collections.abc import Mapping, Sequence
from pathlib import Path
from typing import Any, Final

from pymongo.database import Database
from pymongo.errors import PyMongoError

from scripts._cli_core import CommandFailure, ExitCode, run_cli
from scripts._config import PROFILES, SERVER_DIR, load_credentials
from scripts._mongo import (
    ACTIVITY_STORE,
    COLLECTION,
    classify_mongo_error,
    mongo_connect,
)
from scripts._report import Reporter

COMMAND: Final = "mongo_setup"
MONGO_DIR: Final = SERVER_DIR / "migrations" / "mongodb"
VALIDATOR_FILE: Final = MONGO_DIR / "activity_events.validator.json"
INDEXES_FILE: Final = MONGO_DIR / "activity_events.indexes.json"


def load_definitions(
    directory: Path = MONGO_DIR,
) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    validator = json.loads(
        (directory / VALIDATOR_FILE.name).read_text(encoding="utf-8")
    )
    indexes = json.loads((directory / INDEXES_FILE.name).read_text(encoding="utf-8"))
    return validator, list(indexes["indexes"])


def _key(spec: Any) -> list[tuple[str, int]]:
    return [
        (str(k), int(v)) for k, v in (spec.items() if hasattr(spec, "items") else spec)
    ]


def apply_validator(db: Database[dict[str, Any]], validator: Mapping[str, Any]) -> str:
    options = {
        "validator": validator["validator"],
        "validationLevel": validator["validationLevel"],
        "validationAction": validator["validationAction"],
    }
    if COLLECTION in db.list_collection_names(filter={"name": COLLECTION}):
        db.command("collMod", COLLECTION, **options)
        return "updated"
    db.create_collection(COLLECTION, **options)
    return "created"


def apply_indexes(
    db: Database[dict[str, Any]], expected: Sequence[Mapping[str, Any]]
) -> list[str]:
    """Create the expected indexes, recreate ones that differ, drop extra ones."""
    collection = db[COLLECTION]
    messages: list[str] = []
    wanted = {str(i["name"]): (_key(i["key"]), bool(i["unique"])) for i in expected}
    current = collection.index_information()
    for name, info in current.items():
        if name == "_id_":
            continue
        spec = (_key(info["key"]), bool(info.get("unique", False)))
        if name not in wanted:
            collection.drop_index(name)
            messages.append(f"dropped unexpected index {name}")
        elif spec != wanted[name]:
            collection.drop_index(name)
            messages.append(f"recreated index {name}")
    for name, (keys, unique) in wanted.items():
        collection.create_index(keys, name=name, unique=unique)
    final = collection.index_information()
    if sorted(final) != sorted(["_id_", *wanted]):
        raise CommandFailure("indexes differ from the definition after setup")
    for name, (keys, unique) in wanted.items():
        info = final[name]
        if (_key(info["key"]), bool(info.get("unique", False))) != (keys, unique):
            raise CommandFailure(f"index {name} differs from the definition")
    return messages


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="python -m scripts.mongo_setup")
    parser.add_argument("--profile", choices=sorted(PROFILES), default="dev")
    return parser


def main(
    argv: Sequence[str] | None = None, *, env: Mapping[str, str] | None = None
) -> int:
    args = build_parser().parse_args(argv)
    environment = dict(os.environ) if env is None else dict(env)
    state = {"reporter": Reporter()}

    def body() -> int:
        validator, indexes = load_definitions()
        creds = load_credentials(PROFILES[args.profile], env=environment)
        state["reporter"] = Reporter(creds.secrets())
        uri = creds.require("mongo_owner")
        configured = creds.get("MONGODB_DB") if args.profile == "dev" else None
        client, db = mongo_connect(
            uri, creds, configured_db=configured, app_name=COMMAND
        )
        try:
            step = "validator"
            try:
                result = apply_validator(db, validator)
                step = "indexes"
                messages = apply_indexes(db, indexes)
            except PyMongoError as exc:
                raise CommandFailure(
                    f"{ACTIVITY_STORE}: step {step}: {classify_mongo_error(exc)}",
                    ExitCode.REFUSED,
                ) from None
        finally:
            client.close()
        report = state["reporter"]
        report.info(f"collection {COLLECTION}: {result}")
        report.info("validator: applied")
        for message in messages:
            report.info(message)
        for name in ("_id_", *(str(i["name"]) for i in indexes)):
            report.info(f"index: {name}")
        return int(ExitCode.OK)

    return run_cli(COMMAND, body, lambda line: state["reporter"].error(line))


if __name__ == "__main__":
    raise SystemExit(main())
