# Requirements: Phase 5 churn ML pipeline and prediction integration

## Introduction

Phase 5 trains, evaluates and serves a churn model on the synthetic Phase 3 dataset, and completes P4-08 once `predict_churn` is advertised. It covers P5-01 to P5-10 (36 points) and P4-08 (5 points). The Project Owner approved OD-P5-1 to OD-P5-16 of `docs/phase5/PHASE5_READINESS_REPORT.md` in the Phase 5 master implementation prompt; this spec turns those decisions into testable requirements. Academic supervisor confirmation of the synthetic-data approach (R-12) stays recorded as pending; nothing here claims it.

Fixed facts this spec relies on (read-only inspection, readiness report section 3):

- One snapshot (OD-P5-14): dataset `ds-6f4f387c9517`, seed `20261223`, As_Of_Date `A` = 2026-12-23, Snapshot_Date `T` = 2026-09-24 (`A − 90 days`).
- Eligible at `T`: 1,198 customers, 94 positives (7.85%). Serving at `A`: 1,671 scorable, 329 already churned.
- `churn_predictions` is empty; the Scoring_Role may insert, update and delete only that table.

Contract v1.1.0 (`docs/contracts/mcp-tool-contract.json`, SHA-256 `df6b40b03e8e38a5a1219d6620bf8b7ea0c310bd96fc209a77935f6c1fe4fdf0`) and D1 to D10 do not change. FC-01 to FC-05 stay not approved.

## Glossary

- **Feature_Builder**: the single function in `server/app/ml/features.py` that turns raw facts at a cut-off date into one feature row. Training (at `T`) and serving (at `A`) both call it.
- **Facts_Reader**: `server/app/repositories/features.py`, the read-only query code that loads the raw facts the Feature_Builder needs, filtered at the cut-off date.
- **Feature_Schema**: the ordered, documented feature allowlist (`FEATURES` in `app/ml/features.py`), with a version string.
- **Model_Pipeline**: a fitted scikit-learn `Pipeline` (preprocessing plus estimator) persisted with joblib.
- **Model_Metadata**: the committed JSON file `server/models/churn/<model_version>.json`.
- **Artifact**: `server/.artifacts/churn/<model_version>/model.joblib`, never committed.
- **Active_Model_Version**: the explicit setting `CHURN_MODEL_VERSION`. Unset means no model.
- **Model_Loader**: `server/app/ml/artifact.py`, which validates Model_Metadata and the Artifact before loading.
- **Prediction_Service**: `server/app/services/prediction.py`, behind `predict_churn`.
- **Batch_Scorer**: `server/scripts/score_batch.py`, which writes `churn_predictions`.
- **Rule_V1**: the operational business rule of D7 9.3 (`customer_metrics.rule_churn_risk`).

## Requirement 1: Branch, baseline and records

**User story:** As the Project Owner, I want the work isolated and traceable, so that nothing outside Phase 5 changes.

1. The work SHALL happen on the local branch `feat/phase5-ml`, created from `9486ccb5278c11b33d504981a3704c12bbc752c6` (OD-P5-16). `main`, `feat/phase3-data` and `feat/phase4-mcp-tools` SHALL NOT change.
2. No GitHub operation of any kind (fetch, pull, push, sync, pull request, merge, Actions run) SHALL take place (W-08).
3. The baseline (Quality_Gate counts, `status.ps1 -Verify`, Host database fingerprint, contract SHA-256) SHALL be recorded before any code change.
4. Each task, each checkpoint, P4-08 and the final documentation SHALL end with a local commit. Before each commit the staged diff is reviewed, the tests run, the secret scan reports 0 hits, the contract SHA-256 is confirmed, and no `.env`, dataset file, Artifact or other binary, unrelated file or accidental deletion is staged.
5. No schema change, migration, role or privilege change, password change, dataset regeneration or write to business or activity data SHALL happen, except `churn_predictions` rows written by the Batch_Scorer under Requirement 11.
6. Host users, sessions, refresh tokens and audit records SHALL NOT be modified by any script. Rows the running Host creates during the live checks are reported.
7. No secret SHALL be printed, logged or written to any file.

## Requirement 2: Dependencies (OD-P5-1, OD-P5-11)

1. Runtime dependencies SHALL be exactly `numpy`, `scipy`, `scikit-learn` and `joblib`, pinned in `server/requirements.txt`. Training-only dependencies `pandas` and `matplotlib` SHALL be pinned in `server/requirements-dev.txt`.
2. Each pin SHALL be the newest release at least 14 days old that has `win_amd64` wheels for CPython 3.11 and 3.12. The choice and the skipped releases are recorded.
3. No XGBoost, imbalanced-learn, GPU package or paid service SHALL be added.
4. No module under `server/app/` SHALL import `pandas`, `matplotlib` or the training package `ml` (static test).
5. A clean virtual environment built from `server/requirements.txt` only SHALL import the application, load the active model and answer `predict_churn`.

