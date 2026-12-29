"""Semantic query engine: business metric in, parameterized query out.

``plan`` turns validated ``analyze_metric`` arguments plus a mapping into a
``Plan`` (base concept, aggregate, time field, filters, grouping) or a fixed
unavailable reason. ``PostgresBackend`` compiles a plan into one
``psycopg.sql`` statement (identifiers quoted, values bound) run in a
read-only transaction with a statement timeout; ``MongoBackend`` compiles it
into an aggregation pipeline built only from allowlisted stages and checked
field paths. Results are normalised to ``AnalyzeMetricOutput`` shapes: business
keys, numbers and counts only.
"""

from __future__ import annotations

import datetime as dt
import time
from collections.abc import Callable, Collection, Iterator, Mapping, Sequence
from contextlib import contextmanager
from dataclasses import dataclass, field
from decimal import Decimal
from typing import Any, Final, Literal, Protocol
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import psycopg
from psycopg import sql
from pymongo import MongoClient

from app.datasources.errors import SourceError, classify_mongo, classify_postgres
from app.semantic.capabilities import METRIC_CAPABILITY, evaluate
from app.models.contract import (
    AnalyzeMetricArgs,
    AnalyzeMetricOutput,
    CapabilityOut,
    ConceptOut,
    DescribeDataSourceOutput,
    HistoryOut,
    QualityOut,
    SourceOut,
)
from app.semantic.model import (
    CONCEPT_FIELDS,
    CONCEPTS,
    MAX_GROUPS,
    ConceptMap,
    FieldMap,
    MappingDocument,
)

UNIT: Final[dict[str, Literal["count", "currency", "events"]]] = {
    "customer_count": "count",
    "active_customers": "count",
    "churned_customers": "count",
    "revenue": "currency",
    "transaction_count": "count",
    "transaction_amount": "currency",
    "mrr": "currency",
    "event_count": "events",
    "active_accounts": "count",
    "support_tickets": "events",
}
SNAPSHOT_METRICS: Final = frozenset({"active_customers", "mrr"})
CUSTOMER_ATTRIBUTES: Final = ("plan_tier", "region", "industry", "status")
ALLOWED_STAGES: Final = frozenset(
    {"$match", "$lookup", "$unwind", "$group", "$project", "$sort", "$limit"}
)
UNMAPPED: Final = "unmapped"


class Unavailable(Exception):
    def __init__(self, reason: str, missing: Sequence[str] = ()) -> None:
        super().__init__(reason)
        self.reason = reason
        self.missing = list(missing)


@dataclass(frozen=True)
class Condition:
    """``field`` must hold one of ``values`` (source values), or be (not) null."""

    owner: Literal["base", "customer"]
    field: FieldMap
    values: tuple[str, ...] = ()
    is_null: bool | None = None


@dataclass(frozen=True)
class Plan:
    metric: str
    capability: str
    base_concept: str
    base: ConceptMap
    customer: ConceptMap
    agg: Literal["count", "sum", "distinct"]
    value: FieldMap | None
    distinct: str | None
    time: FieldMap | None
    start: dt.datetime | None
    end: dt.datetime | None
    conditions: tuple[Condition, ...]
    group: Literal["none", "period", "base", "customer"]
    period: str | None
    group_field: FieldMap | None
    join_customer: bool
    active_at: dt.datetime | None
    start_field: FieldMap | None = None
    end_field: FieldMap | None = None
    tz: str = "UTC"


def zone(name: str) -> dt.tzinfo:
    try:
        return ZoneInfo(name)
    except (ZoneInfoNotFoundError, ValueError):
        return dt.timezone.utc


def inverse(fm: FieldMap, target: str) -> tuple[str, ...]:
    """Source values that map to a DataMind value (identity without a map)."""
    if fm.valueMap is None:
        return (target,)
    return tuple(sorted(k for k, v in fm.valueMap.items() if v == target))


def resolve_range(
    args: AnalyzeMetricArgs,
    mapping: MappingDocument,
    as_of: dt.datetime,
    *,
    timed: bool,
) -> tuple[dt.date, dt.date] | None:
    """Requested dates inside the history boundaries; ``outside_history`` otherwise."""
    tz = zone(mapping.asOf.timeZone)
    today = as_of.astimezone(tz).date()
    history = mapping.asOf.history
    latest = min(history.latest, today) if history.latest else today
    rng = args.date_range
    has = rng is not None and bool(rng.model_fields_set)
    if not has:
        if args.group_by == "period" and timed:
            start = latest - dt.timedelta(days=history.maxRangeDays - 1)
            if history.earliest and start < history.earliest:
                start = history.earliest
            return (start, latest)
        return None
    assert rng is not None
    last = dt.date.fromisoformat(rng.end) if "end" in rng.model_fields_set else latest
    if "start" in rng.model_fields_set:
        first = dt.date.fromisoformat(rng.start)
    else:
        first = last - dt.timedelta(days=history.maxRangeDays - 1)
        if history.earliest and first < history.earliest:
            first = history.earliest
    if history.earliest and first < history.earliest:
        raise Unavailable("outside_history")
    if last > latest or first > last:
        raise Unavailable("outside_history")
    if (last - first).days + 1 > history.maxRangeDays:
        raise Unavailable("outside_history")
    return (first, last)


