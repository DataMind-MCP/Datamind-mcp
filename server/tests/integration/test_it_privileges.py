"""Privileges of migration 0002 in real sessions (task 6.4, Req 6).

Runs as the four ``datamind_test_*`` logins on the guarded test database.
Writes that are expected to succeed run inside a transaction that is rolled
back; the only committed rows (one customer for the Scoring_Role test) are
removed by the Owner_Role in ``finally``.
"""

from __future__ import annotations

from collections.abc import Iterator
from typing import Any

import psycopg
import pytest

from scripts import migrate
from tests.integration.conftest import Targets, connect_owner, connect_role

pytestmark = pytest.mark.destructive

BUSINESS = (
    "customers",
    "subscriptions",
    "transactions",
    "customer_metrics",
    "churn_predictions",
    "dataset_metadata",
)
LOADER_TABLES = (
    "customers",
    "subscriptions",
    "transactions",
    "customer_metrics",
    "dataset_metadata",
)
ALL_TABLES = (*BUSINESS, "migration_history")
TABLE_PRIVILEGES = (
    "SELECT",
    "INSERT",
    "UPDATE",
    "DELETE",
    "TRUNCATE",
    "REFERENCES",
    "TRIGGER",
)
DENIED = {"42501"}
DENIED_OR_READ_ONLY = {"42501", "25006"}
PRIVILEGE_FILE = migrate.DEFAULT_MIGRATIONS_DIR / "0002_table_privileges.sql"
OTHER_SET = (
    "datamind_owner",
    "datamind_loader",
    "datamind_scoring",
    "datamind_analytics_ro",
)


def _sqlstate(conn: psycopg.Connection[Any], statement: str) -> str | None:
    """Run ``statement`` in its own rolled-back transaction; return its SQLSTATE."""
    try:
        with conn.transaction(force_rollback=True):
            conn.execute(statement.encode())
    except psycopg.Error as exc:
        return exc.sqlstate
    return None


def _show(conn: psycopg.Connection[Any], name: str) -> str:
    row = conn.execute(f"SHOW {name}".encode()).fetchone()
    assert row is not None
    return str(row[0])


@pytest.fixture
def sessions(migrated: Targets) -> Iterator[dict[str, psycopg.Connection[Any]]]:
    conns = {
        role: connect_role(migrated, role)
        for role in ("owner", "loader", "scoring", "analytics")
    }
    try:
        yield conns
    finally:
        for conn in conns.values():
            conn.close()


def _role(
    migrated: Targets, conns: dict[str, psycopg.Connection[Any]], key: str
) -> str:
    row = conns[key].execute("SELECT current_user").fetchone()
    assert row is not None
    return str(row[0])


# --- privilege matrix from the catalog -----------------------------------------------


def expected_matrix(names: dict[str, str]) -> dict[tuple[str, str], set[str]]:
    matrix: dict[tuple[str, str], set[str]] = {}
    for table in ALL_TABLES:
        matrix[(names["owner"], table)] = set(TABLE_PRIVILEGES)
        matrix[(names["analytics"], table)] = {"SELECT"} if table in BUSINESS else set()
        scoring = {"SELECT"} if table in BUSINESS else set()
        if table == "churn_predictions":
            scoring |= {"INSERT", "UPDATE", "DELETE"}
        matrix[(names["scoring"], table)] = scoring
        matrix[(names["loader"], table)] = (
            {"SELECT", "INSERT", "UPDATE"} if table in LOADER_TABLES else set()
        )
        for other in OTHER_SET:
            matrix[(other, table)] = set()
    return matrix


def test_privilege_matrix_equals_the_design(
    sessions: dict[str, psycopg.Connection[Any]], migrated: Targets
) -> None:
    names = {k: _role(migrated, sessions, k) for k in sessions}
    owner = sessions["owner"]
    actual: dict[tuple[str, str], set[str]] = {}
    for (role, table), _ in expected_matrix(names).items():
        actual[(role, table)] = {
            p
            for p in TABLE_PRIVILEGES
            if owner.execute(
                "SELECT has_table_privilege(%s, %s, %s)", (role, f"public.{table}", p)
            ).fetchone()
            == (True,)
        }
    assert actual == expected_matrix(names)


