"""Python-side tool permissions (the Host's second gate, CONTRACT_DECISIONS D1).

Mirrors ``host/src/domain/policies/rbac.policy.ts``. Deny by default: a role may
call a tool only when it is listed here, and unknown tools are always denied.
"""

from typing import Final, Literal, get_args

Role = Literal["ADMIN", "DATA_ANALYST", "VIEWER"]
ROLES: Final[frozenset[str]] = frozenset(get_args(Role))

CONTRACT_TOOLS: Final[tuple[str, ...]] = (
    "get_customer_metrics",
    "search_activity_logs",
    "predict_churn",
    "retrieve_domain_context",
    "describe_data_source",
    "analyze_metric",
)

TOOL_PERMISSIONS: Final[dict[str, frozenset[str]]] = {
    "ADMIN": frozenset(CONTRACT_TOOLS),
    "DATA_ANALYST": frozenset(CONTRACT_TOOLS),
    # Viewers see aggregated, masked metrics and documentation only.
    "VIEWER": frozenset(
        {
            "get_customer_metrics",
            "retrieve_domain_context",
            "describe_data_source",
            "analyze_metric",
        }
    ),
}


# MCP 1.3.0 section 5: the tools of a request bound to an external source (dms).
EXTERNAL_SOURCE_TOOLS: Final[frozenset[str]] = frozenset(
    {"describe_data_source", "analyze_metric", "retrieve_domain_context"}
)
# P9-21: the original data tools, only for a bound source whose mapping and data
# satisfy Legacy_Profile; they then read that source, never the internal stores.
# predict_churn never scores external data (D3 amendment).
LEGACY_PROFILE_TOOLS: Final[frozenset[str]] = frozenset(
    {"get_customer_metrics", "search_activity_logs"}
)
LEGACY_UNAVAILABLE_MESSAGE: Final = (
    "the source's mapping does not satisfy Legacy_Profile; use analyze_metric"
)


def allowed_for_binding(tool: str, bound: bool, legacy: bool | None = False) -> bool:
    """Whether ``tool`` may serve a request with (``bound``) or without a source.

    ``legacy`` is the bound source's Legacy_Profile: True, False, or None when
    the binding is not loaded (the call then reports SOURCE_NOT_LOADED, so the
    Host can load and retry; the list stays without the legacy tools).
    """
    if not bound or tool in EXTERNAL_SOURCE_TOOLS:
        return True
    return tool in LEGACY_PROFILE_TOOLS and legacy is True


# The three D4 resources hold no data rows; every role may read them (OD-8).
RESOURCE_ROLES: Final[frozenset[str]] = frozenset(ROLES)


def is_contract_tool(tool: str) -> bool:
    return tool in CONTRACT_TOOLS


def can_call_tool(role: str, tool: str) -> bool:
    return tool in TOOL_PERMISSIONS.get(role, frozenset())


def can_read_resource(role: str) -> bool:
    return role in RESOURCE_ROLES
