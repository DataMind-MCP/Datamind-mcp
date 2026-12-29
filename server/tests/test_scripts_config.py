"""Unit tests for the script configuration layer (spec task 5.6). No database.

Every test builds its own credential files under ``tmp_path``; the real
``server/.env.scripts`` is only read by the Req 25.9 test, which inspects login
names and never prints a value.
"""

from __future__ import annotations

from pathlib import Path

import pytest
from dotenv import dotenv_values

from scripts._cli_core import CommandFailure, ConfigError
from scripts._config import (
    DEV_PROFILE,
    SERVER_DIR,
    TEST_LOGIN_PREFIXES,
    TEST_PROFILE,
    Credentials,
    assert_activity_target,
    assert_business_target,
    load_credentials,
    parse_statement_timeout,
    url_user,
)

DEV_OWNER = "postgresql://datamind_owner:{pw}@127.0.0.1:5432/datamind_business"
TEST_OWNER = (
    "postgresql://datamind_test_owner:{pw}@127.0.0.1:5432/datamind_business_test"
)
TARGETS = "datamind_business_test,datamind_activity_test"


def _dirs(tmp_path: Path) -> tuple[Path, Path]:
    server, devtools = tmp_path / "server", tmp_path / "devtools"
    (devtools / "secrets").mkdir(parents=True)
    server.mkdir()
    return server, devtools


def _env_file(path: Path, **values: str) -> None:
    path.write_text("".join(f"{k}={v}\n" for k, v in values.items()), encoding="utf-8")


# --- precedence -----------------------------------------------------------------


def test_precedence_env_then_scripts_then_runtime_env_then_devtools(
    tmp_path: Path,
) -> None:
    server, devtools = _dirs(tmp_path)
    _env_file(
        devtools / "secrets" / "dev-db.env",
        BUSINESS_DB_OWNER_URL=DEV_OWNER.format(pw="devtools"),
        BUSINESS_DB_LOADER_URL="postgresql://datamind_loader:devtools@h/d",
        BUSINESS_DB_SCORING_URL="postgresql://datamind_scoring:devtools@h/d",
        BUSINESS_DB_URL="postgresql://datamind_analytics_ro:devtools@h/d",
    )
    _env_file(
        server / ".env",
        BUSINESS_DB_URL="postgresql://datamind_analytics_ro:runtime@h/d",
        # A script name in server/.env is ignored (runtime names only).
        BUSINESS_DB_LOADER_URL="postgresql://datamind_loader:ignored@h/d",
    )
    _env_file(
        server / ".env.scripts",
        BUSINESS_DB_OWNER_URL=DEV_OWNER.format(pw="scripts"),
        BUSINESS_DB_SCORING_URL="postgresql://datamind_scoring:scripts@h/d",
    )
    env = {"BUSINESS_DB_OWNER_URL": DEV_OWNER.format(pw="environment")}
    creds = load_credentials(DEV_PROFILE, env=env, server_dir=server, devtools=devtools)
    assert "environment" in creds.require("owner")
    assert ":scripts@" in creds.require("scoring")
    assert ":runtime@" in creds.require("analytics")
    assert ":devtools@" in creds.require("loader")


def test_blank_environment_value_falls_through(tmp_path: Path) -> None:
    server, devtools = _dirs(tmp_path)
    _env_file(
        server / ".env.scripts", BUSINESS_DB_OWNER_URL=DEV_OWNER.format(pw="file")
    )
    creds = load_credentials(
        DEV_PROFILE,
        env={"BUSINESS_DB_OWNER_URL": ""},
        server_dir=server,
        devtools=devtools,
    )
    assert ":file@" in creds.require("owner")


def test_missing_variable_is_named_without_values(tmp_path: Path) -> None:
    server, devtools = _dirs(tmp_path)
    creds = load_credentials(DEV_PROFILE, env={}, server_dir=server, devtools=devtools)
    with pytest.raises(ConfigError) as info:
        creds.require("owner")
    assert str(info.value) == "missing setting BUSINESS_DB_OWNER_URL"


def test_repr_and_str_hide_values(tmp_path: Path) -> None:
    server, devtools = _dirs(tmp_path)
    env = {"BUSINESS_DB_OWNER_URL": DEV_OWNER.format(pw="Sup3rS3cret")}
    creds = load_credentials(DEV_PROFILE, env=env, server_dir=server, devtools=devtools)
    for text in (repr(creds), str(creds), f"{creds}"):
        assert "Sup3rS3cret" not in text
        assert "127.0.0.1" not in text
        assert "BUSINESS_DB_OWNER_URL" in text


def test_secrets_include_url_and_raw_and_decoded_password(tmp_path: Path) -> None:
    server, devtools = _dirs(tmp_path)
    url = DEV_OWNER.format(pw="p%40ss")
    creds = load_credentials(
        DEV_PROFILE,
        env={"BUSINESS_DB_OWNER_URL": url},
        server_dir=server,
        devtools=devtools,
    )
    assert {url, "p%40ss", "p@ss"} <= set(creds.secrets())


def test_test_profile_ignores_development_variables(tmp_path: Path) -> None:
    server, devtools = _dirs(tmp_path)
    _env_file(server / ".env.scripts", BUSINESS_DB_OWNER_URL=DEV_OWNER.format(pw="x"))
    env = {"BUSINESS_DB_OWNER_URL": DEV_OWNER.format(pw="y")}
    creds = load_credentials(
        TEST_PROFILE, env=env, server_dir=server, devtools=devtools
    )
    with pytest.raises(
        ConfigError, match="DATAMIND_DESTRUCTIVE_TEST_BUSINESS_OWNER_URL"
    ):
        creds.require("owner")
    assert creds.secrets() == ()


