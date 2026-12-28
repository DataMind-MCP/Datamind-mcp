"""Legacy_Profile (P9-21): the two original data tools over a mapped source.

``get_customer_metrics`` and ``search_activity_logs`` keep their MCP 1.2.0
argument and result schemas byte for byte. Their results are strict: every
customer field, every enum and every bound is required. A mapped source may
serve them only when its mapping supplies every input those results need and
the source's rows convert without a single invented value:

* customer: company name, contact name, contact email (masked like the
  internal data), industry, plan tier, region and status (value maps onto the
  DataMind values), signup and last-login dates, seats, usage score, support
  tickets in 90 days, and a churn risk band (mapped, or derived with Rule_V1);
* subscription: monthly price, term in months, start date and status (the
  latest term gives ``contract_months``; the active row on the reference day
  gives ``monthly_spend``), linked to the customer;
* activity event: event type and timestamp, linked to the customer;
* ``asOf.history.latest``: the reference day is the earlier of today and the
  history's last day.

:func:`legacy_report` checks the mapping statically and then converts a
bounded sample of every concept with the same code the tools use. Any missing
field, unsupported derivation, wrong type, null, unmapped value or value out of
the contract range makes Legacy_Profile unavailable, with one issue per cause
(existing REST 1.2.0 issue codes). At query time a row that does not convert
fails the call (``database_error``): nothing is guessed and nothing is read
from the internal stores.

The business rules come from the internal code: ``status_rules`` (tenure, last
login days, Rule_V1) and the minimisation rules. The tool pages (argument
validation, filters, summary, event order) are in
:mod:`app.services.legacy_profile`, beside the internal repositories they
reuse. Activity metadata is not mapped, so ``metadata`` is ``{}``.
"""

from __future__ import annotations

import datetime as dt
import re
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from decimal import ROUND_HALF_EVEN, Decimal, InvalidOperation
from typing import Any, Final

from bson.decimal128 import Decimal128
from bson.objectid import ObjectId

from app.datasources.errors import SourceError
from app.domain.constants import (
    CHURN_RISKS,
    CUSTOMER_STATUSES,
    ENTITY_ID_PATTERN,
    EVENT_TYPES,
    INDUSTRIES,
    PLAN_TIERS,
    REGIONS,
    SUBSCRIPTION_STATUSES,
)
from app.domain.status_rules import last_login_days, rule_v1, tenure_months
from app.repositories.errors import RepositoryValidationError
from app.repositories.records import ActivityRecord, CustomerRecord
from app.semantic.engine import Backend, Unavailable, zone
from app.semantic.model import ConceptMap, Derive, FieldMap, MappingDocument
from app.services.minimisation import (
    MinimisationError,
    mask_email,
    shorten_contact_name,
)

LEGACY_TOOLS: Final = frozenset({"get_customer_metrics", "search_activity_logs"})
TIME: Final = frozenset({"date", "timestamp"})
NUMBER: Final = frozenset({"number", "integer", "money"})
MONEY: Final = frozenset({"money", "number"})
INTEGER: Final = frozenset({"integer"})

# Rows one call may read; more fails closed instead of answering from a part.
MAX_CUSTOMERS: Final = 50_000
MAX_SUBSCRIPTIONS: Final = 200_000
MAX_EVENTS_PER_ACCOUNT: Final = 20_000
# Rows per concept converted by the validation check.
SAMPLE_ROWS: Final = 5_000

ENUM_VALUES: Final[dict[str, tuple[str, ...]]] = {
    "customer.industry": INDUSTRIES,
    "customer.plan_tier": PLAN_TIERS,
    "customer.region": REGIONS,
    "customer.status": CUSTOMER_STATUSES,
    "customer.churn_risk": CHURN_RISKS,
    "subscription.status": SUBSCRIPTION_STATUSES,
    "activity_event.event_type": EVENT_TYPES,
}
_ENTITY: Final = re.compile(ENTITY_ID_PATTERN[1:-1])
_NATURAL: Final = re.compile(r"^(.*?)(\d+)$")
CENT: Final = Decimal("0.01")


@dataclass(frozen=True)
class Need:
    """One business field a Legacy_Profile result needs."""

    concept: str
    field: str
    types: frozenset[str]
    optional: bool = False  # may be left unmapped
    nullable: bool = False  # mapped values may be null


