"""Create the DataMind database logins, databases and MongoDB users on a fresh server.

This is the production counterpart of the PostgreSQL and MongoDB parts of
``scripts/dev-db/provision.py`` (which is written for a Windows workstation, a secrets
file outside the repository and test databases). It creates exactly the same identities and
privileges and nothing else:

* PostgreSQL: the logins ``datamind_host`` (database ``datamind_host``) and
  ``datamind_owner``, ``datamind_loader``, ``datamind_scoring``, ``datamind_analytics_ro``
  (database ``datamind_business``); PUBLIC may connect to neither database; the same role
  level settings as provision.py (pinned search_path; the analytics login is read-only with a
  5 s statement timeout). Also the ``datamind_test_*`` names as NOLOGIN placeholders
  without password or CONNECT, because migration 0002 revokes from them by name.
* MongoDB: in ``datamind_activity`` the custom role ``activityEventWriter`` (document access
  on ``activity_events`` only) and the users ``activity_owner`` (dbAdmin),
  ``activity_loader`` and ``activity_reader`` (read).

It creates no tables, collections, validators, indexes or data: the existing migrations and
``scripts.mongo_setup`` do that. It is idempotent; passwords are re-applied from the
environment on every run, so the generated secrets file stays the single source of truth.

Passwords and URLs are never printed. All input comes from the environment:
PG_HOST, PG_PORT (default 5432), PG_SUPERUSER_PASSWORD, PG_HOST_PASSWORD, PG_OWNER_PASSWORD, PG_LOADER_PASSWORD,
PG_SCORING_PASSWORD, PG_ANALYTICS_RO_PASSWORD, MONGO_HOST, MONGO_PORT (default 27017), MONGO_ADMIN_USER,
MONGO_ADMIN_PASSWORD, MONGO_OWNER_PASSWORD, MONGO_LOADER_PASSWORD, MONGO_READER_PASSWORD.
"""

from __future__ import annotations

import os
import sys
from typing import Any

import psycopg
from psycopg import sql
from psycopg.conninfo import make_conninfo
from pymongo import MongoClient
from pymongo.errors import OperationFailure

HOST_DB = "datamind_host"
BUSINESS_DB = "datamind_business"
ACTIVITY_DB = "datamind_activity"
PINNED_SEARCH_PATH = "public, pg_catalog"
ANALYTICS_STATEMENT_TIMEOUT = "5s"

# login role -> environment variable holding its password
PG_ROLES = {
    "datamind_host": "PG_HOST_PASSWORD",
    "datamind_owner": "PG_OWNER_PASSWORD",
    "datamind_loader": "PG_LOADER_PASSWORD",
    "datamind_scoring": "PG_SCORING_PASSWORD",
    "datamind_analytics_ro": "PG_ANALYTICS_RO_PASSWORD",
}
# Migration 0002 is shared with the test database and REVOKEs from the role set of the
# other database by name, so these names must exist. They are created NOLOGIN with no
# password and no CONNECT: they cannot be used, they only let the unchanged migration run.
NOLOGIN_ROLES = (
    "datamind_test_owner",
    "datamind_test_loader",
    "datamind_test_scoring",
    "datamind_test_analytics_ro",
)
BUSINESS_ROLES = (
    "datamind_owner",
    "datamind_loader",
    "datamind_scoring",
    "datamind_analytics_ro",
)
# database -> (owner, roles allowed to connect)
PG_DATABASES = {
    HOST_DB: ("datamind_host", ("datamind_host",)),
    BUSINESS_DB: ("datamind_owner", BUSINESS_ROLES),
}

LOADER_ROLE = "activityEventWriter"
LOADER_ACTIONS = ["find", "insert", "remove", "update"]
EVENTS_COLLECTION = "activity_events"
# user -> (password variable, role on datamind_activity only)
MONGO_USERS = {
    "activity_owner": ("MONGO_OWNER_PASSWORD", "dbAdmin"),
    "activity_loader": ("MONGO_LOADER_PASSWORD", LOADER_ROLE),
    "activity_reader": ("MONGO_READER_PASSWORD", "read"),
}


def need(name: str) -> str:
    value = os.environ.get(name, "")
    if not value:
        raise SystemExit(f"missing environment variable {name}")
    return value


