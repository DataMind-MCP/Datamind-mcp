"""Per-customer simulation (design 7.3 to 7.6, dataset.md sections 4 to 6).

Each customer ``i`` (1-based) uses four independent substreams: ``attr``,
``life``, ``txn`` and ``evt``. No state crosses customers. The Latent_Risk
``latent`` is a local variable of :func:`simulate_customer`; it is passed to
the lifecycle and event steps and never stored in a returned record, written,
printed or logged (Req 7.7, D8 control 6).

Draw order inside each stream is part of ``GENERATOR_VERSION``; changing it
changes the bytes.
"""

from __future__ import annotations

import calendar
from dataclasses import dataclass, field
from datetime import date, timedelta
from decimal import Decimal
from typing import Final

from app.domain.constants import HISTORY_MONTHS
from app.domain.formats import day_start_ms, quantize_money
from scripts.gen.lists import (
    COMPANY_PREFIXES,
    COMPANY_SUFFIXES,
    EMAIL_DOMAINS,
    FEATURES,
    GIVEN_NAMES,
    SURNAMES,
    TICKET_CATEGORIES,
)
from scripts.gen.rng import substream

SEGMENT_WEIGHTS: Final = (("starter", 55), ("growth", 33), ("enterprise", 12))
INDUSTRY_WEIGHTS: Final = (
    ("fintech", 16),
    ("healthcare", 12),
    ("retail", 18),
    ("manufacturing", 12),
    ("logistics", 10),
    ("education", 10),
    ("saas", 22),
)
REGION_WEIGHTS: Final = (
    ("north_america", 42),
    ("europe", 30),
    ("apac", 20),
    ("middle_east", 8),
)
SEATS: Final = {"starter": (1, 10), "growth": (10, 60), "enterprise": (50, 500)}
TIER_SHIFT: Final = {"starter": 0.08, "growth": 0.0, "enterprise": -0.08}
INDUSTRY_SHIFT: Final = {
    "retail": 0.04,
    "education": 0.03,
    "logistics": 0.02,
    "saas": -0.02,
    "healthcare": -0.03,
    "fintech": 0.0,
    "manufacturing": 0.0,
}
BASE_PRICE: Final = {
    "starter": Decimal("49.00"),
    "growth": Decimal("199.00"),
    "enterprise": Decimal("799.00"),
}
LEVEL_FACTOR: Final = (Decimal("0.80"), Decimal("1.00"), Decimal("1.25"))
LEVEL_WEIGHTS: Final = ((0, 20), (1, 60), (2, 20))
TERM_WEIGHTS: Final = {
    "starter": ((1, 75), (12, 22), (24, 2), (36, 1)),
    "growth": ((1, 45), (12, 45), (24, 6), (36, 4)),
    "enterprise": ((1, 15), (12, 50), (24, 20), (36, 15)),
}
TERM_TYPE: Final = {1: "monthly", 12: "annual", 24: "multi_year", 36: "multi_year"}
TIER_ADJ: Final = {"starter": 0.010, "growth": 0.0, "enterprise": -0.008}
INDUSTRY_ADJ: Final = {
    "retail": 0.006,
    "education": 0.004,
    "logistics": 0.003,
    "saas": 0.002,
    "manufacturing": -0.002,
    "healthcare": -0.004,
    "fintech": 0.0,
}
# Behaviour types in draw order, with daily means (api_call scaled per segment).
BEHAVIOUR: Final = (
    ("login", 0.30),
    ("page_view", 0.55),
    ("dashboard_view", 0.18),
    ("report_export", 0.035),
    ("feature_usage", 0.12),
    ("api_call", 0.14),
)
API_MULT: Final = {"starter": 0.4, "growth": 1.0, "enterprise": 2.0}
CHANNEL_WEIGHTS: Final = (("web", 70), ("mobile", 20), ("api", 10))
PRIORITY_WEIGHTS: Final = (
    (0.4, (("low", 60), ("medium", 30), ("high", 10))),
    (0.7, (("low", 40), ("medium", 40), ("high", 20))),
    (2.0, (("low", 20), ("medium", 45), ("high", 35))),
)
HOUR_MS: Final = 3_600_000
DAY_MS: Final = 86_400_000
MINUTE_MS: Final = 60_000


