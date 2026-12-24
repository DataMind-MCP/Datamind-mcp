"""Provision the local development databases (P3-01, extended for Phase 3).

Called by the PowerShell scripts in this folder; see docs/data/local-setup.md.

* Generated passwords live in ``<devtools>/secrets/dev-db.env``, outside the
  repository. Its derived section holds the script and destructive-test URLs.
* ``bootstrap`` creates the login roles, the databases ``datamind_host``,
  ``datamind_business`` and ``datamind_business_test``, the role-level settings,
  and the MongoDB users of ``datamind_activity`` and ``datamind_activity_test``.
  It creates no tables, collections, validators, indexes or data: migrations
  (P3-03, P3-04) and ``mongo_setup`` (P3-06) do that.
* Two PostgreSQL role sets: development (``datamind_*``) for
  ``datamind_business`` and test (``datamind_test_*``) for
  ``datamind_business_test``. No login of one set may connect to the other
  set's database, and no new login may connect to ``datamind_host``.
* Cluster-wide access is not changed beyond P3-01. ``template1`` keeps its
  default PUBLIC ``CONNECT``, so every login can still open a session there.
* ``write-env`` writes runtime URLs to the git-ignored ``server/.env`` and
  ``host/.env``, and script-only URLs to the git-ignored ``server/.env.scripts``.
* Re-running changes nothing: a password is set only for a new role or user,
  or when a login with the stored password fails.

Passwords and connection URLs are never printed.
"""

from __future__ import annotations

import argparse
import functools
import hashlib
import json
import os
import secrets
import subprocess
import sys
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable

import psycopg
from psycopg import sql
from pymongo import MongoClient
from pymongo.errors import AutoReconnect, ConnectionFailure, OperationFailure

REPO_ROOT = Path(__file__).resolve().parents[2]
LOOPBACK = "127.0.0.1"
PG_PORT = int(os.environ.get("DM_PG_PORT", "5432"))
MONGO_PORT = int(os.environ.get("DM_MONGO_PORT", "27017"))
TIMEOUT_S = 5

PG_SUPERUSER = "postgres"
HOST_DB = "datamind_host"
BUSINESS_DB = "datamind_business"
BUSINESS_TEST_DB = "datamind_business_test"
ACTIVITY_DB = "datamind_activity"
ACTIVITY_TEST_DB = "datamind_activity_test"
MONGO_DB = ACTIVITY_DB  # runtime database name (MONGODB_DB)

DEV_BUSINESS_ROLES = (
    "datamind_owner",
    "datamind_loader",
    "datamind_scoring",
    "datamind_analytics_ro",
)
TEST_BUSINESS_ROLES = (
    "datamind_test_owner",
    "datamind_test_loader",
    "datamind_test_scoring",
    "datamind_test_analytics_ro",
)
# Login role -> secrets-file key. Table privileges come with migration 0002 (P3-04).
PG_ROLES = {
    "datamind_host": "PG_HOST_PASSWORD",
    "datamind_owner": "PG_OWNER_PASSWORD",
    "datamind_loader": "PG_LOADER_PASSWORD",
    "datamind_scoring": "PG_SCORING_PASSWORD",
    "datamind_analytics_ro": "PG_ANALYTICS_RO_PASSWORD",
    "datamind_test_owner": "PG_TEST_OWNER_PASSWORD",
    "datamind_test_loader": "PG_TEST_LOADER_PASSWORD",
    "datamind_test_scoring": "PG_TEST_SCORING_PASSWORD",
    "datamind_test_analytics_ro": "PG_TEST_ANALYTICS_PASSWORD",
}
# Database -> (owner, roles allowed to connect). PUBLIC may connect to none.
PG_DATABASES = {
    HOST_DB: ("datamind_host", ("datamind_host",)),
    BUSINESS_DB: ("datamind_owner", DEV_BUSINESS_ROLES),
    BUSINESS_TEST_DB: ("datamind_test_owner", TEST_BUSINESS_ROLES),
}
# The database each login uses to prove its password works.
HOME_DB = {role: db for db, (_, roles) in PG_DATABASES.items() for role in roles}

PINNED_SEARCH_PATH = "public, pg_catalog"
ANALYTICS_STATEMENT_TIMEOUT = "5s"
# (role, database) -> exact pg_db_role_setting entries, applied by provisioning only.
ROLE_SETTINGS: dict[tuple[str, str], tuple[str, ...]] = {}
for _db, _roles in (
    (BUSINESS_DB, DEV_BUSINESS_ROLES),
    (BUSINESS_TEST_DB, TEST_BUSINESS_ROLES),
):
    for _role in _roles:
        _entries = [f"search_path={PINNED_SEARCH_PATH}"]
        if _role.endswith("_analytics_ro"):
            _entries += [
                "default_transaction_read_only=on",
                f"statement_timeout={ANALYTICS_STATEMENT_TIMEOUT}",
            ]
        ROLE_SETTINGS[(_role, _db)] = tuple(sorted(_entries))

MONGO_ADMIN = "datamind_admin"
# The built-in readWrite role also grants createIndex, dropIndex and
# dropCollection (verified on MongoDB 8.0.40 during P3-06), which the Event_Loader
# must not hold (Req 9.10, 10.8). The loaders get this custom role instead, defined
# in each activity database: document access on activity_events only.
LOADER_ROLE = "activityEventWriter"
LOADER_ACTIONS = ("find", "insert", "remove", "update")
EVENTS_COLLECTION = "activity_events"
# Database -> user -> (secrets-file key, role on that database only).
MONGO_DATABASES: dict[str, dict[str, tuple[str, str]]] = {
    ACTIVITY_DB: {
        "activity_owner": ("MONGO_OWNER_PASSWORD", "dbAdmin"),
        "activity_loader": ("MONGO_LOADER_PASSWORD", LOADER_ROLE),
        "activity_reader": ("MONGO_READER_PASSWORD", "read"),
    },
    ACTIVITY_TEST_DB: {
        "activity_test_owner": ("MONGO_TEST_OWNER_PASSWORD", "dbAdmin"),
        "activity_test_loader": ("MONGO_TEST_LOADER_PASSWORD", LOADER_ROLE),
        "activity_test_reader": ("MONGO_TEST_READER_PASSWORD", "read"),
    },
}
MONGO_READERS = {
    ACTIVITY_DB: "activity_reader",
    ACTIVITY_TEST_DB: "activity_test_reader",
}

