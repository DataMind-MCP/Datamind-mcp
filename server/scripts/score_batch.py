"""Batch_Scorer: write churn predictions at the As_Of_Date (P5-09, OD-P5-9).

Usage (from ``server/``)::

    python -m scripts.score_batch --profile dev|test --model-version VERSION
        --confirm-business-db NAME [--limit N] [--dry-run]
        [--models-dir PATH] [--artifacts-dir PATH]

* Loads exactly ``VERSION`` with the Model_Loader (checksum, schema, library
  checks; no fallback).
* Connects as the Scoring_Role (the only login that may write
  ``churn_predictions``) and the activity reader; the business database name
  must match the profile target and ``--confirm-business-db``.
* Reads the facts at ``A`` with the shared Facts_Reader, builds rows with the
  shared Feature_Builder, and scores every customer with a subscription active
  at ``A`` (in id order, the first ``--limit`` when given).
* Upserts ``churn_predictions`` in one transaction: a new row is inserted, a
  changed row is updated, an unchanged row is left alone, so a second run
  changes nothing. Nothing else is written, nothing is deleted.

Output: counts and the model version only, never an id or a value.
"""

from __future__ import annotations

import argparse
import os
from collections.abc import Mapping, Sequence
from pathlib import Path
from typing import Any, Final

import psycopg
from pymongo.errors import PyMongoError

from app.ml.artifact import LoadedModel, ModelLoadError, load_model
from app.ml.features import build_row, is_scorable
from app.repositories.features import read_facts
from scripts._cli_core import CommandFailure, ConfigError, ExitCode, run_cli
from scripts._config import (
    PROFILES,
    SERVER_DIR,
    assert_business_target,
    load_credentials,
    parse_statement_timeout,
)
from scripts._db import (
    BUSINESS_STORE,
    classify_pg_error,
    pg_connect,
    start_maintenance_session,
)
from scripts._mongo import ACTIVITY_STORE, classify_mongo_error, mongo_connect
from scripts._report import Reporter

COMMAND: Final = "score_batch"
APPLICATION_NAME: Final = "datamind-script-score-batch"
METADATA_SQL: Final = "SELECT as_of_date, dataset_version FROM dataset_metadata"
UPSERT_SQL: Final = (
    "INSERT INTO churn_predictions (customer_id, model_version, churn_probability,"
    " churn_risk, will_churn, scored_at) VALUES (%s, %s, %s, %s, %s, now())"
    " ON CONFLICT (customer_id, model_version) DO UPDATE SET"
    " churn_probability = EXCLUDED.churn_probability,"
    " churn_risk = EXCLUDED.churn_risk, will_churn = EXCLUDED.will_churn,"
    " scored_at = EXCLUDED.scored_at"
    " WHERE (churn_predictions.churn_probability, churn_predictions.churn_risk,"
    " churn_predictions.will_churn) IS DISTINCT FROM"
    " (EXCLUDED.churn_probability, EXCLUDED.churn_risk, EXCLUDED.will_churn)"
    " RETURNING (xmax = 0)"
)


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="python -m scripts.score_batch")
    parser.add_argument("--profile", choices=sorted(PROFILES), default="test")
    parser.add_argument("--model-version", required=True)
    parser.add_argument("--confirm-business-db", required=True)
    parser.add_argument("--limit", type=int, default=None)
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--statement-timeout-ms", default=None)
    parser.add_argument(
        "--models-dir", type=Path, default=SERVER_DIR / "models" / "churn"
    )
    parser.add_argument(
        "--artifacts-dir", type=Path, default=SERVER_DIR / ".artifacts" / "churn"
    )
    return parser


def upsert(
    conn: psycopg.Connection[Any],
    version: str,
    rows: Sequence[tuple[str, Any, str, bool]],
) -> tuple[int, int, int]:
    """(inserted, updated, unchanged) in one transaction."""
    inserted = updated = 0
    with conn.transaction():
        for customer_id, probability, risk, will in rows:
            result = conn.execute(
                UPSERT_SQL, (customer_id, version, probability, risk, will)
            ).fetchone()
            if result is None:
                continue
            if result[0]:
                inserted += 1
            else:
                updated += 1
    return inserted, updated, len(rows) - inserted - updated