def test_schema_sequence_and_public_privileges(
    sessions: dict[str, psycopg.Connection[Any]], migrated: Targets
) -> None:
    names = {k: _role(migrated, sessions, k) for k in sessions}
    owner = sessions["owner"]

    def one(query: str, *args: object) -> Any:
        row = owner.execute(query.encode(), args).fetchone()
        assert row is not None
        return row[0]

    for key in ("loader", "scoring", "analytics"):
        assert one("SELECT has_schema_privilege(%s, 'public', 'USAGE')", names[key])
        assert not one(
            "SELECT has_schema_privilege(%s, 'public', 'CREATE')", names[key]
        )
    for other in OTHER_SET:
        assert not one("SELECT has_schema_privilege(%s, 'public', 'USAGE')", other)
    seq = "public.customer_metrics_id_seq"
    assert one("SELECT has_sequence_privilege(%s, %s, 'USAGE')", names["loader"], seq)
    for key in ("scoring", "analytics"):
        assert not one(
            "SELECT has_sequence_privilege(%s, %s, 'USAGE')", names[key], seq
        )
    # PUBLIC (grantee oid 0) holds nothing on the tables, the sequence or the schema.
    public_grants = one(
        "SELECT count(*) FROM pg_class c, aclexplode(c.relacl) a "
        "WHERE c.relnamespace = 'public'::regnamespace AND a.grantee = 0"
    )
    assert public_grants == 0
    assert (
        one(
            "SELECT count(*) FROM pg_namespace n, aclexplode(n.nspacl) a "
            "WHERE n.nspname = 'public' AND a.grantee = 0"
        )
        == 0
    )
    supers = owner.execute(
        "SELECT rolname FROM pg_roles WHERE rolsuper AND rolname LIKE 'datamind%'"
    ).fetchall()
    assert supers == []


# --- analytics -----------------------------------------------------------------------


def test_analytics_session_is_read_only_with_timeout_and_path(
    sessions: dict[str, psycopg.Connection[Any]],
) -> None:
    conn = sessions["analytics"]
    assert _show(conn, "default_transaction_read_only") == "on"
    assert _show(conn, "statement_timeout") == "5s"
    assert _show(conn, "search_path") == "public, pg_catalog"
    for table in BUSINESS:
        assert _sqlstate(conn, f"SELECT count(*) FROM {table}") is None
    assert _sqlstate(conn, "SELECT pg_sleep(1)") is None
    assert _sqlstate(conn, "SELECT pg_sleep(6)") == "57014"


@pytest.mark.parametrize("read_only_off", [False, True])
def test_analytics_writes_and_ddl_are_refused(
    sessions: dict[str, psycopg.Connection[Any]], read_only_off: bool
) -> None:
    conn = sessions["analytics"]
    expected = DENIED_OR_READ_ONLY
    if read_only_off:
        # Defence in depth: with the read-only default switched off in the
        # session, the missing table privileges still refuse every write.
        conn.execute("SET default_transaction_read_only = off")
        expected = DENIED
    statements = [
        "INSERT INTO customers (id) VALUES ('CUST-9001')",
        "UPDATE customers SET seats = 1",
        "DELETE FROM customers",
        "TRUNCATE customers",
        "CREATE TABLE probe_analytics (x int)",
        "DROP TABLE customers",
        "INSERT INTO migration_history (version, filename, sha256) "
        "VALUES (99, 'x.sql', repeat('a', 64))",
    ]
    for statement in statements:
        assert _sqlstate(conn, statement) in expected, statement
    assert _sqlstate(conn, "SELECT * FROM migration_history") == "42501"


def test_role_settings_in_the_catalog(
    sessions: dict[str, psycopg.Connection[Any]], migrated: Targets
) -> None:
    names = {k: _role(migrated, sessions, k) for k in sessions}
    rows = (
        sessions["owner"]
        .execute(
            "SELECT r.rolname, s.setconfig FROM pg_db_role_setting s "
            "JOIN pg_roles r ON r.oid = s.setrole "
            "JOIN pg_database d ON d.oid = s.setdatabase "
            "WHERE d.datname = current_database()"
        )
        .fetchall()
    )
    settings = {str(name): sorted(config) for name, config in rows}
    path = "search_path=public, pg_catalog"
    assert settings[names["analytics"]] == sorted(
        ["statement_timeout=5s", "default_transaction_read_only=on", path]
    )
    for key in ("owner", "loader", "scoring"):
        assert settings[names[key]] == [path]


