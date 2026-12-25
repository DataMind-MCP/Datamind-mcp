# Phase 5 readiness report: churn ML pipeline and prediction integration

- Date: 2026-12-24 (local, UTC+05:00).
- Branch read: `feat/phase4-mcp-tools` at `9486ccb`. `main` `1922ef6` and `feat/phase3-data` `577cc8d` unchanged.
- Type: planning and readiness assessment only. No code, test, configuration, dependency, dataset, database, contract or task status was changed. No model was trained. `predict_churn` is not registered. No GitHub operation. This file is the only file added (uncommitted).
- Labels used below: **[Confirmed]** = stated in an approved document or measured from the repository or data; **[Recommendation]** = my proposal; **[Assumption]** = not documented, needs confirmation.

## 1. Sources read

| Source | Used for |
|---|---|
| `TASK_BREAKDOWN.md` Phase 5 table and acceptance checks; P4-08, P6-16, P7-02, P7-04, P7-06 rows | Task ids, points, dependencies, acceptance |
| `IMPLEMENTATION_PLAN.md` Phase 5 section, W-07/W-08 | Steps, files, deliverable, acceptance, verification |
| `CONTRACT_DECISIONS.md` D3, D4, D7 9.3, D8, D9, D10, FC-01, FC-04 | Binding behaviour of the model, tool, resource, label and leakage controls |
| `docs/contracts/mcp-tool-contract.json` v1.1.0 (`predict_churn`), `docs/contracts/README.md` | Wire shape that P5-09 must produce |
| `ARCHITECTURE.md` section 8 | Planned ML flow |
| `prd.md` FR-07, 5.3, 13.2, Screen 5 | Features, candidate models, metrics, prediction output, risk thresholds |
| `docs/data/dataset.md` sections 5.4, 7, 8, 12; `docs/data/data-dictionary.md` sections 4.4, 4.5, 4.6, 8 to 11 | Label, leakage controls, realised figures, `customer_metrics`, `churn_predictions` |
| `server/app/domain/status_rules.py`, `sql_fragments.py`, repositories, services, `app/models/contract.py`, `app/tools/__init__.py`, Phase 4 tests | Reusable as-of logic and the integration points |
| `server/migrations/postgresql/0002_table_privileges.sql`, `server/.env.scripts` (variable names only) | Scoring role and its credentials |
| `host/src/domain/analytics/analytics.schemas.ts`, `host/tools/contract/verifyContract.ts` | Host-side `predict_churn` validation and the P4-08 verifier checks |
| `.kiro/specs/phase4-mcp-tools/*`, `PROGRESS_LOG.md` | Phase 4 state and evidence |
| Read-only aggregate queries on the development stores (section 3) | Dataset readiness |

There is no Phase 5 Kiro spec yet. `ml/`, `server/app/ml/` and `docs/ml/` do not exist.

## 2. Phase 5 scope

### 2.1 Task matrix [Confirmed, `TASK_BREAKDOWN.md`]

Phase 5 has 10 tasks and 36 points.

| ID | Task | Pts | Depends on | Acceptance check (as documented) |
|---|---|---:|---|---|
| P5-01 | Snapshot, label, EDA and leakage report (D8) | 3 | P3-07 | P5-01 to P5-07 (shared text): "Snapshot, label and leakage rules follow D8. The split is reproducible. Every metric, threshold and feature-importance value is produced by a script. The metadata JSON holds version, training date, library versions, dataset version and checksum, feature list, thresholds and metrics. The report says the data is synthetic." |
| P5-02 | Shared preprocessing and feature builder (training and serving) | 5 | P5-01 | as P5-01 |
| P5-03 | Baseline, Logistic Regression, Random Forest, optional XGBoost | 5 | P5-02 | as P5-01 |
| P5-04 | Class-imbalance experiments and threshold selection | 3 | P5-03 | as P5-01 |
| P5-05 | Evaluation report: metrics, confusion matrix, ROC and PR curves | 3 | P5-04 | as P5-01 |
| P5-06 | Feature importance analysis | 3 | P5-03 | as P5-01 |
| P5-07 | Versioned model artifact and metadata JSON | 3 | P5-05, P5-06 | as P5-01 |
| P5-08 | Serving feature extraction at the as-of date from approved data | 3 | P3-09, P3-10, P5-02 | "Serving features for a sample of customers equal the training-pipeline features at the same as-of date. A test changes post-T rows and confirms the features do not move." |
| P5-09 | Prediction service, `predict_churn` (ids only) and batch scoring into `churn_predictions` | 5 | P4-01, P5-07, P5-08 | "`predict_churn` accepts ids only. Unknown and already-churned ids go to `not_found`. Bands and threshold come from metadata. Batch scoring fills `churn_predictions` with the artifact's version. The tool is advertised only when the artifact loads." |
| P5-10 | ML and prediction tests | 3 | P5-09 | "Tests cover artifact loading, the output schema, probability range, determinism and unknown ids." |

