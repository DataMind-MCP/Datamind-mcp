"""Shared test setup.

``main`` builds the application when it is imported, and that needs a valid
configuration, so a throw-away test secret is set before any test module loads.
It is not a real secret and is never used outside the tests.
"""

import os
from collections.abc import Generator, Iterator
from typing import Any

import pytest

from tests.report_redaction import redact_report, register_environment

pytest_plugins = ["pytester"]

TEST_SECRET = "unit-test-only-secret-0123456789-abcdefghij"

# Every database URL in the environment (and its password) is masked in reports.
register_environment()


@pytest.hookimpl(hookwrapper=True)
def pytest_runtest_makereport(
    item: pytest.Item, call: pytest.CallInfo[Any]
) -> Generator[None, Any, None]:
    """Redact known secrets from failure text and captured output (all phases)."""
    outcome = yield
    redact_report(outcome.get_result())


_CONFIG_VARIABLES = (
    "APP_ENV",
    "HOST",
    "PORT",
    "LOG_LEVEL",
    "INTERNAL_SERVICE_SECRET",
    "BUSINESS_DB_URL",
    "MONGODB_URI",
    "MONGODB_DB",
    "CORS_ORIGINS",
    "DB_CONNECT_TIMEOUT_MS",
    "DB_QUERY_TIMEOUT_MS",
    "DB_POOL_TIMEOUT_MS",
    "DB_POOL_MIN_SIZE",
    "DB_POOL_MAX_SIZE",
    "MONGODB_SERVER_SELECTION_TIMEOUT_MS",
    "CHURN_MODEL_VERSION",
    "CHURN_MODEL_DIR",
    "CHURN_ARTIFACT_DIR",
    "DATA_SOURCE_MASTER_KEYS",
    "DATA_SOURCE_ALLOWED_CIDRS",
    "DATA_SOURCE_ALLOW_LOOPBACK_FOR_TESTS",
    "DATA_SOURCE_MONGODB_EGRESS_ENFORCED",
    "DATA_SOURCE_CA_BUNDLE_DIR",
    "DATA_SOURCE_MAX_LOADED",
)

os.environ.setdefault("INTERNAL_SERVICE_SECRET", TEST_SECRET)
# Keep a developer's local database URLs in server/.env out of the tests: an
# environment variable wins over the .env file, and blank means "not set".
# Database integration tests use their own DATAMIND_TEST_* variables.
os.environ.setdefault("BUSINESS_DB_URL", "")
os.environ.setdefault("MONGODB_URI", "")
# No churn model unless a test configures one (Phase 5): a local .env value must
# not change which tools the tests see.
os.environ.setdefault("CHURN_MODEL_VERSION", "")


@pytest.fixture(scope="session")
def trained_churn(tmp_path_factory: pytest.TempPathFactory) -> Any:
    """A churn model trained once per session on synthetic facts (Phase 5)."""
    from tests.ml_trained import train_small

    return train_small(tmp_path_factory.mktemp("churn"))


@pytest.fixture
def clean_env(monkeypatch: pytest.MonkeyPatch) -> pytest.MonkeyPatch:
    """Remove every configuration variable and ignore any local ``.env`` file."""
    for name in _CONFIG_VARIABLES:
        monkeypatch.delenv(name, raising=False)
    return monkeypatch


@pytest.fixture
def valid_env(clean_env: pytest.MonkeyPatch) -> Iterator[pytest.MonkeyPatch]:
    """A clean environment that only has a valid secret."""
    clean_env.setenv("INTERNAL_SERVICE_SECRET", TEST_SECRET)
    yield clean_env
