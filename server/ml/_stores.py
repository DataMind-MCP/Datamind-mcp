"""Read-only store connections for the training entry points.

The analytics login (``datamind_analytics_ro``) for PostgreSQL and the activity
reader for MongoDB, resolved through the script credential profiles; the
database names are checked against the profile before any read. Failures use
the fixed script vocabulary; no URL or driver text is printed.
"""

from __future__ import annotations

from collections.abc import Iterator, Mapping
from contextlib import contextmanager
from typing import Any

import psycopg
from pymongo.database import Database

from scripts._cli_core import CommandFailure, ExitCode
from scripts._config import (
    PROFILES,
    Credentials,
    assert_business_target,
    load_credentials,
)
from scripts._db import (
    BUSINESS_STORE,
    classify_pg_error,
    pg_connect,
    start_maintenance_session,
)
from scripts._mongo import mongo_connect

STATEMENT_TIMEOUT_MS = 120_000


@contextmanager
def read_only_stores(
    profile: str, app_name: str, env: Mapping[str, str] | None = None
) -> Iterator[tuple[Credentials, psycopg.Connection[Any], Database[dict[str, Any]]]]:
    creds = load_credentials(PROFILES[profile], env=env)
    conn = pg_connect(creds.require("analytics"), application_name=app_name)
    client = None
    try:
        try:
            start_maintenance_session(conn, STATEMENT_TIMEOUT_MS)
            row = conn.execute("SELECT current_database()").fetchone()
        except psycopg.Error as exc:
            raise CommandFailure(
                f"{BUSINESS_STORE}: {classify_pg_error(exc)}", ExitCode.FAILURE
            ) from None
        assert_business_target(creds, str(row[0]) if row else "")
        configured = creds.get("MONGODB_DB") if creds.profile.name == "dev" else None
        client, db = mongo_connect(
            creds.require("mongo_reader"),
            creds,
            configured_db=configured,
            app_name=app_name,
        )
        yield creds, conn, db
    finally:
        conn.close()
        if client is not None:
            client.close()