## Requirement 3: Code layout (OD-P5-2)

1. Shared runtime ML code SHALL live in `server/app/ml/`: Feature_Schema, Feature_Builder, preprocessing, scoring rules and Model_Loader.
2. Training and evaluation entry points SHALL live in the `ml` package at `server/ml/`, run from `server/` as `python -m ml.<module>`. (`server/ml/` is the concrete location of the "`ml/`" entry points of OD-P5-2; a repository-root package would need extra path and tooling changes.)
3. Training, batch scoring and the Prediction_Service SHALL use the same Feature_Builder, Feature_Schema and Model_Pipeline. No second implementation of any feature SHALL exist.
4. `server/ml/` SHALL NOT import `app.services` or the query repositories (the rule that already applies to `scripts/`).

## Requirement 4: Snapshot, label and eligibility (P5-01, D8)

1. The snapshot SHALL be read from `dataset_metadata` (`as_of_date`, `snapshot_date`); the code SHALL check that `snapshot_date = as_of_date − 90 days`.
2. A customer is eligible when `created_at <= T − 30 days` and at least one subscription is active on `T` under the Active_Predicate.
3. `churned_within_90d` = 1 when `churned_at` is in `(T, T + 90 days]`, otherwise 0. Customers churned on or before `T` are excluded.
4. The label code SHALL be the only code that reads `customers.churned_at`, and SHALL NOT pass it to the Feature_Builder.
5. A script SHALL report the eligible count, the positive count and rate, the excluded counts, and the label rate by segment, and the result SHALL equal the readiness inspection (1,198 eligible, 94 positive) for this dataset.

## Requirement 5: EDA and leakage report (P5-01)

1. A script SHALL produce `docs/ml/eda_leakage.md` from the data: class balance, per-feature summaries by label, single-feature ROC-AUC, missing-value counts, and the post-`T` row counts the Facts_Reader excludes.
2. The report SHALL show, with counts, why `customers.status`, `customer_metrics.rule_churn_risk`, final-as-of `customer_metrics` values and `churn_predictions` are excluded, and SHALL list every candidate feature with source, logic, time boundary, type, missing-value behaviour and leakage assessment.
3. The report SHALL state that the data is synthetic and that no figure estimates real-world performance (D8 control 7), and SHALL list the known limitations.
4. The report SHALL record the resolution of the `dataset.md` section 8 versus `TASK_BREAKDOWN.md` disagreement (OD-P5-7): P5-01 owns snapshot, label, eligibility, EDA, leakage analysis and candidate feature documentation; P5-02 owns the Feature_Builder and preprocessing.

## Requirement 6: Feature allowlist and Feature_Builder (P5-02, OD-P5-3, OD-P5-13)

1. Every feature SHALL be computed only from raw rows dated on or before the cut-off date `d`: customer attributes fixed at signup, subscriptions with `start_date <= d`, transactions with UTC date `<= d`, and events with UTC date `<= d`.
2. A subscription's `end_date` or `cancelled_at` later than `d` SHALL be hidden (read as NULL) by the Facts_Reader; it is used only through the Active_Predicate at `d`.
3. The following SHALL never be features or inputs: `customers.status`, `customers.churned_at`, `customer_metrics` (any column), `rule_churn_risk`, `churn_predictions`, labels, customer ids, names, emails, and `billing_update` events with `billing_action = cancelled`.
4. The Feature_Schema SHALL list, per feature: name, source, logic, time boundary, type, missing-value behaviour and leakage assessment. A test SHALL check that the documented allowlist in `docs/ml/features.md` equals the code.
5. Categorical values SHALL be encoded against the fixed contract vocabularies; an unseen value maps to an all-zero one-hot vector.
6. Every eligible non-churned customer SHALL be scorable, including customers with under 30 days of history. Short history is handled the same way at `T` and `A`: windows count what exists, `history_days` and a `short_history` indicator are features, and a feature that can be undefined is missing (NaN) with a missing indicator.
7. The Feature_Builder SHALL be deterministic: the same facts and cut-off give the same row, bit for bit.

## Requirement 7: Preprocessing (P5-02, D8 control 4)

