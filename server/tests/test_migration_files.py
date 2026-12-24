"""Static checks of the shipped migration files (spec task 5.6). No database.

The object names that PostgreSQL will create are derived from the DDL text of
``0001_business_schema.sql`` and the runner's ``MIGRATION_HISTORY_DDL`` (named
constraints, explicit indexes, and the default names of primary keys, inline
foreign keys, inline UNIQUE and unnamed CHECK constraints, and identity
sequences). They must EQUAL ``EXPECTED_BUSINESS_OBJECTS`` in ``provision.py``.
The integration test compares the same constant with the real catalog.
"""

from __future__ import annotations

import importlib.util
import re
import sys
from pathlib import Path
from types import ModuleType

import pytest

from scripts.migrate import (
    DEFAULT_MIGRATIONS_DIR,
    FILENAME_PATTERN,
    MIGRATION_HISTORY_DDL,
)

REPO_ROOT = Path(__file__).resolve().parents[2]
PROVISION = REPO_ROOT / "scripts" / "dev-db" / "provision.py"
SCHEMA_FILE = DEFAULT_MIGRATIONS_DIR / "0001_business_schema.sql"
PRIVILEGE_FILE = DEFAULT_MIGRATIONS_DIR / "0002_table_privileges.sql"
BUSINESS_TABLES = (
    "customers",
    "subscriptions",
    "transactions",
    "customer_metrics",
    "churn_predictions",
    "dataset_metadata",
)


def _load_provision() -> ModuleType:
    spec = importlib.util.spec_from_file_location("dm_provision_mf", PROVISION)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    sys.modules["dm_provision_mf"] = module
    spec.loader.exec_module(module)
    return module


prov = _load_provision()


def _strip_comments(sql: str) -> str:
    return re.sub(r"--[^\n]*", "", sql)


def _split_top_level(body: str) -> list[str]:
    parts: list[str] = []
    current: list[str] = []
    depth = 0
    for ch in body:
        if ch == "(":
            depth += 1
        elif ch == ")":
            depth -= 1
        if ch == "," and depth == 0:
            parts.append("".join(current).strip())
            current = []
        else:
            current.append(ch)
    parts.append("".join(current).strip())
    return [p for p in parts if p]


def _tables(sql: str) -> dict[str, list[str]]:
    """Table name -> top-level items of its CREATE TABLE body."""
    tables: dict[str, list[str]] = {}
    pattern = re.compile(
        r"CREATE TABLE (?:IF NOT EXISTS )?(?:public\.)?(\w+)\s*\(", re.IGNORECASE
    )
    for match in pattern.finditer(sql):
        depth, i = 1, match.end()
        while depth:
            depth += {"(": 1, ")": -1}.get(sql[i], 0)
            i += 1
        tables[match.group(1)] = _split_top_level(sql[match.end() : i - 1])
    return tables


def parse_objects(sql: str) -> dict[str, set[str]]:
    sql = _strip_comments(sql)
    found: dict[str, set[str]] = {
        "tables": set(),
        "sequences": set(),
        "indexes": set(),
        "constraints": set(),
    }
    for table, items in _tables(sql).items():
        found["tables"].add(table)
        for item in items:
            upper = " ".join(item.upper().split())
            if upper.startswith("CONSTRAINT "):
                found["constraints"].add(item.split()[1])
                continue
            if upper.startswith("PRIMARY KEY"):
                found["constraints"].add(f"{table}_pkey")
                found["indexes"].add(f"{table}_pkey")
                continue
            column = item.split()[0]
            if " PRIMARY KEY" in upper:
                found["constraints"].add(f"{table}_pkey")
                found["indexes"].add(f"{table}_pkey")
            if " UNIQUE" in upper:
                found["constraints"].add(f"{table}_{column}_key")
                found["indexes"].add(f"{table}_{column}_key")
            if " REFERENCES " in upper:
                found["constraints"].add(f"{table}_{column}_fkey")
            if " CHECK " in upper or " CHECK(" in upper:
                found["constraints"].add(f"{table}_{column}_check")
            if " GENERATED ALWAYS AS IDENTITY" in upper:
                found["sequences"].add(f"{table}_{column}_seq")
    for match in re.finditer(r"CREATE (?:UNIQUE )?INDEX (\w+)", sql, re.IGNORECASE):
        found["indexes"].add(match.group(1))
    return found


SCHEMA_SQL = SCHEMA_FILE.read_text(encoding="utf-8")
PRIVILEGE_SQL = PRIVILEGE_FILE.read_text(encoding="utf-8")
PARSED = parse_objects(SCHEMA_SQL + "\n;\n" + MIGRATION_HISTORY_DDL + ";\n")