def plan(
    args: AnalyzeMetricArgs,
    mapping: MappingDocument,
    as_of: dt.datetime,
    *,
    external: bool,
    same_store: Callable[[str, str], bool],
) -> Plan:
    metric = args.metric
    capability = METRIC_CAPABILITY[metric]
    states = {s.id: s for s in evaluate(mapping, external=external)}
    state = states[capability]
    if not state.available:
        raise Unavailable("capability_unavailable", state.missing)
    customer = mapping.concepts.customer
    tz_name = mapping.asOf.timeZone
    tz = zone(tz_name)

    def need(ref: str) -> tuple[ConceptMap, FieldMap]:
        found = mapping.field(ref)
        if not found:
            raise Unavailable("capability_unavailable", [ref])
        return found

    conditions: list[Condition] = []
    value: FieldMap | None = None
    distinct: str | None = None
    agg: Literal["count", "sum", "distinct"] = "count"
    time_field: FieldMap | None = None
    active_at: dt.datetime | None = None
    start_field: FieldMap | None = None
    end_field: FieldMap | None = None
    if metric in ("customer_count", "active_customers", "churned_customers"):
        base_concept, base = "customer", customer
        time_field = customer.field("signup_at")
        if metric == "active_customers":
            status = customer.field("status")
            if status is None:
                raise Unavailable("capability_unavailable", ["customer.status"])
            conditions.append(Condition("base", status, inverse(status, "active")))
            time_field = None
        elif metric == "churned_customers":
            status = customer.field("status")
            churned_at = customer.field("churned_at")
            if status is not None:
                conditions.append(Condition("base", status, inverse(status, "churned")))
            elif churned_at is not None:
                conditions.append(Condition("base", churned_at, is_null=False))
            else:
                raise Unavailable("capability_unavailable", ["customer.status"])
            time_field = churned_at
    elif metric == "revenue":
        if mapping.field("transaction.amount") and mapping.field(
            "transaction.occurred_at"
        ):
            base_concept = "transaction"
            base, value = need("transaction.amount")
            time_field = need("transaction.occurred_at")[1]
        else:
            base_concept = "payment"
            base, value = need("payment.amount")
            time_field = need("payment.paid_at")[1]
        status = base.field("status")
        if status is not None:
            conditions.append(Condition("base", status, inverse(status, "completed")))
        agg = "sum"
    elif metric in ("transaction_count", "transaction_amount"):
        base_concept = "transaction"
        base, amount = need("transaction.amount")
        time_field = need("transaction.occurred_at")[1]
        if metric == "transaction_amount":
            agg, value = "sum", amount
    elif metric == "mrr":
        base_concept = "subscription"
        base, value = need("subscription.monthly_price")
        start_field = need("subscription.start_at")[1]
        end_field = base.field("end_at")
        status = base.field("status")
        if status is not None:
            conditions.append(Condition("base", status, inverse(status, "active")))
        agg = "sum"
        active_at = as_of
    else:  # activity metrics
        base_concept = "activity_event"
        base, event_type = need("activity_event.event_type")
        time_field = need("activity_event.occurred_at")[1]
        if metric == "support_tickets":
            values = inverse(event_type, "support_ticket")
            if not values:
                raise Unavailable(
                    "capability_unavailable", ["activity_event.event_type"]
                )
            conditions.append(Condition("base", event_type, values))
        if metric == "active_accounts":
            link = base.customer_link
            if link is None:
                raise Unavailable("capability_unavailable", ["activity_event.customer"])
            agg, distinct = "distinct", link

    join = False
    group: Literal["none", "period", "base", "customer"] = "none"
    group_field: FieldMap | None = None
    if args.group_by == "period":
        if time_field is None or metric in SNAPSHOT_METRICS:
            raise Unavailable("unsupported_grouping")
        group = "period"
    elif args.group_by == "event_type":
        if base_concept != "activity_event":
            raise Unavailable("unsupported_grouping")
        group, group_field = "base", base.field("event_type")
    elif args.group_by in CUSTOMER_ATTRIBUTES:
        group_field = customer.field(args.group_by)
        if group_field is None:
            raise Unavailable("unsupported_grouping", [f"customer.{args.group_by}"])
        group = "customer"
    filters = args.filters
    if filters is not None:
        for name in sorted(filters.model_fields_set):
            target = getattr(filters, name)
            fm = customer.field(name)
            if fm is None:
                raise Unavailable("unsupported_filter", [f"customer.{name}"])
            values = inverse(fm, str(target))
            conditions.append(Condition("customer", fm, values or ("\x00none",)))
    uses_customer = group == "customer" or any(
        c.owner == "customer" for c in conditions
    )
    if uses_customer and base_concept != "customer":
        if base.customer_link is None or not same_store(base_concept, "customer"):
            raise Unavailable(
                "unsupported_grouping" if group == "customer" else "unsupported_filter"
            )
        join = True

    rng = resolve_range(args, mapping, as_of, timed=time_field is not None)
    start = end = None
    if metric in SNAPSHOT_METRICS:
        rng = None
    if rng is not None:
        if time_field is None:
            raise Unavailable("unsupported_filter", [f"{base_concept}.time"])
        start = dt.datetime.combine(rng[0], dt.time(), tzinfo=tz)
        end = dt.datetime.combine(rng[1] + dt.timedelta(days=1), dt.time(), tzinfo=tz)
    return Plan(
        metric=metric,
        capability=capability,
        base_concept=base_concept,
        base=base,
        customer=customer,
        agg=agg,
        value=value,
        distinct=distinct,
        time=time_field,
        start=start,
        end=end,
        conditions=tuple(conditions),
        group=group,
        period=args.period,
        group_field=group_field,
        join_customer=join,
        active_at=active_at,
        start_field=start_field,
        end_field=end_field,
        tz=tz_name,
    )


