"""Customer_Repository: allowlisted, parameterised customer reads (design 11.3).

Validation runs before any SQL and names only the field. The SQL texts are
module constants composed at import from ``app.domain.sql_fragments``; every
caller value is a bound ``%(name)s`` parameter. Page and summary run in one
``REPEATABLE READ`` read-only transaction as the Analytics_Role. SQL computes
only exact ``count`` and ``sum``; averages are computed in Python and rounded
once, half to even. The caller supplies the As_Of_Date; this module never reads
``dataset_metadata`` or the wall clock.
"""

from __future__ import annotations

import re
from collections.abc import Mapping
from datetime import date, datetime
from decimal import Decimal
from typing import Any, Final

import psycopg

from app.domain.constants import (
    CUSTOMER_FILTER_VALUES,
    CUSTOMER_STATUSES,
    DATE_PATTERN,
    DEFAULT_CUSTOMER_LIMIT,
    MAX_DATE_RANGE_DAYS,
    MAX_TOOL_LIMIT,
)
from app.domain.formats import div_round_half_even, hundredths
from app.domain.sql_fragments import (
    ACTIVE_ON_DATE_SQL,
    CUSTOMER_ID_ORDER_SQL,
    SUBSCRIPTION_ID_ORDER_SQL,
)
from app.domain.status_rules import last_login_days, tenure_months
from app.repositories.connections import DatabaseConnections
from app.repositories.errors import RepositoryError, RepositoryValidationError, pg_error
from app.repositories.records import (
    CustomerPage,
    CustomerRecord,
    CustomerSummaryRecord,
    DateWindow,
)

FILTER_KEYS: Final = tuple(CUSTOMER_FILTER_VALUES)
_DATE = re.compile(DATE_PATTERN.replace("^", r"\A", 1).replace("$", r"\Z"))
ZERO: Final = Decimal("0.00")

BASE_CTE: Final = (
    "WITH base AS ("
    " SELECT c.id AS customer_id, "
    f"{CUSTOMER_ID_ORDER_SQL} AS id_seq,"
    " c.name AS company_name, c.contact_name, c.email AS contact_email,"
    " c.industry, c.segment AS plan_tier, c.region, c.status,"
    " c.created_at AS signup_date, c.churned_at, c.seats,"
    " COALESCE(act.monthly_price, 0.00) AS monthly_spend,"
    " cm.support_requests AS support_tickets_90d, cm.last_login_date,"
    " last_sub.term_months AS contract_months, cm.usage_score,"
    " COALESCE(cp.churn_risk, cm.rule_churn_risk) AS churn_risk,"
    " CASE WHEN cp.churn_risk IS NOT NULL THEN 'model' ELSE 'rule' END"
    " AS churn_risk_source"
    " FROM customers c"
    " JOIN customer_metrics cm ON cm.customer_id = c.id"
    " AND cm.as_of_date = %(as_of)s::date"
    " JOIN LATERAL (SELECT s.term_months FROM subscriptions s"
    " WHERE s.customer_id = c.id"
    f" ORDER BY s.start_date DESC, {SUBSCRIPTION_ID_ORDER_SQL} DESC LIMIT 1) last_sub"
    " ON true"
    " LEFT JOIN LATERAL (SELECT s.monthly_price FROM subscriptions s"
    f" WHERE s.customer_id = c.id AND ({ACTIVE_ON_DATE_SQL})"
    f" ORDER BY s.start_date DESC, {SUBSCRIPTION_ID_ORDER_SQL} DESC LIMIT 1) act"
    " ON true"
    " LEFT JOIN churn_predictions cp ON cp.customer_id = c.id"
    " AND cp.model_version = %(model_version)s::text"
    ")"
)
WHERE_SQL: Final = (
    " WHERE (%(industry)s::text IS NULL OR industry = %(industry)s::text)"
    " AND (%(plan_tier)s::text IS NULL OR plan_tier = %(plan_tier)s::text)"
    " AND (%(region)s::text IS NULL OR region = %(region)s::text)"
    " AND (%(status)s::text IS NULL OR status = %(status)s::text)"
    " AND (%(churn_risk)s::text IS NULL OR churn_risk = %(churn_risk)s::text)"
    " AND (%(date_start)s::date IS NULL OR signup_date >= %(date_start)s::date)"
    " AND (%(date_end)s::date IS NULL OR signup_date <= %(date_end)s::date)"
)
PAGE_SQL: Final = (
    BASE_CTE
    + " SELECT customer_id, company_name, contact_name, contact_email, industry,"
    " plan_tier, region, status, churn_risk, churn_risk_source, signup_date,"
    " churned_at, seats, monthly_spend, support_tickets_90d, last_login_date,"
    " contract_months, usage_score FROM base"
    + WHERE_SQL
    + " ORDER BY id_seq LIMIT %(limit)s"
)
SUMMARY_SQL: Final = (
    BASE_CTE
    + " SELECT status, count(*) AS n, COALESCE(sum(monthly_spend), 0.00) AS spend,"
    " COALESCE(sum(usage_score), 0.00) AS usage FROM base"
    + WHERE_SQL
    + " GROUP BY status"
)