NEEDS: Final[tuple[Need, ...]] = (
    Need("customer", "company_name", frozenset({"text"})),
    Need("customer", "contact_name", frozenset({"text"})),
    Need("customer", "contact_email", frozenset({"email"})),
    Need("customer", "industry", frozenset({"enum"})),
    Need("customer", "plan_tier", frozenset({"enum"})),
    Need("customer", "region", frozenset({"enum"})),
    Need("customer", "status", frozenset({"enum"})),
    Need("customer", "signup_at", TIME),
    # No login yet: the signup date is used, as for the internal data.
    Need("customer", "last_login_at", TIME, nullable=True),
    Need("customer", "seats", INTEGER),
    Need("customer", "usage_score", NUMBER),
    Need("customer", "support_tickets_90d", INTEGER),
    Need("customer", "churned_at", TIME, optional=True, nullable=True),
    Need("subscription", "monthly_price", MONEY),
    Need("subscription", "term_months", INTEGER),
    Need("subscription", "start_at", TIME),
    Need("subscription", "status", frozenset({"enum"})),
    Need("subscription", "end_at", TIME, optional=True, nullable=True),
    Need("activity_event", "event_type", frozenset({"enum"})),
    Need("activity_event", "occurred_at", TIME),
)


class Bad(Exception):
    """One value that cannot fill a strict result field (code and place only)."""

    def __init__(self, code: str, concept: str, field: str | None) -> None:
        super().__init__(code)
        self.code = code
        self.concept = concept
        self.field = field


def issue(
    code: str, concept: str | None, field: str | None, count: int | None = None
) -> dict[str, Any]:
    return {"code": code, "concept": concept, "field": field, "count": count}


# --- static requirements ----------------------------------------------------------


def static_issues(mapping: MappingDocument) -> list[dict[str, Any]]:
    """Every requirement the mapping itself does not meet (no data read)."""
    out: list[dict[str, Any]] = []
    for concept in ("subscription", "activity_event"):
        cm = mapping.concepts.get(concept)
        if cm is None:
            out.append(issue("missing_required_field", concept, None))
        elif cm.customer_link is None:
            out.append(issue("missing_required_field", concept, "customer"))
    for need in NEEDS:
        cm = mapping.concepts.get(need.concept)
        if cm is None:
            continue
        found = cm.fields.get(need.field)
        if found is None:
            if not need.optional:
                out.append(issue("missing_required_field", need.concept, need.field))
            continue
        if isinstance(found, Derive):
            # Only Rule_V1 for churn_risk has a validated derivation rule here.
            out.append(issue("unverified_check", need.concept, need.field))
            continue
        if found.type not in need.types:
            out.append(issue("type_mismatch", need.concept, need.field))
            continue
        allowed = ENUM_VALUES.get(f"{need.concept}.{need.field}")
        if allowed is not None and found.valueMap is not None:
            if any(v not in allowed for v in found.valueMap.values()):
                out.append(issue("unmapped_values", need.concept, need.field))
    risk = mapping.concepts.customer.fields.get("churn_risk")
    if risk is None:
        out.append(issue("missing_required_field", "customer", "churn_risk"))
    elif isinstance(risk, Derive):
        if risk.derive != "rule_v1_churn_risk":
            out.append(issue("unverified_check", "customer", "churn_risk"))
    elif risk.type != "enum":
        out.append(issue("type_mismatch", "customer", "churn_risk"))
    elif risk.valueMap is not None and any(
        v not in CHURN_RISKS for v in risk.valueMap.values()
    ):
        out.append(issue("unmapped_values", "customer", "churn_risk"))
    if mapping.asOf.history.latest is None:
        out.append(issue("history_boundary", None, None))
    return out


def statically_complete(mapping: MappingDocument) -> bool:
    return not static_issues(mapping)


# --- value conversion ---------------------------------------------------------------


def _fm(cm: ConceptMap, name: str) -> FieldMap | None:
    return cm.field(name)


def _key(value: Any, concept: str) -> str:
    if value is None:
        raise Bad("missing_primary_key", concept, None)
    if isinstance(value, bool):
        raise Bad("type_mismatch", concept, None)
    if isinstance(value, (int, ObjectId)):
        value = str(value)
    if not isinstance(value, str) or not _ENTITY.fullmatch(value):
        raise Bad("type_mismatch", concept, None)
    return value