SECRET_KEYS = (
    "PG_SUPERUSER_PASSWORD",
    *PG_ROLES.values(),
    "MONGO_ADMIN_PASSWORD",
    *(key for users in MONGO_DATABASES.values() for key, _ in users.values()),
)
ENV_HEADER = "# ---- Local databases (written by scripts/dev-db/provision.py) ----"
DERIVED_MARKER = "# ---- derived (provision.py write-env) ----"
SCRIPTS_ENV_HEADER = (
    "# Script-only database credentials, written by scripts/dev-db/provision.py.\n"
    "# Git-ignored. Never commit or share. The running server never reads this file."
)
RUNTIME_VARS = ("BUSINESS_DB_URL", "MONGODB_URI", "MONGODB_DB")
SCRIPT_VARS = (
    "BUSINESS_DB_OWNER_URL",
    "BUSINESS_DB_LOADER_URL",
    "BUSINESS_DB_SCORING_URL",
    "MONGODB_OWNER_URI",
    "MONGODB_LOADER_URI",
)
DESTRUCTIVE_VARS = (
    "DATAMIND_DESTRUCTIVE_TEST_BUSINESS_OWNER_URL",
    "DATAMIND_DESTRUCTIVE_TEST_BUSINESS_LOADER_URL",
    "DATAMIND_DESTRUCTIVE_TEST_BUSINESS_SCORING_URL",
    "DATAMIND_DESTRUCTIVE_TEST_BUSINESS_ANALYTICS_URL",
    "DATAMIND_DESTRUCTIVE_TEST_MONGODB_OWNER_URI",
    "DATAMIND_DESTRUCTIVE_TEST_MONGODB_LOADER_URI",
    "DATAMIND_DESTRUCTIVE_TEST_MONGODB_READER_URI",
    "DATAMIND_DESTRUCTIVE_TEST_TARGETS",
)
DESTRUCTIVE_TARGETS = f"{BUSINESS_TEST_DB},{ACTIVITY_TEST_DB}"
# Script URLs that P3-01 wrote to server/.env and that now live in .env.scripts.
SERVER_ENV_REMOVED = (
    "BUSINESS_DB_LOADER_URL",
    "BUSINESS_DB_SCORING_URL",
    "MONGODB_LOADER_URI",
)

# Strict allowlist for business databases (design 4.5, check "only expected
# objects"). Names follow design 3.1.2 and the migration_history bootstrap of
# design 6.1. A test after P3-03 compares this set with the real catalog.
BUSINESS_TABLES = (
    "customers",
    "subscriptions",
    "transactions",
    "customer_metrics",
    "churn_predictions",
    "dataset_metadata",
    "migration_history",
)
EXPECTED_BUSINESS_OBJECTS: dict[str, frozenset[str]] = {
    "tables": frozenset(BUSINESS_TABLES),
    "sequences": frozenset({"customer_metrics_id_seq"}),
    "indexes": frozenset(
        {
            "customers_segment_idx",
            "customers_industry_idx",
            "customers_region_idx",
            "customers_status_idx",
            "customers_created_at_idx",
            "subscriptions_customer_id_idx",
            "transactions_customer_id_idx",
            "transactions_subscription_id_idx",
            "customer_metrics_customer_id_key",
            "migration_history_filename_key",
            *(f"{table}_pkey" for table in BUSINESS_TABLES),
        }
    ),
    "constraints": frozenset(
        {
            *(f"{table}_pkey" for table in BUSINESS_TABLES),
            "customer_metrics_customer_id_key",
            "migration_history_filename_key",
            "migration_history_version_check",
            "migration_history_sha256_check",
            "subscriptions_customer_id_fkey",
            "transactions_customer_id_fkey",
            "transactions_subscription_id_fkey",
            "customer_metrics_customer_id_fkey",
            "churn_predictions_customer_id_fkey",
            "customers_id_format",
            "customers_name_ck",
            "customers_contact_name_ck",
            "customers_email_ck",
            "customers_segment_ck",
            "customers_industry_ck",
            "customers_region_ck",
            "customers_status_ck",
            "customers_seats_ck",
            "customers_churn_after_signup_ck",
            "subscriptions_id_format",
            "subscriptions_customer_id_format",
            "subscriptions_type_ck",
            "subscriptions_term_ck",
            "subscriptions_type_term_ck",
            "subscriptions_price_ck",
            "subscriptions_status_ck",
            "subscriptions_end_after_start_ck",
            "subscriptions_cancel_after_start_ck",
            "subscriptions_cancelled_status_ck",
            "transactions_id_format",
            "transactions_customer_id_format",
            "transactions_subscription_id_format",
            "transactions_amount_ck",
            "transactions_status_ck",
            "customer_metrics_customer_id_format",
            "customer_metrics_counts_ck",
            "customer_metrics_usage_ck",
            "customer_metrics_risk_ck",
            "churn_predictions_customer_id_format",
            "churn_predictions_model_version_ck",
            "churn_predictions_probability_ck",
            "churn_predictions_risk_ck",
            "dataset_metadata_single_row_ck",
            "dataset_metadata_version_ck",
            "dataset_metadata_generator_ck",
            "dataset_metadata_seed_ck",
            "dataset_metadata_snapshot_ck",
            "dataset_metadata_counts_ck",
            "dataset_metadata_checksum_ck",
        }
    ),
}
EXPECTED_ACTIVITY_COLLECTIONS = frozenset({"activity_events"})
SYSTEM_SCHEMAS = ("pg_catalog", "information_schema", "pg_toast")


class ProvisionError(Exception):
    """A check or step failed. The message never contains a secret."""


# --- pure helpers (unit-tested without a database) ---------------------------


def render_env_update(
    text: str | None,
    updates: Mapping[str, str],
    remove: Iterable[str] = (),
    header: str = ENV_HEADER,
    new_file_header: str | None = None,
) -> str:
    """Return ``text`` with ``KEY=value`` lines replaced, appended or removed.

    Every other line, including comments and unknown keys, is kept in place.
    ``text`` of ``None`` means a new file, started with ``new_file_header``.
    """
    removed = set(remove) - set(updates)
    lines = text.splitlines() if text is not None else []
    if text is None and new_file_header:
        lines = new_file_header.splitlines() + [""]
    seen: set[str] = set()
    out: list[str] = []
    for line in lines:
        key = line.partition("=")[0].strip()
        if not line.startswith("#") and "=" in line:
            if key in removed:
                continue
            if key in updates:
                if key not in seen:
                    out.append(f"{key}={updates[key]}")
                    seen.add(key)
                continue
        out.append(line)
    missing = [key for key in updates if key not in seen]
    if missing:
        if header not in out:
            if out and out[-1] != "":
                out.append("")
            out.append(header)
        out += [f"{key}={updates[key]}" for key in missing]
    return "\n".join(out) + "\n"


def render_secrets(text: str | None, values: Mapping[str, str]) -> str:
    """Secrets file: the password lines, then the derived section kept as it is."""
    derived = ""
    if text and DERIVED_MARKER in text:
        derived = text[text.index(DERIVED_MARKER) :]
    lines = ["# Local development database passwords. Never commit or share."]
    lines += [f"{key}={values[key]}" for key in SECRET_KEYS]
    head = "\n".join(lines) + "\n"
    return head + ("\n" + derived if derived else "")


def render_derived(text: str, values: Mapping[str, str]) -> str:
    """Replace the derived section of the secrets file with ``values``."""
    head = text[: text.index(DERIVED_MARKER)] if DERIVED_MARKER in text else text
    head = head.rstrip("\n") + "\n\n"
    body = "\n".join(f"{key}={value}" for key, value in values.items())
    return head + DERIVED_MARKER + "\n" + body + "\n"


def role_settings_to_apply(
    current: Mapping[tuple[str, str], Sequence[str]],
    wanted: Mapping[tuple[str, str], Sequence[str]] = ROLE_SETTINGS,
) -> list[tuple[str, str]]:
    """(role, database) pairs whose stored settings differ from the wanted list."""
    return [
        key
        for key, entries in wanted.items()
        if tuple(sorted(current.get(key, ()))) != tuple(sorted(entries))
    ]


