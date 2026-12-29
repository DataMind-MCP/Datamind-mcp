"""``get_customer_metrics`` (P4-02): customer accounts and aggregates from PostgreSQL.

The tool validates the contract arguments (strict models), calls the Phase 3
Customer_Service through Tool_Services, and returns the contract result. The
service has already masked the email and shortened the contact name (P3-09);
``churn_risk_sources`` never reaches the wire (FC-01 not approved). Every role
may call it (D1).
"""

from __future__ import annotations

from typing import Any, Final

from fastmcp import FastMCP

from app.mcp.identity import current_identity
from app.models.contract import (
    CustomerFilters,
    CustomerMetricsOutput,
    DateRange,
    GetCustomerMetricsArgs,
    Limit,
    json_schema,
    omittable,
)
from app.services.runtime import ToolServicesPort
from app.tools._common import READ_ONLY, invoke, supplied

NAME: Final = "get_customer_metrics"
DESCRIPTION: Final = (
    "Customer accounts with spend, usage, status and churn-risk fields, plus "
    "aggregate metrics, from PostgreSQL. Filters accept whitelisted values only."
)


def register(server: FastMCP, services: ToolServicesPort) -> None:
    async def get_customer_metrics(
        filter_params: CustomerFilters = omittable(
            "Exact-match filters; whitelisted values only"
        ),
        date_range: DateRange = omittable("Signup-date window, at most 365 days"),
        limit: Limit = omittable("Customers returned, 1-50 (default 20)"),
    ) -> dict[str, Any]:
        args = GetCustomerMetricsArgs.model_validate(
            supplied(filter_params=filter_params, date_range=date_range, limit=limit)
        )
        # A bound request reaches here only with Legacy_Profile (P9-21).
        source = current_identity().dms
        return await invoke(NAME, lambda: services.get_customer_metrics(args, source))

    server.tool(
        get_customer_metrics,
        name=NAME,
        description=DESCRIPTION,
        annotations=READ_ONLY,
        output_schema=json_schema(CustomerMetricsOutput),
    )