def key_order(key: str) -> tuple[str, int, str]:
    """Natural order: ``CUST-9`` before ``CUST-10`` (the internal id order)."""
    m = _NATURAL.match(key)
    return (m.group(1), int(m.group(2)), key) if m else (key, -1, key)


def _text(value: Any, concept: str, field: str, *, max_len: int = 200) -> str:
    if value is None:
        raise Bad("null_values", concept, field)
    if not isinstance(value, str) or not value.strip() or len(value) > max_len:
        raise Bad("type_mismatch", concept, field)
    return value


def _enum(value: Any, fm: FieldMap, concept: str, field: str) -> str:
    if value is None:
        raise Bad("null_values", concept, field)
    if isinstance(value, bool) or not isinstance(value, (str, int)):
        raise Bad("type_mismatch", concept, field)
    raw = str(value)
    mapped = fm.valueMap.get(raw) if fm.valueMap is not None else raw
    if mapped is None or mapped not in ENUM_VALUES[f"{concept}.{field}"]:
        raise Bad("unmapped_values", concept, field)
    return mapped


def _decimal(value: Any, concept: str, field: str) -> Decimal:
    if value is None:
        raise Bad("null_values", concept, field)
    if isinstance(value, Decimal128):
        value = value.to_decimal()
    if isinstance(value, bool) or not isinstance(value, (int, float, Decimal)):
        raise Bad("type_mismatch", concept, field)
    try:
        number = Decimal(str(value)) if isinstance(value, float) else Decimal(value)
    except (InvalidOperation, ValueError):
        raise Bad("type_mismatch", concept, field) from None
    if not number.is_finite():
        raise Bad("type_mismatch", concept, field)
    return number


def _integer(value: Any, concept: str, field: str, lo: int, hi: int) -> int:
    number = _decimal(value, concept, field)
    if number != number.to_integral_value():
        raise Bad("type_mismatch", concept, field)
    whole = int(number)
    if not lo <= whole <= hi:
        raise Bad("type_mismatch", concept, field)
    return whole


def _hundredths(value: Any, fm: FieldMap, concept: str, field: str, hi: int) -> Decimal:
    number = _decimal(value, concept, field) / (fm.scale or 1)
    rounded = number.quantize(CENT, rounding=ROUND_HALF_EVEN)
    if not 0 <= rounded <= hi:
        raise Bad("type_mismatch", concept, field)
    return rounded


