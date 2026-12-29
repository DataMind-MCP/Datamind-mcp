"""MCP tools of contract v1.1.0, one module per tool.

Phase 4 registers ``get_customer_metrics`` (P4-02), ``search_activity_logs``
(P4-03) and ``retrieve_domain_context`` (P4-04). ``predict_churn`` (P5-09) is
registered only when a verified trained model is active (D3, OD-P5-10); without
one it is not registered, advertised or stubbed. Every module is imported
statically; there is no dynamic discovery.
"""

from __future__ import annotations

from fastmcp import FastMCP

from app.services.runtime import ToolServicesPort
from app.tools import (
    get_customer_metrics,
    predict_churn,
    retrieve_domain_context,
    search_activity_logs,
)

REGISTERED_TOOLS = (
    "get_customer_metrics",
    "search_activity_logs",
    "retrieve_domain_context",
)
MODEL_TOOLS = ("predict_churn",)


def advertised_tools(services: ToolServicesPort) -> tuple[str, ...]:
    """The tool names ``register_tools`` registers for ``services``."""
    return REGISTERED_TOOLS + (MODEL_TOOLS if services.prediction_available else ())


def register_tools(server: FastMCP, services: ToolServicesPort) -> None:
    get_customer_metrics.register(server, services)
    search_activity_logs.register(server, services)
    retrieve_domain_context.register(server, services)
    if services.prediction_available:
        predict_churn.register(server, services)