def ensure_login_password(
    is_new: bool, login_works: Callable[[], bool], set_password: Callable[[], None]
) -> bool:
    """Set the password only for a new role or when login with it fails.

    Returns ``True`` when the password was (re)set.
    """
    if is_new:
        return False  # created with the password already
    if login_works():
        return False
    set_password()
    return True


def loader_role_privileges(database: str) -> list[dict[str, Any]]:
    return [
        {
            "resource": {"db": database, "collection": EVENTS_COLLECTION},
            "actions": list(LOADER_ACTIONS),
        }
    ]


def loader_role_matches(found: Mapping[str, Any] | None, database: str) -> bool:
    """True when the role exists with exactly the wanted privileges and no roles."""
    if not found:
        return False
    privileges = [
        (
            p["resource"].get("db"),
            p["resource"].get("collection"),
            tuple(sorted(p["actions"])),
        )
        for p in found.get("privileges", [])
    ]
    return (
        privileges == [(database, EVENTS_COLLECTION, LOADER_ACTIONS)]
        and not found.get("roles")
        and not found.get("inheritedRoles")
    )


def plan_mongo_user(
    found_roles: Sequence[tuple[str, str]] | None,
    wanted_roles: Sequence[tuple[str, str]],
    auth_works: Callable[[], bool],
) -> tuple[str, ...]:
    """Actions for one MongoDB user: ``create``, ``roles``, ``password`` or none."""
    if found_roles is None:
        return ("create",)
    actions: list[str] = []
    if sorted(found_roles) != sorted(wanted_roles):
        actions.append("roles")
    if not auth_works():
        actions.append("password")
    return tuple(actions)


@dataclass
class BusinessCatalog:
    """Non-system objects of one business database (from the catalog)."""

    schemas: list[str] = field(default_factory=list)
    # (name, relkind, owner) for tables, views, sequences, indexes and more.
    relations: list[tuple[str, str, str]] = field(default_factory=list)
    functions: list[str] = field(default_factory=list)
    types: list[str] = field(default_factory=list)
    constraints: list[str] = field(default_factory=list)


RELKIND_GROUP = {
    "r": "tables",
    "p": "tables",
    "S": "sequences",
    "i": "indexes",
    "I": "indexes",
}


def business_allowlist_problems(catalog: BusinessCatalog, owner: str) -> list[str]:
    """Problems found in a business database; an empty list means it passes.

    Only schema ``public`` and the expected objects may exist, all owned by the
    database's owner. A subset, including an empty database, passes.
    """
    problems: list[str] = []
    for schema in catalog.schemas:
        if schema != "public":
            problems.append(f"unexpected schema {schema}")
    for name, relkind, rel_owner in catalog.relations:
        group = RELKIND_GROUP.get(relkind)
        if group is None:
            problems.append(f"unexpected relation kind {relkind} ({name})")
        elif name not in EXPECTED_BUSINESS_OBJECTS[group]:
            problems.append(f"unexpected {group[:-1]} {name}")
        if rel_owner != owner:
            problems.append(f"{name} is not owned by {owner}")
    for name in catalog.functions:
        problems.append(f"unexpected function {name}")
    for name in catalog.types:
        problems.append(f"unexpected type {name}")
    for name in catalog.constraints:
        if name not in EXPECTED_BUSINESS_OBJECTS["constraints"]:
            problems.append(f"unexpected constraint {name}")
    return problems


def activity_allowlist_problems(collections: Iterable[str]) -> list[str]:
    return [
        f"unexpected collection {name}"
        for name in sorted(collections)
        if name not in EXPECTED_ACTIVITY_COLLECTIONS
    ]


def env_names(text: str) -> set[str]:
    return {
        line.partition("=")[0].strip()
        for line in text.splitlines()
        if line and not line.startswith("#") and "=" in line
    }


# --- secrets and env files --------------------------------------------------


def devtools_dir() -> Path:
    raw = os.environ.get("DM_DEVTOOLS")
    if not raw:
        raise ProvisionError("DM_DEVTOOLS is not set; run the PowerShell scripts")
    path = Path(raw).resolve()
    if path == REPO_ROOT or REPO_ROOT in path.parents:
        raise ProvisionError("the devtools folder must be outside the repository")
    return path


def secret_file() -> Path:
    return devtools_dir() / "secrets" / "dev-db.env"


def read_env(path: Path) -> dict[str, str]:
    values: dict[str, str] = {}
    if path.exists():
        for line in path.read_text(encoding="utf-8").splitlines():
            if line and not line.startswith("#") and "=" in line:
                key, _, value = line.partition("=")
                values[key.strip()] = value.strip()
    return values


def password_values() -> list[str]:
    values = read_env(secret_file())
    return [values[key] for key in SECRET_KEYS if values.get(key)]


def load_secrets() -> dict[str, str]:
    values = read_env(secret_file())
    missing = [key for key in SECRET_KEYS if not values.get(key)]
    if missing:
        raise ProvisionError("secrets file is incomplete; run init.ps1")
    return values


def write_atomic(path: Path, text: str) -> None:
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(text, encoding="utf-8", newline="\n")
    os.replace(tmp, path)


def write_if_changed(path: Path, text: str) -> bool:
    old = path.read_text(encoding="utf-8") if path.exists() else None
    if old == text:
        return False
    write_atomic(path, text)
    return True


def ensure_secrets() -> None:
    path = secret_file()
    path.parent.mkdir(parents=True, exist_ok=True)
    text = path.read_text(encoding="utf-8") if path.exists() else None
    values = read_env(path)
    created = 0
    for key in SECRET_KEYS:
        if not values.get(key):
            # Hex keeps the value URL-safe, so URLs need no escaping.
            values[key] = secrets.token_hex(24)
            created += 1
    write_if_changed(path, render_secrets(text, values))
    print(f"secrets: {created} generated, {len(SECRET_KEYS) - created} kept")


def assert_git_ignored(path: Path) -> None:
    result = subprocess.run(
        ["git", "check-ignore", "-q", str(path)],
        cwd=REPO_ROOT,
        capture_output=True,
        check=False,
    )
    if result.returncode != 0:
        raise ProvisionError(f"{path.relative_to(REPO_ROOT)} is not git-ignored")


def restrict_to_current_user(path: Path) -> None:
    """Windows: only the current user may access ``path`` (no inherited entries).

    Env files are replaced atomically, so the new file would inherit the folder's
    access list; this runs after every write and on unchanged files too.
    """
    if os.name != "nt":
        os.chmod(path, 0o600)
        return
    user = os.environ.get("USERNAME")
    if not user:
        raise ProvisionError("USERNAME is not set; cannot restrict env file access")
    result = subprocess.run(
        ["icacls", str(path), "/inheritance:r", "/grant:r", f"{user}:F"],
        capture_output=True,
        check=False,
    )
    if result.returncode != 0:
        raise ProvisionError(f"could not restrict access to {path.name}")


def only_current_user_can_access(path: Path) -> bool:
    if os.name != "nt":
        return (path.stat().st_mode & 0o077) == 0
    user = os.environ.get("USERNAME", "")
    result = subprocess.run(
        ["icacls", str(path)], capture_output=True, text=True, check=False
    )
    if result.returncode != 0 or not user:
        return False
    entries = [
        line.strip().removeprefix(str(path)).strip()
        for line in result.stdout.splitlines()
        if ":(" in line
    ]
    return len(entries) == 1 and entries[0].split(":(")[0].endswith("\\" + user)