# --- result shaping ---------------------------------------------------------------


@dataclass
class RawGroups:
    """(raw key, value, rows) per group, plus the overall total."""

    groups: list[tuple[str | None, float, int]]
    total_value: float
    total_count: int


def period_label(day: str, period: str | None) -> str:
    if period == "month":
        return day[:7]
    if period == "quarter":
        month = int(day[5:7])
        return f"{day[:4]}-Q{(month - 1) // 3 + 1}"
    return day[:10]


def _number(value: Any) -> float:
    if value is None:
        return 0.0
    if isinstance(value, Decimal):
        return float(value)
    try:
        return float(value)
    except (TypeError, ValueError):
        return 0.0


def shape(
    plan_: Plan,
    raw: RawGroups,
    *,
    args: AnalyzeMetricArgs,
    currency: str,
    as_of: str,
) -> AnalyzeMetricOutput:
    scale = (plan_.value.scale or 1) if plan_.value is not None else 1
    merged: dict[str, list[float]] = {}
    excluded = 0
    reasons: dict[str, int] = {}
    for key, value, count in raw.groups:
        if plan_.group == "none":
            label = "total"
        elif key is None:
            excluded += count
            reasons["null_values"] = reasons.get("null_values", 0) + count
            continue
        elif plan_.group == "period":
            label = period_label(key, plan_.period)
        else:
            fm = plan_.group_field
            mapped = (
                fm.valueMap.get(key)
                if fm is not None and fm.valueMap is not None
                else key
            )
            if mapped is None:
                excluded += count
                reasons["unmapped_values"] = reasons.get("unmapped_values", 0) + count
                continue
            label = mapped
        entry = merged.setdefault(label, [0.0, 0])
        entry[0] += _number(value) / scale
        entry[1] += count
    if plan_.agg == "distinct" and plan_.group == "period":
        pass  # per-period distinct counts come from the query itself
    keys = sorted(merged)
    if plan_.group not in ("none", "period"):
        keys.sort(key=lambda k: -merged[k][0])
    rows = [
        {"key": k, "value": round(merged[k][0], 4), "count": int(merged[k][1])}
        for k in keys
    ][: min(args.groups, MAX_GROUPS)]
    total_value = round(raw.total_value / scale, 4)
    date_range = None
    if plan_.start and plan_.end:
        date_range = {
            "start": plan_.start.date().isoformat(),
            "end": (plan_.end - dt.timedelta(days=1)).date().isoformat(),
        }
    return AnalyzeMetricOutput.model_validate(
        {
            "metric": plan_.metric,
            "unit": UNIT[plan_.metric],
            "currency": currency if UNIT[plan_.metric] == "currency" else None,
            "group_by": args.group_by,
            "period": args.period,
            "date_range": date_range,
            "available": True,
            "unavailable_reason": None,
            "missing": [],
            "rows": [] if plan_.group == "none" else rows,
            "total": {"value": total_value, "count": int(raw.total_count)},
            "coverage": {
                "considered": int(raw.total_count),
                "excluded": excluded,
                "reasons": [
                    {"code": c, "count": n} for c, n in sorted(reasons.items())
                ][:8],
            },
            "as_of": as_of,
            "capability": plan_.capability,
        }
    )


def unavailable(
    args: AnalyzeMetricArgs,
    reason: str,
    missing: Sequence[str],
    *,
    currency: str,
    as_of: str,
) -> AnalyzeMetricOutput:
    return AnalyzeMetricOutput.model_validate(
        {
            "metric": args.metric,
            "unit": UNIT[args.metric],
            "currency": currency if UNIT[args.metric] == "currency" else None,
            "group_by": args.group_by,
            "period": args.period,
            "date_range": None,
            "available": False,
            "unavailable_reason": reason,
            "missing": [m for m in missing if m][:20],
            "rows": [],
            "total": None,
            "coverage": {"considered": 0, "excluded": 0, "reasons": []},
            "as_of": as_of,
            "capability": METRIC_CAPABILITY[args.metric],
        }
    )


# --- backends ---------------------------------------------------------------------


class Backend(Protocol):
    kind: Literal["postgresql", "mongodb"]

    def aggregate(self, plan_: Plan) -> RawGroups: ...

    def count(self, concept: ConceptMap) -> int: ...

    def duplicate_keys(self, concept: ConceptMap, sample: int) -> int: ...

    def null_count(self, concept: ConceptMap, fm: FieldMap, sample: int) -> int: ...

    def distinct_values(
        self, concept: ConceptMap, fm: FieldMap, limit: int
    ) -> list[str]: ...

    def orphans(self, child: ConceptMap, customer: ConceptMap, sample: int) -> int: ...

    def bad_keys(self, concept: ConceptMap, sample: int) -> int: ...

    def fetch(
        self,
        concept: ConceptMap,
        paths: Sequence[str],
        equals: tuple[str, str] | None,
        limit: int,
    ) -> list[dict[str, Any]]: ...


