"""Dashboard_Repository: allowlisted, parameterised reads for the REST screens (P6-04).

D10 and ``docs/contracts/rest-api-contract.json``. The internal REST endpoints
need search, sorting, pagination and aggregates that the MCP tools do not offer,
so this module adds them beside the Phase 3 Customer_Repository, with the same
rules:

* every SQL text is a module constant composed at import from fixed fragments
  (``app.domain.sql_fragments``); caller values are bound ``%(name)s`` parameters;
* sort keys and filters come from allowlists, validated before any SQL runs;
* reads run in one ``REPEATABLE READ`` read-only transaction as the
  Analytics_Role (the pool sets ``default_transaction_read_only``);
* the churn band of each customer is the stored prediction of the active model
  version when one exists, otherwise Rule_V1 (D7); the source is returned per
  customer.

Values leave as Raw_Records (plain dicts with database types); the service layer
masks, formats and applies the role field rules.
"""

from __future__ import annotations

from collections.abc import Mapping
from datetime import date, datetime, timedelta, timezone
from typing import Any, Final

import psycopg
from psycopg.rows import dict_row

from app.domain.constants import CUSTOMER_FILTER_VALUES
from app.domain.sql_fragments import (
    ACTIVE_ON_DATE_SQL,
    CUSTOMER_ID_ORDER_SQL,
    SUBSCRIPTION_ID_ORDER_SQL,
)
from app.repositories.connections import DatabaseConnections
from app.repositories.errors import RepositoryError, RepositoryValidationError, pg_error

MAX_PAGE: Final = 1_000_000
MAX_PAGE_SIZE: Final = 100
MAX_SEARCH: Final = 100
MAX_TOP: Final = 50
SORT_KEYS: Final = (
    "customerId",
    "companyName",
    "monthlySpend",
    "totalSpending",
    "lastLoginDays",
    "churnProbability",
    "signupDate",
)
ORDERS: Final = ("asc", "desc")
FILTERS: Final = {
    "planTier": ("plan_tier", CUSTOMER_FILTER_VALUES["plan_tier"]),
    "industry": ("industry", CUSTOMER_FILTER_VALUES["industry"]),
    "region": ("region", CUSTOMER_FILTER_VALUES["region"]),
    "status": ("status", CUSTOMER_FILTER_VALUES["status"]),
    "churnRisk": ("churn_risk", CUSTOMER_FILTER_VALUES["churn_risk"]),
}