def cancel_probability(
    latent: float,
    plan_tier: str,
    industry: str,
    term_months: int,
    renewal_index: int,
    noise: float,
) -> float:
    """The churn hazard: exactly the five enumerated inputs of Req 4.21.

    Contract renewal timing is two values (``term_months``, ``renewal_index``),
    so the five inputs are six parameters. ``churned_at`` is set only from a
    cancellation drawn with this probability.
    """
    h = (
        0.008
        + 0.055 * latent
        + TIER_ADJ[plan_tier]
        + INDUSTRY_ADJ[industry]
        + (noise - 0.5) * 0.01
    )
    h = min(0.25, max(0.002, h))
    p = h * min(term_months, 12)
    if renewal_index == 1 and term_months >= 12:
        p = p * 1.5
    return min(0.5, p)


def clamp(x: float, lo: float, hi: float) -> float:
    return min(hi, max(lo, x))


def add_months(day: date, months: int, day_of_month: int | None = None) -> date:
    """``day`` shifted by ``months``; the day is clamped to the month length."""
    total = day.year * 12 + (day.month - 1) + months
    year, month = divmod(total, 12)
    month += 1
    wanted = day.day if day_of_month is None else day_of_month
    return date(year, month, min(wanted, calendar.monthrange(year, month)[1]))


@dataclass
class SubRow:
    ordinal: int
    start_date: date
    term_months: int
    level: int
    monthly_price: Decimal
    end_date: date | None = None
    cancelled_at: date | None = None

    @property
    def subscription_type(self) -> str:
        return TERM_TYPE[self.term_months]


@dataclass(frozen=True)
class TxnRow:
    timestamp_ms: int
    day: date
    row: int  # index into the customer's subscription rows
    amount: Decimal
    status: str


# Event tuple: (timestamp_ms, ordinal, event_type, metadata). A purchase event
# holds the local transaction index in metadata["transaction_index"] until the
# assembly step replaces it with the final TXN- id.
Event = tuple[int, int, str, dict[str, object]]


@dataclass
class CustomerResult:
    index: int
    name: str
    contact_name: str
    email: str
    segment: str
    industry: str
    region: str
    seats: int
    created_at: date
    churned_at: date | None
    subs: list[SubRow] = field(default_factory=list)
    txns: list[TxnRow] = field(default_factory=list)
    events: list[Event] = field(default_factory=list)


def history_start(as_of: date) -> date:
    return add_months(as_of, -HISTORY_MONTHS)