def _plain_str(value: object) -> bool:
    return type(value) is str


def validate_filters(filter_params: object) -> dict[str, str]:
    if filter_params is None:
        return {}
    if not isinstance(filter_params, Mapping):
        raise RepositoryValidationError("filter_params")
    parsed: dict[str, str] = {}
    for key, value in filter_params.items():
        if not _plain_str(key) or key not in CUSTOMER_FILTER_VALUES:
            raise RepositoryValidationError("filter_params")
        if not _plain_str(value) or value not in CUSTOMER_FILTER_VALUES[key]:
            raise RepositoryValidationError(f"filter_params.{key}")
        parsed[key] = value
    return parsed


def _date(value: object, field: str) -> date:
    if not _plain_str(value) or not _DATE.match(str(value)):
        raise RepositoryValidationError(field)
    try:
        return date.fromisoformat(str(value))
    except ValueError:
        raise RepositoryValidationError(field) from None


def validate_date_range(date_range: object) -> DateWindow | None:
    """Signup window; each bound is optional (contract v1.1.0, Phase 4 UI-1).

    ``None`` means no ``date_range`` was supplied. ``{}`` gives ``(None, None)``
    (no date filter). A start alone keeps signups on or after it, an end alone
    those on or before it. The 365-day cap applies when both bounds are given.
    """
    if date_range is None:
        return None
    if not isinstance(date_range, Mapping) or not set(date_range) <= {"start", "end"}:
        raise RepositoryValidationError("date_range")
    start = (
        _date(date_range["start"], "date_range.start")
        if "start" in date_range
        else None
    )
    end = _date(date_range["end"], "date_range.end") if "end" in date_range else None
    if (
        start is not None
        and end is not None
        and (start > end or (end - start).days > MAX_DATE_RANGE_DAYS)
    ):
        raise RepositoryValidationError("date_range")
    return start, end


def validate_limit(limit: object) -> int:
    if limit is None:
        return DEFAULT_CUSTOMER_LIMIT
    if type(limit) is not int or not 1 <= limit <= MAX_TOOL_LIMIT:
        raise RepositoryValidationError("limit")
    return limit


def validate_model_version(value: object) -> str | None:
    if value is None:
        return None
    if (
        not _plain_str(value)
        or not 1 <= len(str(value)) <= 64
        or not str(value).strip()
    ):
        raise RepositoryValidationError("active_model_version")
    return str(value)


def validate_as_of(value: object) -> date:
    if isinstance(value, datetime) or not isinstance(value, date):
        raise RepositoryValidationError("as_of_date")
    return value