def test_shipped_file_names_match_the_pattern() -> None:
    names = sorted(p.name for p in DEFAULT_MIGRATIONS_DIR.iterdir())
    assert names == ["0001_business_schema.sql", "0002_table_privileges.sql"]
    assert all(FILENAME_PATTERN.match(n) for n in names)


@pytest.mark.parametrize("path", [SCHEMA_FILE, PRIVILEGE_FILE])
def test_migration_files_have_lf_only_and_no_bom(path: Path) -> None:
    data = path.read_bytes()
    assert b"\r" not in data
    assert not data.startswith(b"\xef\xbb\xbf")


# --- 0002 privilege migration (P3-04) --------------------------------------------


def _privilege_code() -> str:
    return _strip_comments(PRIVILEGE_SQL)


def test_privilege_file_holds_exactly_the_two_role_maps() -> None:
    code = _privilege_code()
    selectors = re.findall(r"current_database\(\) = '(\w+)'", code)
    assert selectors == ["datamind_business", "datamind_business_test"]
    literals = re.findall(r":= '(\w+)'", code)
    assert len(literals) == 16
    dev = set(prov.DEV_BUSINESS_ROLES)
    test = set(prov.TEST_BUSINESS_ROLES)
    assert set(literals[:4]) == dev and set(literals[4:8]) == test
    assert set(literals[8:12]) == test and set(literals[12:]) == dev
    assert set(literals) == dev | test
    # Every role name in the file is one of the eight provisioning roles.
    named = set(re.findall(r"\bdatamind_\w+", code)) - {
        "datamind_business",
        "datamind_business_test",
    }
    assert named == dev | test
    assert "RAISE EXCEPTION 'privilege migration refused for this database'" in code
    assert "IF current_user <> v_owner THEN" in code


@pytest.mark.parametrize(
    "pattern",
    [
        r"\bcurrent_setting\b",
        r"\bALTER\s+ROLE\b",
        r"\bALTER\s+DATABASE\b",
        r"\bCREATE\s+ROLE\b",
        r"\bSET\s+(LOCAL\s+)?\w+\s*(=|TO)",
        r"\bGRANT\s+CONNECT\b",
        r"\bTRUNCATE\b",
        r"\bDROP\b",
        r"password",
        r"://",
        r"%s",
        r"\|\|",
    ],
)
def test_privilege_file_has_no_settings_or_external_input(pattern: str) -> None:
    assert not re.search(pattern, _privilege_code(), re.IGNORECASE), pattern


def test_privilege_file_names_every_object() -> None:
    code = _privilege_code()
    for name in (*BUSINESS_TABLES, "migration_history", "customer_metrics_id_seq"):
        assert re.search(rf"\b{name}\b", code), name
    # Identifiers reach SQL only through %I inside format().
    assert code.count("%I") == 7 + 3 + 7 + 7 + 2 + 1 + 1 + 1


def test_privilege_grants_match_the_design_matrix() -> None:
    flat = " ".join(_privilege_code().split())
    grants = re.findall(r"'GRANT ([A-Z, ]+?) ON ([A-Za-z_, ]+?) TO ([%I, ]+)'", flat)
    found = {
        (
            privs.strip(),
            tuple(t.strip() for t in objects.split(",")),
            targets.count("%I"),
        )
        for privs, objects, targets in grants
    }
    assert found == {
        ("USAGE", ("SCHEMA public",), 3),
        ("SELECT", tuple(BUSINESS_TABLES), 2),
        ("INSERT, UPDATE, DELETE", ("churn_predictions",), 1),
        (
            "SELECT, INSERT, UPDATE",
            (
                "customers",
                "subscriptions",
                "transactions",
                "customer_metrics",
                "dataset_metadata",
            ),
            1,
        ),
        ("USAGE", ("SEQUENCE customer_metrics_id_seq",), 1),
    }
    assert "TRUNCATE" not in flat and "migration_history TO" not in flat


@pytest.mark.parametrize(
    "pattern",
    [
        r"\bGRANT\b",
        r"\bREVOKE\b",
        r"\bALTER\s+ROLE\b",
        r"\bCREATE\s+ROLE\b",
        r"\bSET\s+ROLE\b",
        r"\bOWNER\s+TO\b",
        r"\bdatamind_\w+",
        r"\bactivity_\w+",
        r"\bpostgres\b",
        r"\bpassword\b",
        r"://",
        r"\bcurrent_setting\b",
        r"\bSET\s+(LOCAL\s+)?\w+\s*(=|TO)",
        r"\bDROP\b",
        r"\bTRUNCATE\b",
        r"\bDELETE\s+FROM\b",
        r"\bON\s+DELETE\s+(CASCADE|SET)\b",
        r"\bEXCLUDE\b",
    ],
)
def test_schema_file_has_no_role_settings_credentials_or_destructive_sql(
    pattern: str,
) -> None:
    assert not re.search(pattern, SCHEMA_SQL, re.IGNORECASE), pattern


