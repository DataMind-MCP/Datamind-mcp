"""verify_dataset: non-destructive repeatability proof (design 10.4).

Usage (from ``server/``)::

    python -m scripts.verify_dataset [--profile dev|test] [--statement-timeout-ms N]
                                     [--work-dir PATH]

Exports both stores in canonical form (read-only roles), compares the export
with ``dataset_metadata.dataset_checksum``, regenerates the dataset from the
stored parameters when the generator version matches, and compares every file
digest. Writes nothing to either store; the work directory under
``server/data/`` is removed in ``finally``.
"""

from __future__ import annotations

import argparse
import os
import shutil
from collections.abc import Mapping, Sequence
from pathlib import Path
from typing import Any, Final

import psycopg
from pymongo.errors import PyMongoError

from app.domain.constants import GENERATOR_VERSION
from app.domain.dataset_files import DATA_FILES, dataset_checksum, sha256_file
from scripts._cli_core import CommandFailure, ExitCode, run_cli
from scripts._config import PROFILES, load_credentials, parse_statement_timeout
from scripts._dataset_dir import DEFAULT_DATASET_DIR
from scripts._db import BUSINESS_STORE, classify_pg_error
from scripts._export import export_business, export_events
from scripts._mongo import ACTIVITY_STORE, COLLECTION, classify_mongo_error
from scripts._report import Reporter
from scripts.gen.assemble import build_dataset, write_files
from scripts.gen.params import GeneratorParams
from scripts.materialize_metrics import open_stores

COMMAND: Final = "verify_dataset"
METADATA_SQL: Final = (
    "SELECT seed, as_of_date, generator_version, customer_count, dataset_checksum "
    "FROM dataset_metadata WHERE id = 1"
)


def compare(
    exported: Mapping[str, str],
    stored_checksum: str,
    regenerated: Mapping[str, str] | None,
    version_note: str | None,
) -> tuple[list[str], bool]:
    """PASS/FAIL lines for the comparisons (pure; unit-tested)."""
    lines: list[str] = []
    ok = True
    checksum = dataset_checksum(exported)
    same = checksum == stored_checksum
    ok &= same
    lines.append(
        f"{'PASS' if same else 'FAIL'} export checksum equals dataset_metadata"
    )
    if regenerated is None:
        ok = False
        lines.append(f"FAIL {version_note}")
    else:
        for name in DATA_FILES:
            equal = exported[name] == regenerated[name]
            ok &= equal
            lines.append(
                f"{'PASS' if equal else 'FAIL'} {name} equals the regenerated file"
            )
    return lines, ok


def verify(creds: Any, timeout_ms: int, work: Path) -> tuple[list[str], bool]:
    conn, client, db = open_stores(creds, timeout_ms, pg_role="analytics", app=COMMAND)
    try:
        try:
            row = conn.execute(METADATA_SQL).fetchone()
            if row is None:
                raise CommandFailure("no dataset is loaded", ExitCode.FAILURE)
            seed, as_of, version, count, stored = row
            exported = export_business(conn, work / "export")
        except psycopg.Error as exc:
            raise CommandFailure(
                f"{BUSINESS_STORE}: {classify_pg_error(exc)}", ExitCode.FAILURE
            ) from None
        try:
            cursor = db[COLLECTION].find({}, {"_id": 0}).sort([("timestamp", 1)])
            exported["activity_events.jsonl"] = export_events(
                cursor.allow_disk_use(True), work / "export", lambda v: v.to_decimal()
            )
        except PyMongoError as exc:
            raise CommandFailure(
                f"{ACTIVITY_STORE}: {classify_mongo_error(exc)}", ExitCode.FAILURE
            ) from None
    finally:
        conn.close()
        client.close()
    regenerated: dict[str, str] | None = None
    note = None
    if version == GENERATOR_VERSION:
        regen = work / "regen"
        regen.mkdir(parents=True)
        dataset = build_dataset(GeneratorParams(int(seed), as_of, int(count)))
        write_files(dataset, regen)
        regenerated = {name: sha256_file(regen / name) for name in DATA_FILES}
    else:
        note = (
            f"generator version differs (stored {version}, current {GENERATOR_VERSION})"
        )
    return compare(exported, str(stored), regenerated, note)


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="python -m scripts.verify_dataset")
    parser.add_argument("--profile", choices=sorted(PROFILES), default="dev")
    parser.add_argument("--statement-timeout-ms", default=None)
    parser.add_argument("--work-dir")
    return parser


def main(
    argv: Sequence[str] | None = None, *, env: Mapping[str, str] | None = None
) -> int:
    args = build_parser().parse_args(argv)
    environment = dict(os.environ) if env is None else dict(env)
    state = {"reporter": Reporter()}

    def body() -> int:
        timeout_ms = parse_statement_timeout(args.statement_timeout_ms, environment)
        creds = load_credentials(PROFILES[args.profile], env=environment)
        state["reporter"] = Reporter(creds.secrets())
        base = (
            Path(args.work_dir).resolve()
            if args.work_dir
            else DEFAULT_DATASET_DIR.parent
        )
        work = base / f"verify-{os.getpid()}"
        if work.exists():
            shutil.rmtree(work)
        work.mkdir(parents=True)
        try:
            lines, ok = verify(creds, timeout_ms, work)
        finally:
            shutil.rmtree(work, ignore_errors=True)
        for line in lines:
            state["reporter"].info(line)
        return int(ExitCode.OK if ok else ExitCode.REFUSED)

    return run_cli(COMMAND, body, lambda line: state["reporter"].error(line))


if __name__ == "__main__":
    raise SystemExit(main())