ROWS_CTE: Final = (
    "WITH base AS ("
    " SELECT c.id AS customer_id, "
    f"{CUSTOMER_ID_ORDER_SQL} AS id_seq,"
    " c.name AS company_name, c.contact_name, c.email AS contact_email,"
    " c.industry, c.segment AS plan_tier, c.region, c.status,"
    " c.created_at AS signup_date, c.churned_at, c.seats,"
    " COALESCE(act.monthly_price, 0.00) AS monthly_spend,"
    " act.subscription_type AS subscription_type,"
    " cm.total_spending, cm.purchase_count, cm.last_login_date,"
    " cm.login_frequency, cm.support_requests, cm.usage_score,"
    " last_sub.term_months AS contract_months,"
    " last_sub.subscription_type AS last_type, last_sub.term_months AS last_term,"
    " last_sub.monthly_price AS last_price, last_sub.start_date AS last_start,"
    " last_sub.end_date AS last_end, last_sub.status AS last_status,"
    " COALESCE(cp.churn_risk, cm.rule_churn_risk) AS churn_risk,"
    " cp.churn_probability, cp.will_churn, cp.scored_at,"
    " CASE WHEN cp.customer_id IS NULL THEN 'rule' ELSE 'model' END"
    " AS churn_risk_source,"
    " COALESCE(cm.last_login_date, c.created_at) AS login_ref"
    " FROM customers c"
    " JOIN customer_metrics cm ON cm.customer_id = c.id"
    " AND cm.as_of_date = %(as_of)s::date"
    " JOIN LATERAL (SELECT s.subscription_type, s.term_months, s.monthly_price,"
    " s.start_date, s.end_date, s.status FROM subscriptions s"
    " WHERE s.customer_id = c.id"
    f" ORDER BY s.start_date DESC, {SUBSCRIPTION_ID_ORDER_SQL} DESC LIMIT 1) last_sub"
    " ON true"
    " LEFT JOIN LATERAL (SELECT s.monthly_price, s.subscription_type"
    " FROM subscriptions s"
    f" WHERE s.customer_id = c.id AND ({ACTIVE_ON_DATE_SQL})"
    f" ORDER BY s.start_date DESC, {SUBSCRIPTION_ID_ORDER_SQL} DESC LIMIT 1) act"
    " ON true"
    " LEFT JOIN churn_predictions cp ON cp.customer_id = c.id"
    " AND cp.model_version = %(model_version)s::text"
    ")"
)
CUSTOMER_COLUMNS: Final = (
    " SELECT customer_id, company_name, contact_name, contact_email, industry,"
    " plan_tier, region, status, signup_date, churned_at, seats, monthly_spend,"
    " subscription_type, total_spending, purchase_count, last_login_date,"
    " login_frequency, support_requests, usage_score, contract_months, last_type,"
    " last_term, last_price, last_start, last_end, last_status, churn_risk,"
    " churn_probability, will_churn, scored_at, churn_risk_source FROM base"
)
WHERE_SQL: Final = (
    " WHERE (%(search_id)s::text IS NULL"
    " OR customer_id ILIKE %(search_id)s::text ESCAPE '\\'"
    " OR company_name ILIKE %(search_name)s::text ESCAPE '\\')"
    " AND (%(planTier)s::text IS NULL OR plan_tier = %(planTier)s::text)"
    " AND (%(industry)s::text IS NULL OR industry = %(industry)s::text)"
    " AND (%(region)s::text IS NULL OR region = %(region)s::text)"
    " AND (%(status)s::text IS NULL OR status = %(status)s::text)"
    " AND (%(churnRisk)s::text IS NULL OR churn_risk = %(churnRisk)s::text)"
)
_ORDER: Final = {
    ("customerId", "asc"): "id_seq ASC",
    ("customerId", "desc"): "id_seq DESC",
    ("companyName", "asc"): "company_name ASC, id_seq ASC",
    ("companyName", "desc"): "company_name DESC, id_seq ASC",
    ("monthlySpend", "asc"): "monthly_spend ASC, id_seq ASC",
    ("monthlySpend", "desc"): "monthly_spend DESC, id_seq ASC",
    ("totalSpending", "asc"): "total_spending ASC, id_seq ASC",
    ("totalSpending", "desc"): "total_spending DESC, id_seq ASC",
    # Fewer days since the last login means a later login (or signup) date.
    ("lastLoginDays", "asc"): "login_ref DESC, id_seq ASC",
    ("lastLoginDays", "desc"): "login_ref ASC, id_seq ASC",
    ("churnProbability", "asc"): "churn_probability ASC NULLS LAST, id_seq ASC",
    ("churnProbability", "desc"): "churn_probability DESC NULLS LAST, id_seq ASC",
    ("signupDate", "asc"): "signup_date ASC, id_seq ASC",
    ("signupDate", "desc"): "signup_date DESC, id_seq ASC",
}
PAGE_SQL: Final = {
    key: ROWS_CTE
    + CUSTOMER_COLUMNS
    + WHERE_SQL
    + f" ORDER BY {order} LIMIT %(limit)s OFFSET %(offset)s"
    for key, order in _ORDER.items()
}
COUNT_SQL: Final = ROWS_CTE + " SELECT count(*) AS n FROM base" + WHERE_SQL
DETAIL_SQL: Final = (
    ROWS_CTE + CUSTOMER_COLUMNS + " WHERE customer_id = %(customer_id)s::text"
)
EXISTS_SQL: Final = (
    "SELECT count(*) AS n FROM customers c WHERE c.id = %(customer_id)s::text"
)
STATUS_COUNTS_SQL: Final = (
    ROWS_CTE + " SELECT status, count(*) AS n,"
    " count(*) FILTER (WHERE status <> 'churned'"
    " AND %(as_of)s::date - login_ref > 30) AS inactive"
    " FROM base GROUP BY status"
)
SEGMENTS_SQL: Final = (
    ROWS_CTE + " SELECT plan_tier, count(*) AS n,"
    " COALESCE(sum(monthly_spend), 0.00) AS mrr"
    " FROM base WHERE status <> 'churned' GROUP BY plan_tier"
)
RISK_SQL: Final = (
    ROWS_CTE + " SELECT plan_tier, churn_risk, churn_risk_source, count(*) AS n,"
    " count(*) FILTER (WHERE will_churn) AS will_churn, max(scored_at) AS scored_at"
    " FROM base WHERE status <> 'churned'"
    " GROUP BY plan_tier, churn_risk, churn_risk_source"
)
PROBABILITIES_SQL: Final = (
    ROWS_CTE + " SELECT churn_probability FROM base"
    " WHERE status <> 'churned' AND churn_probability IS NOT NULL"
)
TOP_SQL: Final = (
    ROWS_CTE + " SELECT customer_id, company_name, plan_tier, churn_risk,"
    " churn_probability FROM base"
    " WHERE status <> 'churned' AND churn_probability IS NOT NULL"
    " ORDER BY churn_probability DESC, id_seq ASC LIMIT %(top)s"
)
REVENUE_SQL: Final = (
    "SELECT to_char(t.transaction_date AT TIME ZONE 'UTC', 'YYYY-MM') AS month,"
    " sum(t.amount) AS revenue FROM transactions t"
    " WHERE t.transaction_status = 'completed'"
    " AND t.transaction_date >= %(start)s AND t.transaction_date < %(end)s"
    " GROUP BY 1"
)


