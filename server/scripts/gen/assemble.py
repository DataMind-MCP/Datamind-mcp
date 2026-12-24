"""Assembly: ids, ordering, statuses, statistics and the five files (design 7.7, 8).

All customers are simulated in index order. Ids are assigned in a post-pass:
customers by index; subscriptions by (customer index, ``start_date``,
creation order); transactions by (customer index, ``transaction_date``);
events by (timestamp ms, customer index, creation order). ``customers.status``
comes from ``status_rules.derive_customer`` (Req 7.17).
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass, field, replace
from datetime import date, timedelta
from decimal import Decimal
from pathlib import Path

from app.domain.constants import EVENT_TYPES, GENERATOR_VERSION, HISTORY_MONTHS
from app.domain.dataset_files import (
    EVENTS_FILE,
    MANIFEST,
    HashingWriter,
    dataset_checksum,
    dataset_version,
    render_manifest,
)
from app.domain.formats import (
    csv_row,
    date_of_ms,
    event_line,
    fmt_date,
    fmt_int,
    fmt_money,
    fmt_ts_ms,
)
from app.domain.ids import (
    CUSTOMER_PREFIX,
    EVENT_PREFIX,
    SUBSCRIPTION_PREFIX,
    TRANSACTION_PREFIX,
    make_id,
)
from app.domain.status_rules import (
    DerivedCustomer,
    EventAccumulator,
    Windows,
    derive_customer,
    is_active_on,
    subscription_status,
)
from scripts.gen.params import GeneratorParams
from scripts.gen.simulate import simulate_customer

CUSTOMER_COLUMNS = (
    "id",
    "name",
    "contact_name",
    "email",
    "segment",
    "industry",
    "region",
    "seats",
    "status",
    "created_at",
    "churned_at",
)
SUBSCRIPTION_COLUMNS = (
    "id",
    "customer_id",
    "subscription_type",
    "term_months",
    "monthly_price",
    "start_date",
    "end_date",
    "status",
    "cancelled_at",
)
TRANSACTION_COLUMNS = (
    "id",
    "customer_id",
    "subscription_id",
    "amount",
    "transaction_date",
    "transaction_status",
)
SNAPSHOT_OFFSET = timedelta(days=90)
ELIGIBLE_TENURE = timedelta(days=30)


@dataclass(frozen=True)
class SubscriptionOut:
    id: str
    sequence: int
    customer_id: str
    subscription_type: str
    term_months: int
    monthly_price: Decimal
    start_date: date
    end_date: date | None
    status: str
    cancelled_at: date | None


@dataclass(frozen=True)
class TransactionOut:
    id: str
    customer_id: str
    subscription_id: str
    amount: Decimal
    timestamp_ms: int
    status: str

    @property
    def day(self) -> date:
        return date_of_ms(self.timestamp_ms)


@dataclass(frozen=True)
class CustomerOut:
    id: str
    name: str
    contact_name: str
    email: str
    segment: str
    industry: str
    region: str
    seats: int
    status: str
    created_at: date
    churned_at: date | None


# (timestamp_ms, customer index, ordinal, event_type, metadata)
EventOut = tuple[int, int, int, str, dict[str, object]]


@dataclass
class Dataset:
    params: GeneratorParams
    customers: list[CustomerOut] = field(default_factory=list)
    subscriptions: list[SubscriptionOut] = field(default_factory=list)
    transactions: list[TransactionOut] = field(default_factory=list)
    events: list[EventOut] = field(default_factory=list)
    reference: dict[str, DerivedCustomer] = field(default_factory=dict)

    @property
    def snapshot_date(self) -> date:
        return self.params.as_of_date - SNAPSHOT_OFFSET

    def event_counts(self) -> dict[str, int]:
        counts = dict.fromkeys(EVENT_TYPES, 0)
        for event in self.events:
            counts[event[3]] += 1
        return counts

    def row_counts(self) -> dict[str, int]:
        return {
            "activity_events": len(self.events),
            "customers": len(self.customers),
            "subscriptions": len(self.subscriptions),
            "transactions": len(self.transactions),
        }

    def churn_label_rate(self) -> tuple[int, int]:
        """(eligible at T, churned in (T, T+90]) per dataset.md section 7."""
        t = self.snapshot_date
        by_customer: dict[str, list[SubscriptionOut]] = {}
        for sub in self.subscriptions:
            by_customer.setdefault(sub.customer_id, []).append(sub)
        eligible = churned = 0
        for c in self.customers:
            if c.created_at > t - ELIGIBLE_TENURE:
                continue
            if not any(is_active_on(s, t) for s in by_customer.get(c.id, [])):
                continue
            eligible += 1
            if c.churned_at is not None and t < c.churned_at <= t + SNAPSHOT_OFFSET:
                churned += 1
        return eligible, churned


def build_dataset(params: GeneratorParams) -> Dataset:
    as_of = params.as_of_date
    windows = Windows(as_of)
    data = Dataset(params)
    sub_seq = 0
    txn_seq = 0
    for index in range(1, params.customer_count + 1):
        sim = simulate_customer(params.seed, index, as_of)
        customer_id = make_id(CUSTOMER_PREFIX, index)
        sub_ids: list[str] = []
        subs: list[SubscriptionOut] = []
        for row in sim.subs:
            sub_seq += 1
            sub_id = make_id(SUBSCRIPTION_PREFIX, sub_seq)
            sub_ids.append(sub_id)
            draft = SubscriptionOut(
                sub_id,
                sub_seq,
                customer_id,
                row.subscription_type,
                row.term_months,
                row.monthly_price,
                row.start_date,
                row.end_date,
                "",
                row.cancelled_at,
            )
            subs.append(replace(draft, status=subscription_status(draft, as_of)))
        txn_ids: list[str] = []
        txns: list[TransactionOut] = []
        for t in sim.txns:
            txn_seq += 1
            txn_id = make_id(TRANSACTION_PREFIX, txn_seq)
            txn_ids.append(txn_id)
            txns.append(
                TransactionOut(
                    txn_id,
                    customer_id,
                    sub_ids[t.row],
                    t.amount,
                    t.timestamp_ms,
                    t.status,
                )
            )
        accumulator = EventAccumulator(windows)
        for ts, ordinal, event_type, meta in sim.events:
            if "transaction_index" in meta:
                local = int(str(meta["transaction_index"]))
                meta = {
                    "amount": txns[local].amount,
                    "billing_action": "purchase",
                    "transaction_id": txn_ids[local],
                }
            action = meta.get("billing_action")
            accumulator.add(
                event_type, date_of_ms(ts), action if isinstance(action, str) else None
            )
            data.events.append((ts, index, ordinal, event_type, meta))
        derived = derive_customer(sim.created_at, subs, txns, accumulator)
        data.reference[customer_id] = derived
        data.customers.append(
            CustomerOut(
                customer_id,
                sim.name,
                sim.contact_name,
                sim.email,
                sim.segment,
                sim.industry,
                sim.region,
                sim.seats,
                derived.status,
                sim.created_at,
                sim.churned_at,
            )
        )
        data.subscriptions.extend(subs)
        data.transactions.extend(txns)
    data.events.sort(key=lambda e: (e[0], e[1], e[2]))
    return data


def reference_metrics(dataset: Dataset) -> dict[str, DerivedCustomer]:
    """Per-customer ``customer_metrics`` values from Status_Rules (tests only)."""
    return dict(dataset.reference)


def _opt_date(value: date | None) -> str | None:
    return None if value is None else fmt_date(value)


def write_files(dataset: Dataset, directory: Path) -> dict[str, object]:
    """Write the four data files and the manifest; return the manifest."""
    sha: dict[str, str] = {}

    def write(name: str, body: Callable[[HashingWriter], None]) -> None:
        writer = HashingWriter(directory / name)
        try:
            body(writer)
        except BaseException:
            writer.abort()
            raise
        sha[name] = writer.close()

    def customers(w: HashingWriter) -> None:
        w.write(csv_row(CUSTOMER_COLUMNS))
        for c in dataset.customers:
            w.write(
                csv_row(
                    (
                        c.id,
                        c.name,
                        c.contact_name,
                        c.email,
                        c.segment,
                        c.industry,
                        c.region,
                        fmt_int(c.seats),
                        c.status,
                        fmt_date(c.created_at),
                        _opt_date(c.churned_at),
                    )
                )
            )

    def subscriptions(w: HashingWriter) -> None:
        w.write(csv_row(SUBSCRIPTION_COLUMNS))
        for s in dataset.subscriptions:
            w.write(
                csv_row(
                    (
                        s.id,
                        s.customer_id,
                        s.subscription_type,
                        fmt_int(s.term_months),
                        fmt_money(s.monthly_price),
                        fmt_date(s.start_date),
                        _opt_date(s.end_date),
                        s.status,
                        _opt_date(s.cancelled_at),
                    )
                )
            )

    def transactions(w: HashingWriter) -> None:
        w.write(csv_row(TRANSACTION_COLUMNS))
        for t in dataset.transactions:
            w.write(
                csv_row(
                    (
                        t.id,
                        t.customer_id,
                        t.subscription_id,
                        fmt_money(t.amount),
                        fmt_ts_ms(t.timestamp_ms),
                        t.status,
                    )
                )
            )

    def events(w: HashingWriter) -> None:
        for seq, (ts, index, _ordinal, event_type, meta) in enumerate(
            dataset.events, 1
        ):
            w.write(
                event_line(
                    {
                        "customer_id": make_id(CUSTOMER_PREFIX, index),
                        "event_id": make_id(EVENT_PREFIX, seq),
                        "event_type": event_type,
                        "metadata": meta,
                        "timestamp": fmt_ts_ms(ts),
                    }
                )
            )

    write("customers.csv", customers)
    write("subscriptions.csv", subscriptions)
    write("transactions.csv", transactions)
    write(EVENTS_FILE, events)
    checksum = dataset_checksum(sha)
    params = dataset.params
    manifest: dict[str, object] = {
        "as_of_date": fmt_date(params.as_of_date),
        "customer_count": params.customer_count,
        "dataset_checksum": checksum,
        "dataset_version": dataset_version(checksum),
        "event_counts": dataset.event_counts(),
        "generator_version": GENERATOR_VERSION,
        "history_months": HISTORY_MONTHS,
        "row_counts": dataset.row_counts(),
        "seed": params.seed,
        "sha256": dict(sha),
        "snapshot_date": fmt_date(dataset.snapshot_date),
    }
    data = render_manifest(manifest)
    writer = HashingWriter(directory / MANIFEST)
    writer.write(data.decode("ascii"))
    writer.close()
    return manifest
