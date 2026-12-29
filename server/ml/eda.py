"""P5-01: snapshot, label, EDA and leakage report.

Usage (from ``server/``)::

    python -m ml.eda [--profile dev|test] [--output PATH]

Reads both stores with the read-only logins, builds the training set at the
Snapshot_Date ``T`` (``ml.dataset``) from the shared Facts_Reader, and writes
``docs/ml/eda_leakage.md``. Every figure in the report comes from this run.
Nothing is written to a database.
"""

from __future__ import annotations

import argparse
from collections import Counter
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from datetime import date
from pathlib import Path
from typing import Any, Final

import numpy as np
import pandas as pd
import psycopg
from pymongo.database import Database
from sklearn.metrics import roc_auc_score

from app.domain.status_rules import last_login_days, rule_v1, usage_score
from app.ml.features import FEATURE_NAMES, NUMERIC_INDICES, build_row, matrix
from app.repositories.features import COLLECTION, end_of_day, read_facts
from ml._stores import read_only_stores
from ml.dataset import (
    DatasetError,
    Snapshot,
    TrainingSet,
    build_training_set,
    read_churn_dates,
    read_snapshot,
)
from scripts._cli_core import CommandFailure, ExitCode, run_cli
from scripts._config import REPO_ROOT

COMMAND: Final = "ml.eda"
APP_NAME: Final = "datamind-ml-eda"
DEFAULT_OUTPUT: Final = REPO_ROOT / "docs" / "ml" / "eda_leakage.md"

STATUS_SQL: Final = "SELECT id, status, segment, industry, region FROM customers"
METRICS_SQL: Final = (
    "SELECT customer_id, rule_churn_risk, as_of_date FROM customer_metrics"
)
PREDICTIONS_SQL: Final = "SELECT count(*) FROM churn_predictions"
POST_T_SQL: Final = (
    "SELECT"
    " (SELECT count(*) FROM subscriptions WHERE customer_id = ANY(%(ids)s)"
    "  AND start_date > %(t)s),"
    " (SELECT count(*) FROM subscriptions WHERE customer_id = ANY(%(ids)s)"
    "  AND start_date <= %(t)s AND end_date >= %(t)s),"
    " (SELECT count(*) FROM subscriptions WHERE customer_id = ANY(%(ids)s)"
    "  AND start_date <= %(t)s AND cancelled_at > %(t)s),"
    " (SELECT count(*) FROM transactions WHERE customer_id = ANY(%(ids)s)"
    "  AND transaction_date >= %(end)s)"
)


@dataclass(frozen=True)
class LeakageEvidence:
    status_by_label: Counter[tuple[str, int]]
    stored_rule_by_label: Counter[tuple[str, int]]
    rule_at_t_by_label: Counter[tuple[str, int]]
    metrics_as_of: tuple[date, ...]
    predictions_rows: int
    post_t_subscriptions: int
    hidden_end_dates: int
    hidden_cancel_dates: int
    post_t_transactions: int
    post_t_events: int
    cancelled_events_by_t: int


def rule_at(facts: Any) -> str:
    """Rule_V1 recomputed at the facts' cut-off (comparison only, never a feature)."""
    acc = facts.activity.events
    lld = last_login_days(facts.cutoff, acc.last_login, facts.created_at)
    return rule_v1(lld, acc.support_90, usage_score(acc.usage_points))