def update_env_file(
    path: Path,
    updates: dict[str, str],
    remove: Iterable[str] = (),
    *,
    create_with_header: str | None = None,
) -> None:
    """Update a git-ignored env file in place; write only when the text changes."""
    if not path.exists() and create_with_header is None:
        raise ProvisionError(
            f"{path.relative_to(REPO_ROOT)} is missing; copy .env.example first"
        )
    assert_git_ignored(path)
    old = path.read_text(encoding="utf-8") if path.exists() else None
    new = render_env_update(old, updates, remove, new_file_header=create_with_header)
    name = path.relative_to(REPO_ROOT)
    changed = write_if_changed(path, new)
    restrict_to_current_user(path)
    if changed:
        removed = [key for key in remove if old is not None and key in env_names(old)]
        detail = ", ".join(updates) + (
            f"; removed {', '.join(removed)}" if removed else ""
        )
        print(f"env: {name} updated ({detail})")
    else:
        print(f"env: {name} unchanged")


def pg_url(user: str, password: str, database: str, host: str = LOOPBACK) -> str:
    return f"postgresql://{user}:{password}@{host}:{PG_PORT}/{database}"


def mongo_url(user: str, password: str, database: str = ACTIVITY_DB) -> str:
    return (
        f"mongodb://{user}:{password}@{LOOPBACK}:{MONGO_PORT}/{database}"
        f"?authSource={database}"
    )


def script_values(s: Mapping[str, str]) -> dict[str, str]:
    """Script-only and destructive-test variables (test credentials only)."""
    return {
        "BUSINESS_DB_OWNER_URL": pg_url(
            "datamind_owner", s["PG_OWNER_PASSWORD"], BUSINESS_DB
        ),
        "BUSINESS_DB_LOADER_URL": pg_url(
            "datamind_loader", s["PG_LOADER_PASSWORD"], BUSINESS_DB
        ),
        "BUSINESS_DB_SCORING_URL": pg_url(
            "datamind_scoring", s["PG_SCORING_PASSWORD"], BUSINESS_DB
        ),
        "MONGODB_OWNER_URI": mongo_url("activity_owner", s["MONGO_OWNER_PASSWORD"]),
        "MONGODB_LOADER_URI": mongo_url("activity_loader", s["MONGO_LOADER_PASSWORD"]),
        "DATAMIND_DESTRUCTIVE_TEST_BUSINESS_OWNER_URL": pg_url(
            "datamind_test_owner", s["PG_TEST_OWNER_PASSWORD"], BUSINESS_TEST_DB
        ),
        "DATAMIND_DESTRUCTIVE_TEST_BUSINESS_LOADER_URL": pg_url(
            "datamind_test_loader", s["PG_TEST_LOADER_PASSWORD"], BUSINESS_TEST_DB
        ),
        "DATAMIND_DESTRUCTIVE_TEST_BUSINESS_SCORING_URL": pg_url(
            "datamind_test_scoring", s["PG_TEST_SCORING_PASSWORD"], BUSINESS_TEST_DB
        ),
        "DATAMIND_DESTRUCTIVE_TEST_BUSINESS_ANALYTICS_URL": pg_url(
            "datamind_test_analytics_ro",
            s["PG_TEST_ANALYTICS_PASSWORD"],
            BUSINESS_TEST_DB,
        ),
        "DATAMIND_DESTRUCTIVE_TEST_MONGODB_OWNER_URI": mongo_url(
            "activity_test_owner", s["MONGO_TEST_OWNER_PASSWORD"], ACTIVITY_TEST_DB
        ),
        "DATAMIND_DESTRUCTIVE_TEST_MONGODB_LOADER_URI": mongo_url(
            "activity_test_loader", s["MONGO_TEST_LOADER_PASSWORD"], ACTIVITY_TEST_DB
        ),
        "DATAMIND_DESTRUCTIVE_TEST_MONGODB_READER_URI": mongo_url(
            "activity_test_reader", s["MONGO_TEST_READER_PASSWORD"], ACTIVITY_TEST_DB
        ),
        "DATAMIND_DESTRUCTIVE_TEST_TARGETS": DESTRUCTIVE_TARGETS,
    }


def write_env() -> None:
    s = load_secrets()
    update_env_file(
        REPO_ROOT / "host" / ".env",
        {
            "DATABASE_URL": pg_url(
                "datamind_host", s["PG_HOST_PASSWORD"], HOST_DB, "localhost"
            )
        },
    )
    update_env_file(
        REPO_ROOT / "server" / ".env",
        {
            "BUSINESS_DB_URL": pg_url(
                "datamind_analytics_ro", s["PG_ANALYTICS_RO_PASSWORD"], BUSINESS_DB
            ),
            "MONGODB_URI": mongo_url("activity_reader", s["MONGO_READER_PASSWORD"]),
            "MONGODB_DB": MONGO_DB,
        },
        remove=SERVER_ENV_REMOVED,
    )
    scripts = script_values(s)
    update_env_file(
        REPO_ROOT / "server" / ".env.scripts",
        scripts,
        create_with_header=SCRIPTS_ENV_HEADER,
    )
    path = secret_file()
    if write_if_changed(
        path, render_derived(path.read_text(encoding="utf-8"), scripts)
    ):
        print(
            "secrets: derived section updated "
            "(variable names as in server/.env.scripts)"
        )
    else:
        print("secrets: derived section unchanged")


# --- connections --------------------------------------------------------------


def pg_connect(user: str, password: str, database: str) -> psycopg.Connection[Any]:
    # Keyword arguments, not a URL, so no error message can contain the password.
    return psycopg.connect(
        host=LOOPBACK,
        port=PG_PORT,
        user=user,
        password=password,
        dbname=database,
        connect_timeout=TIMEOUT_S,
        autocommit=True,
    )


def pg_login_works(user: str, password: str, database: str) -> bool:
    try:
        pg_connect(user, password, database).close()
    except psycopg.OperationalError:
        return False
    return True


def mongo_client(
    user: str | None = None, password: str | None = None, source: str = "admin"
) -> MongoClient[dict[str, Any]]:
    options: dict[str, Any] = {}
    if user is not None:
        options.update(username=user, password=password, authSource=source)
    return MongoClient(
        host=LOOPBACK,
        port=MONGO_PORT,
        directConnection=True,
        serverSelectionTimeoutMS=TIMEOUT_S * 1000,
        connectTimeoutMS=TIMEOUT_S * 1000,
        **options,
    )


def mongo_auth_works(user: str, password: str, source: str) -> bool:
    with mongo_client(user, password, source) as client:
        try:
            client.admin.command("ping")
        except OperationFailure:
            return False
    return True


def mongo_admin(s: dict[str, str]) -> MongoClient[dict[str, Any]]:
    client = mongo_client(MONGO_ADMIN, s["MONGO_ADMIN_PASSWORD"])
    client.admin.command("connectionStatus")
    return client


# --- bootstrap ---------------------------------------------------------------


def current_role_settings(
    conn: psycopg.Connection[Any],
) -> dict[tuple[str, str], list[str]]:
    rows = conn.execute(
        "SELECT r.rolname, d.datname, s.setconfig FROM pg_db_role_setting s "
        "JOIN pg_roles r ON r.oid = s.setrole "
        "JOIN pg_database d ON d.oid = s.setdatabase"
    ).fetchall()
    return {(role, db): list(config or []) for role, db, config in rows}


