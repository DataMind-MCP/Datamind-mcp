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
)

TOOL_PERMISSIONS: Final[dict[str, frozenset[str]]] = {
    "ADMIN": frozenset(CONTRACT_TOOLS),
    "DATA_ANALYST": frozenset(CONTRACT_TOOLS),
    # Viewers see aggregated, masked metrics and documentation only.
    "VIEWER": frozenset({"get_customer_metrics", "retrieve_domain_context"}),
}


# The three D4 resources hold no data rows; every role may read them (OD-8).
RESOURCE_ROLES: Final[frozenset[str]] = frozenset(ROLES)


def is_contract_tool(tool: str) -> bool:
    return tool in CONTRACT_TOOLS


def can_call_tool(role: str, tool: str) -> bool:
    return tool in TOOL_PERMISSIONS.get(role, frozenset())


def can_read_resource(role: str) -> bool:
    return role in RESOURCE_ROLES