Related tasks outside Phase 5:
- **P4-08** (5 points, Blocked): "`npm run contract:verify -- --url http://localhost:8000/mcp` exits 0, with all four tools advertised." It depends on P4-07 (done) and P5-09.
- **Later tasks that wait for P5-09 or P5-05:** P6-04 churn routes, P6-16 (Churn Prediction screen), P7-02, P7-04 and P7-06 (P5-05).

Plan-level acceptance [Confirmed, `IMPLEMENTATION_PLAN.md`]:
- No hand-written metric.
- The leakage test passes.
- The full `contract:verify` exits 0 (P4-08).
- Verification: a rerunnable training command with a fixed seed and as-of date, an artifact-load test, and the Host verifier.
- Planned files: `ml/**`, `server/app/ml/**`, `server/app/services/prediction.py`, `server/app/tools/predict_churn.py`, `docs/ml/**`.

### 2.2 Readiness

| ID | Ready now? | Needs a decision first | Uses the Phase 3 dataset |
|---|---|---|---|
| P5-01 | **Ready** (P3-07 Completed) | OD-P5-1 (dependencies), OD-P5-2 (code layout), OD-P5-7 (scope split with P5-02) | Yes (both stores, read-only) |
| P5-02 | After P5-01 | OD-P5-1, OD-P5-3 (feature list) | Yes |
| P5-03 | After P5-02 | OD-P5-1, OD-P5-4 (XGBoost), OD-P5-5 (selection metric) | Yes, through the features |
| P5-04 | After P5-03 | OD-P5-5, OD-P5-6 (threshold and band rule) | Yes |
| P5-05 | After P5-04 | OD-P5-1 (plotting library) | Yes |
| P5-06 | After P5-03 (in parallel with P5-04 and P5-05) | none beyond P5-03 | Yes |
| P5-07 | After P5-05 and P5-06 | OD-P5-8 (artifact location and version format) | Records `ds-6f4f387c9517` |
| P5-08 | After P5-02 (P3-09 and P3-10 are done; can run in parallel with P5-03 to P5-07) | none beyond P5-02 | Yes, at the as-of date |
| P5-09 | After P5-07 and P5-08 (P4-01 done) | OD-P5-9 (writes to `churn_predictions`), OD-P5-10 (active model selection), OD-P5-11 (runtime dependencies) | Yes (read), and writes `churn_predictions` |
| P5-10 | After P5-09 | none | Yes |
| P4-08 | After P5-09 | OD-P5-12 (complete it inside the Phase 5 cycle) | Through the verifier |

Before P5-09, P5-01, P5-02, P5-03, P5-04, P5-05, P5-06, P5-07 and P5-08 must be Completed, which is every Phase 5 task except P5-10.

### 2.3 Dependency graph

```mermaid
flowchart LR
  P307[P3-07 done] --> P501[P5-01 snapshot, label, EDA, leakage]
  P501 --> P502[P5-02 feature builder + preprocessing]
  P502 --> P503[P5-03 baseline, LR, RF, opt. XGBoost]
  P503 --> P504[P5-04 imbalance + threshold]
  P504 --> P505[P5-05 evaluation report]
  P503 --> P506[P5-06 feature importance]
  P505 --> P507[P5-07 artifact + metadata JSON]
  P506 --> P507
  P309[P3-09 done] --> P508[P5-08 serving features at A]
  P310[P3-10 done] --> P508
  P502 --> P508
  P401[P4-01 done] --> P509[P5-09 predict_churn + batch scoring]
  P507 --> P509
  P508 --> P509
  P509 --> P510[P5-10 ML and prediction tests]
  P509 --> P408[P4-08 full contract:verify]
  P509 --> P616[P6-16, P6-04 churn routes, P7-02, P7-04]
  P505 --> P706[P7-06]
```

Points: if all ten tasks are Completed, Phase 5 adds 36 points (142 to 178, 58.2%). Completing P4-08 too adds 5 more (183, 59.8%).

## 3. Dataset readiness (read-only inspection, 2026-12-24)

Queries ran as `datamind_analytics_ro` (session read-only `on`) and `activity_reader`. Only aggregates were printed. Nothing was written, reset or regenerated.

### 3.1 Identity and size [Confirmed]

| Item | Value |
|---|---|
| Dataset version | `ds-6f4f387c9517` (checksum `6f4f387c...bbae5`, verified by `verify_dataset` 5 PASS at the Phase 4 final gate) |
| Generator | `datamind-gen-1.0.0+hist24+rng-mt19937-gb-sha256sub-v1`, seed `20261223` |
| As-of date `A` / snapshot `T` | 2026-12-23 / 2026-09-24 (`dataset_metadata.snapshot_date`, equal to A − 90 days) |
| Rows | 2,000 customers, 6,870 subscriptions, 15,260 transactions, 395,311 events, 2,000 `customer_metrics` rows (all dated A), 0 `churn_predictions` |

### 3.2 Label and eligibility (D8)

