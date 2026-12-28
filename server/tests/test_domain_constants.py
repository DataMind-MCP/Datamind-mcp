"""Domain constants against contract v1.3.0 and the data dictionary (task 5.2)."""

from __future__ import annotations

import ast
import json
import sys
from decimal import ROUND_HALF_EVEN
from pathlib import Path
from typing import Any

from app.domain import constants as c

REPO_ROOT = Path(__file__).resolve().parents[2]
CONTRACT = REPO_ROOT / "docs" / "contracts" / "mcp-tool-contract.json"
DOMAIN_DIR = REPO_ROOT / "server" / "app" / "domain"


def _contract() -> dict[str, Any]:
    data: dict[str, Any] = json.loads(CONTRACT.read_text(encoding="utf-8"))
    return data


def test_contract_version_is_1_3_0() -> None:
    # 1.3.0 added the semantic tools; the 1.2.0 constants are unchanged.
    assert _contract()["version"] == "1.3.0"


def test_semantic_constants_equal_the_contract() -> None:
    from app.semantic import model as s

    constants = _contract()["constants"]
    assert list(s.CAPABILITIES) == constants["CAPABILITIES"]
    assert list(s.CONCEPTS) == constants["CONCEPTS"]
    assert list(s.METRICS) == constants["METRICS"]
    assert s.MAX_GROUPS == constants["MAX_GROUPS"]
    assert s.DEFAULT_GROUPS == constants["DEFAULT_GROUPS"]


def test_filter_values_equal_the_contract() -> None:
    contract = _contract()["constants"]["CUSTOMER_FILTER_VALUES"]
    assert {k: list(v) for k, v in c.CUSTOMER_FILTER_VALUES.items()} == contract
    assert list(c.CUSTOMER_FILTER_VALUES) == list(contract)


def test_event_types_and_scalar_constants_equal_the_contract() -> None:
    constants = _contract()["constants"]
    assert list(c.EVENT_TYPES) == constants["ACTIVITY_EVENT_TYPES"]
    assert c.ENTITY_ID_PATTERN == constants["ENTITY_ID_PATTERN"]
    assert c.MAX_TOOL_LIMIT == constants["MAX_TOOL_LIMIT"]
    assert c.DEFAULT_CUSTOMER_LIMIT == constants["DEFAULT_CUSTOMER_LIMIT"]
    assert c.MAX_DATE_RANGE_DAYS == constants["MAX_DATE_RANGE_DAYS"]
    ranges = constants["CHURN_FEATURE_RANGES"]
    assert c.LAST_LOGIN_DAYS_CAP == ranges["last_login_days"][1]
    assert (min(c.TERM_MONTHS), max(c.TERM_MONTHS)) == tuple(ranges["contract_months"])


def test_churn_risk_enums_agree_everywhere() -> None:
    tools = _contract()["tools"]
    prediction = tools["predict_churn"]["result"]["properties"]["predictions"]
    assert prediction["items"]["properties"]["churn_risk"]["enum"] == list(
        c.CHURN_RISKS
    )


def test_generator_constants() -> None:
    assert c.HISTORY_MONTHS == 24
    assert "hist24" in c.GENERATOR_VERSION
    assert c.RNG_ID in c.GENERATOR_VERSION
    assert c.MONEY_ROUNDING == ROUND_HALF_EVEN
    assert c.MAX_SEED == 2**32 - 1
    assert c.MAX_CUSTOMER_COUNT == 100_000
    assert c.SNAPSHOT_OFFSET_DAYS == 90


def test_id_patterns_and_minimum_digits() -> None:
    assert c.ID_MIN_DIGITS == {"CUST-": 4, "SUB-": 6, "TXN-": 6, "EVT-": 8}
    assert c.CUSTOMER_ID_PATTERN == r"^CUST-[0-9]{4,}$"
    assert c.SUBSCRIPTION_ID_PATTERN == r"^SUB-[0-9]{6,}$"
    assert c.TRANSACTION_ID_PATTERN == r"^TXN-[0-9]{6,}$"
    assert c.EVENT_ID_PATTERN == r"^EVT-[0-9]{8,}$"


def test_domain_package_imports_only_the_standard_library() -> None:
    allowed = set(sys.stdlib_module_names) | {"app"}
    for path in sorted(DOMAIN_DIR.rglob("*.py")):
        tree = ast.parse(path.read_text(encoding="utf-8"))
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                roots = [alias.name.split(".")[0] for alias in node.names]
            elif isinstance(node, ast.ImportFrom) and node.level == 0 and node.module:
                roots = [node.module.split(".")[0]]
                if roots == ["app"]:
                    assert node.module.startswith("app.domain"), path.name
            else:
                continue
            assert set(roots) <= allowed, (path.name, roots)
