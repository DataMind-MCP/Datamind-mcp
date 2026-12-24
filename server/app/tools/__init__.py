"""MCP tools of contract v1.1.0, one module per tool.

Phase 4 registers ``get_customer_metrics`` (P4-02), ``search_activity_logs``
(P4-03) and ``retrieve_domain_context`` (P4-04). ``predict_churn`` is not
registered, advertised or stubbed until a trained model exists (D3, P5-09).
Every module is imported statically; there is no dynamic discovery.
"""

from __future__ import annotations

from fastmcp import FastMCP

from app.services.runtime import ToolServicesPort
from app.tools import (
    get_customer_metrics,
    retrieve_domain_context,
    search_activity_logs,
)

REGISTERED_TOOLS = (
    "get_customer_metrics",
    "search_activity_logs",
    "retrieve_domain_context",
)


def register_tools(server: FastMCP, services: ToolServicesPort) -> None:
    get_customer_metrics.register(server, services)
    search_activity_logs.register(server, services)
    retrieve_domain_context.register(server, services)
