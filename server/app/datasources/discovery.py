"""Read-only schema discovery and the masked preview (P9-07, P9-08, P9-09).

PostgreSQL and Supabase
    One catalogue query set over ``pg_catalog`` on a pinned, read-only session:
    tables, views, materialized views, foreign and partitioned tables the login
    may ``SELECT``; their columns (type, nullability), primary keys, foreign keys
    and indexes; ``reltuples`` as the row estimate (never a ``count(*)``). Only
    what the login's own privileges reveal.

MongoDB
    ``listCollections`` (names and kind), ``estimatedDocumentCount`` and a
    bounded ``$sample`` (at most 100 documents, ``maxTimeMS``) from which field
    paths, BSON types and presence are inferred; indexes from ``listIndexes``.
    Sampled values are used in memory only and never returned.

Limits: at most 200 relations and 200 fields per relation; names outside the
contract patterns are skipped and the snapshot is marked partial. The preview
returns at most 10 rows of discovered fields, hides credential-like fields and
masks emails and personal fields; nothing is stored.
"""

from __future__ import annotations

import datetime as dt
import re
import time
from collections.abc import Iterable, Mapping, Sequence
from decimal import Decimal
from typing import Any, Final

import psycopg
from psycopg import sql
from pymongo import MongoClient

from app.datasources.errors import SourceError, classify_mongo, classify_postgres

MAX_RELATIONS: Final = 200
MAX_FIELDS: Final = 200
MAX_KEYS: Final = 50
SAMPLE_SIZE: Final = 100
MAX_DEPTH: Final = 8
PREVIEW_LIMIT: Final = 10
VALUE_CHARS: Final = 200

SEGMENT: Final = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")
SCHEMA_NAME: Final = re.compile(r"^[A-Za-z_][A-Za-z0-9_$-]{0,62}$")
RELATION_NAME: Final = re.compile(r"^[^\x00-\x1f.$]{1,128}$")
_HIDDEN: Final = re.compile(
    r"pass(word|wd)?|secret|token|api_?key|private|salt|hash|ssn|social_security|"
    r"credit|card_?number|cvv|cvc|iban|account_?number|otp|mfa|auth",
    re.I,
)
_MASKED: Final = re.compile(
    r"e_?mail|phone|mobile|first_?name|last_?name|full_?name|surname|contact|"
    r"address|street|post_?code|zip|ip_?addr|birth|dob|passport|national_?id",
    re.I,
)
_EMAIL: Final = re.compile(r"^[^@\s]{1,200}@[^@\s]{1,200}$")

PG_KIND: Final = {
    "r": "table",
    "p": "table",
    "v": "view",
    "m": "materialized_view",
    "f": "foreign_table",
}


def is_field_path(path: str) -> bool:
    parts = path.split(".")
    return (
        len(path) <= 128
        and len(parts) <= MAX_DEPTH
        and all(SEGMENT.match(p) for p in parts)
    )


# --- PostgreSQL ---------------------------------------------------------------

_PG_RELATIONS: Final = sql.SQL(
    """
SELECT c.oid, n.nspname, c.relname, c.relkind, c.reltuples::bigint
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
WHERE c.relkind IN ('r', 'p', 'v', 'm', 'f')
  AND NOT c.relispartition
  AND n.nspname NOT IN ('pg_catalog', 'information_schema')
  AND n.nspname !~ '^pg_(toast|temp_)'
  AND has_schema_privilege(n.oid, 'USAGE')
  AND has_table_privilege(c.oid, 'SELECT')
ORDER BY n.nspname, c.relname
LIMIT %s
"""
)
_PG_COLUMNS: Final = sql.SQL(
    """
SELECT a.attrelid, a.attname, pg_catalog.format_type(a.atttypid, a.atttypmod),
       NOT a.attnotnull
FROM pg_catalog.pg_attribute a
WHERE a.attrelid = ANY(%s) AND a.attnum > 0 AND NOT a.attisdropped
ORDER BY a.attrelid, a.attnum
"""
)
_PG_CONSTRAINTS: Final = sql.SQL(
    """
SELECT con.conrelid, con.contype,
       ARRAY(SELECT a.attname FROM unnest(con.conkey) WITH ORDINALITY k(n, i)
             JOIN pg_catalog.pg_attribute a
               ON a.attrelid = con.conrelid AND a.attnum = k.n ORDER BY k.i),
       fn.nspname, fc.relname,
       ARRAY(SELECT a.attname FROM unnest(con.confkey) WITH ORDINALITY k(n, i)
             JOIN pg_catalog.pg_attribute a
               ON a.attrelid = con.confrelid AND a.attnum = k.n ORDER BY k.i)
FROM pg_catalog.pg_constraint con
LEFT JOIN pg_catalog.pg_class fc ON fc.oid = con.confrelid
LEFT JOIN pg_catalog.pg_namespace fn ON fn.oid = fc.relnamespace
WHERE con.conrelid = ANY(%s) AND con.contype IN ('p', 'f')
"""
)
_PG_INDEXES: Final = sql.SQL(
    """
SELECT i.indrelid, i.indisunique,
       ARRAY(SELECT a.attname FROM unnest(i.indkey) WITH ORDINALITY k(n, o)
             JOIN pg_catalog.pg_attribute a
               ON a.attrelid = i.indrelid AND a.attnum = k.n ORDER BY k.o)
FROM pg_catalog.pg_index i
WHERE i.indrelid = ANY(%s)
"""
)