| Item | Value |
|---|---|
| Eligible at T (signed up on or before T − 30 days and a subscription active on T) | **1,198** |
| `churned_within_90d = 1` | **94 (7.85%)**, inside the 6 to 12% design target; equals `dataset.md` section 12 |
| Excluded: churned on or before T | 219 |
| Excluded: signed up after T − 30 days | 583 |
| Signed up early enough and not churned by T, but no active subscription at T | 0 (no ambiguous case) |
| Label rate by segment | starter 65/623 (10.4%), growth 27/427 (6.3%), enterprise 2/148 (1.4%) |
| Label rate by region | north_america 42/485, europe 30/373, apac 13/239, middle_east 9/101 |
| Label rate by industry | between 6/133 (healthcare) and 17/201 (fintech) |

The total churned share at A is 16.45%, below the 20 to 35% design target (`dataset.md` open point 3; tuning belongs to P5-01 and would change `GENERATOR_VERSION`).

### 3.3 Feature availability at T (eligible population)

| Signal | Availability |
|---|---|
| Events on or before T | all 1,198 customers have events |
| A login on or before T | all 1,198 (no fallback to signup needed at T) |
| No login in the 30 days before T | 29 customers |
| At least one support ticket in the 90 days before T | 1,017 customers |
| Transactions on or before T / after T | 9,239 / 3,409 (the 3,409 must be excluded) |
| Failed payments in the 30 days before T | 61 |
| Subscription active at T (type, term) | annual/12: 657; monthly/1: 358; multi_year/24: 114; multi_year/36: 69 |
| Events of eligible customers dated after T | **92,280** (must be excluded, D8 control 1) |
| `cancelled` billing events on or before T for eligible customers | 0 |
| PRD FR-07 example features | purchase count, total spending, days since last activity, login frequency, support requests, subscription type and segment are all derivable from rows dated on or before T |

Missing values:
- At T: nothing is structurally missing for the eligible population.
- At A: `customer_metrics.last_login_date` is NULL for 31 customers (`last_login_days` falls back to signup by rule).
- Serving must handle a customer with no login, and the feature builder must apply the same fallback at T and at A.

### 3.4 Leakage findings

1. **`customer_metrics` cannot be used for training features.** Every row is materialised at A (2026-12-23), after the label window (T, T + 90 days]. Its values include post-T behaviour. Training features must be recomputed from raw rows dated on or before T. The pure, as-of-parameterised functions in `server/app/domain/status_rules.py` (`last_login_days`, `tenure_months`, `usage_score`, `login_frequency`, `is_active_on`, `monthly_spend`, `contract_months`) make "same code at T and at A" possible. [Confirmed]
2. **`customers.status` at A leaks the label completely:** status × label among the eligible is churned/1 = 94, active/0 = 1,039, at_risk/0 = 65. D8 control 2 already excludes `status`. [Confirmed]
3. **`rule_churn_risk` at A leaks strongly:** `high` holds 66 of the 94 positives (66 of 118 high), and `low` holds none. D8 control 2 excludes it. [Confirmed]
4. **`churned_at`, `churn_predictions` and `cancelled` billing events** are excluded by D8. None of the eligible customers has a cancellation on or before T. [Confirmed]
5. **Post-T rows:** 92,280 events and 3,409 transactions of eligible customers are dated after T. D8 control 3 requires a test that changes or deletes them and shows the features are unchanged. [Confirmed]
6. **Segment is a strong but legitimate feature** (starter 10.4% against enterprise 1.4%). It is known at T, so this is not leakage. P5-01 should still report single-feature predictiveness (D8 "statistical checks"). [Confirmed data / Recommendation]
7. **The latent generator risk is never stored** (D8 control 6, enforced in Phase 3). [Confirmed]

### 3.5 Training versus inference consistency

- **Training:** features at T for the 1,198 eligible customers, with labels.
- **Serving** (`predict_churn` and batch scoring): features at A, from the same builder, for customers with a subscription active at A. That is 1,671 customers; the other 329 are already churned and go to `not_found` (D3). [Confirmed]
- **Gap to close in P5-08:** the eligibility rules differ. Training requires 30 days of history before T. D3 sets no history rule for serving, so a customer who signed up shortly before A is scorable but has a short history. **[Open: OD-P5-13]**

### 3.6 Is the dataset sufficient for a reproducible pipeline?

**Yes, with stated limits.**
- **Reproducible:** the dataset, the label and the eligible population are deterministic. The seed, as-of date and checksum are recorded, and the data can be regenerated byte-identically.
- **Small:**
  - 1,198 labelled customers with 94 positives.
  - A 60/20/20 split leaves about 240 test customers and about 19 positives.
  - Test metrics will therefore have wide uncertainty.
  - Recall moves by about 5 percentage points per misclassified positive.
- **Single snapshot:** D8 defines one snapshot T, so the data cannot simply be enlarged with rolling snapshots without a new decision (OD-P5-14).
- **Synthetic:** metrics describe the generator, not real customers (D8 control 7). [Confirmed limits; the uncertainty statement is arithmetic on the counts]

## 4. Recommended ML architecture [Recommendation, within D3/D8 and the PRD]

