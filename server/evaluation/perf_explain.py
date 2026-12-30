"""P7-08: read-only query-plan and latency review of the real tool workload.

Runs the real tool services against the configured (read-only) runtime logins,
captures every PostgreSQL statement they send, and re-runs each one under
``EXPLAIN (ANALYZE, BUFFERS)`` inside a READ ONLY transaction that is always
rolled back. MongoDB queries are explained with ``executionStats``. Nothing is
written, no index is created, and no connection string or row content is
printed or saved: the report holds plan shapes, row counts and timings.

    cd server
    .venv\\Scripts\\python.exe evaluation\\perf_explain.py --out OUT.json
"""

from __future__ import annotations

import argparse
import asyncio
import json
import statistics
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import psycopg

from app.config.settings import Settings
from app.models.contract import (
    CustomerFilters,
    GetCustomerMetricsArgs,
    PredictChurnArgs,
    SearchActivityLogsArgs,
)
from app.repositories import activity as activity_repo
from app.repositories.connections import DatabaseConnections
from app.repositories.dashboard import DashboardRepository
from app.repositories.metadata import MetadataRepository
from app.services.runtime import build_tool_services

REPEATS = 25
captured: list[tuple[str, Any]] = []
_original_execute = psycopg.Cursor.execute


def _recording_execute(
    self: psycopg.Cursor[Any], query: Any, params: Any = None, **kw: Any
) -> Any:
    text = query if isinstance(query, str) else query.as_string(self.connection)
    if text.lstrip().upper().startswith(("SELECT", "WITH")):
        captured.append((text, params))
    return _original_execute(self, query, params, **kw)


def plan_nodes(node: dict[str, Any], out: list[dict[str, Any]]) -> None:
    out.append(node)
    for child in node.get("Plans", []):
        plan_nodes(child, out)


def summarise_plan(doc: dict[str, Any]) -> dict[str, Any]:
    root = doc["Plan"]
    nodes: list[dict[str, Any]] = []
    plan_nodes(root, nodes)
    seq = [
        {
            "relation": n.get("Relation Name"),
            "rows_removed_by_filter": n.get("Rows Removed by Filter", 0),
            "actual_rows": n.get("Actual Rows"),
        }
        for n in nodes
        if n["Node Type"] == "Seq Scan"
    ]
    indexes = sorted({n["Index Name"] for n in nodes if "Index Name" in n})
    return {
        "top_node": root["Node Type"],
        "execution_ms": round(doc.get("Execution Time", 0.0), 3),
        "planning_ms": round(doc.get("Planning Time", 0.0), 3),
        "actual_rows": root.get("Actual Rows"),
        "seq_scans": seq,
        "indexes_used": indexes,
        "shared_hit": root.get("Shared Hit Blocks"),
        "shared_read": root.get("Shared Read Blocks"),
        "sort_methods": sorted({n["Sort Method"] for n in nodes if "Sort Method" in n}),
    }


def timing(samples: list[float]) -> dict[str, float]:
    ordered = sorted(samples)
    p95 = ordered[min(len(ordered) - 1, int(round(0.95 * len(ordered))) - 1)]
    return {
        "n": len(samples),
        "mean_ms": round(statistics.fmean(samples), 2),
        "p50_ms": round(statistics.median(samples), 2),
        "p95_ms": round(p95, 2),
        "max_ms": round(max(samples), 2),
    }