def score_rows(
    model: LoadedModel, facts: Mapping[str, Any], limit: int | None
) -> list[tuple[str, Any, str, bool]]:
    ids = [cid for cid, f in facts.items() if is_scorable(f)]
    if limit is not None:
        ids = ids[:limit]
    scores = model.score([build_row(facts[cid]) for cid in ids])
    return [(cid, s.probability, s.risk, s.will_churn) for cid, s in zip(ids, scores)]


def main(
    argv: Sequence[str] | None = None, *, env: Mapping[str, str] | None = None
) -> int:
    args = build_parser().parse_args(argv)
    environment = dict(os.environ) if env is None else dict(env)
    state = {"reporter": Reporter()}

    def body() -> int:
        if args.limit is not None and args.limit < 1:
            raise ConfigError("invalid --limit")
        timeout_ms = parse_statement_timeout(args.statement_timeout_ms, environment)
        creds = load_credentials(PROFILES[args.profile], env=environment)
        report = state["reporter"] = Reporter(creds.secrets())
        try:
            model = load_model(args.model_version, args.models_dir, args.artifacts_dir)
        except ModelLoadError as exc:
            raise CommandFailure(f"model not loaded: {exc.reason}") from None
        conn = pg_connect(creds.require("scoring"), application_name=APPLICATION_NAME)
        client = None
        try:
            try:
                start_maintenance_session(conn, timeout_ms)
                row = conn.execute("SELECT current_database()").fetchone()
                name = str(row[0]) if row else ""
                assert_business_target(creds, name)
                if name != args.confirm_business_db:
                    raise CommandFailure(f"refused database {name} (not confirmed)")
                meta = conn.execute(METADATA_SQL).fetchall()
            except psycopg.Error as exc:
                raise CommandFailure(
                    f"{BUSINESS_STORE}: {classify_pg_error(exc)}", ExitCode.FAILURE
                ) from None
            if len(meta) != 1:
                raise CommandFailure("no dataset is loaded")
            as_of, dataset_version = meta[0]
            configured = (
                creds.get("MONGODB_DB") if creds.profile.name == "dev" else None
            )
            client, db = mongo_connect(
                creds.require("mongo_reader"),
                creds,
                configured_db=configured,
                app_name=APPLICATION_NAME,
            )
            try:
                facts = read_facts(conn, db, as_of, timeout_ms=timeout_ms)
            except psycopg.Error as exc:
                raise CommandFailure(
                    f"{BUSINESS_STORE}: {classify_pg_error(exc)}", ExitCode.FAILURE
                ) from None
            except PyMongoError as exc:
                raise CommandFailure(
                    f"{ACTIVITY_STORE}: {classify_mongo_error(exc)}", ExitCode.FAILURE
                ) from None
            rows = score_rows(model, facts, args.limit)
            report.info(f"profile: {creds.profile.name}; database: {name}")
            report.info(f"model_version: {model.model_version}")
            same = dataset_version == model.metadata.dataset.dataset_version
            report.info(
                "dataset is the model's training dataset: " + ("yes" if same else "no")
            )
            report.info(f"customers read: {len(facts)}; scored: {len(rows)}")
            if args.dry_run:
                report.info("dry run: nothing written")
                return int(ExitCode.OK)
            try:
                inserted, updated, unchanged = upsert(conn, model.model_version, rows)
            except psycopg.Error as exc:
                raise CommandFailure(
                    f"{BUSINESS_STORE}: {classify_pg_error(exc)}", ExitCode.FAILURE
                ) from None
            report.info(
                f"churn_predictions inserted: {inserted}; updated: {updated}; "
                f"unchanged: {unchanged}"
            )
            return int(ExitCode.OK)
        finally:
            conn.close()
            if client is not None:
                client.close()

    return run_cli(COMMAND, body, lambda line: state["reporter"].error(line))


if __name__ == "__main__":
    raise SystemExit(main())
