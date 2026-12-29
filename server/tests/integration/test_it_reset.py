"""Reset_Command, materialiser, checker and verify on both Test_Targets (task 10.6).

Destructive harness only: every run names ``datamind_business_test`` and
``datamind_activity_test`` explicitly. The module leaves both stores empty.
"""

from __future__ import annotations

import hashlib
from collections.abc import Iterator
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import pytest

from scripts import (
    check_consistency,
    materialize_metrics,
    reset_dataset,
    verify_dataset,
)
from tests.integration.conftest import (
    Targets,
    connect_role,
    empty_activity,
    ensure_migrated,
    ensure_mongo_setup,
    mongo_db,
    table_counts,
    truncate_business,
)

pytestmark = pytest.mark.destructive

ARGS = ["--seed", "20261223", "--as-of", "2026-12-23", "--customers", "200"]
MARKER = "ResetMarker8Kw"


@pytest.fixture(scope="module")
def stores(targets: Targets) -> Iterator[Targets]:
    ensure_migrated(targets)
    ensure_mongo_setup(targets)
    truncate_business(targets)
    empty_activity(targets)
    yield targets
    truncate_business(targets)
    empty_activity(targets)


def _reset(targets: Targets, out: Path, *extra: str, **kw: Any) -> int:
    return reset_dataset.main(
        [
            "--profile",
            "test",
            "--confirm-business-db",
            targets.database,
            "--confirm-activity-db",
            "datamind_activity_test",
            "--dataset-dir",
            str(out),
            *ARGS,
            *extra,
        ],
        env=kw.pop("env", targets.env),
        **kw,
    )


def _events(targets: Targets) -> int:
    client, db = mongo_db(targets, "mongo_reader")
    try:
        return int(db["activity_events"].count_documents({}))
    finally:
        client.close()


def _snapshot(targets: Targets, out: Path) -> tuple[Any, ...]:
    conn = connect_role(targets, "owner")
    try:
        meta = conn.execute(
            "SELECT dataset_checksum, generated_at FROM dataset_metadata"
        ).fetchall()
        metrics = conn.execute(
            "SELECT id, customer_id, purchase_count, total_spending, "
            "last_activity_date, "
            "last_login_date, login_frequency, support_requests, usage_score, "
            "rule_churn_risk FROM customer_metrics ORDER BY id"
        ).fetchall()
        statuses = conn.execute(
            "SELECT id, status FROM customers ORDER BY id"
        ).fetchall()
    finally:
        conn.close()
    files = (
        {
            p.name: hashlib.sha256(p.read_bytes()).hexdigest()
            for p in sorted(out.iterdir())
        }
        if out.exists()
        else {}
    )
    return table_counts(targets), _events(targets), meta, metrics, statuses, files


