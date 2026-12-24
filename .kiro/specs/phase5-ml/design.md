# Design: Phase 5 churn ML pipeline and prediction integration

## 1. Overview

```
             training (python -m ml.train, dev profile, read-only roles)
dataset_metadata ─┐
customers ────────┤  app/repositories/features.py      app/ml/features.py       app/ml/pipeline.py
subscriptions ────┼─▶ read_facts(conn, db, cutoff) ──▶ build_row(facts, d) ──▶ Pipeline(preprocess, model)
transactions ─────┤   (rows dated <= cutoff only)      (Feature_Schema order)        │
activity_events ──┘                                                                  ▼
                                                        server/.artifacts/churn/<v>/model.joblib (ignored)
                                                        server/models/churn/<v>.json (committed)
             serving (same reader, same builder, cutoff = A)
predict_churn ─▶ PredictionService ─▶ FeatureFactsRepository ─▶ build_row ─▶ LoadedModel.score
score_batch  ─▶ read_facts (scoring role) ──────────────────────▶ build_row ─▶ LoadedModel.score ─▶ churn_predictions
```

Labels (`customers.churned_at`) are read only by `server/ml/dataset.py` and never reach `app/`.

## 2. Code layout (OD-P5-2)

| Path | Role | Imports allowed |
|---|---|---|
| `server/app/ml/__init__.py` | package docstring | |
| `server/app/ml/facts.py` | raw-fact dataclasses and the activity accumulator | `app.domain` |
| `server/app/ml/features.py` | Feature_Schema, Feature_Builder, `matrix()` | `app.domain`, `app.ml.facts`, numpy |
| `server/app/ml/pipeline.py` | `build_preprocessor()`, `make_pipeline()` | sklearn, `app.ml.features` |
| `server/app/ml/scoring.py` | rounding, bands, `will_churn` | `app.ml.artifact` types |
| `server/app/ml/artifact.py` | Model_Metadata model, Model_Loader, `sha256_file`, runtime versions | pydantic, joblib, sklearn |
| `server/app/repositories/features.py` | Facts_Reader SQL and MongoDB query; `FeatureFactsRepository` on the runtime pool | psycopg, pymongo, `app.ml.facts` |
| `server/app/services/prediction.py` | Prediction_Service | `app.ml`, features repository, metadata repository |
| `server/app/tools/predict_churn.py` | the MCP tool adapter | `app.models.contract`, `app.services.runtime` |
| `server/ml/` | `dataset.py` (snapshot, eligibility, labels), `eda.py`, `train.py`, `evaluate.py`, `report.py`, `__main__` per entry | `app.ml`, features repository, `scripts._config`, pandas, matplotlib |
| `server/scripts/score_batch.py` | Batch_Scorer | `app.ml`, features repository, `scripts.*` |

`app.repositories.features` is not one of the query repositories of import rule 1, because scripts and `ml` must use the same reader (Requirement 3.3). The import-boundary test gains: rule 9, nothing in `app/` imports `ml`, `pandas` or `matplotlib`; rule 10, `ml/` follows rule 5 (no `app.services`, no query repository).

## 3. Facts_Reader (P5-01, P5-08)

`read_facts(conn, db, cutoff, customer_ids=None, timeout_ms)` runs three PostgreSQL statements in one read-only `REPEATABLE READ` transaction and one MongoDB find, and returns `dict[customer_id, CustomerFacts]` ordered by the numeric id. With `customer_ids` given, every statement filters `id = ANY(%(ids)s)` / `$in`.

```sql
-- customers: attributes fixed at signup (simulate.py draws them once)
SELECT id, created_at, segment, industry, region, seats FROM customers
 WHERE created_at <= %(cutoff)s AND (%(ids)s::text[] IS NULL OR id = ANY(%(ids)s::text[]))
-- subscriptions started on or before the cut-off; later end/cancel dates hidden
SELECT customer_id, id, start_date,
       CASE WHEN end_date < %(cutoff)s THEN end_date END,
       CASE WHEN cancelled_at <= %(cutoff)s THEN cancelled_at END,
       term_months, monthly_price
  FROM subscriptions WHERE start_date <= %(cutoff)s AND (...ids...)
-- transactions before the end of the cut-off day (UTC)
SELECT customer_id, amount, transaction_date, transaction_status FROM transactions
 WHERE transaction_date < %(end)s AND (...ids...)
```