def discover_postgres(conn: psycopg.Connection[Any]) -> dict[str, Any]:
    """Catalogue discovery on an open, read-only connection."""
    partial = False
    try:
        rows = conn.execute(_PG_RELATIONS, (MAX_RELATIONS + 1,)).fetchall()
        if len(rows) > MAX_RELATIONS:
            partial = True
            rows = rows[:MAX_RELATIONS]
        oids = [int(r[0]) for r in rows]
        columns = conn.execute(_PG_COLUMNS, (oids,)).fetchall() if oids else []
        constraints = conn.execute(_PG_CONSTRAINTS, (oids,)).fetchall() if oids else []
        indexes = conn.execute(_PG_INDEXES, (oids,)).fetchall() if oids else []
    except psycopg.Error as exc:
        raise SourceError(classify_postgres(exc)) from None
    items: list[dict[str, Any]] = []
    for oid, schema, name, kind, tuples in rows:
        if not SCHEMA_NAME.match(schema) or not RELATION_NAME.match(name):
            partial = True
            continue
        pk: list[str] = []
        fks: list[dict[str, Any]] = []
        for rel, contype, cols, fschema, fname, fcols in constraints:
            if rel != oid:
                continue
            if contype == "p":
                pk = list(cols)
            elif fname and all(is_field_path(c) for c in [*cols, *fcols]):
                if SCHEMA_NAME.match(fschema or "") and RELATION_NAME.match(fname):
                    fks.append(
                        {
                            "fields": list(cols)[:8],
                            "target": {"schema": fschema, "name": fname},
                            "targetFields": list(fcols)[:8],
                        }
                    )
        fields: list[dict[str, Any]] = []
        for rel, column, type_name, nullable in columns:
            if rel != oid:
                continue
            if not is_field_path(column):
                partial = True
                continue
            if len(fields) >= MAX_FIELDS:
                partial = True
                break
            fields.append(
                {
                    "path": column,
                    "type": str(type_name)[:64],
                    "nullable": bool(nullable),
                    "primaryKey": column in pk,
                    "presence": None,
                }
            )
        idx = [
            {"fields": list(cols)[:8], "unique": bool(unique)}
            for rel, unique, cols in indexes
            if rel == oid and cols and all(is_field_path(c) for c in cols)
        ][:MAX_KEYS]
        items.append(
            {
                "relation": {"schema": schema, "name": name},
                "kind": PG_KIND.get(kind, "table"),
                "estimatedRows": (
                    int(tuples) if tuples is not None and tuples >= 0 else None
                ),
                "fields": fields,
                "foreignKeys": fks[:MAX_KEYS],
                "indexes": idx,
            }
        )
    return {"partial": partial, "items": items}


# --- MongoDB ------------------------------------------------------------------


def _bson_type(value: Any) -> str:
    if value is None:
        return "null"
    if isinstance(value, bool):
        return "bool"
    if isinstance(value, int):
        return "int"
    if isinstance(value, float):
        return "double"
    if isinstance(value, Decimal):
        return "decimal"
    if isinstance(value, str):
        return "string"
    if isinstance(value, dt.datetime):
        return "date"
    if isinstance(value, (bytes, bytearray)):
        return "binData"
    if isinstance(value, list):
        return "array"
    if isinstance(value, Mapping):
        return "object"
    name = type(value).__name__
    return {"ObjectId": "objectId", "Decimal128": "decimal", "Int64": "long"}.get(
        name, name[:64]
    )