def simulate_customer(seed: int, index: int, as_of: date) -> CustomerResult:
    attr = substream(seed, "attr", index)
    life = substream(seed, "life", index)
    txn = substream(seed, "txn", index)
    evt = substream(seed, "evt", index)

    segment = attr.weighted(SEGMENT_WEIGHTS)
    industry = attr.weighted(INDUSTRY_WEIGHTS)
    region = attr.weighted(REGION_WEIGHTS)
    seats = attr.between(*SEATS[segment])
    name = f"{attr.pick(COMPANY_PREFIXES)} {attr.pick(COMPANY_SUFFIXES)}"
    given = attr.pick(GIVEN_NAMES)
    surname = attr.pick(SURNAMES)
    domain = attr.pick(EMAIL_DOMAINS)
    w0 = history_start(as_of)
    span = (as_of - w0).days
    signup = w0 + timedelta(days=int(max(attr.u(), attr.u()) * span))
    latent = clamp(
        (attr.u() + attr.u() + attr.u()) / 3
        + TIER_SHIFT[segment]
        + INDUSTRY_SHIFT[industry],
        0.0,
        1.0,
    )

    result = CustomerResult(
        index=index,
        name=name,
        contact_name=f"{given} {surname}",
        email=f"{given}.{surname}.{index}@{domain}".lower(),
        segment=segment,
        industry=industry,
        region=region,
        seats=seats,
        created_at=signup,
        churned_at=None,
    )
    ordinal = 0

    def lifecycle_event(day: date, action: str) -> None:
        nonlocal ordinal
        ts = day_start_ms(day) + 9 * HOUR_MS + life.below(8 * HOUR_MS)
        result.events.append(
            (ts, ordinal, "billing_update", {"billing_action": action})
        )
        ordinal += 1

    # --- subscription lifecycle (life stream) -------------------------------
    level = life.weighted(LEVEL_WEIGHTS)
    term = life.weighted(TERM_WEIGHTS[segment])

    def price(lvl: int) -> Decimal:
        return quantize_money(BASE_PRICE[segment] * LEVEL_FACTOR[lvl])

    subs = result.subs
    subs.append(SubRow(0, signup, term, level, price(level)))
    lifecycle_event(signup, "subscription_started")
    billing: list[tuple[date, int]] = [(signup, 0)]
    term_start_k = 0
    renewal_index = 0
    billing_day = min(signup.day, 28)
    k = 1
    while True:
        day = add_months(signup, k, billing_day)
        if day > as_of:
            break
        current = subs[-1]
        renewal_point = (k - term_start_k) == current.term_months
        if renewal_point:
            renewal_index += 1
            noise = life.u()
            p = cancel_probability(
                latent, segment, industry, current.term_months, renewal_index, noise
            )
            if life.u() < p:
                current.cancelled_at = day
                result.churned_at = day  # the one place churned_at is set
                lifecycle_event(day, "cancelled")
                break
        change: str | None = None
        if current.level < 2 and life.chance(0.012 * (1.3 - latent)):
            change = "upgraded"
        elif current.level > 0 and life.chance(0.004 + 0.03 * latent):
            change = "downgraded"
        elif renewal_point:
            change = "renewed"
        if change is not None:
            new_level = current.level + (
                1 if change == "upgraded" else -1 if change == "downgraded" else 0
            )
            new_term = (
                current.term_months
                if life.chance(0.7)
                else life.weighted(TERM_WEIGHTS[segment])
            )
            current.end_date = day - timedelta(days=1)
            subs.append(SubRow(len(subs), day, new_term, new_level, price(new_level)))
            term_start_k = k
            lifecycle_event(day, change)
        billing.append((day, len(subs) - 1))
        k += 1

    # --- transactions (txn stream) -------------------------------------------
    for day, row in billing:
        ts = day_start_ms(day) + 2 * HOUR_MS + txn.below(4 * HOUR_MS)
        if txn.chance(0.01 + 0.07 * latent):
            status = "failed"
        elif txn.chance(0.006):
            status = "refunded"
        else:
            status = "completed"
        local = len(result.txns)
        result.txns.append(TxnRow(ts, day, row, subs[row].monthly_price, status))
        if status == "completed":
            result.events.append(
                (
                    ts,
                    ordinal,
                    "billing_update",
                    {"billing_action": "purchase", "transaction_index": local},
                )
            )
            ordinal += 1

    # --- behavioural events (evt stream) -------------------------------------
    last_day = as_of
    if result.churned_at is not None:
        last_day = min(as_of, result.churned_at - timedelta(days=1))
    api_mean = 0.14 * API_MULT[segment]
    priority_weights = next(w for limit, w in PRIORITY_WEIGHTS if latent < limit)
    ticket_p = (0.15 + 2.4 * latent * latent) / 30
    month_key: tuple[int, int] | None = None
    activity = 1.0
    day = signup
    while day <= last_day:
        if (day.year, day.month) != month_key:
            month_key = (day.year, day.month)
            activity = clamp(1.25 - 1.1 * latent + (evt.u() - 0.5) * 0.2, 0.1, 1.3)
        wf = 1.0 if day.weekday() < 5 else 0.25
        base = day_start_ms(day)
        for event_type, mean in BEHAVIOUR:
            m = api_mean if event_type == "api_call" else mean
            count = evt.binomial(6, min(0.95, m * activity * wf / 6))
            for _ in range(count):
                ts = base + evt.below(DAY_MS)
                if event_type == "api_call":
                    meta: dict[str, object] = {"channel": "api"}
                elif event_type == "feature_usage":
                    meta = {
                        "feature": evt.pick(FEATURES),
                        "channel": evt.weighted(CHANNEL_WEIGHTS),
                    }
                else:
                    meta = {"channel": evt.weighted(CHANNEL_WEIGHTS)}
                result.events.append((ts, ordinal, event_type, meta))
                ordinal += 1
                if event_type == "login" and evt.chance(0.85):
                    out = min(ts + evt.between(5, 240) * MINUTE_MS, base + DAY_MS - 1)
                    # The logout uses the channel of its login session.
                    channel = meta["channel"]
                    result.events.append((out, ordinal, "logout", {"channel": channel}))
                    ordinal += 1
        if evt.chance(ticket_p):
            ts = base + evt.below(DAY_MS)
            meta = {
                "ticket_category": evt.weighted(TICKET_CATEGORIES),
                "priority": evt.weighted(priority_weights),
            }
            result.events.append((ts, ordinal, "support_ticket", meta))
            ordinal += 1
        day += timedelta(days=1)
    return result