def _pg_col(alias: str, fm: FieldMap | str) -> sql.Composable:
    path = fm.path if isinstance(fm, FieldMap) else fm
    if "." in path:
        raise Unavailable("unsupported_filter", [path])
    return sql.Identifier(alias, path)


def _pg_rel(concept: ConceptMap) -> sql.Composable:
    rel = concept.relation
    return (
        sql.Identifier(rel.schema_, rel.name)
        if rel.schema_
        else sql.Identifier(rel.name)
    )


ConnectionFactory = Callable[[], Any]


@dataclass
class PostgresBackend:
    """One PostgreSQL store: ``connection()`` yields a connection (pool or pinned)."""

    connection: Callable[[], Any]
    timeout_ms: int
    kind: Literal["postgresql", "mongodb"] = "postgresql"

    @contextmanager
    def _tx(self) -> Iterator[psycopg.Connection[Any]]:
        with self.connection() as conn:
            with conn.transaction():
                conn.execute("SET TRANSACTION READ ONLY")
                conn.execute(
                    sql.SQL("SET LOCAL statement_timeout = {}").format(
                        sql.Literal(self.timeout_ms)
                    )
                )
                yield conn

    def compile(self, p: Plan, *, grouped: bool) -> tuple[sql.Composed, list[Any]]:
        params: list[Any] = []
        b = "b"
        rel_b = _pg_rel(p.base)
        joins: list[sql.Composable] = []
        if p.join_customer:
            link = p.base.customer_link
            assert link is not None
            joins.append(
                sql.SQL("JOIN {rel} AS {c} ON ({bl})::text = ({cp})::text").format(
                    rel=_pg_rel(p.customer),
                    c=sql.Identifier("c"),
                    bl=_pg_col(b, link),
                    cp=_pg_col("c", p.customer.primaryKey),
                )
            )
        owner_alias = {"base": b, "customer": "c" if p.join_customer else b}
        where: list[sql.Composable] = []
        for cond in p.conditions:
            col = _pg_col(owner_alias[cond.owner], cond.field)
            if cond.is_null is not None:
                where.append(
                    sql.SQL(
                        "{} IS NOT NULL" if not cond.is_null else "{} IS NULL"
                    ).format(col)
                )
            else:
                where.append(sql.SQL("({})::text = ANY(%s)").format(col))
                params.append(list(cond.values))
        ts: sql.Composable | None = None
        if p.time is not None:
            ts = sql.SQL("({})::timestamptz").format(_pg_col(b, p.time))
        if p.start is not None and ts is not None:
            where.append(sql.SQL("{} >= %s AND {} < %s").format(ts, ts))
            params.extend([p.start, p.end])
        if p.active_at is not None and p.start_field is not None:
            where.append(
                sql.SQL("({})::timestamptz <= %s").format(_pg_col(b, p.start_field))
            )
            params.append(p.active_at)
            if p.end_field is not None:
                end_col = sql.SQL("({})::timestamptz").format(_pg_col(b, p.end_field))
                where.append(sql.SQL("({e} IS NULL OR {e} > %s)").format(e=end_col))
                params.append(p.active_at)
        if p.agg == "sum":
            assert p.value is not None
            value: sql.Composable = sql.SQL("coalesce(sum(({})::numeric), 0)").format(
                _pg_col(b, p.value)
            )
        elif p.agg == "distinct":
            assert p.distinct is not None
            value = sql.SQL("count(DISTINCT ({})::text)").format(_pg_col(b, p.distinct))
        else:
            value = sql.SQL("count(*)")
        if grouped and p.group == "period":
            assert ts is not None and p.period is not None
            key: sql.Composable = sql.SQL(
                "to_char(date_trunc({unit}, {ts}), 'YYYY-MM-DD')"
            ).format(unit=sql.Literal(p.period), ts=ts)
        elif grouped and p.group in ("base", "customer"):
            assert p.group_field is not None
            alias = b if p.group == "base" else ("c" if p.join_customer else b)
            key = sql.SQL("({})::text").format(_pg_col(alias, p.group_field))
        else:
            key = sql.SQL("NULL::text")
        query = sql.SQL(
            "SELECT {key} AS k, {value} AS v, count(*) AS n "
            "FROM {rel} AS {b} {joins} {where} {group}"
        ).format(
            key=key,
            value=value,
            rel=rel_b,
            b=sql.Identifier(b),
            joins=sql.SQL(" ").join(joins),
            where=(
                sql.SQL("WHERE ") + sql.SQL(" AND ").join(where)
                if where
                else sql.SQL("")
            ),
            group=(
                sql.SQL("GROUP BY 1 ORDER BY 1 LIMIT 500")
                if grouped and p.group != "none"
                else sql.SQL("")
            ),
        )
        return query, params

    def aggregate(self, plan_: Plan) -> RawGroups:
        try:
            with self._tx() as conn:
                conn.execute(
                    sql.SQL("SET LOCAL TIME ZONE {}").format(sql.Literal(plan_.tz))
                )
                q, params = self.compile(plan_, grouped=True)
                rows = (
                    conn.execute(q, params).fetchall() if plan_.group != "none" else []
                )
                tq, tparams = self.compile(plan_, grouped=False)
                total = conn.execute(tq, tparams).fetchone()
        except psycopg.Error as exc:
            raise SourceError(classify_postgres(exc)) from None
        groups = [(r[0], _number(r[1]), int(r[2])) for r in rows]
        if plan_.group == "none":
            groups = [
                (
                    None,
                    _number(total[1]) if total else 0.0,
                    int(total[2]) if total else 0,
                )
            ]
        return RawGroups(
            groups, _number(total[1]) if total else 0.0, int(total[2]) if total else 0
        )

    # --- bounded validation checks (P9-12) ---------------------------------

    def _scalar(self, query: sql.Composed, params: Sequence[Any] = ()) -> int:
        try:
            with self._tx() as conn:
                row = conn.execute(query, list(params)).fetchone()
        except psycopg.Error as exc:
            raise SourceError(classify_postgres(exc)) from None
        return int(row[0] or 0) if row else 0

    def duplicate_keys(self, concept: ConceptMap, sample: int) -> int:
        pk = _pg_col("s", concept.primaryKey)
        return self._scalar(
            sql.SQL(
                "SELECT count(*) - count(DISTINCT ({pk})::text) FROM "
                "(SELECT {col} FROM {rel} LIMIT {n}) AS s"
            ).format(
                pk=pk,
                col=sql.Identifier(concept.primaryKey),
                rel=_pg_rel(concept),
                n=sql.Literal(sample),
            )
        )

    def null_count(self, concept: ConceptMap, fm: FieldMap, sample: int) -> int:
        return self._scalar(
            sql.SQL(
                "SELECT count(*) FILTER (WHERE {c} IS NULL) FROM "
                "(SELECT {col} FROM {rel} LIMIT {n}) AS s"
            ).format(
                c=_pg_col("s", fm),
                col=sql.Identifier(fm.path),
                rel=_pg_rel(concept),
                n=sql.Literal(sample),
            )
        )

    def distinct_values(
        self, concept: ConceptMap, fm: FieldMap, limit: int
    ) -> list[str]:
        query = sql.SQL(
            "SELECT DISTINCT ({c})::text FROM {rel} AS b "
            "WHERE {c} IS NOT NULL LIMIT {n}"
        ).format(c=_pg_col("b", fm), rel=_pg_rel(concept), n=sql.Literal(limit))
        try:
            with self._tx() as conn:
                return [str(r[0]) for r in conn.execute(query).fetchall()]
        except psycopg.Error as exc:
            raise SourceError(classify_postgres(exc)) from None

    def orphans(self, child: ConceptMap, customer: ConceptMap, sample: int) -> int:
        link = child.customer_link
        assert link is not None
        return self._scalar(
            sql.SQL(
                "SELECT count(*) FROM (SELECT {lcol} FROM {rel} LIMIT {n}) AS s "
                "WHERE {l} IS NOT NULL AND NOT EXISTS "
                "(SELECT 1 FROM {crel} AS c WHERE ({cp})::text = ({l})::text)"
            ).format(
                lcol=sql.Identifier(link),
                rel=_pg_rel(child),
                n=sql.Literal(sample),
                l=_pg_col("s", link),
                crel=_pg_rel(customer),
                cp=_pg_col("c", customer.primaryKey),
            )
        )

    def bad_keys(self, concept: ConceptMap, sample: int) -> int:
        return self._scalar(
            sql.SQL(
                "SELECT count(*) FROM (SELECT {col} FROM {rel} LIMIT {n}) AS s "
                "WHERE NOT (({k})::text ~ '^[A-Za-z0-9_-]{{1,64}}$')"
            ).format(
                col=sql.Identifier(concept.primaryKey),
                rel=_pg_rel(concept),
                n=sql.Literal(sample),
                k=_pg_col("s", concept.primaryKey),
            )
        )

    def count(self, concept: ConceptMap) -> int:
        try:
            with self._tx() as conn:
                row = conn.execute(
                    sql.SQL("SELECT count(*) FROM {}").format(_pg_rel(concept))
                ).fetchone()
        except psycopg.Error as exc:
            raise SourceError(classify_postgres(exc)) from None
        return int(row[0]) if row else 0

    def fetch(
        self,
        concept: ConceptMap,
        paths: Sequence[str],
        equals: tuple[str, str] | None,
        limit: int,
    ) -> list[dict[str, Any]]:
        """Raw values of ``paths`` (Legacy_Profile reads): a fixed SELECT of
        quoted columns, an optional ``(column)::text = %s`` filter with a bound
        value, and a row cap, in a read-only transaction with a timeout."""
        cols = sql.SQL(", ").join(_pg_col("b", p) for p in paths)
        where: sql.Composable = sql.SQL("")
        params: list[Any] = []
        if equals is not None:
            where = sql.SQL(" WHERE ({})::text = %s").format(_pg_col("b", equals[0]))
            params.append(equals[1])
        query = sql.SQL("SELECT {cols} FROM {rel} AS b{where} LIMIT {n}").format(
            cols=cols, rel=_pg_rel(concept), where=where, n=sql.Literal(limit)
        )
        try:
            with self._tx() as conn:
                rows = conn.execute(query, params).fetchall()
        except psycopg.Error as exc:
            raise SourceError(classify_postgres(exc)) from None
        return [dict(zip(paths, row)) for row in rows]