def apply_role_settings(conn: psycopg.Connection[Any]) -> int:
    """Role-level settings per database; no statement when they already match."""
    pending = role_settings_to_apply(current_role_settings(conn))
    for role, database in pending:
        ident = sql.SQL("ALTER ROLE {} IN DATABASE {}").format(
            sql.Identifier(role), sql.Identifier(database)
        )
        conn.execute(sql.SQL("{} RESET ALL").format(ident))
        conn.execute(
            sql.SQL("{} SET search_path = " + PINNED_SEARCH_PATH).format(ident)
        )
        if role.endswith("_analytics_ro"):
            conn.execute(
                sql.SQL("{} SET default_transaction_read_only = on").format(ident)
            )
            conn.execute(
                sql.SQL("{} SET statement_timeout = {}").format(
                    ident, sql.Literal(ANALYTICS_STATEMENT_TIMEOUT)
                )
            )
    return len(pending)


def bootstrap_postgres(s: dict[str, str]) -> None:
    new_roles: set[str] = set()
    reset: list[str] = []
    with pg_connect(PG_SUPERUSER, s["PG_SUPERUSER_PASSWORD"], "postgres") as conn:
        for role, key in PG_ROLES.items():
            exists = conn.execute(
                "SELECT 1 FROM pg_roles WHERE rolname = %s", (role,)
            ).fetchone()
            attributes = sql.SQL(
                "WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE "
                "NOREPLICATION NOBYPASSRLS"
            )
            if exists:
                conn.execute(
                    sql.SQL("ALTER ROLE {} {}").format(sql.Identifier(role), attributes)
                )
            else:
                conn.execute(
                    sql.SQL("CREATE ROLE {} {} PASSWORD {}").format(
                        sql.Identifier(role), attributes, sql.Literal(s[key])
                    )
                )
                new_roles.add(role)
        for database, (owner, connectors) in PG_DATABASES.items():
            exists = conn.execute(
                "SELECT 1 FROM pg_database WHERE datname = %s", (database,)
            ).fetchone()
            if exists:
                current_owner = conn.execute(
                    "SELECT pg_get_userbyid(datdba) FROM pg_database "
                    "WHERE datname = %s",
                    (database,),
                ).fetchone()
                if not current_owner or current_owner[0] != owner:
                    conn.execute(
                        sql.SQL("ALTER DATABASE {} OWNER TO {}").format(
                            sql.Identifier(database), sql.Identifier(owner)
                        )
                    )
            else:
                conn.execute(
                    sql.SQL(
                        "CREATE DATABASE {} OWNER {} ENCODING 'UTF8' TEMPLATE template0"
                    ).format(sql.Identifier(database), sql.Identifier(owner))
                )
            db = sql.Identifier(database)
            conn.execute(sql.SQL("REVOKE ALL ON DATABASE {} FROM PUBLIC").format(db))
            outsiders = [r for r in PG_ROLES if r not in connectors]
            conn.execute(
                sql.SQL("REVOKE ALL ON DATABASE {} FROM {}").format(
                    db, sql.SQL(", ").join(sql.Identifier(r) for r in outsiders)
                )
            )
            conn.execute(
                sql.SQL("GRANT CONNECT ON DATABASE {} TO {}").format(
                    db, sql.SQL(", ").join(sql.Identifier(r) for r in connectors)
                )
            )
        # Unchanged from P3-01 (a no-op when already revoked). template1 is left
        # with its default PUBLIC CONNECT: no cluster-wide change is authorised.
        conn.execute("REVOKE CONNECT ON DATABASE postgres FROM PUBLIC")
        settings_changed = apply_role_settings(conn)
        for role, key in PG_ROLES.items():

            def set_password(role: str = role, key: str = key) -> None:
                conn.execute(
                    sql.SQL("ALTER ROLE {} PASSWORD {}").format(
                        sql.Identifier(role), sql.Literal(s[key])
                    )
                )

            if ensure_login_password(
                role in new_roles,
                functools.partial(pg_login_works, role, s[key], HOME_DB[role]),
                set_password,
            ):
                reset.append(role)
    print(
        f"postgresql: {len(PG_ROLES)} roles ({len(new_roles)} new, "
        f"{len(reset)} password reset); databases {', '.join(PG_DATABASES)}; "
        f"role settings changed for {settings_changed} role/database pairs"
    )


def bootstrap_mongo(s: dict[str, str]) -> None:
    try:
        admin = mongo_admin(s)
    except OperationFailure:
        # No users yet: the localhost exception allows creating the first one.
        with mongo_client() as anon:
            try:
                anon.admin.command(
                    "createUser",
                    MONGO_ADMIN,
                    pwd=s["MONGO_ADMIN_PASSWORD"],
                    roles=[{"role": "root", "db": "admin"}],
                )
            except OperationFailure:
                raise ProvisionError(
                    "mongodb: the admin user exists with another password; "
                    "see Troubleshooting in docs/data/local-setup.md"
                ) from None
        admin = mongo_admin(s)
    counts = {"create": 0, "roles": 0, "password": 0}
    role_changes = 0
    with admin:
        for database, users in MONGO_DATABASES.items():
            db = admin[database]
            found_roles = db.command("rolesInfo", LOADER_ROLE, showPrivileges=True)[
                "roles"
            ]
            current = found_roles[0] if found_roles else None
            if not loader_role_matches(current, database):
                privileges = loader_role_privileges(database)
                if current is None:
                    db.command(
                        "createRole", LOADER_ROLE, privileges=privileges, roles=[]
                    )
                else:
                    db.command(
                        "updateRole", LOADER_ROLE, privileges=privileges, roles=[]
                    )
                role_changes += 1
            for user, (key, role) in users.items():
                wanted = [(role, database)]
                info = db.command("usersInfo", user)["users"]
                found = (
                    [(r["role"], r["db"]) for r in info[0]["roles"]] if info else None
                )
                actions = plan_mongo_user(
                    found,
                    wanted,
                    functools.partial(mongo_auth_works, user, s[key], database),
                )
                roles = [{"role": role, "db": database}]
                if "create" in actions:
                    db.command("createUser", user, pwd=s[key], roles=roles)
                if "roles" in actions:
                    db.command("updateUser", user, roles=roles)
                if "password" in actions:
                    db.command("updateUser", user, pwd=s[key])
                for action in actions:
                    counts[action] += 1
    total = sum(len(users) for users in MONGO_DATABASES.values())
    print(
        f"mongodb: {total} application users ({counts['create']} new, "
        f"{counts['roles']} role update, {counts['password']} password reset) "
        f"in {', '.join(MONGO_DATABASES)}; loader role {LOADER_ROLE} "
        f"({role_changes} created or updated)"
    )


def bootstrap() -> None:
    s = load_secrets()
    bootstrap_postgres(s)
    bootstrap_mongo(s)


# --- checks --------------------------------------------------------------------


