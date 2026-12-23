"""Shared test setup.

``main`` builds the application when it is imported, and that needs a valid
configuration, so a throw-away test secret is set before any test module loads.
It is not a real secret and is never used outside the tests.
"""

import os
from collections.abc import Iterator

import pytest

TEST_SECRET = "unit-test-only-secret-0123456789-abcdefghij"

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
)

os.environ.setdefault("INTERNAL_SERVICE_SECRET", TEST_SECRET)
# Keep a developer's local database URLs in server/.env out of the tests: an
# environment variable wins over the .env file, and blank means "not set".
# Database integration tests use their own DATAMIND_TEST_* variables.
os.environ.setdefault("BUSINESS_DB_URL", "")
os.environ.setdefault("MONGODB_URI", "")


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