def _instant(value: Any, tz: dt.tzinfo, concept: str, field: str) -> dt.datetime:
    """Aware UTC time at millisecond precision; naive values are in ``tz``."""
    if value is None:
        raise Bad("null_values", concept, field)
    if isinstance(value, str):
        try:
            value = (
                dt.date.fromisoformat(value)
                if len(value) == 10
                else dt.datetime.fromisoformat(value.replace("Z", "+00:00"))
            )
        except ValueError:
            raise Bad("invalid_timestamp", concept, field) from None
    if isinstance(value, dt.datetime):
        moment = value if value.tzinfo is not None else value.replace(tzinfo=tz)
    elif isinstance(value, dt.date):
        moment = dt.datetime.combine(value, dt.time(), tzinfo=tz)
    else:
        raise Bad("invalid_timestamp", concept, field)
    utc = moment.astimezone(dt.timezone.utc)
    return utc.replace(microsecond=utc.microsecond // 1000 * 1000)


def _day(value: Any, tz: dt.tzinfo, concept: str, field: str) -> dt.date:
    """The calendar day of a date or timestamp in the mapping's time zone."""
    if isinstance(value, dt.date) and not isinstance(value, dt.datetime):
        return value
    return _instant(value, tz, concept, field).astimezone(tz).date()


def _field_zone(fm: FieldMap, default: dt.tzinfo) -> dt.tzinfo:
    return zone(fm.timeZone) if fm.timeZone else default


# --- reading ------------------------------------------------------------------------


def _read(
    backend: Backend,
    cm: ConceptMap,
    names: Sequence[str],
    *,
    link: bool,
    limit: int,
    equals: tuple[str, str] | None = None,
) -> list[dict[str, Any]]:
    """Rows as ``{"_key", "_link", <business name>: raw value}``."""
    paths: dict[str, str] = {"_key": cm.primaryKey}
    if link and cm.customer_link is not None:
        paths["_link"] = cm.customer_link
    for name in names:
        fm = _fm(cm, name)
        if fm is not None:
            paths[name] = fm.path
    unique = list(dict.fromkeys(paths.values()))
    try:
        rows = backend.fetch(cm, unique, equals, limit)
    except Unavailable:
        raise SourceError("unsupported") from None
    return [{name: row.get(path) for name, path in paths.items()} for row in rows]


CUSTOMER_FIELDS: Final = (
    "company_name",
    "contact_name",
    "contact_email",
    "industry",
    "plan_tier",
    "region",
    "status",
    "churn_risk",
    "signup_at",
    "last_login_at",
    "churned_at",
    "seats",
    "usage_score",
    "support_tickets_90d",
)
SUBSCRIPTION_FIELDS: Final = (
    "monthly_price",
    "term_months",
    "start_at",
    "end_at",
    "status",
)
EVENT_FIELDS: Final = ("event_type", "occurred_at")


@dataclass(frozen=True)
class Sub:
    key: str
    customer: str
    start: dt.date
    end: dt.date | None
    active_status: bool
    term: int
    price: Decimal


def subscription_row(
    row: Mapping[str, Any], cm: ConceptMap, tz: dt.tzinfo
) -> Sub | None:
    """One subscription row, or None when it links to no customer."""
    c = "subscription"
    key = _key(row["_key"], c)
    if row.get("_link") is None:
        return None
    customer = _key(row["_link"], c)
    start_fm = _fm(cm, "start_at")
    end_fm = _fm(cm, "end_at")
    price_fm = _fm(cm, "monthly_price")
    status_fm = _fm(cm, "status")
    assert start_fm and price_fm and status_fm
    start = _day(row["start_at"], _field_zone(start_fm, tz), c, "start_at")
    end = (
        None
        if end_fm is None or row.get("end_at") is None
        else _day(row["end_at"], _field_zone(end_fm, tz), c, "end_at")
    )
    status = _enum(row["status"], status_fm, c, "status")
    return Sub(
        key=key,
        customer=customer,
        start=start,
        end=end,
        active_status=status == "active",
        term=_integer(row["term_months"], c, "term_months", 1, 36),
        price=_hundredths(row["monthly_price"], price_fm, c, "monthly_price", 10**6),
    )


def customer_record(
    row: Mapping[str, Any],
    cm: ConceptMap,
    subs: Sequence[Sub],
    ref: dt.date,
    tz: dt.tzinfo,
) -> CustomerRecord | None:
    """The strict record of one customer; None without a subscription or
    when the customer signed up after the reference day."""
    c = "customer"
    customer_id = _key(row["_key"], c)
    fms = {name: _fm(cm, name) for name in CUSTOMER_FIELDS}
    signup_fm = fms["signup_at"]
    assert signup_fm is not None
    signup = _day(row["signup_at"], _field_zone(signup_fm, tz), c, "signup_at")
    login_fm = fms["last_login_at"]
    churn_fm = fms["churned_at"]
    last_login = (
        None
        if login_fm is None or row.get("last_login_at") is None
        else _day(row["last_login_at"], _field_zone(login_fm, tz), c, "last_login_at")
    )
    churned = (
        None
        if churn_fm is None or row.get("churned_at") is None
        else _day(row["churned_at"], _field_zone(churn_fm, tz), c, "churned_at")
    )
    company = _text(row["company_name"], c, "company_name")
    contact = _text(row["contact_name"], c, "contact_name")
    email = _text(row["contact_email"], c, "contact_email", max_len=254)
    try:
        shorten_contact_name(contact)
        mask_email(email)
    except MinimisationError as exc:
        raise Bad("type_mismatch", c, exc.field) from None
    enums = {
        name: _enum(row[name], fm, c, name)
        for name in ("industry", "plan_tier", "region", "status")
        if (fm := fms[name]) is not None
    }
    seats = _integer(row["seats"], c, "seats", 0, 9007199254740991)
    support = _integer(row["support_tickets_90d"], c, "support_tickets_90d", 0, 1000)
    usage_fm = fms["usage_score"]
    assert usage_fm is not None
    usage = _hundredths(row["usage_score"], usage_fm, c, "usage_score", 100)
    days = last_login_days(ref, last_login, signup)
    risk_fm = fms["churn_risk"]
    risk = (
        _enum(row["churn_risk"], risk_fm, c, "churn_risk")
        if risk_fm is not None
        else rule_v1(days, support, usage)
    )
    if signup > ref or not subs:
        return None
    latest = max(subs, key=lambda s: (s.start, key_order(s.key)))
    active = [
        s
        for s in subs
        if s.active_status and s.start <= ref and (s.end is None or s.end >= ref)
    ]
    spend = (
        max(active, key=lambda s: (s.start, key_order(s.key))).price
        if active
        else Decimal("0.00")
    )
    return CustomerRecord(
        customer_id=customer_id,
        company_name=company,
        contact_name=contact,
        contact_email=email,
        industry=enums["industry"],
        plan_tier=enums["plan_tier"],
        region=enums["region"],
        status=enums["status"],
        churn_risk=risk,
        churn_risk_source="rule",
        signup_date=signup,
        seats=seats,
        tenure_months=tenure_months(signup, churned, ref),
        monthly_spend=spend,
        support_tickets_90d=support,
        last_login_days=days,
        contract_months=latest.term,
        usage_score=usage,
    )


def event_record(
    row: Mapping[str, Any], cm: ConceptMap, tz: dt.tzinfo
) -> tuple[ActivityRecord, str]:
    c = "activity_event"
    key = _key(row["_key"], c)
    customer = _key(row.get("_link"), c)
    type_fm = _fm(cm, "event_type")
    time_fm = _fm(cm, "occurred_at")
    assert type_fm and time_fm
    return (
        ActivityRecord(
            customer_id=customer,
            event_type=_enum(row["event_type"], type_fm, c, "event_type"),
            timestamp=_instant(
                row["occurred_at"], _field_zone(time_fm, tz), c, "occurred_at"
            ),
            metadata={},
        ),
        key,
    )


# --- the source -----------------------------------------------------------------------


def reference_day(mapping: MappingDocument, now: dt.datetime) -> dt.date:
    """The earlier of today (mapping time zone) and the history's last day."""
    today = now.astimezone(zone(mapping.asOf.timeZone)).date()
    latest = mapping.asOf.history.latest
    return min(today, latest) if latest is not None else today


def _concept(mapping: MappingDocument, name: str) -> ConceptMap:
    cm = mapping.concepts.get(name)
    if cm is None:
        raise SourceError("unsupported")
    return cm


def _bounded(rows: list[dict[str, Any]], cap: int) -> list[dict[str, Any]]:
    if len(rows) > cap:
        raise SourceError("capacity")
    return rows


def read_customers(
    mapping: MappingDocument,
    backends: Mapping[str, Backend],
    ref: dt.date,
    *,
    limit: int = MAX_CUSTOMERS,
) -> list[CustomerRecord]:
    """Every customer record of the source in id order.

    Any row that does not convert raises :class:`Bad` (the call fails, nothing
    is guessed); more rows than the caps raise ``SourceError("capacity")``.
    """
    tz = zone(mapping.asOf.timeZone)
    cust = _concept(mapping, "customer")
    sub = _concept(mapping, "subscription")
    sub_rows = _bounded(
        _read(
            _backend(backends, "subscription"),
            sub,
            SUBSCRIPTION_FIELDS,
            link=True,
            limit=MAX_SUBSCRIPTIONS + 1,
        ),
        MAX_SUBSCRIPTIONS,
    )
    by_customer: dict[str, list[Sub]] = {}
    for row in sub_rows:
        item = subscription_row(row, sub, tz)
        if item is not None:
            by_customer.setdefault(item.customer, []).append(item)
    rows = _bounded(
        _read(
            _backend(backends, "customer"),
            cust,
            CUSTOMER_FIELDS,
            link=False,
            limit=limit + 1,
        ),
        limit,
    )
    seen: set[str] = set()
    records: list[CustomerRecord] = []
    for row in rows:
        key = _key(row["_key"], "customer")
        if key in seen:
            raise Bad("duplicate_keys", "customer", None)
        seen.add(key)
        record = customer_record(row, cust, by_customer.get(key, ()), ref, tz)
        if record is not None:
            records.append(record)
    records.sort(key=lambda r: key_order(r.customer_id))
    return records


def read_account_events(
    mapping: MappingDocument, backends: Mapping[str, Backend], customer_id: str
) -> list[tuple[ActivityRecord, str]]:
    """Every event of one account as (record, event key), unsorted."""
    tz = zone(mapping.asOf.timeZone)
    cm = _concept(mapping, "activity_event")
    link = cm.customer_link
    if link is None:
        raise SourceError("unsupported")
    rows = _bounded(
        _read(
            _backend(backends, "activity_event"),
            cm,
            EVENT_FIELDS,
            link=True,
            limit=MAX_EVENTS_PER_ACCOUNT + 1,
            equals=(link, customer_id),
        ),
        MAX_EVENTS_PER_ACCOUNT,
    )
    out: list[tuple[ActivityRecord, str]] = []
    for row in rows:
        record, key = event_record(row, cm, tz)
        if record.customer_id == customer_id:
            out.append((record, key))
    return out


def _backend(backends: Mapping[str, Backend], concept: str) -> Backend:
    backend = backends.get(concept)
    if backend is None:
        raise SourceError("unsupported")
    return backend


# --- validation -----------------------------------------------------------------------


@dataclass(frozen=True)
class LegacyReport:
    available: bool
    issues: list[dict[str, Any]]


def _count(found: dict[tuple[str, str, str | None], int], exc: Bad) -> None:
    key = (exc.code, exc.concept, exc.field)
    found[key] = found.get(key, 0) + 1


def data_issues(
    mapping: MappingDocument, backends: Mapping[str, Backend], now: dt.datetime
) -> list[dict[str, Any]]:
    """Convert a bounded sample of every concept with the tools' own code."""
    tz = zone(mapping.asOf.timeZone)
    ref = reference_day(mapping, now)
    found: dict[tuple[str, str, str | None], int] = {}
    cust = _concept(mapping, "customer")
    sub = _concept(mapping, "subscription")
    events = _concept(mapping, "activity_event")
    customer_backend = backends.get("customer")
    if customer_backend is None or customer_backend.count(cust) > MAX_CUSTOMERS:
        return [issue("unverified_check", "customer", None)]
    subs: dict[str, list[Sub]] = {}
    sub_backend = backends.get("subscription")
    event_backend = backends.get("activity_event")
    if sub_backend is None or event_backend is None:
        return [issue("unverified_check", None, None)]
    for row in _read(
        sub_backend, sub, SUBSCRIPTION_FIELDS, link=True, limit=SAMPLE_ROWS
    ):
        try:
            item = subscription_row(row, sub, tz)
        except Bad as exc:
            _count(found, exc)
            continue
        if item is not None:
            subs.setdefault(item.customer, []).append(item)
    keys: set[str] = set()
    for row in _read(
        customer_backend, cust, CUSTOMER_FIELDS, link=False, limit=SAMPLE_ROWS
    ):
        try:
            key = _key(row["_key"], "customer")
            if key in keys:
                raise Bad("duplicate_keys", "customer", None)
            keys.add(key)
            customer_record(row, cust, subs.get(key, ()), ref, tz)
        except Bad as exc:
            _count(found, exc)
    for row in _read(event_backend, events, EVENT_FIELDS, link=True, limit=SAMPLE_ROWS):
        try:
            event_record(row, events, tz)
        except Bad as exc:
            _count(found, exc)
    return [
        issue(code, concept, field, n)
        for (code, concept, field), n in sorted(
            found.items(), key=lambda kv: (kv[0][1], kv[0][2] or "", kv[0][0])
        )
    ]


def legacy_report(
    mapping: MappingDocument,
    backends: Mapping[str, Backend] | None,
    now: dt.datetime | None = None,
) -> LegacyReport:
    """Whether the four original tools may serve this source, and why not.

    Without backends only the static checks run and the profile is not
    available (the data was not checked). A source error during the data check
    also leaves it unavailable (fail closed).
    """
    issues = static_issues(mapping)
    if issues:
        return LegacyReport(False, issues)
    if backends is None:
        return LegacyReport(False, [issue("unverified_check", None, None)])
    moment = now or dt.datetime.now(dt.timezone.utc)
    try:
        issues = data_issues(mapping, backends, moment)
    except (SourceError, RepositoryValidationError):
        return LegacyReport(False, [issue("unverified_check", None, None)])
    return LegacyReport(not issues, issues)


def merge_issues(
    existing: Iterable[Mapping[str, Any]], extra: Iterable[dict[str, Any]]
) -> list[dict[str, Any]]:
    """``extra`` issues whose (code, concept, field) is not already reported."""
    seen = {(i.get("code"), i.get("concept"), i.get("field")) for i in existing}
    out: list[dict[str, Any]] = []
    for item in extra:
        key = (item["code"], item["concept"], item["field"])
        if key not in seen:
            seen.add(key)
            out.append(item)
    return out