def validate_as_of(value: object) -> date:
    """Same rule as the Customer_Repository (query repositories do not import
    each other, import rule 1)."""
    if isinstance(value, datetime) or not isinstance(value, date):
        raise RepositoryValidationError("as_of_date")
    return value


def validate_model_version(value: object) -> str | None:
    if value is None:
        return None
    if type(value) is not str or not 1 <= len(value) <= 64 or not value.strip():
        raise RepositoryValidationError("active_model_version")
    return value


def _plain_int(value: object, field: str, lo: int, hi: int) -> int:
    if isinstance(value, bool) or not isinstance(value, int) or not lo <= value <= hi:
        raise RepositoryValidationError(field)
    return value


def like_escape(text: str) -> str:
    """Escape ``\\``, ``%`` and ``_`` so the search text matches literally."""
    return text.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def validate_list(params: Mapping[str, object]) -> dict[str, object]:
    allowed = {"search", "sort", "order", "page", "pageSize", *FILTERS}
    if not set(params) <= allowed:
        raise RepositoryValidationError("query")
    out: dict[str, object] = {}
    search = params.get("search")
    if search is not None:
        if type(search) is not str or not 1 <= len(search) <= MAX_SEARCH:
            raise RepositoryValidationError("search")
        escaped = like_escape(search)
        out["search_id"] = escaped + "%"
        out["search_name"] = "%" + escaped + "%"
    else:
        out["search_id"] = out["search_name"] = None
    for key, (_, values) in FILTERS.items():
        value = params.get(key)
        if value is not None and (type(value) is not str or value not in values):
            raise RepositoryValidationError(key)
        out[key] = value
    sort = params.get("sort", "customerId")
    order = params.get("order", "asc")
    if sort not in SORT_KEYS:
        raise RepositoryValidationError("sort")
    if order not in ORDERS:
        raise RepositoryValidationError("order")
    page = _plain_int(params.get("page", 1), "page", 1, MAX_PAGE)
    size = _plain_int(params.get("pageSize", 25), "pageSize", 1, MAX_PAGE_SIZE)
    out.update(sort=sort, order=order, page=page, pageSize=size)
    out.update(limit=size, offset=(page - 1) * size)
    return out


