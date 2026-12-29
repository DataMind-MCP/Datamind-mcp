"""The runtime settings ignore script-only credentials (spec task 3, Req 18.2).

Script and destructive-test variables live in ``server/.env.scripts`` and are
never read by the running server, even when they are present in the process
environment.
"""

from pathlib import Path

import pytest

from app.config.settings import load_settings

APP_DIR = Path(__file__).resolve().parents[1] / "app"
PG = "@127.0.0.1:5432/"
MG = "@127.0.0.1:27017/"
SCRIPT_ENV = {
    "BUSINESS_DB_OWNER_URL": "postgresql://datamind_owner:owner-pw-1" + PG + "d",
    "BUSINESS_DB_LOADER_URL": "postgresql://datamind_loader:loader-pw-2" + PG + "d",
    "BUSINESS_DB_SCORING_URL": "postgresql://datamind_scoring:scor-pw-3" + PG + "d",
    "MONGODB_OWNER_URI": "mongodb://activity_owner:mongo-owner-pw-4" + MG + "a",
    "MONGODB_LOADER_URI": "mongodb://activity_loader:mongo-load-pw-5" + MG + "a",
    "DATAMIND_DESTRUCTIVE_TEST_BUSINESS_OWNER_URL": (
        "postgresql://datamind_test_owner:test-pw-6" + PG + "datamind_business_test"
    ),
    "DATAMIND_DESTRUCTIVE_TEST_MONGODB_LOADER_URI": (
        "mongodb://activity_test_loader:test-pw-7" + MG + "datamind_activity_test"
    ),
    "DATAMIND_DESTRUCTIVE_TEST_TARGETS": (
        "datamind_business_test,datamind_activity_test"
    ),
}


def test_script_variables_do_not_reach_runtime_settings(
    valid_env: pytest.MonkeyPatch,
) -> None:
    before = load_settings(_env_file=None)
    for name, value in SCRIPT_ENV.items():
        valid_env.setenv(name, value)
    after = load_settings(_env_file=None)
    assert after.safe_summary() == before.safe_summary()
    assert after.secret_values() == before.secret_values()
    text = repr(after.safe_summary()) + repr(after)
    for marker in ("owner-pw-1", "loader-pw-2", "test-pw-6", "datamind_test_owner"):
        assert marker not in text


def test_application_code_never_opens_the_script_credentials_file() -> None:
    hits = [
        str(path.relative_to(APP_DIR))
        for path in APP_DIR.rglob("*.py")
        if ".env.scripts" in path.read_text(encoding="utf-8")
    ]
    assert hits == []
