"""Generator CLI (design 7, Req 7).

Usage (from ``server/``)::

    python -m scripts.generate_dataset --seed N [--as-of YYYY-MM-DD]
                                       [--customers N] [--output-dir PATH]

The output directory can also come from ``DATAMIND_DATASET_DIR``; the default
is ``server/data/generated/``. Parameters are validated before any file is
opened. The five files are written into a sibling temporary directory and
swapped in atomically. Standard library only (Req 7.23): no secret is read and
nothing here prints a latent value, a name, an email or a temporary path.
"""

from __future__ import annotations

import argparse
import os
import sys
from collections.abc import Callable, Mapping, Sequence
from pathlib import Path

from app.domain.dataset_files import DatasetFileError, WriteHooks, write_atomically
from scripts._cli_core import CommandFailure, ConfigError, ExitCode, run_cli
from scripts._dataset_dir import resolve_dataset_dir
from scripts.gen.assemble import Dataset, build_dataset, write_files
from scripts.gen.params import GeneratorParams, ParamError

COMMAND = "generate_dataset"


def summary_lines(dataset: Dataset, manifest: Mapping[str, object]) -> list[str]:
    rows = dataset.row_counts()
    eligible, churned = dataset.churn_label_rate()
    rate = f"{100 * churned / eligible:.2f}%" if eligible else "n/a"
    lines = [f"rows {name}: {rows[name]}" for name in sorted(rows)]
    lines += [f"events {k}: {v}" for k, v in sorted(dataset.event_counts().items())]
    lines.append(
        f"churn label rate at T={manifest['snapshot_date']}: {churned} of {eligible} "
        f"eligible customers ({rate})"
    )
    total_churned = sum(1 for c in dataset.customers if c.churned_at is not None)
    lines.append(f"customers churned by as-of date: {total_churned}")
    lines.append(f"dataset_version: {manifest['dataset_version']}")
    lines.append(f"dataset_checksum: {manifest['dataset_checksum']}")
    return lines


def generate(
    params: GeneratorParams,
    output: Path,
    *,
    hooks: WriteHooks | None = None,
) -> tuple[Dataset, dict[str, object]]:
    """Build the dataset and write it atomically into ``output``."""
    dataset = build_dataset(params)
    holder: dict[str, dict[str, object]] = {}

    def fill(tmp: Path) -> None:
        holder["manifest"] = write_files(dataset, tmp)

    write_atomically(output, fill, hooks=hooks, command=COMMAND)
    return dataset, holder["manifest"]


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="python -m scripts.generate_dataset")
    parser.add_argument("--seed", required=False)
    parser.add_argument("--as-of", dest="as_of")
    parser.add_argument("--customers")
    parser.add_argument("--output-dir")
    return parser


def main(
    argv: Sequence[str] | None = None,
    *,
    env: Mapping[str, str] | None = None,
    emit: Callable[[str], None] = print,
) -> int:
    args = build_parser().parse_args(argv)
    environment = dict(os.environ) if env is None else dict(env)

    def body() -> int:
        try:
            params = GeneratorParams.parse(args.seed, args.as_of, args.customers)
        except ParamError as exc:
            raise ConfigError(str(exc)) from None
        output = resolve_dataset_dir(args.output_dir, environment)
        try:
            dataset, manifest = generate(params, output)
        except DatasetFileError as exc:
            raise CommandFailure(str(exc), ExitCode.FAILURE) from None
        except OSError as exc:
            raise CommandFailure(
                f"write failed ({type(exc).__name__})", ExitCode.FAILURE
            ) from None
        for line in summary_lines(dataset, manifest):
            emit(line)
        return int(ExitCode.OK)

    return run_cli(COMMAND, body, lambda line: print(line, file=sys.stderr))


if __name__ == "__main__":
    raise SystemExit(main())