class DashboardRepository:
    def __init__(self, connections: DatabaseConnections) -> None:
        self._connections = connections

    def _read(self, statements: list[tuple[str, dict[str, object]]]) -> list[Any]:
        pool = self._connections.postgres
        if pool is None:
            raise RepositoryError("not_configured")
        try:
            with pool.connection() as conn:
                conn.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ")
                results: list[Any] = []
                with conn.cursor(row_factory=dict_row) as cur:
                    for sql, params in statements:
                        cur.execute(sql, params)
                        results.append(cur.fetchall())
                return results
        except psycopg.Error as exc:
            raise pg_error(exc) from None
        except RepositoryError:
            raise
        except Exception as exc:  # pool timeout
            raise pg_error(exc) from None

    @staticmethod
    def _base(as_of: object, model_version: object) -> dict[str, object]:
        day = validate_as_of(as_of)
        return {
            "as_of": day,
            "day": day,
            "model_version": validate_model_version(model_version),
        }

    def list_customers(
        self, *, as_of_date: object, model_version: object, params: Mapping[str, object]
    ) -> tuple[list[dict[str, Any]], int, dict[str, object]]:
        base = self._base(as_of_date, model_version)
        query = validate_list(params)
        bound = {**base, **query}
        sql = PAGE_SQL[(str(query["sort"]), str(query["order"]))]
        rows, counted = self._read([(sql, bound), (COUNT_SQL, bound)])
        return list(rows), int(counted[0]["n"]), query

    def customer_detail(
        self, *, as_of_date: object, model_version: object, customer_id: object
    ) -> dict[str, Any] | None:
        base = self._base(as_of_date, model_version)
        if type(customer_id) is not str or not 1 <= len(customer_id) <= 64:
            raise RepositoryValidationError("customerId")
        (rows,) = self._read([(DETAIL_SQL, {**base, "customer_id": customer_id})])
        return dict(rows[0]) if rows else None

    def customer_exists(self, customer_id: object) -> bool:
        if type(customer_id) is not str or not 1 <= len(customer_id) <= 64:
            raise RepositoryValidationError("customerId")
        (rows,) = self._read([(EXISTS_SQL, {"customer_id": customer_id})])
        return int(rows[0]["n"]) > 0

    def overview(
        self, *, as_of_date: object, model_version: object, months: object
    ) -> dict[str, Any]:
        base = self._base(as_of_date, model_version)
        count = _plain_int(months, "months", 1, 24)
        day = validate_as_of(as_of_date)
        first = month_start(day, count - 1)
        window: dict[str, object] = {
            "start": datetime.combine(first, datetime.min.time(), timezone.utc),
            "end": datetime.combine(
                day + timedelta(days=1), datetime.min.time(), timezone.utc
            ),
        }
        statuses, segments, risks, revenue = self._read(
            [
                (STATUS_COUNTS_SQL, base),
                (SEGMENTS_SQL, base),
                (RISK_SQL, base),
                (REVENUE_SQL, window),
            ]
        )
        return {
            "statuses": statuses,
            "segments": segments,
            "risks": risks,
            "revenue": revenue,
            "months": month_keys(day, count),
        }

    def churn_overview(
        self, *, as_of_date: object, model_version: object, top: object
    ) -> dict[str, Any]:
        base = self._base(as_of_date, model_version)
        limit = _plain_int(top, "top", 1, MAX_TOP)
        risks, probabilities, top_rows = self._read(
            [
                (RISK_SQL, base),
                (PROBABILITIES_SQL, base),
                (TOP_SQL, {**base, "top": limit}),
            ]
        )
        return {"risks": risks, "probabilities": probabilities, "top": top_rows}


def month_start(day: date, back: int) -> date:
    """First day of the month ``back`` months before the month of ``day``."""
    total = day.year * 12 + day.month - 1 - back
    return date(total // 12, total % 12 + 1, 1)


def month_keys(day: date, count: int) -> list[str]:
    """``YYYY-MM`` of the ``count`` months ending with the month of ``day``."""
    keys = []
    for back in range(count - 1, -1, -1):
        first = month_start(day, back)
        keys.append(f"{first.year:04d}-{first.month:02d}")
    return keys