def test_test_profile_refuses_a_development_login(tmp_path: Path) -> None:
    server, devtools = _dirs(tmp_path)
    env = {
        "DATAMIND_DESTRUCTIVE_TEST_BUSINESS_OWNER_URL": DEV_OWNER.format(pw="x"),
    }
    with pytest.raises(ConfigError) as info:
        load_credentials(TEST_PROFILE, env=env, server_dir=server, devtools=devtools)
    assert str(info.value) == (
        "DATAMIND_DESTRUCTIVE_TEST_BUSINESS_OWNER_URL does not use a test login"
    )


def test_test_profile_reads_targets(tmp_path: Path) -> None:
    server, devtools = _dirs(tmp_path)
    env = {
        "DATAMIND_DESTRUCTIVE_TEST_BUSINESS_OWNER_URL": TEST_OWNER.format(pw="x"),
        "DATAMIND_DESTRUCTIVE_TEST_TARGETS": (
            " datamind_business_test , datamind_activity_test,"
        ),
    }
    creds = load_credentials(
        TEST_PROFILE, env=env, server_dir=server, devtools=devtools
    )
    assert creds.allowlist() == {"datamind_business_test", "datamind_activity_test"}


# --- Req 25.9: no destructive variable maps to a development login -------------


@pytest.mark.parametrize(
    "path", [SERVER_DIR / ".env.scripts.example", SERVER_DIR / ".env.scripts"]
)
def test_destructive_variables_use_test_logins_only(path: Path) -> None:
    if not path.is_file():
        pytest.skip(f"{path.name} not present")
    values = {k: v for k, v in dotenv_values(path).items() if v}
    destructive = {
        k: v
        for k, v in values.items()
        if k.startswith("DATAMIND_DESTRUCTIVE_TEST_") and k.endswith(("_URL", "_URI"))
    }
    assert len(destructive) == 7
    bad = [
        k
        for k, v in destructive.items()
        if not url_user(v).startswith(TEST_LOGIN_PREFIXES)
    ]
    assert bad == []
    dev = [
        k
        for k, v in values.items()
        if not k.startswith("DATAMIND_DESTRUCTIVE_TEST_")
        and url_user(v).startswith(TEST_LOGIN_PREFIXES)
    ]
    assert dev == []


# --- statement timeout -------------------------------------------------------------


@pytest.mark.parametrize(("raw", "expected"), [("1000", 1000), ("600000", 600000)])
def test_timeout_bounds_are_accepted(raw: str, expected: int) -> None:
    assert parse_statement_timeout(raw, {}) == expected


@pytest.mark.parametrize("raw", ["999", "600001", "abc", "1.5", "-1000", "0", " "])
def test_timeout_out_of_range_or_not_integer_is_refused(raw: str) -> None:
    with pytest.raises(ConfigError, match="invalid statement timeout"):
        parse_statement_timeout(raw, {})


def test_timeout_argument_wins_over_environment_and_default_is_60000() -> None:
    env = {"DATAMIND_MAINTENANCE_STATEMENT_TIMEOUT_MS": "2000"}
    assert parse_statement_timeout("3000", env) == 3000
    assert parse_statement_timeout(None, env) == 2000
    assert parse_statement_timeout(None, {}) == 60000
    with pytest.raises(ConfigError):
        parse_statement_timeout(
            None, {"DATAMIND_MAINTENANCE_STATEMENT_TIMEOUT_MS": "x"}
        )


# --- target guards -------------------------------------------------------------------


def _creds(tmp_path: Path, profile_name: str, targets: str = TARGETS) -> Credentials:
    server, devtools = _dirs(tmp_path)
    if profile_name == "dev":
        return load_credentials(
            DEV_PROFILE, env={}, server_dir=server, devtools=devtools
        )
    env = {"DATAMIND_DESTRUCTIVE_TEST_TARGETS": targets}
    return load_credentials(TEST_PROFILE, env=env, server_dir=server, devtools=devtools)


def test_dev_business_guard_accepts_only_datamind_business(tmp_path: Path) -> None:
    creds = _creds(tmp_path, "dev")
    assert_business_target(creds, "datamind_business")
    for name in (
        "datamind_business_test",
        "datamind_host",
        "postgres",
        "Datamind_business",
    ):
        with pytest.raises(CommandFailure) as info:
            assert_business_target(creds, name)
        assert info.value.message == f"refused database {name}"
        assert int(info.value.exit_code) == 1


def test_test_business_guard_needs_suffix_and_allowlist(tmp_path: Path) -> None:
    creds = _creds(
        tmp_path, "test", "datamind_business_test,datamind_business,other_test"
    )
    assert_business_target(creds, "datamind_business_test")
    assert_business_target(creds, "other_test")
    for name in ("datamind_business", "datamind_host", "unlisted_test"):
        with pytest.raises(CommandFailure):
            assert_business_target(creds, name)


def test_test_guard_with_empty_allowlist_refuses_everything(tmp_path: Path) -> None:
    creds = _creds(tmp_path, "test", "")
    with pytest.raises(CommandFailure):
        assert_business_target(creds, "datamind_business_test")
    with pytest.raises(CommandFailure):
        assert_activity_target(creds, "datamind_activity_test")


def test_activity_guards(tmp_path: Path) -> None:
    dev = _creds(tmp_path / "a", "dev")
    assert_activity_target(dev, "datamind_activity")
    assert_activity_target(dev, "custom", configured="custom")
    with pytest.raises(CommandFailure):
        assert_activity_target(dev, "datamind_activity_test")
    test = _creds(tmp_path / "b", "test")
    assert_activity_target(test, "datamind_activity_test")
    with pytest.raises(CommandFailure):
        assert_activity_target(test, "datamind_activity")
