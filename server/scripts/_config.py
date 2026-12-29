"""Script credentials, profiles and target-database guards (design 5.1 to 5.3).

Two profiles keep credential families apart:

* ``dev`` reads the development script variables (``BUSINESS_DB_OWNER_URL``,
  ...) and may only reach ``datamind_business`` / the configured activity
  database.
* ``test`` reads only ``DATAMIND_DESTRUCTIVE_TEST_*`` variables (test logins and
  test databases) and may only reach a database whose name ends in ``_test``
  and is listed in ``DATAMIND_DESTRUCTIVE_TEST_TARGETS``.

Lookup order for each variable (first hit wins): the process environment,
``server/.env.scripts``, ``server/.env`` (runtime names only), the devtools
secrets file (its derived section holds the same names). Nothing is exported
into ``os.environ``. The runtime ``Settings`` never read any of this.
"""

from __future__ import annotations

import os
from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import Path
from typing import Literal
from urllib.parse import unquote, urlsplit

from dotenv import dotenv_values

from scripts._cli_core import CommandFailure, ConfigError, ExitCode

SERVER_DIR = Path(__file__).resolve().parents[1]
REPO_ROOT = SERVER_DIR.parent

Role = Literal[
    "owner",
    "loader",
    "scoring",
    "analytics",
    "mongo_owner",
    "mongo_loader",
    "mongo_reader",
]
RUNTIME_VARIABLES = ("BUSINESS_DB_URL", "MONGODB_URI", "MONGODB_DB")
TARGETS_VARIABLE = "DATAMIND_DESTRUCTIVE_TEST_TARGETS"
TIMEOUT_VARIABLE = "DATAMIND_MAINTENANCE_STATEMENT_TIMEOUT_MS"
DEV_BUSINESS_DB = "datamind_business"
DEV_ACTIVITY_DB = "datamind_activity"
HOST_DB = "datamind_host"
TEST_SUFFIX = "_test"
TIMEOUT_DEFAULT_MS = 60_000
TIMEOUT_MIN_MS = 1_000
TIMEOUT_MAX_MS = 600_000
# Logins a test-profile URL may use (Req 25.9): never a development login.
TEST_LOGIN_PREFIXES = ("datamind_test_", "activity_test_")


@dataclass(frozen=True)
class Profile:
    name: Literal["dev", "test"]
    variables: Mapping[Role, str]


DEV_PROFILE = Profile(
    "dev",
    {
        "owner": "BUSINESS_DB_OWNER_URL",
        "loader": "BUSINESS_DB_LOADER_URL",
        "scoring": "BUSINESS_DB_SCORING_URL",
        "analytics": "BUSINESS_DB_URL",
        "mongo_owner": "MONGODB_OWNER_URI",
        "mongo_loader": "MONGODB_LOADER_URI",
        "mongo_reader": "MONGODB_URI",
    },
)
TEST_PROFILE = Profile(
    "test",
    {
        "owner": "DATAMIND_DESTRUCTIVE_TEST_BUSINESS_OWNER_URL",
        "loader": "DATAMIND_DESTRUCTIVE_TEST_BUSINESS_LOADER_URL",
        "scoring": "DATAMIND_DESTRUCTIVE_TEST_BUSINESS_SCORING_URL",
        "analytics": "DATAMIND_DESTRUCTIVE_TEST_BUSINESS_ANALYTICS_URL",
        "mongo_owner": "DATAMIND_DESTRUCTIVE_TEST_MONGODB_OWNER_URI",
        "mongo_loader": "DATAMIND_DESTRUCTIVE_TEST_MONGODB_LOADER_URI",
        "mongo_reader": "DATAMIND_DESTRUCTIVE_TEST_MONGODB_READER_URI",
    },
)
PROFILES: Mapping[str, Profile] = {"dev": DEV_PROFILE, "test": TEST_PROFILE}


def url_user(url: str) -> str:
    try:
        return unquote(urlsplit(url).username or "")
    except ValueError:
        return ""