def daily_explain(coll: Any, as_of: Any) -> dict[str, Any]:
    """executionStats for the dashboard's daily activity aggregation (30 days)."""
    start = datetime(
        as_of.year, as_of.month, as_of.day, tzinfo=timezone.utc
    ) - timedelta(days=29)
    pipeline = [
        {
            "$match": {
                "timestamp": {"$gte": start, "$lte": activity_repo.end_of_day(as_of)}
            }
        },
        {"$group": {"_id": {"t": "$event_type"}, "n": {"$sum": 1}}},
    ]
    plan = coll.database.command(
        "explain",
        {"aggregate": coll.name, "pipeline": pipeline, "cursor": {}},
        verbosity="executionStats",
    )
    cursor = plan["stages"][0]["$cursor"] if "stages" in plan else plan
    stats = cursor["executionStats"]
    node: Any = cursor["queryPlanner"]["winningPlan"]
    node = node.get("queryPlan", node)
    stages: list[str] = []
    while node:
        stages.append(node.get("stage", "?"))
        node = node.get("inputStage")
    return {
        "query": "daily activity aggregation (30 days, timestamp range only)",
        "stages": stages,
        "docs_examined": stats["totalDocsExamined"],
        "keys_examined": stats["totalKeysExamined"],
        "returned": stats["nReturned"],
        "execution_ms": stats["executionTimeMillis"],
    }


