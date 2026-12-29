"""Final Phase 3 gate (task 17.2): two full-size resets on the Test_Targets.

Opt-in with ``DATAMIND_FINAL_GATE=1`` (in addition to the Destructive_Test_
Variables). Runs the Reset_Command with 2,000 customers twice with the same
parameters, ``check_consistency`` and ``verify_dataset`` after the first, and
compares the Dataset_Checksum, row counts and event counts. Leaves both test
stores empty.
"""

from __future__ import annotations

import os
from pathlib import Path

import pytest

from scripts import check_consistency, reset_dataset, verify_dataset
from tests.integration.conftest import (
    Targets,
    connect_owner,
    empty_activity,
    ensure_migrated,
    ensure_mongo_setup,
    mongo_db,
    table_counts,
    truncate_business,
)

pytestmark = [
    pytest.mark.destructive,
    pytest.mark.final_gate,
    pytest.mark.skipif(
        os.environ.get("DATAMIND_FINAL_GATE") != "1", reason="set DATAMIND_FINAL_GATE=1"
    ),
]

ARGS = ["--seed", "20261223", "--as-of", "2026-12-23", "--customers", "2000"]


def _state(targets: Targets) -> tuple[object, ...]:
    conn = connect_owner(targets)
    try:
        meta = conn.execute("SELECT dataset_checksum FROM dataset_metadata").fetchall()
    finally:
        conn.close()
    client, db = mongo_db(targets, "mongo_reader")
    try:
        events = int(db["activity_events"].count_documents({}))
    finally:
        client.close()
    return table_counts(targets), events, meta


def test_two_full_resets_agree(
    targets: Targets, tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    ensure_migrated(targets)
    ensure_mongo_setup(targets)
    capsys.readouterr()  # drop the set-up output
    argv = ["--profile", "test", "--confirm-business-db", targets.database]
    argv += ["--confirm-activity-db", "datamind_activity_test"]
    try:
        assert (
            reset_dataset.main(
                [*argv, "--dataset-dir", str(tmp_path / "a"), *ARGS], env=targets.env
            )
            == 0
        )
        first_out = capsys.readouterr().out
        first = _state(targets)
        assert check_consistency.main(["--profile", "test"], env=targets.env) == 0
        checks = capsys.readouterr().out.splitlines()
        assert checks == [f"{n} 0" for n in check_consistency.CHECK_NAMES]
        assert verify_dataset.main(["--profile", "test"], env=targets.env) == 0
        assert all(
            line.startswith("PASS") for line in capsys.readouterr().out.splitlines()
        )
        assert (
            reset_dataset.main(
                [*argv, "--dataset-dir", str(tmp_path / "b"), *ARGS], env=targets.env
            )
            == 0
        )
        second_out = capsys.readouterr().out
        second = _state(targets)
        assert first == second
        assert first_out == second_out
        counts = first[0]
        assert isinstance(counts, dict) and counts["customers"] == 2000
        assert counts["customer_metrics"] == 2000 and counts["dataset_metadata"] == 1
        print(first_out)  # the real figures, for the record
    finally:
        truncate_business(targets)
        empty_activity(targets)
