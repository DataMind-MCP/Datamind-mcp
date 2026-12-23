"""Provision the local development databases (P3-01).

Called by the PowerShell scripts in this folder; see docs/data/local-setup.md.

* Generated passwords live in ``<devtools>/secrets/dev-db.env``, outside the
  repository.
* ``bootstrap`` creates the login roles, the empty ``datamind_host`` and
  ``datamind_business`` databases and the MongoDB users for
  ``datamind_activity``. It creates no tables, collections, validators, indexes
  or data: those belong to P3-03 to P3-06 and wait for the approved data
  contract (P2-02).
* ``write-env`` puts connection URLs in the git-ignored ``host/.env`` and
  ``server/.env``.

Passwords and connection URLs are never printed.
"""

from __future__ import annotations

import argparse
import functools
import os
import secrets
import subprocess
import sys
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
# Login role -> secrets-file key. Privileges on tables come with P3-04.
PG_ROLES = {
    "datamind_host": "PG_HOST_PASSWORD",
    "datamind_owner": "PG_OWNER_PASSWORD",
    "datamind_loader": "PG_LOADER_PASSWORD",
    "datamind_scoring": "PG_SCORING_PASSWORD",
    "datamind_analytics_ro": "PG_ANALYTICS_RO_PASSWORD",
}
# Database -> (owner, roles allowed to connect). PUBLIC may connect to neither.
PG_DATABASES = {
    "datamind_host": ("datamind_host", ("datamind_host",)),
    "datamind_business": (
        "datamind_owner",
        (
            "datamind_owner",
            "datamind_loader",
            "datamind_scoring",
            "datamind_analytics_ro",
        ),
    ),
}
MONGO_DB = "datamind_activity"
MONGO_ADMIN = "datamind_admin"
# User -> (secrets-file key, built-in role on datamind_activity).
MONGO_USERS = {
    "activity_loader": ("MONGO_LOADER_PASSWORD", "readWrite"),
    "activity_reader": ("MONGO_READER_PASSWORD", "read"),
}
SECRET_KEYS = (
    "PG_SUPERUSER_PASSWORD",
    *PG_ROLES.values(),
    "MONGO_ADMIN_PASSWORD",
    *(key for key, _ in MONGO_USERS.values()),
)
ENV_HEADER = "# ---- Local databases (written by scripts/dev-db/provision.py) ----"


class ProvisionError(Exception):
    """A check or step failed. The message never contains a secret."""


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


def ensure_secrets() -> None:
    path = secret_file()
    path.parent.mkdir(parents=True, exist_ok=True)
    values = read_env(path)
    created = 0
    for key in SECRET_KEYS:
        if not values.get(key):
            # Hex keeps the value URL-safe, so URLs need no escaping.
            values[key] = secrets.token_hex(24)
            created += 1
    lines = ["# Local development database passwords. Never commit or share."]
    lines += [f"{key}={values[key]}" for key in SECRET_KEYS]
    write_atomic(path, "\n".join(lines) + "\n")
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


def update_env_file(path: Path, updates: dict[str, str]) -> None:
    """Replace or append ``KEY=value`` lines, keeping every other line."""
    if not path.exists():
        raise ProvisionError(
            f"{path.relative_to(REPO_ROOT)} is missing; copy .env.example first"
        )
    assert_git_ignored(path)
    seen: set[str] = set()
    out: list[str] = []
    for line in path.read_text(encoding="utf-8").splitlines():
        key = line.partition("=")[0].strip()
        if not line.startswith("#") and key in updates:
            if key not in seen:
                out.append(f"{key}={updates[key]}")
                seen.add(key)
            continue
        out.append(line)
    missing = [key for key in updates if key not in seen]
    if missing:
        if ENV_HEADER not in out:
            out += ["", ENV_HEADER]
        out += [f"{key}={updates[key]}" for key in missing]
    write_atomic(path, "\n".join(out) + "\n")
    print(f"env: {path.relative_to(REPO_ROOT)} updated ({', '.join(updates)})")