def collect_leakage(
    conn: psycopg.Connection[Any],
    db: Database[dict[str, Any]],
    data: TrainingSet,
) -> LeakageEvidence:
    t = data.snapshot.snapshot_date
    ids = [f.customer_id for f in data.facts]
    label = dict(zip(ids, data.labels))
    status = {str(r[0]): str(r[1]) for r in conn.execute(STATUS_SQL)}
    metrics = conn.execute(METRICS_SQL).fetchall()
    stored = {str(r[0]): str(r[1]) for r in metrics}
    post = conn.execute(
        POST_T_SQL, {"ids": ids, "t": t, "end": end_of_day(t)}
    ).fetchone()
    assert post is not None
    predictions = conn.execute(PREDICTIONS_SQL).fetchone()
    events = db[COLLECTION]
    post_events = events.count_documents(
        {"customer_id": {"$in": ids}, "timestamp": {"$gte": end_of_day(t)}}
    )
    cancelled = events.count_documents(
        {
            "customer_id": {"$in": ids},
            "timestamp": {"$lt": end_of_day(t)},
            "event_type": "billing_update",
            "metadata.billing_action": "cancelled",
        }
    )
    return LeakageEvidence(
        status_by_label=Counter((status[c], label[c]) for c in ids),
        stored_rule_by_label=Counter((stored[c], label[c]) for c in ids),
        rule_at_t_by_label=Counter(
            (rule_at(f), y) for f, y in zip(data.facts, data.labels)
        ),
        metrics_as_of=tuple(sorted({r[2] for r in metrics})),
        predictions_rows=int(predictions[0]) if predictions else -1,
        post_t_subscriptions=int(post[0]),
        hidden_end_dates=int(post[1]),
        hidden_cancel_dates=int(post[2]),
        post_t_transactions=int(post[3]),
        post_t_events=int(post_events),
        cancelled_events_by_t=int(cancelled),
    )


def pct(n: int, d: int) -> str:
    return f"{100 * n / d:.2f}%" if d else "n/a"


def crosstab(
    counts: Counter[tuple[str, int]], values: Sequence[str], title: str
) -> list[str]:
    lines = [f"| {title} | label 0 | label 1 | label-1 rate |", "|---|---:|---:|---:|"]
    for v in values:
        n0, n1 = counts.get((v, 0), 0), counts.get((v, 1), 0)
        lines.append(f"| `{v}` | {n0} | {n1} | {pct(n1, n0 + n1)} |")
    return lines


def group_rates(
    data: TrainingSet, key: Callable[[Any], str], values: Sequence[str], title: str
) -> list[str]:
    counts: Counter[tuple[str, int]] = Counter(
        (key(f), y) for f, y in zip(data.facts, data.labels)
    )
    return crosstab(counts, values, title)


def label_section(data: TrainingSet) -> list[str]:
    s = data.snapshot
    n = len(data.labels)
    pos = data.positives
    return [
        "## 1. Snapshot and label (D8)",
        "",
        f"- Dataset `{s.dataset_version}`, generator `{s.generator_version}`, "
        f"seed `{s.seed}`, {s.customer_count} customers.",
        f"- As_Of_Date `A` = `{s.as_of_date.isoformat()}`; Snapshot_Date `T` = "
        f"`{s.snapshot_date.isoformat()}` (checked: `T = A - 90 days`). Horizon 90 "
        "days.",
        "- Eligible: signed up on or before `T - 30 days` and a subscription "
        "active on `T` (Active_Predicate on facts read at `T`).",
        "- Label `churned_within_90d` = 1 when `churned_at` is in `(T, T + 90 days]`.",
        "",
        "| Group | Customers |",
        "|---|---:|",
        f"| All customers | {data.customers_total} |",
        f"| Signed up after `T` | {data.signed_up_after_t} |",
        f"| Signed up in `(T - 30 days, T]` | {data.too_recent} |",
        f"| Churned on or before `T` (excluded) | {data.churned_by_t} |",
        f"| **Eligible** | **{n}** |",
        f"| Label 1 | {pos} ({pct(pos, n)}) |",
        f"| Label 0 | {n - pos} ({pct(n - pos, n)}) |",
        "",
        (
            "The 90-day label rate is inside the 6 to 12% design target of "
            "`docs/data/dataset.md` 5.4."
            if 0.06 <= pos / n <= 0.12
            else "The 90-day label rate is outside the 6 to 12% design target."
        ),
        "",
        "### 1.1 Label rate by attribute (fixed at signup)",
        "",
        *group_rates(
            data, lambda f: f.segment, ("starter", "growth", "enterprise"), "Segment"
        ),
        "",
        *group_rates(
            data,
            lambda f: f.industry,
            (
                "fintech",
                "healthcare",
                "retail",
                "manufacturing",
                "logistics",
                "education",
                "saas",
            ),
            "Industry",
        ),
        "",
        *group_rates(
            data,
            lambda f: f.region,
            ("north_america", "europe", "apac", "middle_east"),
            "Region",
        ),
        "",
    ]