def _date_expr(path: str) -> dict[str, Any]:
    return {
        "$convert": {"input": f"${path}", "to": "date", "onError": None, "onNull": None}
    }


LOOKUP_KEYS: Final = frozenset({"from", "localField", "foreignField", "as"})


def check_pipeline(
    pipeline: Sequence[Mapping[str, Any]], lookups: Collection[str] = ()
) -> None:
    """Allowlisted stages only; a ``$lookup`` must be the simple equality form
    into one of ``lookups`` (the mapped customer collection), never a
    sub-pipeline or another collection."""
    for stage in pipeline:
        if len(stage) != 1 or next(iter(stage)) not in ALLOWED_STAGES:
            raise SourceError("unsupported")
        lookup = stage.get("$lookup")
        if lookup is not None and (
            not isinstance(lookup, Mapping)
            or set(lookup) != LOOKUP_KEYS
            or lookup.get("from") not in lookups
        ):
            raise SourceError("unsupported")


@dataclass
class MongoBackend:
    client: MongoClient[dict[str, Any]]
    database: str
    timeout_ms: int
    kind: Literal["postgresql", "mongodb"] = "mongodb"
    usable: Callable[[], bool] = field(default=lambda: True)

    def compile(self, p: Plan, *, grouped: bool) -> list[dict[str, Any]]:
        base_match: dict[str, Any] = {}
        cust_match: dict[str, Any] = {}
        expr: list[Any] = []
        prefix = "_c." if p.join_customer else ""
        for cond in p.conditions:
            target = (
                base_match
                if cond.owner == "base" or not p.join_customer
                else cust_match
            )
            path = (prefix if cond.owner == "customer" else "") + cond.field.path
            if cond.is_null is not None:
                target[path] = {"$eq": None} if cond.is_null else {"$ne": None}
            else:
                values: list[Any] = list(cond.values)
                values += [int(v) for v in cond.values if v.lstrip("-").isdigit()]
                target[path] = {"$in": values}
        if p.time is not None and p.start is not None:
            ts = _date_expr(p.time.path)
            expr += [{"$gte": [ts, p.start]}, {"$lt": [ts, p.end]}]
        if p.active_at is not None and p.start_field is not None:
            expr.append({"$lte": [_date_expr(p.start_field.path), p.active_at]})
            if p.end_field is not None:
                end = _date_expr(p.end_field.path)
                expr.append(
                    {"$or": [{"$eq": [end, None]}, {"$gt": [end, p.active_at]}]}
                )
        pipeline: list[dict[str, Any]] = []
        if expr:
            base_match["$expr"] = {"$and": expr}
        if base_match:
            pipeline.append({"$match": base_match})
        if p.join_customer:
            link = p.base.customer_link
            assert link is not None
            pipeline += [
                {
                    "$lookup": {
                        "from": p.customer.relation.name,
                        "localField": link,
                        "foreignField": p.customer.primaryKey,
                        "as": "_c",
                    }
                },
                {"$unwind": "$_c"},
            ]
            if cust_match:
                pipeline.append({"$match": cust_match})
        key: Any = None
        if grouped and p.group == "period":
            assert p.time is not None
            key = {
                "$dateToString": {
                    "format": "%Y-%m-%d",
                    "timezone": p.tz,
                    "date": {
                        "$dateTrunc": {
                            "date": _date_expr(p.time.path),
                            "unit": p.period,
                            "timezone": p.tz,
                        }
                    },
                }
            }
        elif grouped and p.group in ("base", "customer"):
            assert p.group_field is not None
            path = (prefix if p.group == "customer" else "") + p.group_field.path
            key = {"$toString": f"${path}"}
        if p.agg == "distinct":
            assert p.distinct is not None
            pipeline += [
                {
                    "$group": {
                        "_id": {"k": key, "d": f"${p.distinct}"},
                        "n": {"$sum": 1},
                    }
                },
                {"$group": {"_id": "$_id.k", "v": {"$sum": 1}, "n": {"$sum": "$n"}}},
            ]
        else:
            if p.agg == "sum":
                assert p.value is not None
                value: Any = {
                    "$sum": {
                        "$convert": {
                            "input": f"${p.value.path}",
                            "to": "double",
                            "onError": 0,
                            "onNull": 0,
                        }
                    }
                }
            else:
                value = {"$sum": 1}
            pipeline.append({"$group": {"_id": key, "v": value, "n": {"$sum": 1}}})
        pipeline += [{"$sort": {"_id": 1}}, {"$limit": 500}]
        check_pipeline(pipeline, (p.customer.relation.name,))
        return pipeline

    def _run(
        self, concept: ConceptMap, pipeline: list[dict[str, Any]]
    ) -> list[dict[str, Any]]:
        if not self.usable():
            raise SourceError("egress_refused")
        try:
            coll = self.client[self.database][concept.relation.name]
            return list(
                coll.aggregate(pipeline, maxTimeMS=self.timeout_ms, allowDiskUse=False)
            )
        except Exception as exc:
            raise SourceError(classify_mongo(exc)) from None

    def aggregate(self, plan_: Plan) -> RawGroups:
        rows = (
            self._run(plan_.base, self.compile(plan_, grouped=True))
            if plan_.group != "none"
            else []
        )
        total_rows = self._run(plan_.base, self.compile(plan_, grouped=False))
        total = total_rows[0] if total_rows else {"v": 0, "n": 0}
        groups = [
            (
                None if r.get("_id") is None else str(r["_id"]),
                _number(r.get("v")),
                int(r.get("n", 0)),
            )
            for r in rows
        ]
        if plan_.group == "none":
            groups = [(None, _number(total.get("v")), int(total.get("n", 0)))]
        return RawGroups(groups, _number(total.get("v")), int(total.get("n", 0)))

    # --- bounded validation checks (P9-12) ---------------------------------

    def _agg(
        self,
        concept: ConceptMap,
        pipeline: list[dict[str, Any]],
        lookups: Collection[str] = (),
    ) -> list[dict[str, Any]]:
        check_pipeline(pipeline, lookups)
        return self._run(concept, pipeline)

    def duplicate_keys(self, concept: ConceptMap, sample: int) -> int:
        rows = self._agg(
            concept,
            [
                {"$limit": sample},
                {"$group": {"_id": f"${concept.primaryKey}", "n": {"$sum": 1}}},
                {"$match": {"n": {"$gt": 1}}},
                {"$group": {"_id": None, "dups": {"$sum": {"$subtract": ["$n", 1]}}}},
            ],
        )
        return int(rows[0]["dups"]) if rows else 0

    def null_count(self, concept: ConceptMap, fm: FieldMap, sample: int) -> int:
        rows = self._agg(
            concept,
            [
                {"$limit": sample},
                {"$match": {fm.path: None}},
                {"$group": {"_id": None, "n": {"$sum": 1}}},
            ],
        )
        return int(rows[0]["n"]) if rows else 0

    def distinct_values(
        self, concept: ConceptMap, fm: FieldMap, limit: int
    ) -> list[str]:
        rows = self._agg(
            concept,
            [
                {"$match": {fm.path: {"$ne": None}}},
                {"$group": {"_id": {"$toString": f"${fm.path}"}}},
                {"$limit": limit},
            ],
        )
        return [str(r["_id"]) for r in rows]

    def orphans(self, child: ConceptMap, customer: ConceptMap, sample: int) -> int:
        link = child.customer_link
        assert link is not None
        rows = self._agg(
            child,
            [
                {"$limit": sample},
                {"$match": {link: {"$ne": None}}},
                {
                    "$lookup": {
                        "from": customer.relation.name,
                        "localField": link,
                        "foreignField": customer.primaryKey,
                        "as": "_c",
                    }
                },
                {"$match": {"_c": {"$size": 0}}},
                {"$group": {"_id": None, "n": {"$sum": 1}}},
            ],
            lookups=(customer.relation.name,),
        )
        return int(rows[0]["n"]) if rows else 0

    def bad_keys(self, concept: ConceptMap, sample: int) -> int:
        rows = self._agg(
            concept,
            [
                {"$limit": sample},
                {
                    "$match": {
                        concept.primaryKey: {
                            "$not": {"$regex": "^[A-Za-z0-9_-]{1,64}$"}
                        }
                    }
                },
                {"$group": {"_id": None, "n": {"$sum": 1}}},
            ],
        )
        return int(rows[0]["n"]) if rows else 0

    def count(self, concept: ConceptMap) -> int:
        if not self.usable():
            raise SourceError("egress_refused")
        try:
            return int(
                self.client[self.database][
                    concept.relation.name
                ].estimated_document_count(maxTimeMS=self.timeout_ms)
            )
        except Exception as exc:
            raise SourceError(classify_mongo(exc)) from None

    def fetch(
        self,
        concept: ConceptMap,
        paths: Sequence[str],
        equals: tuple[str, str] | None,
        limit: int,
    ) -> list[dict[str, Any]]:
        """Raw values of ``paths`` (Legacy_Profile reads): a projection of
        validated paths, an optional equality on one path with the value as
        data (never an operator), a row cap and ``maxTimeMS``."""
        if not self.usable():
            raise SourceError("egress_refused")
        query: dict[str, Any] = {}
        if equals is not None:
            # The value is data: a string, plus its integer form for numeric ids.
            values: list[Any] = [equals[1]]
            if equals[1].isdigit():
                values.append(int(equals[1]))
            query = {equals[0]: {"$in": values}}
        projection = {p: 1 for p in paths}
        if "_id" not in paths:
            projection["_id"] = 0
        try:
            docs = list(
                self.client[self.database][concept.relation.name]
                .find(query, projection, max_time_ms=self.timeout_ms)
                .limit(limit)
            )
        except Exception as exc:
            raise SourceError(classify_mongo(exc)) from None
        return [{p: _dotted(doc, p) for p in paths} for doc in docs]