def pg_url(user: str, password: str, database: str, host: str = LOOPBACK) -> str:
    return f"postgresql://{user}:{password}@{host}:{PG_PORT}/{database}"


def mongo_url(user: str, password: str) -> str:
    return (
        f"mongodb://{user}:{password}@{LOOPBACK}:{MONGO_PORT}/{MONGO_DB}"
        f"?authSource={MONGO_DB}"
    )


def write_env() -> None:
    s = load_secrets()
    update_env_file(
        REPO_ROOT / "host" / ".env",
        {
            "DATABASE_URL": pg_url(
                "datamind_host", s["PG_HOST_PASSWORD"], "datamind_host", "localhost"
            )
        },
    )
    update_env_file(
        REPO_ROOT / "server" / ".env",
        {
            "BUSINESS_DB_URL": pg_url(
                "datamind_analytics_ro",
                s["PG_ANALYTICS_RO_PASSWORD"],
                "datamind_business",
            ),
            "BUSINESS_DB_LOADER_URL": pg_url(
                "datamind_loader", s["PG_LOADER_PASSWORD"], "datamind_business"
            ),
            "BUSINESS_DB_SCORING_URL": pg_url(
                "datamind_scoring", s["PG_SCORING_PASSWORD"], "datamind_business"
            ),
            "MONGODB_URI": mongo_url("activity_reader", s["MONGO_READER_PASSWORD"]),
            "MONGODB_LOADER_URI": mongo_url(
                "activity_loader", s["MONGO_LOADER_PASSWORD"]
            ),
            "MONGODB_DB": MONGO_DB,
        },
    )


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


def mongo_admin(s: dict[str, str]) -> MongoClient[dict[str, Any]]:
    client = mongo_client(MONGO_ADMIN, s["MONGO_ADMIN_PASSWORD"])
    client.admin.command("connectionStatus")
    return client


# --- bootstrap ---------------------------------------------------------------