```mermaid
flowchart LR
  subgraph Read-only stores
    PG[(datamind_business)]
    MG[(datamind_activity)]
  end
  PG & MG --> FX["server/app/ml/facts.py: raw facts dated <= as_of (new read-only repository queries)"]
  FX --> FB["server/app/ml/features.py: build_features(facts, as_of) using status_rules"]
  FB -->|as_of = T| TR["ml/train.py: snapshot, label, split, preprocessing, models, CV, threshold"]
  TR --> EV["ml/evaluate.py: one test evaluation, curves, importance"]
  EV --> AR["model artifact (git-ignored) + metadata JSON (committed)"]
  FB -->|as_of = A| SV["server/app/services/prediction.py"]
  AR --> SV
  SV --> TOOL["predict_churn (registered only when the artifact loads)"]
  SV --> BATCH["scripts.score_batch -> churn_predictions (scoring role)"]
  AR --> RES["datamind://models/churn/metadata"]
```

| Concern | Recommendation | Basis |
|---|---|---|
| Libraries | `numpy`, `pandas`, `scikit-learn` (includes `joblib`) for training and inference; `matplotlib` for the ROC and PR figures (P5-05); XGBoost deferred (OD-P5-4). Versions with Python 3.11 and 3.12 Windows wheels, each older than 14 days (existing policy). | PRD 5.3 lists Pandas, NumPy, Scikit-learn, optional XGBoost; none is installed today (checked) |
| Code layout | `server/app/ml/` (facts, features, artifact loader, shared by training and serving); `ml/` top level for training and evaluation commands that import the server package; `docs/ml/` for reports. Run as `python -m ml.train` with `server/` on the path, or place the training package under `server/` (OD-P5-2). | D8 and plan file lists |
| Facts | One read-only module per store, returning per-customer raw facts with `as_of` bound as a parameter in every query (D8 control 1). Training uses `datamind_analytics_ro` and `activity_reader`; batch scoring uses `datamind_scoring` (already holds SELECT on every business table and INSERT, UPDATE and DELETE on `churn_predictions` only, `0002_table_privileges.sql`) plus `activity_reader`. No privilege change is needed. | D9, migration 0002 |
| Features (candidate list, OD-P5-3) | At `as_of`: `segment`, `industry`, `region` (one-hot); `seats`; `tenure_months`; `contract_months`; `subscription_type` at `as_of`; `monthly_price`; `purchase_count` and `total_spending` up to `as_of`; `failed_payments_30d`; `downgrades_30d` (non-cancel billing actions only); `support_tickets_90d`; `login_30` and `login_frequency`; `last_login_days`; `usage_score` (30-day window); `days_since_last_activity`. Excluded by name: `status`, `churned_at`, `rule_churn_risk`, `churn_predictions`, `cancelled` events, anything dated after `as_of`. | PRD FR-07 list, D8 |
| Split | Customer-level stratified split with a fixed seed: train/validation/test, or train+validation with stratified k-fold CV for selection plus one held-out test. With 94 positives, prefer 5-fold stratified CV on 80% for selection and threshold, then one evaluation on the 20% test split. | D8 controls 4 and 5 |
| Preprocessing | One scikit-learn `Pipeline` (`ColumnTransformer`: one-hot for categoricals, standard scaling for numerics in LR), fitted on training data only and serialised with the model. | D8 control 4 |
| Models | Baseline (prior or majority class, and Rule_V1 as an operational comparison computed at T), Logistic Regression, Random Forest, optional XGBoost. Fixed `random_state`; `n_jobs=1` for determinism. | PRD FR-07, P5-03 |
| Imbalance | `class_weight="balanced"` against no weighting, compared on validation (P5-04). Resampling such as SMOTE would need a new package (`imbalanced-learn`), so not proposed. | P5-04 |
| Threshold and bands | Decision threshold chosen on validation (CV out-of-fold predictions) by a documented rule (OD-P5-6). Bands `low`, `medium` and `high` are probability cut points chosen on validation by a documented rule and stored in the metadata. | D3, D8 control 5, PRD "documented, configurable thresholds based on model evaluation" |
| Calibration | Probabilities are returned to users, so report a reliability check (Brier score, calibration curve). Calibrate Random Forest with `CalibratedClassifierCV` inside CV if selected. | Recommendation (the PRD and D3 do not require calibration) |
| Selection | One primary metric fixed before training (OD-P5-5), applied on validation only. | D8 control 5 |
| Artifact | `joblib` file of the fitted pipeline, git-ignored (`*.joblib` is already ignored), in `server/data/models/<model_version>/` (already ignored), rebuilt by the training command. The metadata JSON holds its SHA-256, and the loader refuses a file whose hash differs (protects against swapped pickles). | D8 technical implications |
| Metadata JSON (committed) | `model_version`, `training_date`, `algorithm`, `library_versions` (python, numpy, pandas, scikit-learn), `dataset_version`, `dataset_checksum`, `generator_version`, `seed`, `as_of_date`, `snapshot_date`, `horizon_days`, `feature_list` (ordered, with types), `excluded_sources`, `split` (seed, sizes, positives), `threshold`, `risk_bands`, `metrics` (validation and test, copied from script output), `artifact_sha256`, `synthetic_data: true`. | P5-07 acceptance, D4, D8 |
| `model_version` | At most 64 characters, for example `churn-lr-ds-6f4f387c9517-1` (algorithm, dataset version, sequence). | Contract and `churn_predictions` check |
| Reproducibility | Fixed seeds everywhere, `n_jobs=1`, sorted inputs (customers by numeric id), pinned versions. The test requires identical metrics and predictions on a re-run; byte-identical pickles are not promised across library versions. | D8, plan verification |
| Hardware | CPU only. The machine has an Intel i5-8250U and 15.9 GB RAM. Training on 1,198 rows takes seconds to minutes. No GPU, AWS or paid service. | Measured |