1. Preprocessing SHALL be part of the Model_Pipeline: median imputation with missing indicators and standard scaling for numeric features, one-hot encoding for categorical features.
2. In cross-validation, preprocessing SHALL be fitted inside each training fold only; the final pipeline is fitted on the training split only.
3. The runtime SHALL NOT need pandas: the pipeline takes a `float64` NumPy matrix whose column order is the Feature_Schema order.

## Requirement 8: Models, imbalance and threshold (P5-03, P5-04, OD-P5-4 to OD-P5-6)

1. The split SHALL be stratified 80/20 by customer with seed `20261223`. Model comparison SHALL use stratified 5-fold cross-validation inside the training split only, with the same seed.
2. Candidates: prior-rate baseline (`DummyClassifier(strategy="prior")`), Rule_V1 at `T` as a comparison score, Logistic Regression and Random Forest, each with and without `class_weight="balanced"`. XGBoost is deferred.
3. The primary selection metric SHALL be the mean cross-validated PR-AUC (average precision). Ties within 0.005 go to the simpler model (Logistic Regression before Random Forest, unweighted before weighted).
4. The decision threshold SHALL maximise F1 on the out-of-fold predictions of the selected candidate; ties go to the higher precision, then the higher threshold.
5. Risk bands SHALL be: low when `p < t/2`, medium when `t/2 <= p < t`, high when `p >= t`, where `t` is the threshold. The threshold and both boundaries SHALL be stored in Model_Metadata and read from it at inference.
6. The holdout split SHALL be used once, after selection and threshold choice, for the reported results only.
7. Bands and probabilities SHALL be described as operational categories from a model trained on synthetic data. No calibration claim is made without evidence; the Brier score and a reliability curve are reported as evidence only.

## Requirement 9: Evaluation and feature importance (P5-05, P5-06)

1. A script SHALL produce `docs/ml/evaluation.md` with accuracy, precision, recall, F1, ROC-AUC, PR-AUC and the confusion matrix for every candidate (cross-validation mean and standard deviation) and for the selected model on the holdout, plus bootstrap 95% confidence intervals for the holdout metrics.
2. The report SHALL include ROC and precision-recall curves and a reliability curve as PNG files under `docs/ml/figures/`, produced by the script.
3. Permutation importance (scoring `average_precision`) SHALL be computed on the validation fold of each cross-validation split for the selected candidate and reported as mean and standard deviation per feature in `docs/ml/feature_importance.md`. Logistic Regression coefficients (standardised) are reported as well when Logistic Regression is selected.
4. Every number in these reports SHALL come from the script run; no target is invented. Every report SHALL state that the data is synthetic.
5. Re-running the training command with the same data and seed SHALL reproduce the metrics and the Artifact checksum on the same platform and library versions.

## Requirement 10: Artifact, metadata and loading (P5-07, OD-P5-8, OD-P5-10)

1. Training SHALL write the Artifact (the full fitted Model_Pipeline) to `server/.artifacts/churn/<model_version>/model.joblib`, which git ignores, and the Model_Metadata to `server/models/churn/<model_version>.json`, which is committed.
2. Model_Metadata SHALL hold: `model_version`, `trained_at`, `dataset_version`, `dataset_checksum`, `seed`, `snapshot_date`, `as_of_date`, train and test sizes with positive and negative counts, `feature_schema_version`, the features (name, type, order), a preprocessing description, `model_type`, Python, NumPy, SciPy, scikit-learn and joblib versions, CV metrics, holdout metrics, the confusion matrix, `threshold`, both band boundaries, a feature-importance reference, `artifact_file`, `artifact_sha256` and `synthetic_data: true`.
3. `model_version` SHALL match `^[A-Za-z0-9_.-]{1,64}$`.
4. The Model_Loader SHALL load only the version named by Active_Model_Version, never "the latest". Before loading it SHALL check: metadata schema (strict), `model_version` equal to the setting and to the file name, the artifact path inside the artifact directory, the SHA-256, the Feature_Schema version and feature list equal to the code, the scikit-learn version equal and the NumPy, SciPy and joblib versions equal to the running ones. After loading it SHALL check the object is a `Pipeline` with `predict_proba` and `classes_ == [0, 1]`.
5. On any failure the model SHALL NOT load, `predict_churn` SHALL NOT be advertised, the metadata resource SHALL report `{"status":"not_trained"}`, the churn domain context keeps its no-model wording, and one sanitised log line names the failed check (no path content, no exception text). There is no fallback to another version.

## Requirement 11: Batch scoring (P5-09, OD-P5-9)