The hiding rule keeps the Active_Predicate at the cut-off exact: an `end_date >= cutoff` or a `cancelled_at > cutoff` both mean "active on the cut-off", which NULL also means. No other use of those columns exists.

MongoDB: `find({"timestamp": {"$lt": end}, ["customer_id": {"$in": ids}]}, {event_type, timestamp, metadata.billing_action, metadata.priority})`, sorted by `customer_id`, `timestamp`, with `max_time_ms`. `billing_update` events whose `billing_action` is `cancelled` are skipped (D8 control 2). The events feed `ActivityFacts` (wraps `status_rules.EventAccumulator` and adds the 90-day downgrade, high-priority ticket and 30-day feature-usage counts).

`FeatureFactsRepository` runs `read_facts` on the runtime pool (`datamind_analytics_ro`, `default_transaction_read_only`) and the runtime MongoDB client (`activity_reader`), mapping driver errors with `pg_error` and `mongo_error`. Scripts and `ml` call `read_facts` with their own connections.

## 4. Feature_Schema (P5-02, OD-P5-3)

`FEATURE_SCHEMA_VERSION = "fs-1"`. All windows are the `status_rules.Windows` of the cut-off `d` (90 and 30 days ending on and including `d`). `sub` is the subscription active on `d` (highest `start_date`, then numeric id).

| # | Name | Kind | Logic | Missing |
|---:|---|---|---|---|
| 1 | `segment` | categorical | `customers.segment` (fixed at signup) | never |
| 2 | `industry` | categorical | `customers.industry` | never |
| 3 | `region` | categorical | `customers.region` | never |
| 4 | `seats` | numeric | `customers.seats` (fixed at signup) | never |
| 5 | `history_days` | numeric | `d − created_at` in days | never |
| 6 | `short_history` | numeric 0/1 | `history_days < 90` | never |
| 7 | `tenure_months` | numeric | `status_rules.tenure_months(created_at, None, d)` | never |
| 8 | `contract_months` | numeric | `sub.term_months` | never for scorable customers |
| 9 | `monthly_price` | numeric | `sub.monthly_price` | never |
| 10 | `days_to_renewal` | numeric | `start_date + term_months` (calendar months) `− d`, at least 0 | never |
| 11 | `purchase_count` | numeric | completed transactions dated `<= d` | never |
| 12 | `total_spending` | numeric | sum of their amounts | never |
| 13 | `failed_payments_90d` | numeric | failed transactions in the 90-day window | never |
| 14 | `failed_payment_share` | numeric | failed / all transactions dated `<= d` | NaN with no transaction |
| 15 | `downgrades_90d` | numeric | `billing_update` `downgraded` events in the 90-day window | never |
| 16 | `support_tickets_90d` | numeric | `support_ticket` events in the 90-day window | never |
| 17 | `high_priority_tickets_90d` | numeric | those with `priority = high` | never |
| 18 | `logins_30d` | numeric | `login` events in the 30-day window | never |
| 19 | `last_login_days` | numeric | `status_rules.last_login_days(d, last_login, created_at)` | never (signup fallback) |
| 20 | `usage_score` | numeric | `status_rules.usage_score` of the 30-day weighted points | never |
| 21 | `feature_usage_30d` | numeric | `feature_usage` events in the 30-day window | never |
| 22 | `days_since_last_activity` | numeric | `d −` latest event date (cancelled billing events excluded) | NaN with no event |

`docs/ml/features.md` holds the full allowlist with source, time boundary and leakage assessment per feature; a test parses its table and compares it with `FEATURES`. `days_to_renewal` is legitimate: the renewal date follows from the start date and term of a subscription that started on or before `d`, both known at `d`.

Categorical values are encoded as the index in the fixed vocabulary (`CUSTOMER_FILTER_VALUES`); the preprocessor one-hot encodes those indices with the fixed category list and `handle_unknown="ignore"`, and the builder maps a value outside the vocabulary to `-1` (all-zero vector). `matrix(rows)` returns a `float64` array in schema order; no pandas.

## 5. Preprocessing and models (P5-02 to P5-04)

```
Pipeline([
  ("pre", ColumnTransformer([
      ("num", Pipeline([("impute", SimpleImputer(strategy="median", add_indicator=True)),
                        ("scale", StandardScaler())]), numeric_indices),
      ("cat", OneHotEncoder(categories=[...fixed index lists...], handle_unknown="ignore",
                            sparse_output=False), categorical_indices)])),
  ("model", estimator)])
```