## 5. Evaluation requirements

Required metrics [Confirmed]:
- PRD FR-07 and 13.2: accuracy, precision, recall, F1, ROC-AUC, confusion matrix.
- P5-05: ROC **and PR** curves.
- P5-06: feature importance.
- P5-07: metrics copied into the metadata JSON.
- "Do not claim performance before running experiments" (PRD 13.2). Every figure comes from script output (P5-01 to P5-07).
- No document defines a target value for any metric, so none is proposed here.

Why accuracy alone misleads: with 7.85% positives, a model that predicts "no churn" for everyone scores about 92% accuracy and finds no churner. Accuracy is therefore reported but never used for selection.

Proposed handling [Recommendation]:

| Need | Plan |
|---|---|
| Precision, recall, F1 | At the chosen threshold, on the test split once; also per fold on validation |
| ROC-AUC and PR-AUC (average precision) | PR-AUC is the more informative ranking metric under imbalance; the PR curve is required by P5-05 anyway |
| Confusion matrix | At the chosen threshold, test split |
| Class imbalance | Class weighting compared on validation; stratified splits; the prevalence is stated beside every PR figure |
| Threshold selection | On out-of-fold validation predictions only (D8 control 5), by the rule of OD-P5-6 |
| Calibration | Brier score and a reliability plot; calibrated model if it improves Brier on validation |
| Uncertainty | Bootstrap confidence intervals on test metrics, because about 19 test positives make point estimates unstable |
| Baselines | Prior-rate classifier and Rule_V1 at T (an operational comparison, not an ML model) |

## 6. P5-09 and the P4-08 dependency

### 6.1 What P5-09 requires [Confirmed unless marked]

| Requirement | Source |
|---|---|
| Arguments exactly `{"customer_ids": [...]}`, 1 to 50 ids matching `^[A-Za-z0-9_-]{1,64}$`; any other key refused with `INVALID_TOOL_ARGUMENTS` | D3, contract; `PredictChurnArgs` exists (P4-01) |
| Python loads features itself with the same feature builder as training | D3, D8 |
| Output `model_version` (1 to 64), `predictions[]` of `customer_id`, `churn_probability` (0 to 1), `churn_risk` (`low`/`medium`/`high`), `will_churn`; `not_found[]` | Contract; `PredictChurnOutput` exists |
| Unknown ids and customers already churned at the as-of date go to `not_found`, never dropped | D3 |
| Bands and threshold from the metadata file, not code constants | D3, P5-09 acceptance |
| `model_version` equals the metadata version | D3 |
| Batch scoring fills `churn_predictions` with the artifact's version (`numeric(5,4)` probability, `scored_at`) | P5-09 acceptance, data dictionary 4.5 |
| The tool is advertised only when the artifact loads; no placeholder or fixed-formula predictions | D3, P5-09 acceptance |
| RBAC: ADMIN and DATA_ANALYST only (`TOOL_PERMISSIONS` already lists it); VIEWER gets `FORBIDDEN_ROLE` | D1; `app/security/rbac.py` |
| Model metadata resource: after training, version, date, algorithm, features, thresholds, dataset version, `synthetic_data: true` and metrics from the evaluation output | D4 |

### 6.2 How readiness is communicated

- `tools/list` advertises `predict_churn` only after the artifact loads and its SHA-256 matches the metadata. [Recommendation for the check; advertise-on-load is Confirmed]
- The Host already filters discovery to advertised tools and hides missing ones (`StreamableHttpMcpClient.discoverTools`). No Host change is needed.
- `datamind://models/churn/metadata` switches from `{"status":"not_trained"}` to the metadata JSON. The D4 rules for the content are Confirmed; the exact JSON key list is OD-P5-8.
- Later: REST `/churn/model-metrics` and `503 MODEL_UNAVAILABLE` (D10, Phase 6).

### 6.3 Registering `predict_churn` without changing the frozen contract

- The wire shape is fixed by `PredictChurnArgs` and `PredictChurnOutput` in `app/models/contract.py`, which already match the contract (P4-01 tests). The tool module adds the same `readOnlyHint`, contract description and `outputSchema` pattern as the Phase 4 tools. The contract JSON, D1 to D10 and the Host stay unchanged.
- `register_tools` would register `predict_churn` conditionally, only when the prediction service has a loaded model. `ToolServicesPort` gains `predict_churn`.
- **Phase 4 tests that encode "not registered" must become mode-aware, not deleted:**
  - `test_mcp_transport.py` (exact tool list);
  - `test_tool_schemas.py` (three tools);
  - `test_mcp_rbac_matrix.py` (`UNKNOWN_TOOL` for ADMIN and DATA_ANALYST);
  - `test_mcp_boundary.py` (UI-7).
  - The no-model case must keep today's behaviour (UI-7), and a model-present case adds the four-tool expectations. [Recommendation]