def test_six_business_tables_each_with_a_primary_key() -> None:
    tables = _tables(_strip_comments(SCHEMA_SQL))
    assert set(tables) == set(BUSINESS_TABLES)
    for table in BUSINESS_TABLES:
        assert f"{table}_pkey" in PARSED["constraints"], table


def test_parsed_names_equal_expected_business_objects() -> None:
    expected = prov.EXPECTED_BUSINESS_OBJECTS
    assert set(expected) == set(PARSED)
    for group, names in expected.items():
        assert PARSED[group] == set(names), group


@pytest.mark.parametrize(
    "name",
    [
        # Req 5.7 enum sets
        "customers_segment_ck",
        "customers_industry_ck",
        "customers_region_ck",
        "customers_status_ck",
        "subscriptions_type_ck",
        "subscriptions_status_ck",
        "transactions_status_ck",
        "customer_metrics_risk_ck",
        "churn_predictions_risk_ck",
        # Req 5.8 id formats
        "customers_id_format",
        "subscriptions_id_format",
        "transactions_id_format",
        "subscriptions_customer_id_format",
        "transactions_customer_id_format",
        "transactions_subscription_id_format",
        "customer_metrics_customer_id_format",
        "churn_predictions_customer_id_format",
        # ranges and rules
        "customers_seats_ck",
        "customers_contact_name_ck",
        "subscriptions_term_ck",
        "subscriptions_price_ck",
        "subscriptions_end_after_start_ck",
        "subscriptions_cancelled_status_ck",
        "customer_metrics_usage_ck",
        "churn_predictions_probability_ck",
        # keys
        "subscriptions_customer_id_fkey",
        "transactions_customer_id_fkey",
        "transactions_subscription_id_fkey",
        "customer_metrics_customer_id_fkey",
        "churn_predictions_customer_id_fkey",
        "customer_metrics_customer_id_key",
        "churn_predictions_pkey",
    ],
)
def test_required_constraint_is_present_by_name(name: str) -> None:
    assert name in PARSED["constraints"]


def test_enum_literals_in_the_schema_equal_the_domain_constants() -> None:
    from app.domain import constants as c

    checks = {
        "customers_segment_ck": c.PLAN_TIERS,
        "customers_industry_ck": c.INDUSTRIES,
        "customers_region_ck": c.REGIONS,
        "customers_status_ck": c.CUSTOMER_STATUSES,
        "subscriptions_type_ck": c.SUBSCRIPTION_TYPES,
        "subscriptions_status_ck": c.SUBSCRIPTION_STATUSES,
        "transactions_status_ck": c.TRANSACTION_STATUSES,
        "customer_metrics_risk_ck": c.CHURN_RISKS,
        "churn_predictions_risk_ck": c.CHURN_RISKS,
    }
    flat = " ".join(_strip_comments(SCHEMA_SQL).split())
    for name, values in checks.items():
        match = re.search(rf"CONSTRAINT {name} CHECK \(\s*\w+\s+IN\s*\(([^)]*)\)", flat)
        assert match, name
        literals = tuple(re.findall(r"'([^']*)'", match.group(1)))
        assert literals == tuple(values), name
    term = re.search(
        r"CONSTRAINT subscriptions_term_ck CHECK \(term_months IN \(([^)]*)\)", flat
    )
    assert term and tuple(int(v) for v in term.group(1).split(",")) == c.TERM_MONTHS
    for pattern in (
        c.CUSTOMER_ID_PATTERN,
        c.SUBSCRIPTION_ID_PATTERN,
        c.TRANSACTION_ID_PATTERN,
    ):
        assert f"'{pattern}'" in flat


def test_money_and_time_types() -> None:
    flat = " ".join(_strip_comments(SCHEMA_SQL).split())
    for column in ("monthly_price", "amount"):
        assert re.search(rf"\b{column} numeric\(12,2\) NOT NULL", flat), column
    assert "total_spending numeric(14,2) NOT NULL" in flat
    assert "transaction_date timestamptz(3) NOT NULL" in flat
    for forbidden in (
        "float",
        "real",
        "double precision",
        "money",
        "timestamp without",
    ):
        assert not re.search(rf"\b{forbidden}\b", flat, re.IGNORECASE), forbidden
    # Every timestamp is timestamptz (UTC instants); no bare "timestamp".
    assert not re.search(r"\btimestamp\b(?!tz)", flat)
    assert flat.count("ON DELETE RESTRICT") == 5