def test_reset_check_verify_and_rerun(
    stores: Targets, tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    out = tmp_path / "generated"
    assert _reset(stores, out) == 0
    printed = capsys.readouterr().out
    assert "rows customers: 200" in printed and "rows dataset_metadata: 1" in printed
    assert check_consistency.main(["--profile", "test"], env=stores.env) == 0
    checks = capsys.readouterr().out.splitlines()
    assert checks == [f"{name} 0" for name in check_consistency.CHECK_NAMES]
    assert verify_dataset.main(["--profile", "test"], env=stores.env) == 0
    lines = capsys.readouterr().out.splitlines()
    assert len(lines) == 5 and all(line.startswith("PASS ") for line in lines)

    before = _snapshot(stores, out)
    assert materialize_metrics.main(["--profile", "test"], env=stores.env) == 0
    assert capsys.readouterr().out.splitlines() == [
        "customer_metrics rows written: 200",
        "customer status changes: 0",
    ]
    assert _snapshot(stores, out) == before  # metrics, ids and statuses unchanged

    # A reset on a populated store replaces it; one metadata row remains.
    assert _reset(stores, out) == 0
    capsys.readouterr()
    after = _snapshot(stores, out)
    assert after[0] == before[0] and after[1] == before[1]
    assert after[2][0][0] == before[2][0][0] and len(after[2]) == 1
    assert after[2][0][1] > before[2][0][1]  # a new load time
    assert after[5] == before[5]  # same bytes in the output directory


def _corrupt(staging: Path) -> None:
    path = staging / "transactions.csv"
    data = bytearray(path.read_bytes())
    data[-3] ^= 0x01
    path.write_bytes(bytes(data))


def _boom(_staging: Path) -> None:
    raise RuntimeError("hook failure")


@pytest.mark.parametrize(
    ("hook", "message"),
    [
        (
            _corrupt,
            "error: reset_dataset: step 2 (validate) failed: "
            "sha256 mismatch: transactions.csv",
        ),
        (_boom, "error: reset_dataset: step 1 (generate) failed (RuntimeError)"),
    ],
)
def test_staging_failure_changes_nothing(
    stores: Targets,
    tmp_path: Path,
    capsys: pytest.CaptureFixture[str],
    hook: Any,
    message: str,
) -> None:
    out = tmp_path / "generated"
    assert _reset(stores, out) == 0
    capsys.readouterr()
    before = _snapshot(stores, out)
    code = _reset(stores, out, hooks=reset_dataset.ResetHooks(after_generate=hook))
    assert code == 1
    assert capsys.readouterr().err.strip() == message
    assert _snapshot(stores, out) == before
    assert not any(p.name.startswith("reset-staging-") for p in tmp_path.iterdir())


def test_confirmation_mismatch_and_wrong_password_refuse_without_change(
    stores: Targets, tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    out = tmp_path / "generated"
    before = _snapshot(stores, out)
    argv = ["--profile", "test", "--confirm-business-db", "datamind_business"]
    argv += [
        "--confirm-activity-db",
        "datamind_activity_test",
        "--dataset-dir",
        str(out),
    ]
    code = reset_dataset.main([*argv, *ARGS], env=stores.env)
    assert code == 1
    assert "refused database datamind_business_test (confirmation differs)" in (
        capsys.readouterr().err
    )
    uri = (
        f"mongodb://activity_test_loader:{MARKER}@127.0.0.1:27017/"
        "datamind_activity_test?authSource=datamind_activity_test"
    )
    env = {**stores.env, "DATAMIND_DESTRUCTIVE_TEST_MONGODB_LOADER_URI": uri}
    assert _reset(stores, out, env=env) == 2
    err = capsys.readouterr().err
    assert err.strip() == "error: reset_dataset: activity database: authentication"
    assert MARKER not in err and "mongodb://" not in err
    assert _snapshot(stores, out) == before
    assert not out.exists()


def test_materialiser_store_failure_rolls_back(
    stores: Targets, tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    out = tmp_path / "generated"
    assert _reset(stores, out) == 0
    capsys.readouterr()
    before = _snapshot(stores, out)
    uri = (
        f"mongodb://activity_test_reader:{MARKER}@127.0.0.1:27017/"
        "datamind_activity_test?authSource=datamind_activity_test"
    )
    env = {**stores.env, "DATAMIND_DESTRUCTIVE_TEST_MONGODB_READER_URI": uri}
    assert materialize_metrics.main(["--profile", "test"], env=env) == 2
    err = capsys.readouterr().err
    assert (
        err.strip() == "error: materialize_metrics: activity database: authentication"
    )
    assert MARKER not in err
    assert _snapshot(stores, out) == before


def test_checker_reports_a_broken_store(
    stores: Targets, tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    out = tmp_path / "generated"
    assert _reset(stores, out) == 0
    capsys.readouterr()
    client, db = mongo_db(stores, "mongo_loader")
    window_start = datetime(2026, 9, 25, tzinfo=timezone.utc)  # A - 89 days
    try:
        doc = db["activity_events"].find_one(
            {"event_type": "support_ticket", "timestamp": {"$gte": window_start}}
        )
        assert doc is not None
        db["activity_events"].delete_one({"_id": doc["_id"]})
    finally:
        client.close()
    assert check_consistency.main(["--profile", "test"], env=stores.env) == 1
    lines = capsys.readouterr().out.splitlines()
    index = lines.index("support-ticket 1")
    assert lines[index + 1] == f"  customers: {doc['customer_id']}"
    assert lines[0] == "orphan-event 0"
    assert verify_dataset.main(["--profile", "test"], env=stores.env) == 1
    assert "FAIL export checksum equals dataset_metadata" in capsys.readouterr().out


# --- task 15.5: refusals --------------------------------------------------------------


@pytest.mark.parametrize("database", ["datamind_host", "postgres"])
def test_owner_url_pointing_at_another_database_fails_to_connect(
    stores: Targets, tmp_path: Path, capsys: pytest.CaptureFixture[str], database: str
) -> None:
    owner_url = stores.env["DATAMIND_DESTRUCTIVE_TEST_BUSINESS_OWNER_URL"]
    redirected = owner_url.rsplit("/", 1)[0] + f"/{database}"
    env = {**stores.env, "DATAMIND_DESTRUCTIVE_TEST_BUSINESS_OWNER_URL": redirected}
    out = tmp_path / "generated"
    before = _snapshot(stores, out)
    assert _reset(stores, out, env=env) == 2
    assert capsys.readouterr().err.strip() == (
        "error: reset_dataset: business database: permission"
    )
    assert _snapshot(stores, out) == before


@pytest.mark.parametrize("table", ["users", "_prisma_migrations"])
def test_host_table_refusal(
    stores: Targets, tmp_path: Path, capsys: pytest.CaptureFixture[str], table: str
) -> None:
    from psycopg import sql

    out = tmp_path / "generated"
    owner = connect_role(stores, "owner")
    try:
        owner.execute(
            sql.SQL("CREATE TABLE public.{} (id int)").format(sql.Identifier(table))
        )
        before = _snapshot(stores, out)
        assert _reset(stores, out) == 1
        assert "(host tables present)" in capsys.readouterr().err
        assert _snapshot(stores, out) == before
    finally:
        owner.execute(
            sql.SQL("DROP TABLE IF EXISTS public.{}").format(sql.Identifier(table))
        )
        owner.close()


def test_read_only_runtime_login_against_the_development_database_is_refused(
    stores: Targets, tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    """The runtime analytics login on ``datamind_business``: refused before generation.

    Injected through the test-only ``credentials`` argument, never the
    environment. Only read-only sessions reach the development database.
    """
    import psycopg

    from scripts._config import DEV_PROFILE, Credentials, load_credentials
    from tests.report_redaction import register_secrets

    dev = load_credentials(DEV_PROFILE)
    register_secrets(dev.secrets())
    runtime_url = dev.require("analytics")
    reader_uri = dev.require("mongo_reader")
    creds = Credentials(
        DEV_PROFILE,
        {
            "BUSINESS_DB_OWNER_URL": runtime_url,
            "BUSINESS_DB_LOADER_URL": runtime_url,
            "BUSINESS_DB_URL": runtime_url,
            "MONGODB_LOADER_URI": reader_uri,
            "MONGODB_URI": reader_uri,
            "MONGODB_DB": "datamind_activity",
        },
    )

    def dev_counts() -> list[Any]:
        with psycopg.connect(runtime_url, connect_timeout=5) as conn:
            return [
                conn.execute(f"SELECT count(*) FROM {t}".encode()).fetchone()
                for t in (
                    "customers",
                    "subscriptions",
                    "transactions",
                    "dataset_metadata",
                )
            ]

    before = dev_counts()
    out = tmp_path / "generated"
    code = reset_dataset.main(
        [
            "--profile",
            "dev",
            "--confirm-business-db",
            "datamind_business",
            "--confirm-activity-db",
            "datamind_activity",
            "--dataset-dir",
            str(out),
            *ARGS,
        ],
        env={},
        credentials=creds,
    )
    err = capsys.readouterr().err
    assert code == 1
    assert "refused database datamind_business (login is not the owner)" in err
    assert not out.exists() and not any(tmp_path.iterdir())
    assert dev_counts() == before