def leakage_section(ev: LeakageEvidence, data: TrainingSet) -> list[str]:
    t = data.snapshot.snapshot_date.isoformat()
    return [
        "## 2. Leakage analysis (D8 controls 1 to 3)",
        "",
        "### 2.1 Sources excluded by name",
        "",
        "`customers.status` is computed at `A`, after the label window. Among "
        "eligible customers it reproduces the label exactly:",
        "",
        *crosstab(ev.status_by_label, ("active", "at_risk", "churned"), "status at A"),
        "",
        "`customer_metrics` holds one row per customer, dated "
        + ", ".join(f"`{d.isoformat()}`" for d in ev.metrics_as_of)
        + " (`A`), so every value in it (including `rule_churn_risk`) describes the "
        "state after the label window:",
        "",
        *crosstab(
            ev.stored_rule_by_label, ("low", "medium", "high"), "rule_churn_risk at A"
        ),
        "",
        f"`churn_predictions` holds {ev.predictions_rows} rows and is model output, "
        "never input. `customers.churned_at` is read only by the label code "
        "(`ml/dataset.py`).",
        "",
        "Decision: `status`, `churned_at`, every `customer_metrics` column, "
        "`rule_churn_risk`, `churn_predictions`, the label and identifiers are not "
        "features (OD-P5-3).",
        "",
        "### 2.2 Rows dated after `T` that the Facts_Reader excludes",
        "",
        f"Counts for the eligible customers; the reader filters every source at "
        f"`T` = `{t}`.",
        "",
        "| Source | Rows after `T` | Handling |",
        "|---|---:|---|",
        f"| `subscriptions` started after `T` | {ev.post_t_subscriptions} | "
        "not read (`start_date <= T`) |",
        f"| `subscriptions.end_date` on or after `T` (row started by `T`) | "
        f"{ev.hidden_end_dates} | read as NULL; only the Active_Predicate at `T` "
        "uses it, which NULL leaves unchanged |",
        f"| `subscriptions.cancelled_at` after `T` (row started by `T`) | "
        f"{ev.hidden_cancel_dates} | read as NULL, same reason |",
        f"| `transactions` after the end of `T` (UTC) | {ev.post_t_transactions} | "
        "not read |",
        f"| `activity_events` after the end of `T` (UTC) | {ev.post_t_events} | "
        "not read |",
        f"| `billing_update` `cancelled` events on or before `T` | "
        f"{ev.cancelled_events_by_t} | skipped by name (D8 control 2) |",
        "",
        "A destructive test (P5-08) changes and deletes rows dated after `T` on "
        "the test stores and checks that the features at `T` do not move (D8 "
        "control 3).",
        "",
        "### 2.3 Rule_V1 recomputed at `T` (comparison only)",
        "",
        "Rule_V1 evaluated on the facts at `T` (not the stored value at `A`). It "
        "is a comparison baseline in P5-03 and never a feature.",
        "",
        *crosstab(ev.rule_at_t_by_label, ("low", "medium", "high"), "Rule_V1 at T"),
        "",
    ]


def feature_section(data: TrainingSet) -> list[str]:
    """Single-feature summaries from the shared Feature_Builder (added in P5-02)."""
    frame = pd.DataFrame(
        matrix([build_row(f) for f in data.facts]), columns=list(FEATURE_NAMES)
    )
    labels = np.asarray(data.labels)
    lines = [
        "## 3. Single-feature analysis at `T` (shared Feature_Builder, `fs-1`)",
        "",
        "Rows built by `app.ml.features.build_row` at `T`, the same function "
        "serving uses at `A`. ROC-AUC of the raw value alone (rows with a "
        "missing value left out); below 0.5 means lower values go with churn. "
        "Single-feature AUCs are descriptive only; categorical features are "
        "covered by section 1.1.",
        "",
        "| Feature | Missing | Mean (label 0) | Mean (label 1) | Median (label 0) "
        "| Median (label 1) | ROC-AUC |",
        "|---|---:|---:|---:|---:|---:|---:|",
    ]
    for i in NUMERIC_INDICES:
        name = FEATURE_NAMES[i]
        column = frame[name]
        known = column.notna().to_numpy()
        by_label = column.groupby(labels)
        means, medians = by_label.mean(), by_label.median()
        values = column.to_numpy()[known]
        auc = (
            roc_auc_score(labels[known], values)
            if len(set(labels[known])) == 2 and len(set(values)) > 1
            else float("nan")
        )
        lines.append(
            f"| `{name}` | {int((~known).sum())} | {means.get(0, float('nan')):.2f} "
            f"| {means.get(1, float('nan')):.2f} | {medians.get(0, float('nan')):.2f} "
            f"| {medians.get(1, float('nan')):.2f} | {auc:.3f} |"
        )
    lines.append("")
    return lines