def test_owner_loader_scoring_sessions_have_no_read_only_default(
    sessions: dict[str, psycopg.Connection[Any]],
) -> None:
    owner = sessions["owner"]
    before = owner.execute(
        "SELECT setrole, setconfig FROM pg_db_role_setting ORDER BY 1"
    ).fetchall()
    for key in ("owner", "loader", "scoring"):
        assert _show(sessions[key], "default_transaction_read_only") == "off"
        assert _show(sessions[key], "statement_timeout") == "0"
        assert _show(sessions[key], "search_path") == "public, pg_catalog"
    loader = sessions["loader"]
    loader.execute("SET statement_timeout = '2s'")
    assert _show(loader, "statement_timeout") == "2s"
    after = owner.execute(
        "SELECT setrole, setconfig FROM pg_db_role_setting ORDER BY 1"
    ).fetchall()
    assert after == before


# --- loader --------------------------------------------------------------------------


LOADER_ROWS = [
    "INSERT INTO customers VALUES ('CUST-9100', 'Probe', 'Pat Probe',"
    " 'p@probe.example',"
    " 'growth', 'saas', 'europe', 3, 'active', '2025-01-01', NULL)",
    "INSERT INTO subscriptions VALUES ('SUB-009100', 'CUST-9100', 'monthly', 1, 10.00,"
    " '2025-01-01', NULL, 'active', NULL)",
    "INSERT INTO transactions VALUES ('TXN-009100', 'CUST-9100', 'SUB-009100', 10.00,"
    " '2025-01-01T00:00:00Z', 'completed')",
    "INSERT INTO customer_metrics (customer_id, as_of_date, purchase_count,"
    " total_spending, last_activity_date, last_login_date, login_frequency,"
    " support_requests, usage_score, rule_churn_risk) VALUES ('CUST-9100',"
    " '2025-06-30', 1, 10.00, NULL, NULL, 0, 0, 0, 'low')",
    "INSERT INTO dataset_metadata VALUES (1, 'ds-0123456789ab', 'probe', 1,"
    " '2025-06-30',"
    " '2025-04-01', '2025-06-30T00:00:00Z', 1, 1, 1, repeat('a', 64))",
    "UPDATE customers SET seats = 4 WHERE id = 'CUST-9100'",
    "UPDATE subscriptions SET monthly_price = 11.00 WHERE id = 'SUB-009100'",
    "UPDATE transactions SET amount = 11.00 WHERE id = 'TXN-009100'",
    "UPDATE customer_metrics SET usage_score = 1 WHERE customer_id = 'CUST-9100'",
    "UPDATE dataset_metadata SET customer_count = 2 WHERE id = 1",
]


def test_loader_can_insert_and_update_its_five_tables(
    sessions: dict[str, psycopg.Connection[Any]],
) -> None:
    loader = sessions["loader"]
    with loader.transaction(force_rollback=True):
        for statement in LOADER_ROWS:
            loader.execute(statement.encode())
    assert sessions["owner"].execute(
        "SELECT count(*) FROM customers WHERE id = 'CUST-9100'"
    ).fetchone() == (0,)


def test_loader_cannot_delete_truncate_or_touch_predictions_or_ddl(
    sessions: dict[str, psycopg.Connection[Any]],
) -> None:
    loader = sessions["loader"]
    for table in BUSINESS:
        assert _sqlstate(loader, f"DELETE FROM {table}") in DENIED, table
        assert _sqlstate(loader, f"TRUNCATE {table}") in DENIED, table
    for statement in (
        "SELECT * FROM churn_predictions",
        "INSERT INTO churn_predictions VALUES ('CUST-0001', 'm', 0.5, 'low',"
        " false, now())",
        "UPDATE churn_predictions SET churn_risk = 'low'",
        "DELETE FROM churn_predictions",
        "SELECT * FROM migration_history",
        "INSERT INTO migration_history (version, filename, sha256) "
        "VALUES (99, 'x.sql', repeat('a', 64))",
        "UPDATE migration_history SET filename = 'x'",
        "DELETE FROM migration_history",
        "CREATE TABLE probe_loader (x int)",
        "ALTER TABLE customers ADD COLUMN probe int",
        "DROP TABLE customers",
        "CREATE INDEX probe_idx ON customers (name)",
    ):
        assert _sqlstate(loader, statement) in DENIED, statement


# --- scoring -------------------------------------------------------------------------