def summarise(groups: list[tuple[str, int, Decimal, Decimal]]) -> CustomerSummaryRecord:
    """Exact sums and counts in, rounded averages out (design 8.7)."""
    by_status = dict.fromkeys(CUSTOMER_STATUSES, 0)
    total = ZERO
    usage = ZERO
    count = 0
    for status, n, spend, use in groups:
        if status not in by_status:
            raise RepositoryError("database_error")
        by_status[status] += int(n)
        count += int(n)
        total += spend
        usage += use
    if count == 0:
        return CustomerSummaryRecord(0, ZERO, None, None, by_status)
    avg_spend = hundredths(div_round_half_even(int(total * 100), count))
    avg_usage = hundredths(div_round_half_even(int(usage * 100), count))
    return CustomerSummaryRecord(count, total, avg_spend, avg_usage, by_status)


def _in_range(value: int | Decimal, lo: int, hi: int) -> bool:
    return lo <= value <= hi


def to_record(row: tuple[Any, ...], as_of: date) -> CustomerRecord:
    (
        customer_id,
        company_name,
        contact_name,
        contact_email,
        industry,
        plan_tier,
        region,
        status,
        churn_risk,
        source,
        signup,
        churned_at,
        seats,
        monthly_spend,
        support,
        last_login,
        contract_months,
        usage,
    ) = row
    tenure = tenure_months(signup, churned_at, as_of)
    days = last_login_days(as_of, last_login, signup)
    checks = (
        _in_range(tenure, 0, 600),
        _in_range(monthly_spend, 0, 1_000_000),
        _in_range(support, 0, 1000),
        _in_range(days, 0, 3650),
        _in_range(contract_months, 1, 36),
        _in_range(usage, 0, 100),
        source in ("model", "rule"),
    )
    if not all(checks):
        raise RepositoryError("database_error")
    return CustomerRecord(
        customer_id=customer_id,
        company_name=company_name,
        contact_name=contact_name,
        contact_email=contact_email,
        industry=industry,
        plan_tier=plan_tier,
        region=region,
        status=status,
        churn_risk=churn_risk,
        churn_risk_source=source,
        signup_date=signup,
        seats=int(seats),
        tenure_months=tenure,
        monthly_spend=Decimal(monthly_spend),
        support_tickets_90d=int(support),
        last_login_days=days,
        contract_months=int(contract_months),
        usage_score=Decimal(usage),
    )


class CustomerRepository:
    def __init__(self, connections: DatabaseConnections) -> None:
        self._connections = connections

    def list_customers(
        self,
        *,
        as_of_date: object,
        filter_params: object = None,
        date_range: object = None,
        limit: object = None,
        active_model_version: object = None,
    ) -> CustomerPage:
        as_of = validate_as_of(as_of_date)
        filters = validate_filters(filter_params)
        window = validate_date_range(date_range)
        applied_limit = validate_limit(limit)
        model_version = validate_model_version(active_model_version)
        params: dict[str, object] = {key: filters.get(key) for key in FILTER_KEYS}
        params.update(
            as_of=as_of,
            day=as_of,
            model_version=model_version,
            date_start=window[0] if window else None,
            date_end=window[1] if window else None,
            limit=applied_limit,
        )
        pool = self._connections.postgres
        if pool is None:
            raise RepositoryError("not_configured")
        try:
            with pool.connection() as conn:
                conn.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ")
                rows = conn.execute(PAGE_SQL, params).fetchall()
                groups = conn.execute(SUMMARY_SQL, params).fetchall()
        except psycopg.Error as exc:
            raise pg_error(exc) from None
        except RepositoryError:
            raise
        except Exception as exc:  # pool timeout
            raise pg_error(exc) from None
        records = tuple(to_record(tuple(r), as_of) for r in rows)
        summary = summarise([(str(g[0]), int(g[1]), g[2], g[3]) for g in groups])
        return CustomerPage(records, summary, filters, window, applied_limit)