def static_sections() -> list[str]:
    return [
        "## 4. Candidate features",
        "",
        "The candidate allowlist, with source, logic, time boundary, type, "
        "missing-value behaviour and leakage assessment per feature, is "
        "`docs/ml/features.md`. Only raw rows dated on or before the cut-off are "
        "used; customer attributes are drawn once at signup by the generator, so "
        "their stored values are the values at `T`.",
        "",
        "## 5. Task boundary (OD-P5-7)",
        "",
        '`docs/data/dataset.md` section 8 assigns "the feature builder and its '
        'tests" to P5-01, while `TASK_BREAKDOWN.md` makes the shared feature '
        "builder P5-02. Resolved by OD-P5-7: P5-01 owns the snapshot, label and "
        "eligibility validation, this EDA and leakage analysis, the candidate "
        "feature documentation and the limitations; P5-02 owns the shared "
        "Feature_Builder, preprocessing, train/serve parity and missing values.",
        "",
        "## 6. Limitations",
        "",
        "- The data is synthetic (D8). No figure here estimates real-world churn "
        "or model performance (D8 control 7).",
        "- One snapshot only (OD-P5-14): small sample, few positives.",
        "- The generator's churn hazard depends on a latent risk that is never "
        "stored; observed behaviour is a noisy proxy for it, so a model can only "
        "partly recover it.",
        "- Customers who signed up within 30 days of `A` are scored at serving "
        "time but no training customer had so little history (OD-P5-13).",
        "",
    ]


def render(data: TrainingSet, ev: LeakageEvidence, extra: Sequence[str] = ()) -> str:
    lines = [
        "# Churn model: snapshot, label, EDA and leakage report (P5-01)",
        "",
        "Generated by `python -m ml.eda --profile dev` from the development "
        "stores (read-only logins). **All data is synthetic; nothing here "
        "estimates real-world performance.** Sections 1, 2 and 4 to 6 are P5-01; "
        "section 3 uses the shared Feature_Builder of P5-02.",
        "",
        *label_section(data),
        *leakage_section(ev, data),
        *extra,
        *static_sections(),
    ]
    return "\n".join(lines).rstrip("\n") + "\n"


def load_training_set(
    conn: psycopg.Connection[Any], db: Database[dict[str, Any]]
) -> TrainingSet:
    snapshot: Snapshot = read_snapshot(conn)
    facts = read_facts(conn, db, snapshot.snapshot_date, timeout_ms=120_000)
    return build_training_set(snapshot, facts, read_churn_dates(conn))


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="python -m ml.eda")
    parser.add_argument("--profile", choices=("dev", "test"), default="dev")
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    return parser


def main(
    argv: Sequence[str] | None = None, *, env: Mapping[str, str] | None = None
) -> int:
    args = build_parser().parse_args(argv)

    def body() -> int:
        with read_only_stores(args.profile, APP_NAME, env) as (_, conn, db):
            try:
                data = load_training_set(conn, db)
            except DatasetError as exc:
                raise CommandFailure(str(exc)) from None
            evidence = collect_leakage(conn, db, data)
        args.output.parent.mkdir(parents=True, exist_ok=True)
        report = render(data, evidence, feature_section(data))
        args.output.write_bytes(report.encode("utf-8"))
        print(
            f"eligible {len(data.labels)}, positives {data.positives}; "
            f"report written: {args.output.name}"
        )
        return int(ExitCode.OK)

    return run_cli(COMMAND, body)


if __name__ == "__main__":
    raise SystemExit(main())