1. The Batch_Scorer SHALL write only `datamind_business.churn_predictions`, through the existing Scoring_Role, with no new privilege, migration, reset or delete.
2. It SHALL score every customer with a subscription active at `A`, using the active model, and write `(customer_id, model_version, churn_probability, churn_risk, will_churn, scored_at)`.
3. It SHALL be idempotent: `INSERT ... ON CONFLICT (customer_id, model_version) DO UPDATE ... WHERE` the values differ. A second run changes 0 rows.
4. It SHALL refuse to run unless the business database name matches the profile target, and SHALL run against `datamind_business_test` before the development store.
5. On the development store a limited smoke batch is authorised. The Batch_Scorer SHALL report counts and the model version only, never customer data.

## Requirement 12: Prediction service and `predict_churn` (P5-09, D3)

1. `predict_churn` SHALL accept only `customer_ids` (1 to 50 contract ids); feature payloads are refused by the strict contract model.
2. The Prediction_Service SHALL read `A` from `dataset_metadata`, load the facts at `A` for the requested ids through the Facts_Reader, and score them with the active Model_Pipeline.
3. Unknown ids and ids with no subscription active at `A` SHALL go to `not_found`. Ids are never dropped silently. Duplicate ids are answered once, in first-seen order.
4. `churn_probability` SHALL be rounded to 4 decimal places (half to even); `churn_risk` and `will_churn` (`p >= threshold`) are computed from the rounded value and the Model_Metadata boundaries, so the tool and the Batch_Scorer agree.
5. The output SHALL validate against `PredictChurnOutput` and the frozen contract result schema; `model_version` is the active version.
6. The tool SHALL be registered and advertised only when the model loaded. RBAC stays as D1: ADMIN and DATA_ANALYST may call it; VIEWER is refused.
7. Failures SHALL use the existing contract error mapping (`TOOL_FAILED` with a fixed message); no feature value, probability or customer data appears in a log.

## Requirement 13: Resources and domain context (OD-P5-15)

1. With a model loaded, `datamind://models/churn/metadata` SHALL return the public Model_Metadata (no file paths); without one it SHALL return exactly `{"status":"not_trained"}`. No new resource or URI is added.
2. With a model loaded, `datamind://schema/postgresql` SHALL state that `churn_risk` comes from the model (version named) for customers it scored, and from Rule_V1 otherwise.
3. With a model loaded, the churn domain-context entries SHALL distinguish Rule_V1 from the model and state the synthetic data, the exact model version and the holdout evidence, with no production claim. Without a model the existing wording is unchanged. Matching stays deterministic.
4. With a model loaded, `get_customer_metrics` SHALL take `churn_risk` from `churn_predictions` for the active version (D7) and fall back to Rule_V1 per customer where no prediction exists.

## Requirement 14: Train/serve parity and leakage tests (P5-08, P5-10, Checkpoint B)

1. Serving features for a sample of customers at a date `d` SHALL equal the features the training path builds at `d` (same function, same facts).
2. A test SHALL change and delete rows dated after `T` (subscriptions, transactions, events) on the test stores and assert that the features at `T` do not change (D8 control 3).
3. Tests SHALL cover: Artifact loading and every refusal of Requirement 10.4, the output schema, the probability range, determinism of repeated calls, unknown and churned ids, duplicate ids, band boundaries, and the batch idempotency.
4. Both modes SHALL be tested: without a model (`predict_churn` absent, `UNKNOWN_TOOL` for ADMIN and DATA_ANALYST) and with a model (`predict_churn` advertised with the contract schemas).

## Requirement 15: P4-08 (OD-P5-12)

1. After P5-09 and P5-10 pass, the unchanged Host verifier `npm run contract:verify` against the Python server with the active model SHALL exit 0 with all four tools advertised.
2. `TASK_BREAKDOWN.md` and the progress records SHALL then mark P4-08 Completed. Phase 4 branch history is not rewritten.

## Requirement 16: Final gate, documentation and stop

1. The final gate SHALL run: Quality_Gate (black, flake8, mypy, pytest), the destructive suite with the final-gate marker, the development smoke, `verify_dataset`, `check_consistency`, `status.ps1 -Verify`, health, the contract checksum, and the Host structure check.
2. The documentation SHALL be updated: this spec's `tasks.md`, `TASK_BREAKDOWN.md`, `IMPLEMENTATION_PLAN.md`, `PROGRESS_LOG.md`, `ARCHITECTURE.md` only if it changed in substance, `docs/data/dataset.md` (approved clarifications only), `docs/ml/` (model card, training runbook and reports) and the readiness report with actual outcomes.
3. Expected end state: Phase 5 36/36, P4-08 Completed, 183/306 points (59.8%).
4. Work SHALL stop after the final report. No Phase 6 work.
