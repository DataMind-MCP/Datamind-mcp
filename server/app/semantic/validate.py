"""Mapping validation (P9-11, P9-12): static checks against the discovery, then
bounded read-only data checks, then capabilities (REST 1.2.0 ValidationReport).

Blocking issues stop activation; warnings and unverified checks are reported.
Unmapped source values are reported with their count, never guessed. Data
checks read at most ``SAMPLE`` rows per check and only through the backend's
read-only transactions.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from typing import Any, Final

from app.datasources.errors import SourceError
from app.semantic.capabilities import evaluate
from app.semantic.engine import Backend
from app.semantic.legacy import legacy_report, merge_issues, static_issues
from app.semantic.model import CONCEPTS, ENUM_TARGETS, FieldMap, MappingDocument

SAMPLE: Final = 100_000
DISTINCT_LIMIT: Final = 500
NUMERIC_PG: Final = ("int", "numeric", "decimal", "double", "real", "money", "serial")
NUMERIC_MONGO: Final = ("int", "long", "double", "decimal")
TIME_PG: Final = ("timestamp", "date")
TEXT_TYPES: Final = ("text", "char", "string", "uuid")


def _issue(
    code: str,
    concept: str | None = None,
    field: str | None = None,
    count: int | None = None,
) -> dict[str, Any]:
    return {"code": code, "concept": concept, "field": field, "count": count}


def _discovered(
    items: Sequence[Mapping[str, Any]],
) -> dict[tuple[str | None, str], Mapping[str, Any]]:
    out: dict[tuple[str | None, str], Mapping[str, Any]] = {}
    for item in items:
        rel = item.get("relation") or {}
        out[(rel.get("schema"), str(rel.get("name")))] = item
    return out


def _field_type(item: Mapping[str, Any], path: str) -> str | None:
    for f in item.get("fields") or ():
        if f.get("path") == path:
            return str(f.get("type") or "")
    if item.get("kind") == "collection":
        for f in item.get("fields") or ():
            if str(f.get("path", "")).startswith(f"{path}."):
                return "object"
    return None


def _compatible(semantic: str, discovered: str) -> str:
    """``ok``, ``unverified`` or ``mismatch`` for a semantic type."""
    d = discovered.lower().removeprefix("mixed:")
    if semantic in ("integer", "number", "money"):
        if any(k in d for k in NUMERIC_PG) or d in NUMERIC_MONGO:
            return "ok"
        return "unverified" if any(k in d for k in TEXT_TYPES) else "mismatch"
    if semantic in ("timestamp", "date"):
        if any(k in d for k in TIME_PG) or d == "date":
            return "ok"
        return "unverified" if any(k in d for k in TEXT_TYPES) else "mismatch"
    if semantic == "boolean":
        return "ok" if d.startswith("bool") else "mismatch"
    return "ok"


def static_report(
    mapping: MappingDocument, items: Sequence[Mapping[str, Any]]
) -> tuple[list[dict[str, Any]], list[dict[str, Any]], list[dict[str, Any]]]:
    blocking: list[dict[str, Any]] = []
    warnings: list[dict[str, Any]] = []
    unverified: list[dict[str, Any]] = []
    found = _discovered(items)
    for concept in CONCEPTS:
        cm = mapping.concepts.get(concept)
        if cm is None:
            continue
        item = found.get(cm.relation.key())
        if item is None:
            blocking.append(_issue("unknown_relation", concept))
            continue
        if _field_type(item, cm.primaryKey) is None:
            blocking.append(_issue("missing_primary_key", concept))
        if concept != "customer":
            link = cm.customer_link
            if link is None:
                blocking.append(_issue("missing_required_field", concept, "customer"))
            elif _field_type(item, link) is None:
                blocking.append(_issue("unknown_field", concept, "customer"))
        for name, fm in cm.fields.items():
            if not isinstance(fm, FieldMap):
                unverified.append(_issue("unverified_check", concept, name))
                continue
            kind = _field_type(item, fm.path)
            if kind is None:
                blocking.append(_issue("unknown_field", concept, name))
                continue
            verdict = _compatible(fm.type, kind)
            if verdict == "mismatch":
                blocking.append(_issue("type_mismatch", concept, name))
            elif verdict == "unverified":
                unverified.append(
                    _issue(
                        (
                            "invalid_timestamp"
                            if fm.type in ("timestamp", "date")
                            else "unverified_check"
                        ),
                        concept,
                        name,
                    )
                )
            if fm.type == "enum" and fm.valueMap is not None:
                allowed = ENUM_TARGETS.get(f"{concept}.{name}")
                if allowed is not None and any(
                    v not in allowed for v in fm.valueMap.values()
                ):
                    blocking.append(_issue("unmapped_values", concept, name))
            if name in ("contact_email", "contact_name") and not fm.pii:
                warnings.append(_issue("pii_not_flagged", concept, name))
            if (
                fm.type in ("timestamp", "date")
                and fm.timeZone is None
                and mapping.asOf.timeZone == "UTC"
            ):
                pass
    for ref in mapping.asOf.timestampFields:
        if mapping.field(ref) is None:
            blocking.append(
                _issue("missing_required_field", ref.split(".")[0], ref.split(".")[1])
            )
    if (
        mapping.asOf.policy == "mapped_field"
        and mapping.asOf.field
        and mapping.field(mapping.asOf.field) is None
    ):
        blocking.append(
            _issue(
                "missing_required_field",
                mapping.asOf.field.split(".")[0],
                mapping.asOf.field.split(".")[1],
            )
        )
    return blocking, warnings, unverified


def data_report(
    mapping: MappingDocument, backends: Mapping[str, Backend]
) -> tuple[list[dict[str, Any]], list[dict[str, Any]], list[dict[str, Any]]]:
    blocking: list[dict[str, Any]] = []
    warnings: list[dict[str, Any]] = []
    unverified: list[dict[str, Any]] = []
    customer = mapping.concepts.customer
    for concept in CONCEPTS:
        cm = mapping.concepts.get(concept)
        backend = backends.get(concept)
        if cm is None or backend is None:
            continue
        try:
            dups = backend.duplicate_keys(cm, SAMPLE)
            if dups:
                blocking.append(_issue("duplicate_keys", concept, None, dups))
            if concept == "customer":
                bad = backend.bad_keys(cm, SAMPLE)
                if bad:
                    warnings.append(_issue("unverified_check", concept, "id", bad))
            for name, fm in cm.fields.items():
                if not isinstance(fm, FieldMap):
                    continue
                if fm.type in ("timestamp", "date", "money", "number", "integer"):
                    nulls = backend.null_count(cm, fm, SAMPLE)
                    if nulls:
                        warnings.append(_issue("null_values", concept, name, nulls))
                if fm.type == "enum":
                    values = backend.distinct_values(cm, fm, DISTINCT_LIMIT + 1)
                    known = (
                        set(fm.valueMap)
                        if fm.valueMap is not None
                        else set(ENUM_TARGETS.get(f"{concept}.{name}", values))
                    )
                    missing = [v for v in values if v not in known]
                    if missing:
                        warnings.append(
                            _issue("unmapped_values", concept, name, len(missing))
                        )
            if concept != "customer" and cm.customer_link is not None:
                if backends.get("customer") is backend:
                    orphans = backend.orphans(cm, customer, SAMPLE)
                    if orphans:
                        warnings.append(_issue("orphan_rows", concept, None, orphans))
                else:
                    unverified.append(_issue("unverified_check", concept, "customer"))
        except SourceError:
            unverified.append(_issue("unverified_check", concept))
    return blocking, warnings, unverified


def validation_report(
    mapping: MappingDocument,
    items: Sequence[Mapping[str, Any]],
    backends: Mapping[str, Backend] | None,
    *,
    external: bool = True,
) -> dict[str, Any]:
    blocking, warnings, unverified = static_report(mapping, items)
    if backends is not None and not blocking:
        b2, w2, u2 = data_report(mapping, backends)
        blocking += b2
        warnings += w2
        unverified += u2
    states = evaluate(mapping, external=external)
    # Legacy_Profile (P9-21): only on a mapping without blocking issues, with
    # the data checked; each reason is a warning (semantic analysis unaffected).
    if blocking:
        legacy_ok, legacy_issues = False, static_issues(mapping)
    else:
        legacy = legacy_report(mapping, backends)
        legacy_ok, legacy_issues = legacy.available, legacy.issues
    warnings += merge_issues(warnings + blocking, legacy_issues)
    return {
        "blocking": blocking[:200],
        "warnings": warnings[:200],
        "unverified": unverified[:200],
        "capabilities": [
            {
                "id": s.id,
                "available": s.available and not blocking,
                "missing": list(s.missing)[:20],
            }
            for s in states
        ],
        "legacyProfile": legacy_ok,
    }