def _flatten(
    doc: Mapping[str, Any], prefix: str, depth: int
) -> Iterable[tuple[str, Any]]:
    for key, value in doc.items():
        if not isinstance(key, str) or not SEGMENT.match(key):
            yield ("", None)  # marks the snapshot partial
            continue
        path = f"{prefix}.{key}" if prefix else key
        if isinstance(value, Mapping) and depth < MAX_DEPTH and value:
            yield from _flatten(value, path, depth + 1)
        else:
            yield (path, value)


def infer_fields(
    docs: Sequence[Mapping[str, Any]],
) -> tuple[list[dict[str, Any]], bool]:
    """Field paths, dominant types and presence of a sample; values discarded."""
    seen: dict[str, dict[str, int]] = {}
    present: dict[str, int] = {}
    partial = False
    for doc in docs:
        found: set[str] = set()
        for path, value in _flatten(doc, "", 1):
            if not path:
                partial = True
                continue
            types = seen.setdefault(path, {})
            kind = _bson_type(value)
            types[kind] = types.get(kind, 0) + 1
            found.add(path)
        for path in found:
            present[path] = present.get(path, 0) + 1
    fields: list[dict[str, Any]] = []
    total = max(1, len(docs))
    for path in sorted(seen, key=lambda p: (p != "_id", p)):
        if len(fields) >= MAX_FIELDS:
            partial = True
            break
        types = seen[path]
        non_null = {k: v for k, v in types.items() if k != "null"}
        dominant = max(non_null or types, key=lambda k: (non_null or types)[k])
        mixed = len(non_null) > 1
        fields.append(
            {
                "path": path,
                "type": (f"mixed:{dominant}" if mixed else dominant)[:64],
                "nullable": "null" in types or present.get(path, 0) < len(docs),
                "primaryKey": path == "_id",
                "presence": round(present.get(path, 0) / total, 4),
            }
        )
    return fields, partial


def discover_mongo(
    client: MongoClient[dict[str, Any]], database: str, timeout_ms: int
) -> dict[str, Any]:
    db = client[database]
    partial = False
    items: list[dict[str, Any]] = []
    try:
        infos = list(db.list_collections(maxTimeMS=timeout_ms))
        infos = [i for i in infos if not str(i.get("name", "")).startswith("system.")]
        infos.sort(key=lambda i: str(i.get("name", "")))
        if len(infos) > MAX_RELATIONS:
            partial = True
            infos = infos[:MAX_RELATIONS]
        for info in infos:
            name = str(info.get("name", ""))
            if not RELATION_NAME.match(name):
                partial = True
                continue
            kind = "view" if info.get("type") == "view" else "collection"
            coll = db[name]
            estimate: int | None = None
            if kind == "collection":
                try:
                    estimate = int(coll.estimated_document_count(maxTimeMS=timeout_ms))
                except Exception:
                    partial = True
            docs = list(
                coll.aggregate(
                    [{"$sample": {"size": SAMPLE_SIZE}}], maxTimeMS=timeout_ms
                )
            )
            fields, fields_partial = infer_fields(docs)
            partial = partial or fields_partial
            indexes: list[dict[str, Any]] = []
            if kind == "collection":
                for index in coll.list_indexes():
                    keys = [k for k in dict(index.get("key", {})) if is_field_path(k)]
                    if keys:
                        indexes.append(
                            {
                                "fields": keys[:8],
                                "unique": bool(index.get("unique", False)),
                            }
                        )
            items.append(
                {
                    "relation": {"schema": None, "name": name},
                    "kind": kind,
                    "estimatedRows": estimate,
                    "fields": fields,
                    "foreignKeys": [],
                    "indexes": indexes[:MAX_KEYS],
                }
            )
    except SourceError:
        raise
    except Exception as exc:
        raise SourceError(classify_mongo(exc)) from None
    return {"partial": partial, "items": items}


# --- masked preview -------------------------------------------------------------


def field_rule(path: str) -> str:
    """``hidden``, ``masked`` or ``plain`` from the field name alone."""
    leaf = path.rsplit(".", 1)[-1]
    if _HIDDEN.search(leaf):
        return "hidden"
    if _MASKED.search(leaf):
        return "masked"
    return "plain"