def ping() -> None:
    s = load_secrets()
    with pg_connect("datamind_host", s["PG_HOST_PASSWORD"], HOST_DB) as c:
        version = c.execute("SHOW server_version").fetchone()
    print(f"postgresql: ok (PostgreSQL {version[0] if version else '?'})")
    for database in (BUSINESS_DB, BUSINESS_TEST_DB):
        roles = PG_DATABASES[database][1]
        for role in roles:
            with pg_connect(role, s[PG_ROLES[role]], database) as c:
                c.execute("SELECT 1")
        print(f"postgresql: {database} accepts its {len(roles)} roles")
    for database, users in MONGO_DATABASES.items():
        for user, (key, _) in users.items():
            with mongo_client(user, s[key], database) as client:
                client.admin.command("ping")
        print(f"mongodb: {len(users)} users authenticate on {database}")
    with mongo_client(
        "activity_reader", s["MONGO_READER_PASSWORD"], ACTIVITY_DB
    ) as client:
        build = client.admin.command("buildInfo")["version"]
        collections = client[ACTIVITY_DB].list_collection_names()
    print(f"mongodb: ok (MongoDB {build}; {len(collections)} collections)")


def read_business_catalog(conn: psycopg.Connection[Any]) -> BusinessCatalog:
    system = list(SYSTEM_SCHEMAS)
    cat = BusinessCatalog()
    cat.schemas = [
        row[0]
        for row in conn.execute(
            "SELECT nspname FROM pg_namespace WHERE nspname <> ALL(%s) "
            "AND nspname NOT LIKE 'pg\\_%%'",
            (system,),
        ).fetchall()
    ]
    cat.relations = [
        (row[0], row[1], row[2])
        for row in conn.execute(
            "SELECT c.relname, c.relkind::text, pg_get_userbyid(c.relowner) "
            "FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace "
            "WHERE n.nspname <> ALL(%s) AND n.nspname NOT LIKE 'pg\\_%%'",
            (system,),
        ).fetchall()
    ]
    cat.functions = [
        row[0]
        for row in conn.execute(
            "SELECT p.proname FROM pg_proc p "
            "JOIN pg_namespace n ON n.oid = p.pronamespace "
            "WHERE n.nspname <> ALL(%s) AND n.nspname NOT LIKE 'pg\\_%%'",
            (system,),
        ).fetchall()
    ]
    # Row types of relations and array types are implied by the relations.
    cat.types = [
        row[0]
        for row in conn.execute(
            "SELECT t.typname FROM pg_type t "
            "JOIN pg_namespace n ON n.oid = t.typnamespace "
            "WHERE n.nspname <> ALL(%s) AND n.nspname NOT LIKE 'pg\\_%%' "
            "AND t.typrelid = 0 AND NOT (t.typcategory = 'A' AND t.typelem <> 0)",
            (system,),
        ).fetchall()
    ]
    cat.constraints = [
        row[0]
        for row in conn.execute(
            "SELECT con.conname FROM pg_constraint con "
            "JOIN pg_namespace n ON n.oid = con.connamespace "
            "WHERE n.nspname <> ALL(%s) AND n.nspname NOT LIKE 'pg\\_%%'",
            (system,),
        ).fetchall()
    ]
    return cat


def tracked_secret_hits(values: Sequence[str]) -> int:
    files = subprocess.run(
        ["git", "ls-files"], cwd=REPO_ROOT, capture_output=True, text=True, check=True
    ).stdout.splitlines()
    hits = 0
    for name in files:
        path = REPO_ROOT / name
        if not path.is_file():
            continue
        try:
            text = path.read_text(encoding="utf-8", errors="ignore")
        except OSError:
            continue
        hits += sum(text.count(value) for value in values if value)
    return hits


def is_git_ignored(path: Path) -> bool:
    result = subprocess.run(
        ["git", "check-ignore", "-q", str(path)], cwd=REPO_ROOT, capture_output=True
    )
    return result.returncode == 0