def bootstrap_postgres() -> None:
    host = os.environ.get("PG_HOST", "postgres")
    conninfo = make_conninfo(
        host=host,
        port=int(os.environ.get("PG_PORT", "5432")),
        user="postgres",
        password=need("PG_SUPERUSER_PASSWORD"),
        dbname="postgres",
        connect_timeout=10,
    )
    attributes = sql.SQL(
        "WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS"
    )
    with psycopg.connect(conninfo, autocommit=True) as conn:
        for role, variable in PG_ROLES.items():
            password = need(variable)
            exists = conn.execute(
                "SELECT 1 FROM pg_roles WHERE rolname = %s", (role,)
            ).fetchone()
            verb = "ALTER" if exists else "CREATE"
            conn.execute(
                sql.SQL("{} ROLE {} {} PASSWORD {}").format(
                    sql.SQL(verb),
                    sql.Identifier(role),
                    attributes,
                    sql.Literal(password),
                )
            )
        for role in NOLOGIN_ROLES:
            exists = conn.execute(
                "SELECT 1 FROM pg_roles WHERE rolname = %s", (role,)
            ).fetchone()
            conn.execute(
                sql.SQL("{} ROLE {} WITH NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE"
                        " NOREPLICATION NOBYPASSRLS PASSWORD NULL").format(
                    sql.SQL("ALTER" if exists else "CREATE"), sql.Identifier(role)
                )
            )
        for database, (owner, connectors) in PG_DATABASES.items():
            exists = conn.execute(
                "SELECT 1 FROM pg_database WHERE datname = %s", (database,)
            ).fetchone()
            if not exists:
                conn.execute(
                    sql.SQL(
                        "CREATE DATABASE {} OWNER {} ENCODING 'UTF8' TEMPLATE template0"
                    ).format(sql.Identifier(database), sql.Identifier(owner))
                )
            db = sql.Identifier(database)
            conn.execute(sql.SQL("REVOKE ALL ON DATABASE {} FROM PUBLIC").format(db))
            outsiders = [r for r in (*PG_ROLES, *NOLOGIN_ROLES) if r not in connectors]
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
        conn.execute("REVOKE CONNECT ON DATABASE postgres FROM PUBLIC")
        for role in BUSINESS_ROLES:
            ident = sql.SQL("ALTER ROLE {} IN DATABASE {}").format(
                sql.Identifier(role), sql.Identifier(BUSINESS_DB)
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
    print(
        f"postgresql: {len(PG_ROLES)} logins, {len(NOLOGIN_ROLES)} NOLOGIN placeholders, "
        f"databases {', '.join(PG_DATABASES)}, PUBLIC access revoked"
    )


def bootstrap_mongo() -> None:
    host = os.environ.get("MONGO_HOST", "mongo")
    admin: MongoClient[dict[str, Any]] = MongoClient(
        host=host,
        port=int(os.environ.get("MONGO_PORT", "27017")),
        username=need("MONGO_ADMIN_USER"),
        password=need("MONGO_ADMIN_PASSWORD"),
        authSource="admin",
        serverSelectionTimeoutMS=10000,
    )
    with admin:
        db = admin[ACTIVITY_DB]
        privileges = [
            {
                "resource": {"db": ACTIVITY_DB, "collection": EVENTS_COLLECTION},
                "actions": LOADER_ACTIONS,
            }
        ]
        found = db.command("rolesInfo", LOADER_ROLE)["roles"]
        if found:
            db.command("updateRole", LOADER_ROLE, privileges=privileges, roles=[])
        else:
            db.command("createRole", LOADER_ROLE, privileges=privileges, roles=[])
        for user, (variable, role) in MONGO_USERS.items():
            roles = [{"role": role, "db": ACTIVITY_DB}]
            password = need(variable)
            if db.command("usersInfo", user)["users"]:
                db.command("updateUser", user, pwd=password, roles=roles)
            else:
                db.command("createUser", user, pwd=password, roles=roles)
    print(f"mongodb: {len(MONGO_USERS)} users and role {LOADER_ROLE} in {ACTIVITY_DB}")


def main() -> int:
    try:
        bootstrap_postgres()
        bootstrap_mongo()
    except (psycopg.Error, OperationFailure) as error:
        # Driver messages can quote statements; print the class only.
        print(f"bootstrap failed: {type(error).__name__}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