def mask_value(value: Any) -> str | None:
    if value is None:
        return None
    text = str(value)
    if _EMAIL.match(text):
        local, _, domain = text.partition("@")
        return f"{local[:1]}***@{domain[:VALUE_CHARS - 5]}"
    return f"{text[:1]}***" if text else ""


def plain_value(value: Any) -> str | int | float | bool | None:
    if value is None or isinstance(value, bool):
        return value
    if isinstance(value, int):
        return value if abs(value) < 2**53 else str(value)
    if isinstance(value, float):
        return value if value == value and abs(value) != float("inf") else None
    if isinstance(value, Decimal):
        return float(value)
    if isinstance(value, (dt.datetime, dt.date, dt.time)):
        return value.isoformat()[:VALUE_CHARS]
    if isinstance(value, (bytes, bytearray, memoryview)):
        return "[binary]"
    if isinstance(value, (list, dict)):
        return "[structured]"
    text = str(value)
    # An email in any field is masked, whatever the field is called.
    if _EMAIL.match(text):
        return mask_value(text)
    return text[:VALUE_CHARS]


def shape_preview(
    fields: Sequence[str], rows: Sequence[Mapping[str, Any]]
) -> dict[str, Any]:
    rules = {f: field_rule(f) for f in fields}
    visible = [f for f in fields if rules[f] != "hidden"]
    out_rows: list[dict[str, Any]] = []
    for row in rows[:PREVIEW_LIMIT]:
        shaped: dict[str, Any] = {}
        for f in visible:
            value = row.get(f)
            shaped[f] = (
                mask_value(value) if rules[f] == "masked" else plain_value(value)
            )
        out_rows.append(shaped)
    return {
        "columns": visible,
        "rows": out_rows,
        "masked": [f for f in fields if rules[f] == "masked"],
        "hidden": [f for f in fields if rules[f] == "hidden"],
    }


def preview_postgres(
    conn: psycopg.Connection[Any],
    schema: str | None,
    name: str,
    fields: Sequence[str],
    limit: int,
    timeout_ms: int,
) -> dict[str, Any]:
    """At most ``limit`` rows of existing columns, read in a read-only transaction."""
    allowed = [f for f in fields if is_field_path(f) and "." not in f][:MAX_FIELDS]
    if not allowed:
        return shape_preview([], [])
    target = sql.Identifier(schema, name) if schema else sql.Identifier(name)
    query = sql.SQL("SELECT {cols} FROM {rel} LIMIT {n}").format(
        cols=sql.SQL(", ").join(sql.Identifier(f) for f in allowed),
        rel=target,
        n=sql.Literal(min(PREVIEW_LIMIT, max(1, limit))),
    )
    try:
        with conn.transaction():
            conn.execute("SET TRANSACTION READ ONLY")
            conn.execute(
                sql.SQL("SET LOCAL statement_timeout = {}").format(
                    sql.Literal(timeout_ms)
                )
            )
            cur = conn.execute(query)
            names = [d.name for d in cur.description or []]
            rows = [dict(zip(names, r)) for r in cur.fetchall()]
    except psycopg.Error as exc:
        raise SourceError(classify_postgres(exc)) from None
    return shape_preview(allowed, rows)


def _get_path(doc: Mapping[str, Any], path: str) -> Any:
    node: Any = doc
    for part in path.split("."):
        if not isinstance(node, Mapping):
            return None
        node = node.get(part)
    return node


def preview_mongo(
    client: MongoClient[dict[str, Any]],
    database: str,
    name: str,
    fields: Sequence[str],
    limit: int,
    timeout_ms: int,
) -> dict[str, Any]:
    allowed = [f for f in fields if is_field_path(f)][:MAX_FIELDS]
    if not allowed or not RELATION_NAME.match(name):
        return shape_preview([], [])
    projection = {f: 1 for f in allowed if field_rule(f) != "hidden"}
    try:
        cursor = (
            client[database][name]
            .find({}, projection=projection or {"_id": 1})
            .limit(min(PREVIEW_LIMIT, max(1, limit)))
            .max_time_ms(timeout_ms)
        )
        docs = list(cursor)
    except Exception as exc:
        raise SourceError(classify_mongo(exc)) from None
    rows = [{f: _get_path(d, f) for f in allowed} for d in docs]
    return shape_preview(allowed, rows)


def elapsed_ms(started: float) -> int:
    return round((time.perf_counter() - started) * 1000)