async def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", required=True)
    args = parser.parse_args()

    settings = Settings()
    connections = DatabaseConnections(settings)
    connections.open()
    pool = connections.postgres
    assert pool is not None
    services = build_tool_services(connections, settings)

    workload: list[tuple[str, Any]] = [
        (
            "get_customer_metrics default",
            lambda: services.get_customer_metrics(GetCustomerMetricsArgs()),
        ),
        (
            "get_customer_metrics limit 50",
            lambda: services.get_customer_metrics(GetCustomerMetricsArgs(limit=50)),
        ),
        (
            "get_customer_metrics plan_tier=enterprise",
            lambda: services.get_customer_metrics(
                GetCustomerMetricsArgs(
                    filter_params=CustomerFilters(plan_tier="enterprise"), limit=20
                )
            ),
        ),
        (
            "get_customer_metrics status=at_risk region=apac",
            lambda: services.get_customer_metrics(
                GetCustomerMetricsArgs(
                    filter_params=CustomerFilters(status="at_risk", region="apac"),
                    limit=20,
                )
            ),
        ),
        (
            "search_activity_logs CUST-0001",
            lambda: services.search_activity_logs(
                SearchActivityLogsArgs(user_id="CUST-0001", limit=50)
            ),
        ),
        (
            "search_activity_logs CUST-0100 login",
            lambda: services.search_activity_logs(
                SearchActivityLogsArgs(
                    user_id="CUST-0100", event_types=["login"], limit=50
                )
            ),
        ),
    ]
    if services.prediction_available:
        ids = [f"CUST-{n:04d}" for n in range(1, 11)]
        workload.append(
            (
                "predict_churn 10 customers",
                lambda: services.predict_churn(PredictChurnArgs(customer_ids=ids)),
            )
        )

    dashboard = DashboardRepository(connections)
    as_of = MetadataRepository(connections).get_dataset_info().as_of_date
    model_version = services.model_version

    async def overview() -> object:
        return dashboard.overview(
            as_of_date=as_of, model_version=model_version, months=12
        )

    async def churn_overview() -> object:
        return dashboard.churn_overview(
            as_of_date=as_of, model_version=model_version, top=10
        )

    activity = activity_repo.ActivityRepository(
        connections, query_timeout_ms=settings.db_query_timeout_ms
    )

    async def daily_counts() -> object:
        return activity.daily_counts(as_of, 30)

    workload.append(("dashboard overview (12 months)", overview))
    workload.append(("activity daily_counts (30 days)", daily_counts))
    workload.append(("dashboard churn overview (top 10)", churn_overview))

    # ---- Latency of the service layer, with statements captured on the first call.
    tool_timings: dict[str, Any] = {}
    statements: dict[str, list[tuple[str, Any]]] = {}
    psycopg.Cursor.execute = _recording_execute  # type: ignore[method-assign]
    try:
        for name, call in workload:
            captured.clear()
            await call()
            statements[name] = list(captured)
            samples: list[float] = []
            for _ in range(REPEATS):
                started = time.perf_counter()
                await call()
                samples.append((time.perf_counter() - started) * 1000)
            tool_timings[name] = timing(samples)
    finally:
        psycopg.Cursor.execute = _original_execute  # type: ignore[method-assign]

    # ---- PostgreSQL: table sizes, indexes, and a plan for each distinct statement.
    tables: dict[str, Any] = {}
    plans: list[dict[str, Any]] = []
    with pool.connection() as conn:
        conn.read_only = True
        with conn.cursor() as cur:
            cur.execute(
                "SELECT c.relname, c.reltuples::bigint, pg_total_relation_size(c.oid) "
                "FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace "
                "WHERE n.nspname = 'public' AND c.relkind = 'r' ORDER BY c.relname"
            )
            for relname, tuples, size in cur.fetchall():
                tables[relname] = {
                    "estimated_rows": int(tuples),
                    "total_bytes": int(size),
                    "indexes": [],
                }
            cur.execute(
                "SELECT tablename, indexname FROM pg_indexes "
                "WHERE schemaname = 'public' ORDER BY 1, 2"
            )
            for table, index in cur.fetchall():
                tables.setdefault(table, {"indexes": []})["indexes"].append(index)
        seen: set[str] = set()
        for name, items in statements.items():
            for text, params in items:
                key = " ".join(text.split())
                if key in seen:
                    continue
                seen.add(key)
                with conn.cursor() as cur:
                    try:
                        cur.execute(
                            f"EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) {text}", params
                        )
                        row = cur.fetchone()
                        assert row is not None
                        doc = (
                            row[0][0]
                            if isinstance(row[0], list)
                            else json.loads(row[0])[0]
                        )
                        plans.append(
                            {
                                "workload": name,
                                "statement": key[:240],
                                **summarise_plan(doc),
                            }
                        )
                    except psycopg.Error as exc:
                        plans.append(
                            {
                                "workload": name,
                                "statement": key[:240],
                                "error": type(exc).__name__,
                            }
                        )
                        conn.rollback()
        conn.rollback()

    # ---- MongoDB: executionStats for the repository's find shape.
    mongo: dict[str, Any] = {}
    client = connections.mongo
    if client is not None:
        coll = client[connections.mongo_db_name][activity_repo.COLLECTION]
        mongo["collection"] = activity_repo.COLLECTION
        mongo["estimated_documents"] = coll.estimated_document_count()
        mongo["indexes"] = sorted(coll.index_information().keys())
        explains = []
        for label, flt in (
            ("customer_id only", {"customer_id": "CUST-0001"}),
            (
                "customer_id + event_type",
                {"customer_id": "CUST-0100", "event_type": {"$in": ["login"]}},
            ),
        ):
            cursor = (
                coll.find(flt, activity_repo.PROJECTION)
                .sort([("timestamp", -1), ("event_id", 1)])
                .limit(50)
            )
            stats = cursor.explain()["executionStats"]
            winning = cursor.explain()["queryPlanner"]["winningPlan"]
            stages: list[str] = []
            node: Any = winning
            while node:
                stages.append(node.get("stage", "?"))
                node = node.get("inputStage")
            explains.append(
                {
                    "query": label,
                    "stages": stages,
                    "docs_examined": stats["totalDocsExamined"],
                    "keys_examined": stats["totalKeysExamined"],
                    "returned": stats["nReturned"],
                    "execution_ms": stats["executionTimeMillis"],
                }
            )
        explains.append(daily_explain(coll, as_of))
        mongo["explain"] = explains

    connections.close()
    Path(args.out).parent.mkdir(parents=True, exist_ok=True)
    Path(args.out).write_text(
        json.dumps(
            {
                "repeats": REPEATS,
                "tool_timings": tool_timings,
                "tables": tables,
                "plans": plans,
                "mongo": mongo,
            },
            indent=2,
            default=str,
        ),
        encoding="utf-8",
    )
    print(
        f"workloads {len(workload)}, plans {len(plans)}, "
        f"mongo explains {len(mongo.get('explain', []))}"
    )


if __name__ == "__main__":
    asyncio.run(main())
