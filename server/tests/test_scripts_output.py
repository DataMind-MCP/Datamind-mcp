"""Script output safety (spec task 5.6, Req 18.3 to 18.5, property 24).

A marker string placed in a URL or a password must never reach stdout, stderr
or the logs, on any failure path, and no traceback is printed. The wrong
password run uses the local PostgreSQL server when it is reachable (it only
fails to log in, nothing is written); otherwise that case is skipped.
"""

from __future__ import annotations

import logging
import os
import subprocess
import sys
from functools import partial
from pathlib import Path

import psycopg
import pytest

from scripts import migrate
from scripts._cli_core import CommandFailure, ConfigError, ExitCode, run_cli
from scripts._config import SERVER_DIR, load_credentials
from scripts._db import classify_pg_error, sqlstate_class
from scripts._report import Reporter

MARKER = "Mk7QzMarkerPw9xL"
VOCABULARY = {
    "connection",
    "authentication",
    "timeout",
    "permission",
    "constraint",
    "other",
}


@pytest.fixture
def isolated(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> Path:
    (tmp_path / "secrets").mkdir()
    monkeypatch.setattr(
        migrate,
        "load_credentials",
        partial(load_credentials, server_dir=tmp_path, devtools=tmp_path),
    )
    return tmp_path


def _assert_clean(text: str) -> None:
    assert MARKER not in text
    assert "Traceback" not in text
    assert "postgresql://" not in text


def test_reporter_redacts_known_secrets_and_is_ascii(
    capsys: pytest.CaptureFixture[str],
) -> None:
    url = f"postgresql://datamind_owner:{MARKER}@127.0.0.1/x"
    reporter = Reporter([url, MARKER])
    reporter.info(f"value {url} and {MARKER} caf\u00e9")
    reporter.error(f"err {MARKER}")
    out = capsys.readouterr()
    _assert_clean(out.out + out.err)
    assert out.out.strip().isascii()


def test_run_cli_unexpected_error_prints_type_only(
    capsys: pytest.CaptureFixture[str],
) -> None:
    def body() -> int:
        raise RuntimeError(f"driver said password={MARKER}")

    assert run_cli("migrate", body) == int(ExitCode.FAILURE)
    err = capsys.readouterr().err
    assert err.strip() == "error: migrate: unexpected failure (RuntimeError)"
    _assert_clean(err)


def test_run_cli_maps_config_and_domain_failures(
    capsys: pytest.CaptureFixture[str],
) -> None:
    def config() -> int:
        raise ConfigError("missing setting X")

    def busy() -> int:
        raise CommandFailure("another migration is running")

    def refused() -> int:
        raise CommandFailure("refused database y")

    assert run_cli("migrate", config) == 2
    assert run_cli("migrate", busy) == 1
    assert run_cli("migrate", refused) == 1
    assert capsys.readouterr().err.splitlines() == [
        "error: migrate: missing setting X",
        "another migration is running",
        "error: migrate: refused database y",
    ]


def test_error_vocabulary_is_fixed() -> None:
    cases = [
        psycopg.errors.InvalidPassword(MARKER),
        psycopg.errors.QueryCanceled(MARKER),
        psycopg.errors.InsufficientPrivilege(MARKER),
        psycopg.errors.CheckViolation(MARKER),
        psycopg.errors.SyntaxError(MARKER),
        psycopg.OperationalError(f"connection refused {MARKER}"),
        psycopg.OperationalError(f"password authentication failed {MARKER}"),
    ]
    kinds = [classify_pg_error(exc) for exc in cases]
    assert kinds == [
        "authentication",
        "timeout",
        "permission",
        "constraint",
        "other",
        "connection",
        "authentication",
    ]
    assert set(kinds) <= VOCABULARY
    assert sqlstate_class(psycopg.errors.CheckViolation("x")) == "23"
    assert sqlstate_class(ValueError("x")) == "??"


def test_unreachable_server_with_marker_password_prints_no_secret(
    isolated: Path,
    capsys: pytest.CaptureFixture[str],
    caplog: pytest.LogCaptureFixture,
) -> None:
    caplog.set_level(logging.DEBUG)
    # Port 1 on loopback refuses at once; the URL and password hold the marker.
    url = f"postgresql://datamind_owner:{MARKER}@127.0.0.1:1/{MARKER}db"
    code = migrate.main([], env={"BUSINESS_DB_OWNER_URL": url})
    out = capsys.readouterr()
    assert code == 2
    assert out.err.strip() == "error: migrate: business database: connection"
    assert out.out == ""
    _assert_clean(out.out + out.err + caplog.text)


def test_marker_in_bad_profile_variable_is_not_printed(
    isolated: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    url = f"postgresql://datamind_owner:{MARKER}@127.0.0.1:1/x"
    code = migrate.main(
        ["--profile", "test"], env={"DATAMIND_DESTRUCTIVE_TEST_BUSINESS_OWNER_URL": url}
    )
    err = capsys.readouterr().err
    assert code == 2
    assert err.strip() == (
        "error: migrate: DATAMIND_DESTRUCTIVE_TEST_BUSINESS_OWNER_URL"
        " does not use a test login"
    )
    _assert_clean(err)


def _server_reachable() -> bool:
    try:
        psycopg.connect(
            "postgresql://datamind_test_owner:x@127.0.0.1:5432/datamind_business_test",
            connect_timeout=3,
        ).close()
    except psycopg.OperationalError as exc:
        return classify_pg_error(exc) == "authentication"
    # A wrong password was accepted: the server does not check passwords, so
    # this case cannot prove anything and must not run a migration.
    return False


def test_wrong_password_run_in_a_subprocess_prints_no_secret(tmp_path: Path) -> None:
    if not _server_reachable():
        pytest.skip("local PostgreSQL 127.0.0.1:5432 not reachable")
    url = (
        f"postgresql://datamind_test_owner:{MARKER}"
        "@127.0.0.1:5432/datamind_business_test"
    )
    env = {
        key: value
        for key, value in os.environ.items()
        if not key.startswith(("DATAMIND_", "BUSINESS_DB_", "MONGODB_"))
    }
    env.update(
        {
            "DATAMIND_DESTRUCTIVE_TEST_BUSINESS_OWNER_URL": url,
            "DATAMIND_DESTRUCTIVE_TEST_TARGETS": "datamind_business_test",
            "PYTHONIOENCODING": "utf-8",
        }
    )
    proc = subprocess.run(
        [sys.executable, "-m", "scripts.migrate", "--profile", "test"],
        cwd=SERVER_DIR,
        env=env,
        capture_output=True,
        text=True,
        timeout=60,
        check=False,
    )
    assert proc.returncode == 2
    assert proc.stderr.strip() == "error: migrate: business database: authentication"
    _assert_clean(proc.stdout + proc.stderr)