- The domain-context `churn` entries `CTX-CHURN-01` and `CTX-CHURN-02` ("No trained churn model is available in this version") and the PostgreSQL schema resource line "Active `churn_risk` source: `rule`" must be updated, with a `version` bump, when a model becomes active. [Confirmed need; wording is a decision]
- With a promoted model and batch scores, D7 makes the effective `churn_risk` come from `churn_predictions` (the Phase 3 repository already joins on `active_model_version`). `churn_risk_source` stays off the wire (FC-01 not approved). How the active model version is configured is not documented: OD-P5-10.

### 6.4 Evidence needed to unblock P4-08

Run against the server with the trained model loaded and the development stores:
- `npm run contract:verify -- --url http://localhost:8000/mcp` exits 0 (`CONFORMS`), with:
  - `predict_churn.advertised`, `.input_schema`, `.valid_call` and `.not_found` passing (`CUST-DOES-NOT-EXIST` in `not_found`);
  - `.reject.feature_payload_instead_of_ids`, `.reject.empty_ids` and `.reject.more_than_50_ids` passing;
  - `predict_churn.rbac` passing (VIEWER refused);
  - every Phase 4 check still passing.
- The verifier must not be changed. [Confirmed, P4-08 acceptance and D3]

## 7. Risks and open decisions

### 7.1 Risks

| Id | Risk | Kind | Effect | Handling |
|---|---|---|---|---|
| R-1 | Small sample: 94 positives, about 19 in a test split | Confirmed (counts) | Unstable test metrics | CV for selection, bootstrap intervals, state the counts |
| R-2 | Single snapshot T | Confirmed (D8) | Limited data; no temporal validation | Report as a limit; OD-P5-14 for rolling snapshots |
| R-3 | Leakage through A-dated columns (`customer_metrics`, `status`, `rule_churn_risk`) | Confirmed (measured) | Inflated metrics | Features only from raw rows dated on or before `as_of`; the D8 control 3 test; an exclusion-by-name test |
| R-4 | Synthetic generator: the total churned share is 16.45%, below target | Confirmed | Metrics describe the generator | D8 control 7 statement; tuning would change the generator and need a reset (separate approval) |
| R-5 | No ML package installed; CI uses Python 3.11, local uses 3.12 | Confirmed | Install and compatibility work; untested on 3.11 until CI after Phase 6 | Pin versions with 3.11 and 3.12 wheels; 14-day policy; OD-P5-1 |
| R-6 | Pickle (`joblib`) loading executes code | Confirmed (library behaviour) | Unsafe if the artifact is swapped | Load only from the fixed git-ignored path; verify SHA-256 against the committed metadata first |
| R-7 | Reproducibility across library versions | Recommendation | Re-trained artifact differs | Pinned versions, seeds, `n_jobs=1`; compare metrics and predictions, not bytes |
| R-8 | Inference latency: features for up to 50 ids need PostgreSQL and MongoDB reads | Assumption (not measured) | Host `MCP_TIMEOUT_MS` is 5 s | Batched per-request queries with `$in` / `ANY`, model loaded once at start-up; measure at a checkpoint |
| R-9 | New runtime dependencies in the server (scikit-learn, numpy, pandas) | Confirmed need for P5-09 | Larger runtime, start-up time | Keep pandas out of the serving path if possible; OD-P5-11 |
| R-10 | Business-database writes by batch scoring (`churn_predictions`) | Confirmed (P5-09) | First Phase 5 write to a business store | Scoring role only, test targets first, explicit approval (OD-P5-9) |
| R-11 | Phase 4 tests encode "no model" | Confirmed | Break when the tool registers | Mode-aware tests (section 6.3) |
| R-12 | Academic supervisor confirmation of synthetic data (D8) | Confirmed pending | Programme requirement unknown | Project Owner to confirm whether it is needed |
| R-13 | Python 3.11 still unverified locally | Confirmed | Late CI failure | Unchanged; installing 3.11 needs approval |
| R-14 | Documentation inconsistency: `dataset.md` 8 assigns "the feature builder and its tests" to P5-01, while `TASK_BREAKDOWN.md` makes the feature builder P5-02 | Confirmed | Unclear task boundaries | OD-P5-7 |

### 7.2 Decisions needing Project Owner approval