def verify() -> None:
    """Security checks for the local set-up. Exit code 1 if any check fails."""
    s = load_secrets()
    results: list[tuple[str, bool]] = []
    notes: list[str] = []

    def check(name: str, test: Callable[[], bool]) -> None:
        try:
            ok = bool(test())
        except Exception as exc:  # a failed probe is a failed check
            ok = False
            name += f" ({type(exc).__name__})"
        results.append((name, ok))

    with pg_connect(PG_SUPERUSER, s["PG_SUPERUSER_PASSWORD"], "postgres") as c:

        def one(query: str, params: tuple[Any, ...] = ()) -> Any:
            row = c.execute(query, params).fetchone()
            return row[0] if row else None

        check(
            "postgresql listens on loopback only",
            lambda: one("SHOW listen_addresses") in ("localhost", "127.0.0.1"),
        )
        check(
            "postgresql stores passwords as SCRAM-SHA-256",
            lambda: one("SHOW password_encryption") == "scram-sha-256"
            and one(
                "SELECT count(*) FROM pg_authid WHERE rolcanlogin "
                "AND rolpassword NOT LIKE 'SCRAM-SHA-256$%%'"
            )
            == 0,
        )
        check(
            "pg_hba.conf: SCRAM only, loopback only",
            lambda: one(
                "SELECT count(*) FROM pg_hba_file_rules WHERE error IS NOT NULL "
                "OR auth_method <> 'scram-sha-256' OR (type <> 'local' "
                "AND address NOT IN ('127.0.0.1', '::1'))"
            )
            == 0,
        )
        check(
            "application roles have no administrative attributes",
            lambda: one(
                "SELECT count(*) FROM pg_roles WHERE rolname = ANY(%s) AND "
                "(rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication "
                "OR rolbypassrls OR NOT rolcanlogin)",
                (list(PG_ROLES),),
            )
            == 0
            and one(
                "SELECT count(*) FROM pg_roles WHERE rolname = ANY(%s)",
                (list(PG_ROLES),),
            )
            == len(PG_ROLES),
        )
        check(
            "PUBLIC cannot connect to postgres or the DataMind databases",
            lambda: one(
                "SELECT count(*) FROM pg_database d WHERE d.datname = ANY(%s) AND "
                "(d.datacl IS NULL OR EXISTS (SELECT 1 FROM aclexplode(d.datacl) a "
                "WHERE a.grantee = 0 AND a.privilege_type = 'CONNECT'))",
                (["postgres", *PG_DATABASES],),
            )
            == 0,
        )

        def owned_and_closed(database: str, owner: str, outsiders: list[str]) -> bool:
            actual = one(
                "SELECT pg_get_userbyid(datdba) FROM pg_database WHERE datname = %s",
                (database,),
            )
            return actual == owner and not any(
                one("SELECT has_database_privilege(%s, %s, 'CONNECT')", (r, database))
                for r in outsiders
            )

        for database, (owner, connectors) in PG_DATABASES.items():
            outsiders = [r for r in PG_ROLES if r not in connectors]
            check(
                f"{database}: owned by {owner}; other databases' roles excluded",
                functools.partial(owned_and_closed, database, owner, outsiders),
            )

        def settings_stored() -> bool:
            current = current_role_settings(c)
            global_rows = one(
                "SELECT count(*) FROM pg_db_role_setting s JOIN pg_roles r "
                "ON r.oid = s.setrole WHERE s.setdatabase = 0 AND r.rolname = ANY(%s)",
                (list(PG_ROLES),),
            )
            return not role_settings_to_apply(current) and global_rows == 0

        check(
            "role settings stored per database (pg_db_role_setting); none cluster-wide",
            settings_stored,
        )

        def isolation_by_privilege() -> bool:
            databases = [
                row[0]
                for row in c.execute(
                    "SELECT datname FROM pg_database WHERE datallowconn "
                    "ORDER BY datname"
                ).fetchall()
            ]
            for role in PG_ROLES:
                for database in databases:
                    if database == "template1":
                        continue  # default PUBLIC CONNECT kept (no cluster-wide change)
                    allowed = one(
                        "SELECT has_database_privilege(%s, %s, 'CONNECT')",
                        (role, database),
                    )
                    if bool(allowed) != (HOME_DB[role] == database):
                        return False
            return True

        check(
            "role-set isolation: each login may connect only to its own database "
            "(template1 excluded, see notes)",
            isolation_by_privilege,
        )
        template1_open = [
            role
            for role in PG_ROLES
            if one("SELECT has_database_privilege(%s, 'template1', 'CONNECT')", (role,))
        ]
        notes.append(
            f"template1 keeps its default PUBLIC CONNECT: {len(template1_open)} of "
            f"{len(PG_ROLES)} application logins can open a session there (not owners; "
            "no cluster-wide change authorised)"
        )

    def allowlist(database: str) -> bool:
        owner = PG_DATABASES[database][0]
        with pg_connect(PG_SUPERUSER, s["PG_SUPERUSER_PASSWORD"], database) as c2:
            return not business_allowlist_problems(read_business_catalog(c2), owner)

    for database in (BUSINESS_DB, BUSINESS_TEST_DB):
        check(
            f"{database} holds only expected objects (strict allowlist)",
            functools.partial(allowlist, database),
        )

    def runtime_role_refused_by_host_db() -> bool:
        return not pg_login_works(
            "datamind_analytics_ro", s["PG_ANALYTICS_RO_PASSWORD"], HOST_DB
        )

    check(
        "datamind_analytics_ro cannot connect to datamind_host",
        runtime_role_refused_by_host_db,
    )

    def real_sessions_isolated() -> bool:
        for role in PG_ROLES:
            for database in (HOST_DB, BUSINESS_DB, BUSINESS_TEST_DB, "postgres"):
                works = pg_login_works(role, s[PG_ROLES[role]], database)
                if works != (HOME_DB[role] == database):
                    return False
        return True

    check(
        "real logins: every role connects to its own database and is refused by "
        "datamind_host, postgres and the other business database",
        real_sessions_isolated,
    )

    def session_settings() -> bool:
        for (role, database), _ in ROLE_SETTINGS.items():
            with pg_connect(role, s[PG_ROLES[role]], database) as c3:
                ro = c3.execute("SHOW default_transaction_read_only").fetchone()
                timeout = c3.execute("SHOW statement_timeout").fetchone()
                path = c3.execute("SHOW search_path").fetchone()
            analytics = role.endswith("_analytics_ro")
            want = ("on", "5s") if analytics else ("off", "0")
            if (ro and ro[0], timeout and timeout[0]) != want:
                return False
            if not path or path[0] != PINNED_SEARCH_PATH:
                return False
        return True

    check(
        "real sessions: analytics read-only with 5s timeout, other roles not, "
        "search_path pinned for all eight business roles",
        session_settings,
    )

    def test_database_exists() -> bool:
        return pg_login_works(
            "datamind_test_owner", s["PG_TEST_OWNER_PASSWORD"], BUSINESS_TEST_DB
        )

    check(
        "datamind_business_test exists and admits datamind_test_owner",
        test_database_exists,
    )

    with mongo_admin(s) as admin:
        opts = admin.admin.command("getCmdLineOpts")["parsed"]
        check(
            "mongodb binds 127.0.0.1 only",
            lambda: opts.get("net", {}).get("bindIp") == "127.0.0.1",
        )
        check(
            "mongodb requires authentication",
            lambda: opts.get("security", {}).get("authorization") == "enabled",
        )

        def users_have_expected_roles() -> bool:
            for database, users in MONGO_DATABASES.items():
                for user, (_, role) in users.items():
                    info = admin[database].command("usersInfo", user)["users"]
                    roles = (
                        [(r["role"], r["db"]) for r in info[0]["roles"]] if info else []
                    )
                    if roles != [(role, database)]:
                        return False
            return True

        check("mongodb users hold only their expected role", users_have_expected_roles)

        def loader_roles_exact() -> bool:
            for database in MONGO_DATABASES:
                found = admin[database].command(
                    "rolesInfo", LOADER_ROLE, showPrivileges=True
                )["roles"]
                if not loader_role_matches(found[0] if found else None, database):
                    return False
            return True

        check(
            f"mongodb {LOADER_ROLE}: only find, insert, update, remove on "
            f"{EVENTS_COLLECTION} (no index or drop actions)",
            loader_roles_exact,
        )

        def no_unexpected_users() -> bool:
            listing = admin.admin.command("usersInfo", {"forAllDBs": True})["users"]
            expected = {(MONGO_ADMIN, "admin")} | {
                (user, database)
                for database, users in MONGO_DATABASES.items()
                for user in users
            }
            found = {(u["user"], u["db"]) for u in listing}
            owners_ok = all(
                [(r["role"], r["db"]) for r in u["roles"]] == [("dbAdmin", u["db"])]
                for u in listing
                if u["user"] in ("activity_owner", "activity_test_owner")
            )
            return found == expected and owners_ok

        check(
            "mongodb: exactly the expected users; activity owners hold only dbAdmin",
            no_unexpected_users,
        )

        def anonymous_refused() -> bool:
            with mongo_client() as anon:
                try:
                    anon.admin.command("listDatabases")
                except OperationFailure as exc:
                    return exc.code == 13
            return False

        check("mongodb refuses unauthenticated commands", anonymous_refused)

        def reader_cannot_write() -> bool:
            with mongo_client(
                "activity_reader", s["MONGO_READER_PASSWORD"], ACTIVITY_DB
            ) as reader:
                try:
                    reader[ACTIVITY_DB]["p3_01_write_probe"].insert_one({"probe": 1})
                except OperationFailure as exc:
                    return exc.code == 13
            return False

        check("activity_reader cannot write", reader_cannot_write)

        def owners_and_readers_cannot_write_documents() -> bool:
            # dbAdmin manages validators and indexes but holds no document access.
            # The refused insert creates no collection and no database.
            for database, users in MONGO_DATABASES.items():
                for user, (key, role) in users.items():
                    if role not in ("dbAdmin", "read"):
                        continue
                    with mongo_client(user, s[key], database) as client:
                        try:
                            client[database]["p3_ext_write_probe"].insert_one({"p": 1})
                        except OperationFailure as exc:
                            if exc.code != 13:
                                return False
                        else:
                            return False
            return True

        check(
            "real logins: activity owners (dbAdmin) and readers cannot write documents",
            owners_and_readers_cannot_write_documents,
        )

        def mongo_isolated() -> bool:
            for database, users in MONGO_DATABASES.items():
                other = ACTIVITY_TEST_DB if database == ACTIVITY_DB else ACTIVITY_DB
                for user, (key, _) in users.items():
                    if mongo_auth_works(user, s[key], other):
                        return False  # a user exists in the other database
                reader = MONGO_READERS[database]
                key = MONGO_DATABASES[database][reader][0]
                with mongo_client(reader, s[key], database) as client:
                    try:
                        client[other].list_collection_names()
                    except OperationFailure as exc:
                        if exc.code != 13:
                            return False
                    else:
                        return False
            return True

        check(
            "mongodb role-set isolation: no user authenticates or reads in the "
            "other activity database",
            mongo_isolated,
        )

        def collections_allowed(database: str) -> bool:
            reader = MONGO_READERS[database]
            key = MONGO_DATABASES[database][reader][0]
            with mongo_client(reader, s[key], database) as client:
                return not activity_allowlist_problems(
                    client[database].list_collection_names()
                )

        for database in MONGO_DATABASES:
            check(
                f"{database} holds only expected collections (strict allowlist)",
                functools.partial(collections_allowed, database),
            )

    forbidden = set(SCRIPT_VARS) | set(DESTRUCTIVE_VARS)

    def runtime_env_files_clean() -> bool:
        for path in (REPO_ROOT / "server" / ".env", REPO_ROOT / "host" / ".env"):
            if (
                path.exists()
                and env_names(path.read_text(encoding="utf-8")) & forbidden
            ):
                return False
        return True

    check(
        "server/.env and host/.env hold no script or destructive-test variables",
        runtime_env_files_clean,
    )

    def scripts_file_ok() -> bool:
        path = REPO_ROOT / "server" / ".env.scripts"
        names = env_names(path.read_text(encoding="utf-8")) if path.exists() else set()
        return (
            is_git_ignored(path)
            and not is_git_ignored(REPO_ROOT / "server" / ".env.scripts.example")
            and forbidden <= names
        )

    check(
        "server/.env.scripts is git-ignored and complete; "
        "the example file is not ignored",
        scripts_file_ok,
    )
    env_files = (
        REPO_ROOT / "server" / ".env",
        REPO_ROOT / "server" / ".env.scripts",
        REPO_ROOT / "host" / ".env",
    )
    check(
        "server/.env, server/.env.scripts and host/.env are accessible only by "
        "the current Windows user",
        lambda: all(only_current_user_can_access(path) for path in env_files),
    )
    hits = tracked_secret_hits(password_values())
    check(
        f"no tracked file contains a generated password ({hits} occurrences)",
        lambda: hits == 0,
    )

    for name, ok in results:
        print(f"{'PASS' if ok else 'FAIL'}  {name}")
    for note in notes:
        print(f"NOTE  {note}")
    failed = sum(1 for _, ok in results if not ok)
    print(f"verify: {len(results) - failed} passed, {failed} failed")
    if failed:
        raise ProvisionError("security checks failed")