@pytest.fixture
def scoring_customer(migrated: Targets) -> Iterator[str]:
    owner = connect_owner(migrated)
    customer = "CUST-9200"
    try:
        owner.execute(
            "INSERT INTO customers VALUES (%s, 'Probe', 'Pat Probe', 'p@probe.example',"
            " 'growth', 'saas', 'europe', 3, 'active', '2025-01-01', NULL)",
            (customer,),
        )
        yield customer
    finally:
        owner.execute(
            "DELETE FROM churn_predictions WHERE customer_id = %s", (customer,)
        )
        owner.execute("DELETE FROM customers WHERE id = %s", (customer,))
        owner.close()


def test_scoring_writes_only_churn_predictions(
    sessions: dict[str, psycopg.Connection[Any]], scoring_customer: str
) -> None:
    scoring = sessions["scoring"]
    scoring.execute(
        "INSERT INTO churn_predictions VALUES (%s, 'm-probe', 0.5, 'medium',"
        " false, now())",
        (scoring_customer,),
    )
    scoring.execute(
        "UPDATE churn_predictions SET churn_risk = 'high' WHERE customer_id = %s",
        (scoring_customer,),
    )
    row = scoring.execute(
        "SELECT churn_risk FROM churn_predictions WHERE customer_id = %s",
        (scoring_customer,),
    ).fetchone()
    assert row == ("high",)
    scoring.execute(
        "DELETE FROM churn_predictions WHERE customer_id = %s", (scoring_customer,)
    )
    for table in LOADER_TABLES:
        assert _sqlstate(scoring, f"SELECT count(*) FROM {table}") is None
        assert _sqlstate(scoring, f"DELETE FROM {table}") in DENIED, table
        assert _sqlstate(scoring, f"UPDATE {table} SET {_any_column(table)}") in DENIED
    assert (
        _sqlstate(
            scoring,
            "INSERT INTO customers VALUES ('CUST-9201', 'P', 'P P', 'p@p.io', 'growth',"
            " 'saas', 'europe', 1, 'active', '2025-01-01', NULL)",
        )
        in DENIED
    )
    for statement in (
        "TRUNCATE churn_predictions",
        "SELECT * FROM migration_history",
        "CREATE TABLE probe_scoring (x int)",
        "ALTER TABLE churn_predictions ADD COLUMN probe int",
        "DROP TABLE churn_predictions",
    ):
        assert _sqlstate(scoring, statement) in DENIED, statement


def _any_column(table: str) -> str:
    return {
        "customers": "seats = seats",
        "subscriptions": "term_months = term_months",
        "transactions": "amount = amount",
        "customer_metrics": "usage_score = usage_score",
        "dataset_metadata": "seed = seed",
    }[table]


# --- idempotence and refusal of the migration body ---------------------------------


ACL_SQL = (
    "SELECT 'rel', c.relname, coalesce(c.relacl::text, '') FROM pg_class c "
    "WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'S') "
    "UNION ALL SELECT 'nsp', n.nspname, coalesce(n.nspacl::text, '') "
    "FROM pg_namespace n WHERE n.nspname = 'public' ORDER BY 1, 2"
)


def test_second_run_of_0002_leaves_identical_acls(
    sessions: dict[str, psycopg.Connection[Any]],
) -> None:
    owner = sessions["owner"]
    body = PRIVILEGE_FILE.read_bytes()
    before = owner.execute(ACL_SQL).fetchall()
    with owner.transaction(force_rollback=True):
        owner.execute(body)
        during = owner.execute(ACL_SQL).fetchall()
    assert during == before
    assert len(before) == 9  # seven tables, one sequence, the schema


def test_0002_body_as_loader_fails_the_owner_check(
    sessions: dict[str, psycopg.Connection[Any]],
) -> None:
    before = sessions["owner"].execute(ACL_SQL).fetchall()
    with pytest.raises(psycopg.Error) as info:
        with sessions["loader"].transaction():
            sessions["loader"].execute(PRIVILEGE_FILE.read_bytes())
    assert info.value.sqlstate == "P0001"
    assert "must run as the owner" in (info.value.diag.message_primary or "")
    assert sessions["owner"].execute(ACL_SQL).fetchall() == before


def test_history_records_both_files(
    sessions: dict[str, psycopg.Connection[Any]],
) -> None:
    rows = (
        sessions["owner"]
        .execute(
            "SELECT version, filename, sha256 FROM migration_history ORDER BY version"
        )
        .fetchall()
    )
    assert [(r[0], r[1]) for r in rows] == [
        (1, "0001_business_schema.sql"),
        (2, "0002_table_privileges.sql"),
    ]
    assert rows[1][2] == migrate.sha256_hex(PRIVILEGE_FILE.read_bytes())