| Id | Decision | Recommendation |
|---|---|---|
| OD-P5-1 | Add ML packages: `numpy`, `pandas`, `scikit-learn`, `matplotlib`; which go to `requirements.txt` (runtime) and which to a training-only file | Pinned versions with 3.11 and 3.12 wheels, older than 14 days; training-only libraries (matplotlib, pandas if avoidable at runtime) outside the server runtime |
| OD-P5-2 | Code layout: `ml/` top level plus `server/app/ml/`, or everything under `server/` | Shared code in `server/app/ml/`; training commands in `server/ml/` or `ml/` run with the server venv |
| OD-P5-3 | Approve the candidate feature list (section 4) | As listed, with exclusions by name |
| OD-P5-4 | XGBoost: include or defer | Defer (optional in the PRD; adds a dependency) |
| OD-P5-5 | Primary model-selection metric | PR-AUC on cross-validated validation predictions, with F1 at the chosen threshold as the tie-break |
| OD-P5-6 | Threshold rule and risk-band rule | Threshold that maximises F1 on out-of-fold predictions; bands by probability cut points chosen on validation (for example, high at or above the threshold, medium from a lower cut point that holds a documented share of positives). The exact rule is to be approved |
| OD-P5-7 | P5-01 versus P5-02 boundary | P5-01: snapshot, label, raw-fact extraction, EDA, leakage checks and the post-T invariance test on facts; P5-02: feature builder and preprocessing pipeline |
| OD-P5-8 | Artifact location, `model_version` format, metadata JSON keys and committed location (for example `docs/ml/` or `server/models/`) | Section 4 |
| OD-P5-9 | Allow batch scoring to write `churn_predictions` (development store), after the test targets | Approve with the scoring role only, idempotent per `model_version` |
| OD-P5-10 | How the active model version is selected (setting, metadata file, or newest artifact) | An explicit setting naming the version, validated against the metadata at start-up |
| OD-P5-11 | Inference implementation: load the scikit-learn pipeline in the server (runtime dependency) or export the model to a JSON-only form | Load the pipeline (keeps "same code"); JSON export only if the dependency is refused |
| OD-P5-12 | Complete P4-08 inside the Phase 5 cycle once P5-09 passes | Yes, with the unchanged verifier |
| OD-P5-13 | Serving eligibility for customers with under 30 days of history at A | Score them (D3 sends only unknown and already churned ids to `not_found`), and document the limit |
| OD-P5-14 | Single snapshot only, or extra snapshots to enlarge training data | Single snapshot (D8 as approved); rolling snapshots only by a new decision |
| OD-P5-15 | Wording of the domain-context and schema-resource updates when a model becomes active | Draft in the spec; approve before P5-09 |
| OD-P5-16 | Phase 5 branch name, from `9486ccb` | `feat/phase5-ml` |

## 8. Recommended implementation plan

### 8.1 Order and checkpoints

| Step | Work | Checkpoint and tests |
|---|---|---|
| 0 | Authorisation, branch, baseline (gate, verify, Host fingerprint, contract checksum, dataset checksum) | Baseline recorded |
| 1 | Phase 5 Kiro spec (requirements, design, tasks) answering OD-P5-1 to OD-P5-16 | **Checkpoint A:** Project Owner approves the spec |
| 2 | P5-01: raw facts, snapshot and label, EDA and leakage report (script output only) | Unit: label and eligibility on fixtures; counts equal 1,198 / 94 on the development data (read-only); post-T mutation test on the destructive test targets (D8 control 3) |
| 3 | P5-02: feature builder and preprocessing | Unit: each feature on hand-made facts; excluded sources absent by name; no row after `as_of` used; same output at T from two runs |
| 4 | P5-03: baselines, LR, RF | Deterministic metrics on re-run; models trained only on train folds |
| 5 | P5-04: imbalance and threshold | Threshold chosen without test data (assert test indices never touch selection) |
| 6 | P5-06 (in parallel with P5-04 and P5-05): feature importance | Script output; stable ordering on re-run |
| 7 | P5-05: one test evaluation, report with curves and the synthetic-data statement | Report fields generated; the test split used once (logged) |
| 8 | P5-07: artifact and metadata JSON | Metadata schema test; SHA-256 check; reload gives identical predictions |
| 9 | P5-08 (can run after step 3): serving features at A | Features at A equal training-builder features at A for sampled customers; post-T mutation test |
| 10 | **Checkpoint B:** model frozen; metadata reviewed by the Project Owner before any registration or database write | Gate, destructive suite, development smoke |
| 11 | P5-09: prediction service, `predict_churn` registration on load, metadata resource, batch scoring (test targets, then development after OD-P5-9) | Contract model tests, RBAC, `not_found` for unknown and churned ids, bands from metadata, mode-aware Phase 4 tests |
| 12 | P5-10: ML and prediction tests | Artifact loading, output schema, probability range, determinism, unknown ids |
| 13 | **Checkpoint C:** `contract:verify` exit 0 (P4-08), Host SDK schema check, live Host churn question as DATA_ANALYST (`local-rule` routes churn prediction questions) | P4-08 evidence; Host database rows recorded |
| 14 | Final gate, documentation, stop before Phase 6 | |

### 8.2 Deliverables

- **Code:** `server/app/ml/` (facts, features, model loader), training and evaluation commands, `server/app/services/prediction.py`, `server/app/tools/predict_churn.py`, a batch-scoring command, and tests.
- **Committed records:** the metadata JSON and the `docs/ml/` reports (EDA and leakage, evaluation with curves and confusion matrix, feature importance), each stating that the data is synthetic.
- **Not committed:** the model artifact (git-ignored), rebuilt by the documented training command.
- **Database:** `churn_predictions` rows for the active model version, once OD-P5-9 is approved.

### 8.3 Definition of done