def state_digest() -> None:
    """One SHA-256 over roles, credential hashes, settings, ACLs and Mongo users."""
    s = load_secrets()
    state: dict[str, Any] = {}
    with pg_connect(PG_SUPERUSER, s["PG_SUPERUSER_PASSWORD"], "postgres") as c:
        state["roles"] = c.execute(
            "SELECT rolname, rolsuper, rolcreatedb, rolcreaterole, rolreplication, "
            "rolbypassrls, rolcanlogin, rolpassword FROM pg_authid "
            "WHERE rolname = ANY(%s) ORDER BY rolname",
            (list(PG_ROLES),),
        ).fetchall()
        state["settings"] = sorted(
            [list(k), sorted(v)] for k, v in current_role_settings(c).items()
        )
        state["databases"] = c.execute(
            "SELECT datname, pg_get_userbyid(datdba), datacl::text FROM pg_database "
            "ORDER BY datname"
        ).fetchall()
    with mongo_admin(s) as admin:
        users = admin.admin.command(
            "usersInfo", {"forAllDBs": True}, showCredentials=True
        )["users"]
        state["mongo"] = sorted(
            (
                u["_id"],
                sorted((r["role"], r["db"]) for r in u["roles"]),
                json.dumps(u.get("credentials", {}), sort_keys=True, default=str),
            )
            for u in users
        )
    blob = json.dumps(state, sort_keys=True, default=str).encode("utf-8")
    print(f"state-digest: {hashlib.sha256(blob).hexdigest()}")


def mongo_shutdown() -> None:
    with mongo_admin(load_secrets()) as admin:
        try:
            admin.admin.command("shutdown")
        except (AutoReconnect, ConnectionFailure):
            pass  # expected: the server closes the connection while stopping
    print("mongodb: shutdown requested")


def rotate_test_pg() -> None:
    """New random passwords for the four PostgreSQL test logins only.

    Order keeps recovery simple: the secrets file gets the new values first
    (``bootstrap`` re-applies stored passwords if a later step fails), then
    ``ALTER ROLE`` runs as the superuser, then every new password is proven by
    a real login and every old one by a refused login, then ``write-env``
    rewrites ``server/.env.scripts`` and the derived section. Development and
    Host passwords are not touched. Nothing secret is printed.
    """
    keys = {role: PG_ROLES[role] for role in TEST_BUSINESS_ROLES}
    path = secret_file()
    text = path.read_text(encoding="utf-8")
    values = load_secrets()
    old = {role: values[key] for role, key in keys.items()}
    new: dict[str, str] = {}
    for role in keys:
        candidate = secrets.token_hex(24)
        while candidate in values.values():
            candidate = secrets.token_hex(24)
        new[role] = candidate
    unchanged = {k: v for k, v in values.items() if k not in keys.values()}
    values.update({keys[role]: value for role, value in new.items()})
    write_atomic(path, render_secrets(text, values))
    restrict_to_current_user(path)
    with pg_connect(PG_SUPERUSER, values["PG_SUPERUSER_PASSWORD"], "postgres") as conn:
        for role, password in new.items():
            conn.execute(
                sql.SQL("ALTER ROLE {} PASSWORD {}").format(
                    sql.Identifier(role), sql.Literal(password)
                )
            )
    failures = [
        role
        for role in keys
        if not pg_login_works(role, new[role], HOME_DB[role])
        or pg_login_works(role, old[role], HOME_DB[role])
    ]
    if failures:
        raise ProvisionError(f"rotation check failed for {', '.join(failures)}")
    after = load_secrets()
    if any(after[k] != v for k, v in unchanged.items()):
        raise ProvisionError("a non-test password changed")
    write_env()
    restrict_to_current_user(path)  # write_env replaced the file atomically
    print(
        f"rotate-test-pg: {len(new)} test logins rotated; new passwords log in, "
        f"old passwords refused; {len(unchanged)} other secrets unchanged"
    )


COMMANDS: dict[str, Callable[[], None]] = {
    "rotate-test-pg": rotate_test_pg,
    "ensure-secrets": ensure_secrets,
    "bootstrap": bootstrap,
    "write-env": write_env,
    "ping": ping,
    "verify": verify,
    "state-digest": state_digest,
    "mongo-shutdown": mongo_shutdown,
}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("command", choices=sorted(COMMANDS))
    args = parser.parse_args(argv)
    try:
        COMMANDS[args.command]()
    except ProvisionError as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1
    except Exception as exc:  # report without values that could carry secrets
        known = (
            read_env(secret_file()).values() if os.environ.get("DM_DEVTOOLS") else ()
        )
        message = str(exc)
        for value in known:
            if value:
                message = message.replace(value, "***")
        print(f"error: {type(exc).__name__}: {message}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