def bootstrap_postgres(s: dict[str, str]) -> None:
    with pg_connect(PG_SUPERUSER, s["PG_SUPERUSER_PASSWORD"], "postgres") as conn:
        for role, key in PG_ROLES.items():
            exists = conn.execute(
                "SELECT 1 FROM pg_roles WHERE rolname = %s", (role,)
            ).fetchone()
            verb = sql.SQL("ALTER" if exists else "CREATE")
            conn.execute(
                sql.SQL(
                    "{} ROLE {} WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE "
                    "NOREPLICATION NOBYPASSRLS PASSWORD {}"
                ).format(verb, sql.Identifier(role), sql.Literal(s[key]))
            )
        for database, (owner, connectors) in PG_DATABASES.items():
            exists = conn.execute(
                "SELECT 1 FROM pg_database WHERE datname = %s", (database,)
            ).fetchone()
            if exists:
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
            conn.execute(
                sql.SQL("REVOKE ALL ON DATABASE {} FROM PUBLIC").format(
                    sql.Identifier(database)
                )
            )
            conn.execute(
                sql.SQL("GRANT CONNECT ON DATABASE {} TO {}").format(
                    sql.Identifier(database),
                    sql.SQL(", ").join(sql.Identifier(r) for r in connectors),
                )
            )
        conn.execute("REVOKE CONNECT ON DATABASE postgres FROM PUBLIC")
    print(
        "postgresql: roles "
        + ", ".join(PG_ROLES)
        + "; databases "
        + ", ".join(PG_DATABASES)
        + " (empty)"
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
    with admin:
        db = admin[MONGO_DB]
        for user, (key, role) in MONGO_USERS.items():
            roles = [{"role": role, "db": MONGO_DB}]
            found = db.command("usersInfo", user)["users"]
            verb = "updateUser" if found else "createUser"
            db.command(verb, user, pwd=s[key], roles=roles)
    print("mongodb: users " + ", ".join([MONGO_ADMIN, *MONGO_USERS]))


def bootstrap() -> None:
    s = load_secrets()
    bootstrap_postgres(s)
    bootstrap_mongo(s)


# --- checks --------------------------------------------------------------------


def ping() -> None:
    s = load_secrets()
    with pg_connect("datamind_host", s["PG_HOST_PASSWORD"], "datamind_host") as c:
        version = c.execute("SHOW server_version").fetchone()
    print(f"postgresql: ok (PostgreSQL {version[0] if version else '?'})")
    for role in ("datamind_analytics_ro", "datamind_loader", "datamind_scoring"):
        with pg_connect(role, s[PG_ROLES[role]], "datamind_business") as c:
            c.execute("SELECT 1")
    print("postgresql: datamind_business accepts the runtime and script roles")
    with mongo_client(
        "activity_reader", s["MONGO_READER_PASSWORD"], MONGO_DB
    ) as client:
        build = client.admin.command("buildInfo")["version"]
        collections = client[MONGO_DB].list_collection_names()
    print(f"mongodb: ok (MongoDB {build}; {len(collections)} collections)")


def verify() -> None:
    """Security checks for the local set-up. Exit code 1 if any check fails."""
    s = load_secrets()
    results: list[tuple[str, bool]] = []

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
            == 0,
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

    def business_is_empty() -> bool:
        with pg_connect(
            PG_SUPERUSER, s["PG_SUPERUSER_PASSWORD"], "datamind_business"
        ) as c:
            row = c.execute(
                "SELECT count(*) FROM pg_class k JOIN pg_namespace n "
                "ON n.oid = k.relnamespace WHERE n.nspname NOT IN "
                "('pg_catalog', 'information_schema', 'pg_toast')"
            ).fetchone()
            schemas = c.execute(
                "SELECT count(*) FROM pg_namespace WHERE nspname NOT LIKE 'pg\\_%%' "
                "AND nspname NOT IN ('information_schema', 'public')"
            ).fetchone()
        return bool(row and row[0] == 0 and schemas and schemas[0] == 0)

    check("datamind_business has no schemas or tables yet", business_is_empty)

    def runtime_role_refused_by_host_db() -> bool:
        try:
            pg_connect(
                "datamind_analytics_ro",
                s["PG_ANALYTICS_RO_PASSWORD"],
                "datamind_host",
            ).close()
        except psycopg.OperationalError:
            return True
        return False

    check(
        "datamind_analytics_ro cannot connect to datamind_host",
        runtime_role_refused_by_host_db,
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
            for user, (_, role) in MONGO_USERS.items():
                info = admin[MONGO_DB].command("usersInfo", user)["users"]
                roles = [(r["role"], r["db"]) for r in info[0]["roles"]] if info else []
                if roles != [(role, MONGO_DB)]:
                    return False
            return True

        check("mongodb users hold only their expected role", users_have_expected_roles)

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
                "activity_reader", s["MONGO_READER_PASSWORD"], MONGO_DB
            ) as reader:
                try:
                    reader[MONGO_DB]["p3_01_write_probe"].insert_one({"probe": 1})
                except OperationFailure as exc:
                    return exc.code == 13
            return False

        check("activity_reader cannot write", reader_cannot_write)
        check(
            "datamind_activity has no collections yet",
            lambda: MONGO_DB not in admin.list_database_names(),
        )

    for name, ok in results:
        print(f"{'PASS' if ok else 'FAIL'}  {name}")
    failed = sum(1 for _, ok in results if not ok)
    print(f"verify: {len(results) - failed} passed, {failed} failed")
    if failed:
        raise ProvisionError("security checks failed")


def mongo_shutdown() -> None:
    with mongo_admin(load_secrets()) as admin:
        try:
            admin.admin.command("shutdown")
        except (AutoReconnect, ConnectionFailure):
            pass  # expected: the server closes the connection while stopping
    print("mongodb: shutdown requested")


COMMANDS: dict[str, Callable[[], None]] = {
    "ensure-secrets": ensure_secrets,
    "bootstrap": bootstrap,
    "write-env": write_env,
    "ping": ping,
    "verify": verify,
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
