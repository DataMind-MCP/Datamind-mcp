"""Business constants from contract v1.1.0 and the data dictionary (D5 to D8).

Standard library only. ``tests/test_domain_constants.py`` checks the enum and
filter values against ``docs/contracts/mcp-tool-contract.json``.
"""

from decimal import ROUND_HALF_EVEN
from typing import Final

# --- enumerations (data dictionary section 5) --------------------------------

PLAN_TIERS: Final = ("starter", "growth", "enterprise")  # stored as customers.segment
INDUSTRIES: Final = (
    "fintech",
    "healthcare",
    "retail",
    "manufacturing",
    "logistics",
    "education",
    "saas",
)
REGIONS: Final = ("north_america", "europe", "apac", "middle_east")
CUSTOMER_STATUSES: Final = ("active", "at_risk", "churned")
CHURN_RISKS: Final = ("low", "medium", "high")
SUBSCRIPTION_TYPES: Final = ("monthly", "annual", "multi_year")
SUBSCRIPTION_STATUSES: Final = ("active", "cancelled", "expired")
TERM_MONTHS: Final = (1, 12, 24, 36)
TRANSACTION_STATUSES: Final = ("completed", "refunded", "failed")
EVENT_TYPES: Final = (
    "login",
    "logout",
    "page_view",
    "report_export",
    "dashboard_view",
    "api_call",
    "support_ticket",
    "billing_update",
    "feature_usage",
)
BILLING_ACTIONS: Final = (
    "purchase",
    "subscription_started",
    "renewed",
    "upgraded",
    "downgraded",
    "cancelled",
)
CHANNELS: Final = ("web", "api", "mobile")
PRIORITIES: Final = ("low", "medium", "high")

# Contract v1.1.0 CUSTOMER_FILTER_VALUES (wire keys of get_customer_metrics).
CUSTOMER_FILTER_VALUES: Final = {
    "industry": INDUSTRIES,
    "plan_tier": PLAN_TIERS,
    "region": REGIONS,
    "status": CUSTOMER_STATUSES,
    "churn_risk": CHURN_RISKS,
}

# --- identifiers (data dictionary section 3) -------------------------------------

ENTITY_ID_PATTERN: Final = r"^[A-Za-z0-9_-]{1,64}$"
CUSTOMER_ID_PATTERN: Final = r"^CUST-[0-9]{4,}$"
SUBSCRIPTION_ID_PATTERN: Final = r"^SUB-[0-9]{6,}$"
TRANSACTION_ID_PATTERN: Final = r"^TXN-[0-9]{6,}$"
EVENT_ID_PATTERN: Final = r"^EVT-[0-9]{8,}$"
ID_MIN_DIGITS: Final = {"CUST-": 4, "SUB-": 6, "TXN-": 6, "EVT-": 8}

# --- limits and windows (contract, data dictionary sections 8 and 9) -------------

MAX_TOOL_LIMIT: Final = 50
DEFAULT_CUSTOMER_LIMIT: Final = 20
DEFAULT_ACTIVITY_LIMIT: Final = 50
MAX_DATE_RANGE_DAYS: Final = 365
WINDOW_90_DAYS: Final = 90
WINDOW_30_DAYS: Final = 30
LAST_LOGIN_DAYS_CAP: Final = 3650
SNAPSHOT_OFFSET_DAYS: Final = 90  # Snapshot_Date T = As_Of_Date - 90 days (D8)
LABEL_HORIZON_DAYS: Final = 90
ELIGIBILITY_MIN_TENURE_DAYS: Final = 30

# --- generator (dataset specification sections 2 and 3) ---------------------------

HISTORY_MONTHS: Final = 24  # versioned constant, never a parameter or setting
RNG_ID: Final = "mt19937-gb-sha256sub-v1"
GENERATOR_VERSION: Final = f"datamind-gen-1.0.0+hist{HISTORY_MONTHS}+rng-{RNG_ID}"
DEFAULT_CUSTOMER_COUNT: Final = 2000
MAX_CUSTOMER_COUNT: Final = 100_000
MAX_SEED: Final = 4_294_967_295

# --- contract patterns (copied verbatim; tests/test_domain_constants.py compares) ---

DATE_PATTERN: Final = (
    r"^(?:(?:\d\d[2468][048]|\d\d[13579][26]|\d\d0[48]|[02468][048]00|[13579][26]00)"
    r"-02-29|\d{4}-(?:(?:0[13578]|1[02])-(?:0[1-9]|[12]\d|3[01])|(?:0[469]|11)"
    r"-(?:0[1-9]|[12]\d|30)|(?:02)-(?:0[1-9]|1\d|2[0-8])))$"
)
TIMESTAMP_PATTERN: Final = (
    r"^(?:(?:\d\d[2468][048]|\d\d[13579][26]|\d\d0[48]|[02468][048]00|[13579][26]00)"
    r"-02-29|\d{4}-(?:(?:0[13578]|1[02])-(?:0[1-9]|[12]\d|3[01])|(?:0[469]|11)"
    r"-(?:0[1-9]|[12]\d|30)|(?:02)-(?:0[1-9]|1\d|2[0-8])))T(?:(?:[01]\d|2[0-3]):[0-5]\d"
    r":[0-5]\d(?:\.\d+)?(?:Z|([+-](?:[01]\d|2[0-3]):[0-5]\d))|(?:[01]\d|2[0-3]):[0-5]\d"
    r"(?::[0-5]\d(?:\.\d+)?)?)$"
)
MASKED_EMAIL_PATTERN: Final = r"^[^\s@]\*\*\*@[^\s@]+\.[^\s@]+$"
METADATA_KEY_MAX: Final = 64
METADATA_STRING_MAX: Final = 200

# --- numeric policy (data dictionary section 15) -----------------------------------

MONEY_ROUNDING: Final = ROUND_HALF_EVEN