1. P5-01 to P5-10 meet their documented acceptance checks, each with a local commit and recorded evidence. P4-08 passes if OD-P5-12 is approved.
2. Every metric, threshold and importance value is copied from script output. No target figure is invented.
3. The D8 leakage controls 1 to 7 each have a test or a recorded check.
4. A rerun of the training command with the same seed and as-of date gives the same metrics and predictions.
5. `predict_churn` is advertised only with a loaded, hash-verified artifact. With no artifact, the Phase 4 behaviour (UI-7) still holds.
6. Contract JSON byte-identical; D1 to D10 unchanged; no FC field; Phase 4 tests still pass in both modes; Host unchanged.
7. Business-store writes limited to `churn_predictions` by the scoring role, as approved.

### 8.4 Connection to Phase 4 without breaking it

- **Unchanged:** the three Phase 4 tools, the three resources, `ContractMiddleware`, the error mapping and the Host. `predict_churn` uses the existing `PredictChurnArgs` and `PredictChurnOutput` models and the `invoke` wrapper, and joins `REGISTERED_TOOLS` only when the model loads.
- **Changed:**
  - The model metadata resource reads the committed metadata JSON.
  - The churn domain-context entries and the PostgreSQL schema resource text move to a new `version`.
  - The Customer_Service may receive the active model version (D7), which changes the source of the effective `churn_risk` without a wire change.

### 8.5 First implementation task

After authorisation, the Phase 5 spec (Checkpoint A), then **P5-01**:
- It is the only task whose dependency (P3-07) is complete.
- It needs only read-only data access, plus the post-T mutation test on the test targets.
- It turns the inspection in section 3 into script-produced, recorded evidence.
- It fixes the label, eligibility and leakage foundation every later task depends on.
- It needs OD-P5-1 (at least the data libraries) and OD-P5-7.

## 9. Preservation

- No application code, test, configuration, dependency, dataset, PostgreSQL or MongoDB data, contract, decision or task status was changed. `predict_churn` is not registered.
- No commit and no GitHub operation.
- The inspection used only the runtime read-only logins. Its script lives in `%TEMP%` and is not part of the repository.

## 10. Final outcome (added 2026-12-25 after the Phase 5 cycle)

The Project Owner approved OD-P5-1 to OD-P5-16 in the Phase 5 master implementation prompt. Academic supervisor confirmation (R-12) is still pending. The cycle ran on the local branch `feat/phase5-ml` from `9486ccb` (W-08: no GitHub operation).

| Item | Outcome |
|---|---|
| P5-01 to P5-10 | Completed, 36/36 points. Evidence per task in `PROGRESS_LOG.md` |
| P4-08 | Completed: unchanged `contract:verify` against Python with the model active, 26 passed, 0 failed, exit 0 |
| Project | 183/306 points (59.8%); no task Blocked |
| Dependencies (OD-P5-1) | numpy 2.4.6, scipy 1.17.1, scikit-learn 1.9.1, joblib 1.6.0 (runtime); pandas 3.1.2, matplotlib 3.11.2 (training only); a clean runtime venv without the training libraries serves `predict_churn` |
| Layout (OD-P5-2) | Runtime `server/app/ml/`; training entry points `server/ml/` |
| Features (OD-P5-3) | `fs-1`, 22 features from rows dated on or before the cut-off; allowlist `docs/ml/features.md`, tested against the code |
| Models (OD-P5-4, OD-P5-5) | Prior, Rule_V1 at `T`, Logistic Regression and Random Forest with and without class weights; XGBoost deferred. Selected `rf` by mean CV PR-AUC 0.415 |
| Threshold and bands (OD-P5-6) | `t` = 0.1808; medium from 0.0904; stored in the metadata |
| Holdout (synthetic data) | PR-AUC 0.379 (0.227 to 0.577), ROC-AUC 0.906 (0.860 to 0.946), F1 0.500; prior PR-AUC 0.079, Rule_V1 0.076 |
| Artifact (OD-P5-8) | `churn-rf-ds-6f4f387c9517-v1`, SHA-256 `5321837c...5b783a`, git-ignored; metadata committed; reruns byte-identical |
| Batch scoring (OD-P5-9) | Test store 165 rows; development smoke batch 50 rows; reruns unchanged; nothing deleted |
| Loading (OD-P5-10) | Exact version, verified before opening; every failure leaves the no-model state with one log line |
| Short history (OD-P5-13) | Scored; documented limitation |
| Domain context (OD-P5-15) | Model-state variants distinguish Rule_V1 from the model, name the version and the holdout evidence, and state the synthetic data; no new URI |
| Leakage (D8 controls 1 to 3) | Facts_Reader filters every source at the cut-off; destructive post-`T` mutation test passes; serving equals training features |

Deviations recorded in the spec and the progress log: P5-05, P5-06 and P5-07 share one commit (the report renderers read the metadata model); the report renderers are `ml/evaluate.py` and `ml/importance.py` instead of one `ml/report.py`; the readiness figure of 3,409 post-`T` transactions counted day `T` itself, the reader excludes 3,374 after the end of `T`.

Not done in this cycle (out of scope): Phase 6; any GitHub operation; Python 3.11 local verification (R-13).
