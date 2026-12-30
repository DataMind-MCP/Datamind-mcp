"""P7-08: measure one candidate MongoDB index on the TEST database only.

The dashboard's daily activity aggregation filters on ``timestamp`` alone, but
the collection has no index that starts with ``timestamp``. This script
times and explains that aggregation before and after a temporary index, then
drops the index again. It refuses to run unless the database name ends in
``_test`` and the connection comes from the DATAMIND_DESTRUCTIVE_TEST_* settings
file. No dev database is touched and no connection string is printed.

    cd server
    .venv\\Scripts\\python.exe evaluation\\perf_index_trial.py --out OUT.json
"""

from __future__ import annotations

import argparse
import json
import statistics
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

from pymongo import MongoClient

ENV_FILE = Path(".env.scripts")
INDEX_NAME = "p7_08_timestamp_trial"
REPEATS = 7


def read_env(key: str) -> str:
    for line in ENV_FILE.read_text(encoding="utf-8").splitlines():
        if line.startswith(f"{key}="):
            return line.split("=", 1)[1].strip().strip('"').strip("'")
    raise SystemExit(f"{key} is not set in {ENV_FILE}")


def pipeline(start: datetime, end: datetime) -> list[dict[str, Any]]:
    return [
        {"$match": {"timestamp": {"$gte": start, "$lte": end}}},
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
    ]


def stages(plan: dict[str, Any]) -> list[str]:
    out: list[str] = []
    node: Any = plan.get("queryPlan", plan)
    while node:
        out.append(node.get("stage", "?"))
        node = node.get("inputStage")
    return out


def measure(coll: Any, start: datetime, end: datetime) -> dict[str, Any]:
    samples: list[float] = []
    for _ in range(REPEATS):
        began = time.perf_counter()
        list(coll.aggregate(pipeline(start, end), maxTimeMS=30000))
        samples.append((time.perf_counter() - began) * 1000)
    explain = coll.database.command(
        "explain",
        {"aggregate": coll.name, "pipeline": pipeline(start, end), "cursor": {}},
        verbosity="executionStats",
    )
    stats = explain["stages"][0]["$cursor"] if "stages" in explain else explain
    execution = stats["executionStats"]
    winning = stats["queryPlanner"]["winningPlan"]
    return {
        "winning_plan_stages": stages(winning),
        "docs_examined": execution["totalDocsExamined"],
        "keys_examined": execution["totalKeysExamined"],
        "returned": execution["nReturned"],
        "mean_ms": round(statistics.fmean(samples), 1),
        "p50_ms": round(statistics.median(samples), 1),
        "max_ms": round(max(samples), 1),
    }


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", required=True)
    args = parser.parse_args()

    owner_uri = read_env("DATAMIND_DESTRUCTIVE_TEST_MONGODB_OWNER_URI")
    uri = read_env("DATAMIND_DESTRUCTIVE_TEST_MONGODB_READER_URI")
    db_name = urlparse(uri).path.lstrip("/").split("?")[0]
    owner_db = urlparse(owner_uri).path.lstrip("/").split("?")[0]
    if not db_name.endswith("_test") or owner_db != db_name:
        raise SystemExit("refusing to run: the database name does not end in _test")
    client: MongoClient[dict[str, Any]] = MongoClient(
        uri, serverSelectionTimeoutMS=5000
    )
    coll = client[db_name]["activity_events"]
    owner: MongoClient[dict[str, Any]] = MongoClient(
        owner_uri, serverSelectionTimeoutMS=5000
    )
    owner_coll = owner[db_name]["activity_events"]
    total = coll.estimated_document_count()
    latest = coll.find_one(sort=[("timestamp", -1)], projection={"timestamp": 1})
    if latest is None:
        raise SystemExit("the test collection is empty")
    end = latest["timestamp"].replace(tzinfo=timezone.utc)
    start = end - timedelta(days=30)

    existing = sorted(coll.index_information().keys())
    if INDEX_NAME in existing:
        owner_coll.drop_index(INDEX_NAME)
    before = measure(coll, start, end)
    try:
        owner_coll.create_index([("timestamp", -1)], name=INDEX_NAME)
        after = measure(coll, start, end)
    finally:
        if INDEX_NAME in coll.index_information():
            owner_coll.drop_index(INDEX_NAME)
    restored = sorted(coll.index_information().keys())
    client.close()
    owner.close()
    Path(args.out).parent.mkdir(parents=True, exist_ok=True)
    Path(args.out).write_text(
        json.dumps(
            {
                "database_suffix": "_test",
                "documents": total,
                "window_days": 30,
                "indexes_before": existing,
                "indexes_after_cleanup": restored,
                "before": before,
                "with_index": after,
            },
            indent=2,
        ),
        encoding="utf-8",
    )
    print(
        f"documents {total}; before {before['p50_ms']} ms, "
        f"with index {after['p50_ms']} ms; indexes restored {existing == restored}"
    )


if __name__ == "__main__":
    main()