class Credentials:
    """Resolved variables of one profile. ``repr`` and ``str`` never show values."""

    def __init__(self, profile: Profile, values: Mapping[str, str]) -> None:
        self.profile = profile
        self._values = dict(values)

    def __repr__(self) -> str:
        names = ", ".join(sorted(self._values))
        return f"Credentials(profile={self.profile.name!r}, set=[{names}])"

    __str__ = __repr__

    def has(self, variable: str) -> bool:
        return bool(self._values.get(variable))

    def get(self, variable: str) -> str | None:
        """A non-secret setting such as ``MONGODB_DB`` (None when unset)."""
        return self._values.get(variable) or None

    def variable(self, role: Role) -> str:
        return self.profile.variables[role]

    def require(self, role: Role) -> str:
        name = self.profile.variables[role]
        value = self._values.get(name)
        if not value:
            raise ConfigError(f"missing setting {name}")
        return value

    def allowlist(self) -> frozenset[str]:
        raw = self._values.get(TARGETS_VARIABLE, "")
        return frozenset(part.strip() for part in raw.split(",") if part.strip())

    def secrets(self) -> tuple[str, ...]:
        """URLs and their passwords (raw and decoded), for output redaction."""
        found: set[str] = set()
        for name, value in self._values.items():
            if name == TARGETS_VARIABLE or name == "MONGODB_DB" or not value:
                continue
            found.add(value)
            try:
                password = urlsplit(value).password
            except ValueError:
                password = None
            if password:
                found.update({password, unquote(password)})
        return tuple(sorted(found, key=len, reverse=True))


def _read_file(path: Path) -> dict[str, str]:
    if not path.is_file():
        return {}
    return {k: v for k, v in dotenv_values(path).items() if v is not None}


def default_devtools(env: Mapping[str, str]) -> Path:
    raw = env.get("DM_DEVTOOLS") or env.get("DATAMIND_DEVTOOLS")
    return Path(raw) if raw else REPO_ROOT.parent / ".devtools"


def load_credentials(
    profile: Profile,
    *,
    env: Mapping[str, str] | None = None,
    server_dir: Path = SERVER_DIR,
    devtools: Path | None = None,
) -> Credentials:
    """Resolve the profile's variables in the documented order."""
    env = dict(os.environ) if env is None else dict(env)
    devtools = devtools or default_devtools(env)
    wanted = set(profile.variables.values())
    if profile.name == "test":
        wanted.add(TARGETS_VARIABLE)
    else:
        wanted.add("MONGODB_DB")
    layers = [
        env,
        _read_file(server_dir / ".env.scripts"),
        {
            k: v
            for k, v in _read_file(server_dir / ".env").items()
            if k in RUNTIME_VARIABLES
        },
        _read_file(devtools / "secrets" / "dev-db.env"),
    ]
    values: dict[str, str] = {}
    for name in sorted(wanted):
        for layer in layers:
            if layer.get(name):
                values[name] = layer[name]
                break
    creds = Credentials(profile, values)
    if profile.name == "test":
        assert_test_logins(creds)
    return creds


def assert_test_logins(creds: Credentials) -> None:
    """The test profile never resolves to a development login (Req 25.9)."""
    for role, name in creds.profile.variables.items():
        if creds.has(name):
            user = url_user(creds.require(role))
            if not user.startswith(TEST_LOGIN_PREFIXES):
                raise ConfigError(f"{name} does not use a test login")


def parse_statement_timeout(arg: str | None, env: Mapping[str, str]) -> int:
    """Maintenance statement timeout in ms: argument, then environment, then 60,000."""
    raw = arg if arg is not None else env.get(TIMEOUT_VARIABLE)
    if raw is None or raw == "":
        return TIMEOUT_DEFAULT_MS
    text = raw.strip()
    if not text.isdigit():
        raise ConfigError("invalid statement timeout")
    value = int(text)
    if not TIMEOUT_MIN_MS <= value <= TIMEOUT_MAX_MS:
        raise ConfigError("invalid statement timeout")
    return value


def assert_business_target(creds: Credentials, database_name: str) -> None:
    """Accept only the profile's business database, by the name the server reports."""
    if creds.profile.name == "dev":
        ok = database_name == DEV_BUSINESS_DB
    else:
        ok = database_name.endswith(TEST_SUFFIX) and database_name in creds.allowlist()
    if not ok or database_name == HOST_DB:
        raise CommandFailure(f"refused database {database_name}", ExitCode.REFUSED)


def assert_activity_target(
    creds: Credentials, database_name: str, configured: str | None = None
) -> None:
    """Accept only the profile's activity database (same rules as business)."""
    if creds.profile.name == "dev":
        expected = configured or DEV_ACTIVITY_DB
        ok = database_name == expected and not database_name.endswith(TEST_SUFFIX)
    else:
        ok = database_name.endswith(TEST_SUFFIX) and database_name in creds.allowlist()
    if not ok:
        raise CommandFailure(f"refused database {database_name}", ExitCode.REFUSED)
