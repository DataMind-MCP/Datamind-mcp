"""Legacy_Profile pages (P9-21): the internal repository pages, from a mapped source.

:class:`LegacySource` produces the same ``CustomerPage`` and ``ActivityPage``
records as the Customer_Repository and the Activity_Repository, so the
unchanged service shaping (:func:`app.services.customers.metrics_result`,
:func:`app.services.activity.logs_output`) builds the MCP 1.2.0 results. The
arguments go through the repositories' own validators; the summary uses the
repository's ``summarise`` (exact sums, averages rounded once, half to even).

Differences from the internal reads, by design: the as-of date is the
reference day of the mapping (:func:`app.semantic.legacy.reference_day`),
``churn_risk`` is the mapped band or Rule_V1 (never a model score), and event
``metadata`` is ``{}`` (not mapped).
"""

from __future__ import annotations

import datetime as dt
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from decimal import Decimal

from app.repositories import activity as activity_repo
from app.repositories.customers import (
    summarise,
    validate_date_range,
    validate_filters,
    validate_limit,
)
from app.repositories.records import ActivityPage, CustomerPage
from app.semantic.engine import Backend
from app.semantic.legacy import (
    key_order,
    read_account_events,
    read_customers,
    reference_day,
)
from app.semantic.model import MappingDocument

ZERO = Decimal("0.00")


@dataclass(frozen=True)
class LegacySource:
    """Reads for the two Legacy_Profile tools over one source's backends."""

    mapping: MappingDocument
    backends: Mapping[str, Backend]
    now: Callable[[], dt.datetime]

    def customer_page(
        self,
        *,
        filter_params: object = None,
        date_range: object = None,
        limit: object = None,
    ) -> CustomerPage:
        filters = validate_filters(filter_params)
        window = validate_date_range(date_range)
        applied = validate_limit(limit)
        ref = reference_day(self.mapping, self.now())
        start, end = window if window is not None else (None, None)
        selected = [
            r
            for r in read_customers(self.mapping, self.backends, ref)
            if all(getattr(r, key) == value for key, value in filters.items())
            and (start is None or r.signup_date >= start)
            and (end is None or r.signup_date <= end)
        ]
        totals: dict[str, tuple[int, Decimal, Decimal]] = {}
        for r in selected:
            n, spend, usage = totals.get(r.status, (0, ZERO, ZERO))
            totals[r.status] = (n + 1, spend + r.monthly_spend, usage + r.usage_score)
        summary = summarise([(s, *totals[s]) for s in sorted(totals)])
        return CustomerPage(
            tuple(selected[:applied]), summary, filters, window, applied
        )

    def activity_page(self, arguments: Mapping[str, object]) -> ActivityPage:
        ref = reference_day(self.mapping, self.now())
        v = activity_repo.validate({**arguments, "as_of_date": ref})
        # No range: everything up to the end of the reference day (as internal).
        end = v["end"] if v["has_range"] else activity_repo.end_of_day(ref)
        matched = [
            (record, key)
            for record, key in read_account_events(
                self.mapping, self.backends, str(v["customer_id"])
            )
            if (v["event_types"] is None or record.event_type in v["event_types"])
            and (v["start"] is None or record.timestamp >= v["start"])
            and (end is None or record.timestamp <= end)
        ]
        # Newest first, then event key ascending (the internal sort).
        matched.sort(key=lambda item: key_order(item[1]))
        matched.sort(key=lambda item: item[0].timestamp, reverse=True)
        counts: dict[str, int] = {}
        for record, _ in matched:
            counts[record.event_type] = counts.get(record.event_type, 0) + 1
        events = tuple(record for record, _ in matched[: v["limit"]])
        return ActivityPage(events, counts, v["limit"])