def _dotted(doc: Mapping[str, Any], path: str) -> Any:
    """The value at a dotted path; BSON dates (naive, always UTC) become aware."""
    value: Any = doc
    for part in path.split("."):
        if not isinstance(value, Mapping):
            return None
        value = value.get(part)
    if isinstance(value, dt.datetime) and value.tzinfo is None:
        return value.replace(tzinfo=dt.timezone.utc)
    return value


# --- the semantic source ------------------------------------------------------------


@dataclass
class SemanticSource:
    """A mapped source: describe and analyze over its backends (one per concept)."""

    kind: Literal["internal", "external"]
    label: str
    mapping: MappingDocument
    mapping_version: int | None
    backends: dict[str, Backend]
    as_of: Callable[[], dt.datetime]
    as_of_policy: Literal["dataset", "request_time", "mapped_field"] = "request_time"
    quality: list[dict[str, Any]] = field(default_factory=list)

    def _as_of_text(self, moment: dt.datetime) -> str:
        utc = moment.astimezone(dt.timezone.utc).replace(microsecond=0)
        return utc.isoformat().replace("+00:00", "Z")

    def same_store(self, a: str, b: str) -> bool:
        return self.backends.get(a) is not None and self.backends.get(
            a
        ) is self.backends.get(b)

    def describe(self) -> DescribeDataSourceOutput:
        moment = self.as_of()
        history = self.mapping.asOf.history
        states = evaluate(self.mapping, external=self.kind == "external")
        concepts: list[ConceptOut] = []
        for concept in CONCEPTS:
            mapped = self.mapping.concepts.get(concept)
            names = CONCEPT_FIELDS[concept]
            concepts.append(
                ConceptOut(
                    concept=concept,
                    mapped=mapped is not None,
                    missing_optional=[
                        n for n in names if mapped is None or n not in mapped.fields
                    ][:30],
                )
            )
        return DescribeDataSourceOutput(
            source=SourceOut(
                kind=self.kind,
                label=self.label,
                as_of=self._as_of_text(moment),
                as_of_policy=self.as_of_policy,
                time_zone=self.mapping.asOf.timeZone,
                history=HistoryOut(
                    earliest=history.earliest.isoformat() if history.earliest else None,
                    latest=history.latest.isoformat() if history.latest else None,
                    max_range_days=history.maxRangeDays,
                ),
                mapping_version=self.mapping_version,
            ),
            capabilities=[
                CapabilityOut.model_validate(
                    {"id": s.id, "available": s.available, "missing": list(s.missing)}
                )
                for s in states
            ],
            concepts=concepts,
            data_quality=[QualityOut.model_validate(q) for q in self.quality][:50],
        )

    def analyze(self, args: AnalyzeMetricArgs) -> AnalyzeMetricOutput:
        moment = self.as_of()
        as_of_text = self._as_of_text(moment)
        currency = self.mapping.currency
        try:
            p = plan(
                args,
                self.mapping,
                moment,
                external=self.kind == "external",
                same_store=self.same_store,
            )
        except Unavailable as exc:
            return unavailable(
                args, exc.reason, exc.missing, currency=currency, as_of=as_of_text
            )
        backend = self.backends.get(p.base_concept)
        if backend is None:
            return unavailable(
                args, "capability_unavailable", [], currency=currency, as_of=as_of_text
            )
        try:
            raw = backend.aggregate(p)
        except Unavailable as exc:
            return unavailable(
                args, exc.reason, exc.missing, currency=currency, as_of=as_of_text
            )
        return shape(p, raw, args=args, currency=currency, as_of=as_of_text)

    def probe(self, capability: str) -> dict[str, Any]:
        """One bounded aggregate for a capability (REST 1.2.0 ``Probe``)."""
        metric = {
            "customer.list": "customer_count",
            "customer.segment_compare": "customer_count",
            "revenue.by_period": "revenue",
            "transaction.analysis": "transaction_count",
            "subscription.mrr": "mrr",
            "activity.trend": "event_count",
            "support.trend": "support_tickets",
        }.get(capability)
        states = {
            s.id: s for s in evaluate(self.mapping, external=self.kind == "external")
        }
        if metric is None or not states[capability].available:
            return {
                "capability": capability,
                "status": "skipped",
                "count": None,
                "latencyMs": None,
                "code": None,
            }
        group = None
        if capability == "customer.segment_compare":
            group = next(
                (
                    g
                    for g in ("plan_tier", "region", "industry", "status")
                    if self.mapping.concepts.customer.field(g)
                ),
                None,
            )
        args = AnalyzeMetricArgs.model_validate(
            {"metric": metric, **({"group_by": group} if group else {}), "limit": 5}
        )
        started = time.perf_counter()
        try:
            result = self.analyze(args)
        except SourceError as exc:
            return {
                "capability": capability,
                "status": "failed",
                "count": None,
                "latencyMs": None,
                "code": exc.code,
            }
        latency = round((time.perf_counter() - started) * 1000)
        if not result.available:
            return {
                "capability": capability,
                "status": "failed",
                "count": None,
                "latencyMs": latency,
                "code": result.unavailable_reason,
            }
        count = result.total.count if result.total else 0
        return {
            "capability": capability,
            "status": "ok",
            "count": count,
            "latencyMs": latency,
            "code": None,
        }