| Candidate | Estimator |
|---|---|
| `prior` | `DummyClassifier(strategy="prior")` |
| `rule_v1` | not fitted; `status_rules.rule_v1` at `T` from the same facts, scored high 1.0, medium 0.5, low 0.0 |
| `lr` | `LogisticRegression(max_iter=2000, C=1.0)` |
| `lr_balanced` | the same with `class_weight="balanced"` |
| `rf` | `RandomForestClassifier(n_estimators=300, min_samples_leaf=5, max_features="sqrt", random_state=seed, n_jobs=1)` |
| `rf_balanced` | the same with `class_weight="balanced_subsample"` |

Split: `train_test_split(test_size=0.2, stratify=y, random_state=20261223)`. CV: `StratifiedKFold(5, shuffle=True, random_state=20261223)` on the training split; every fold clones and fits the full pipeline (D8 control 4). Out-of-fold probabilities are kept per candidate. Selection, threshold and bands follow Requirement 8.3 to 8.5. Probabilities are rounded to 4 decimals before thresholding everywhere (training reports, the tool and the Batch_Scorer share `app.ml.scoring`), and the stored threshold and medium boundary are 4-decimal values. The final pipeline is refitted on the full training split; the holdout is scored once.

Model version: `churn-<candidate>-<dataset_version>-v1`, for example `churn-lr-ds-6f4f387c9517-v1`.

## 6. Evaluation and importance (P5-05, P5-06)

`ml.train` writes:

- `docs/ml/evaluation.md`: CV table (mean and standard deviation of PR-AUC, ROC-AUC, and accuracy, precision, recall, F1 at each candidate's own OOF-F1 threshold), the selection decision, threshold and bands, holdout metrics with bootstrap 95% intervals (2,000 resamples, seed), the confusion matrix, the Brier score, Rule_V1 and prior comparison on the same holdout, and the limitations.
- `docs/ml/figures/roc.svg`, `pr.svg`, `reliability.svg` (SVG text, fixed `svg.hashsalt` and no date metadata, so reruns are byte-stable).
- `docs/ml/feature_importance.md`: permutation importance per feature (mean and standard deviation over the 5 validation folds, 10 repeats each) and, for Logistic Regression, the standardised coefficients of the final model.

## 7. Artifact and Model_Loader (P5-07, OD-P5-8, OD-P5-10)

Model_Metadata is a strict, frozen pydantic model (`extra="forbid"`). `artifact_file` is the bare name `model.joblib`. The Model_Loader:

1. Reads `settings.churn_model_version` (env `CHURN_MODEL_VERSION`); unset means no model and no log noise.
2. Validates the version pattern, reads `<models_dir>/<version>.json`, validates it, and checks `model_version` equals the setting.
3. Resolves `<artifacts_dir>/<version>/<artifact_file>`, checks it stays inside `artifacts_dir`, and compares its SHA-256 with `artifact_sha256`.
4. Checks `feature_schema_version` and the feature names, kinds and order against the code, and the library versions (scikit-learn exact; NumPy, SciPy, joblib exact).
5. `joblib.load`, then checks `isinstance(obj, Pipeline)`, `hasattr(obj, "predict_proba")`, `list(obj.classes_) == [0, 1]`.

Any failure raises `ModelLoadError(reason)` with a fixed reason word (`metadata_missing`, `metadata_invalid`, `version_mismatch`, `artifact_missing`, `checksum_mismatch`, `schema_mismatch`, `library_mismatch`, `artifact_invalid`). `build_tool_services` catches it, logs `Churn model not loaded: <reason>` once, and continues without a model. Joblib loading executes pickle code, so only an artifact whose SHA-256 matches the committed metadata is ever opened.

Settings gain `churn_model_version` (optional, pattern-checked), `churn_model_dir` (default `<server>/models/churn`) and `churn_artifact_dir` (default `<server>/.artifacts/churn`). The development run passes `CHURN_MODEL_VERSION` in the process environment; `server/.env` is not edited.

## 8. Serving (P5-08, P5-09)

`ToolServices` gains `prediction: PredictionService | None` and `prediction_available`. `register_tools` registers `predict_churn` only when `services.prediction_available` is true. `REGISTERED_TOOLS` stays the three base tools; `MODEL_TOOLS = ("predict_churn",)`; `advertised_tools(services)` returns the list for tests.

`PredictionService.predict(ids)`:

1. Deduplicate in first-seen order.
2. `info = metadata.get_dataset_info()`; `facts = repo.load(info.as_of_date, ids)`.
3. Scorable = facts with a subscription active at `A`; everything else goes to `not_found` in request order.
4. `rows = [build_row(f, A)]`, `p = model.predict_proba(matrix(rows))[:, 1]`, then `app.ml.scoring.score(p)` for rounding, band and `will_churn`.
5. Return `PredictChurnOutput(model_version, predictions, not_found)`.

The per-call budget is `call_budget_s` plus two statements (five statements per call). When a model loads, `CustomerService` receives `active_model_version`, so `get_customer_metrics` reads model bands where `churn_predictions` has a row (D7), Rule_V1 elsewhere.

## 9. Resources and domain context (OD-P5-15)

- `read_model_metadata`: `MODEL_METADATA_NOT_TRAINED` without a model; with one, `json.dumps(public_metadata, sort_keys=True, separators=(",", ":"))` where the public view drops nothing but paths (it holds none) and adds `"status": "active"`.
- `render_postgres_schema(info, model=None)`: with a model the source line reads "Active `churn_risk` source: `model` (`<version>`, trained on synthetic data) for customers it scored; Rule_V1 otherwise."
- Domain context: `app/domain_context/churn_model.json` holds model-state variants of `CTX-CHURN-01`, `CTX-CHURN-02` and `CTX-CHURN-04` with `{model_version}`, `{threshold}`, `{medium_from}`, `{holdout_pr_auc}`, `{holdout_roc_auc}`, `{prior_pr_auc}`, `{test_size}`, `{test_positives}` placeholders. `DomainContextIndex.load(model=facts)` replaces those entries by id after filling the placeholders with `str.format_map` on a fixed dict of formatted numbers; without a model the variants are ignored. Both files are validated at start-up.

## 10. Batch_Scorer (P5-09, OD-P5-9)

```
python -m scripts.score_batch --profile test|dev --model-version <v> [--limit N] [--dry-run]
```

1. Load credentials; connect as `scoring` (business) and `mongo_reader`; check the database names against the profile (`assert_business_target`).
2. Load the model with the same Model_Loader (setting from `--model-version`).
3. `read_facts(conn, db, A)`; keep scorable customers in id order; apply `--limit`.
4. Upsert with `INSERT ... ON CONFLICT (customer_id, model_version) DO UPDATE SET ... WHERE (churn_predictions.churn_probability, churn_risk, will_churn) IS DISTINCT FROM (EXCLUDED...)`, `scored_at` set to the transaction time only when values change.
5. Print: profile, model version, scorable count, rows inserted, rows updated, rows unchanged. Never ids or values.

## 11. Tests

| Area | Tests (no database unless marked) |
|---|---|
| Feature_Builder | each feature on hand-built facts, short history, missing values, vocabulary encoding, determinism, docs table equals code |
| Facts_Reader | SQL text has the cut-off filters and the hiding rule; the Mongo filter; `cancelled` skipped |
| Pipeline | fits on synthetic rows; no pandas import in `app` (AST and subprocess `sys.modules`) |
| Scoring | rounding half to even, band edges at exactly `t/2` and `t`, `will_churn` |
| Model_Loader | every refusal reason, success on a tiny trained artifact in `tmp_path` |
| Prediction_Service | unknown, churned, duplicates, order, schema, range, determinism |
| MCP | both modes: tools list, schemas against the contract, RBAC matrix, metadata resource, domain context |
| Label code | eligibility and label on hand-built rows |
| Integration (destructive, test stores) | parity of serving and training features; post-`T` mutation invariance; Batch_Scorer idempotency and target refusal |

## 12. Risks

| Risk | Handling |
|---|---|
| 94 positives, about 19 in the holdout | bootstrap intervals; CV mean and spread reported; no claim beyond the synthetic data |
| Library drift breaks pickles | exact version checks before loading; no fallback |
| Pickle execution | only the checksum-verified artifact named by the setting is opened |
| Short-history customers at `A` are outside the training range | `history_days` and `short_history` features; documented limitation |
| Rule_V1 and model bands mixed in `get_customer_metrics` | per-customer source stays internal (FC-01); schema resource and domain context explain it |
