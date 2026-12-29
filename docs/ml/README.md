# Churn model: model card and runbook (Phase 5)

**All data is synthetic (D8).** The model is trained and evaluated on the deterministic synthetic DataMind dataset. No figure here estimates real-world churn or real-world model performance. The probabilities are not calibrated. The risk bands are operational categories. The model is not a production system. Academic supervisor confirmation of the synthetic-data approach (R-12) is still pending.

## 1. Model card

| Item | Value |
|---|---|
| Model version | `churn-rf-ds-6f4f387c9517-v1` |
| Type | scikit-learn `Pipeline`: preprocessing (median imputation with missing indicators, standard scaling, one-hot encoding) + `RandomForestClassifier` (300 trees, `min_samples_leaf=5`, `max_features="sqrt"`, `random_state=20261223`) |
| Task | Probability that a customer churns within 90 days |
| Dataset | `ds-6f4f387c9517`, seed `20261223`, As_Of_Date `A` 2026-12-23, Snapshot_Date `T` 2026-09-24 (one snapshot, OD-P5-14) |
| Label | `churned_within_90d`: `churned_at` in `(T, T + 90 days]`; eligible: signed up by `T - 30 days` with a subscription active on `T`; 1,198 eligible, 94 positive (7.85%) |
| Features | Feature_Schema `fs-1`, 22 features, all from rows dated on or before the cut-off: [features.md](features.md) |
| Selection | Mean 5-fold CV PR-AUC on the training split (958 rows): `rf` 0.415, `lr_balanced` 0.404, `rf_balanced` 0.404, `lr` 0.402; Rule_V1 0.088, prior 0.078 |
| Threshold and bands | `t` = 0.1808 (maximises out-of-fold F1); low `p < 0.0904`, medium `0.0904 <= p < 0.1808`, high `p >= 0.1808` |
| Holdout (240 customers, 19 positive, used once) | PR-AUC 0.379 (95% interval 0.227 to 0.577), ROC-AUC 0.906 (0.860 to 0.946), precision 0.366, recall 0.789, F1 0.500, Brier 0.0584 |
| Most important feature | `days_to_renewal` (the generator cancels only at renewal points) |
| Reports | [evaluation.md](evaluation.md), [feature_importance.md](feature_importance.md), [eda_leakage.md](eda_leakage.md) |
| Metadata | `server/models/churn/churn-rf-ds-6f4f387c9517-v1.json` (committed) |
| Artifact | `server/.artifacts/churn/churn-rf-ds-6f4f387c9517-v1/model.joblib` (git-ignored), SHA-256 `5321837c8e435c47391bdde89419bb68370f662ab2587d9dd806eedc9d5b783a`, 430,666 bytes |
| Libraries | Python 3.12.10, NumPy 2.4.6, SciPy 1.17.1, scikit-learn 1.9.1, joblib 1.6.0 |

Limitations:

- Synthetic data, one generator, one snapshot, 94 positives: every metric has a wide interval.
- The generator's latent churn risk is never stored; observed behaviour is a noisy proxy for it. Renewal timing carries most of the signal, which is a property of this generator.
- Customers who signed up within 30 days of `A` are scored (OD-P5-13), although no training customer had less than 30 days of history.
- The artifact loads only with the exact library versions recorded in the metadata. A Python 3.11 environment (CI) must retrain to produce its own artifact; CI tests train small models in temporary directories and need no artifact.

## 2. Code map

| Path | Role |
|---|---|
| `server/app/repositories/features.py` | Facts_Reader: raw facts at a cut-off date (training, batch scoring, serving) |
| `server/app/ml/facts.py`, `features.py` | Raw-fact types; Feature_Schema `fs-1` and the one Feature_Builder |
| `server/app/ml/pipeline.py` | Preprocessing inside the scikit-learn `Pipeline` |
| `server/app/ml/scoring.py` | Rounding (4 decimals, half to even), bands, `will_churn` |
| `server/app/ml/artifact.py` | Model_Metadata model and the verified Model_Loader |
| `server/app/services/prediction.py`, `server/app/tools/predict_churn.py` | `predict_churn` |
| `server/ml/` | Training entry points: `dataset.py` (snapshot, eligibility, labels), `eda.py`, `candidates.py`, `threshold.py`, `evaluate.py`, `importance.py`, `train.py` |
| `server/scripts/score_batch.py` | Batch_Scorer into `churn_predictions` |

The runtime (`server/app/`) needs only `server/requirements.txt`. pandas and matplotlib are training-only (`server/requirements-dev.txt`); an import-boundary test and a blocked-import test keep them out of `app/`.

## 3. Runbook

All commands run from `server/` with the project virtual environment. The training and EDA commands use the read-only logins only (`datamind_analytics_ro`, `activity_reader`) and write no database.

1. **EDA and leakage report** (about 7 s): `python -m ml.eda --profile dev` writes `docs/ml/eda_leakage.md`.
2. **Train, evaluate, persist** (about 25 s): `python -m ml.train --profile dev` writes the artifact, `server/models/churn/<version>.json`, `docs/ml/evaluation.md`, `docs/ml/feature_importance.md` and `docs/ml/figures/*.svg`. It prints the version, the artifact SHA-256 and the headline holdout metrics. A rerun with the same data and libraries reproduces the artifact, the reports and the figures byte for byte; only `trained_at` in the metadata changes.
3. **Activate a model** for the Python server: set `CHURN_MODEL_VERSION=<version>` in the server's environment (or `server/.env`). Optional: `CHURN_MODEL_DIR`, `CHURN_ARTIFACT_DIR`. At start-up the log shows `Churn model loaded: <version>`, or `Churn model not loaded: <reason>` with one of `invalid_version`, `metadata_missing`, `metadata_invalid`, `version_mismatch`, `artifact_missing`, `checksum_mismatch`, `schema_mismatch`, `library_mismatch`, `artifact_invalid`. Without a loaded model, `predict_churn` is not offered and the metadata resource returns `{"status":"not_trained"}`.
4. **Batch scoring** (Scoring_Role only):
   - Test store first: `python -m scripts.score_batch --profile test --model-version <version> --confirm-business-db datamind_business_test`.
   - Development store: `python -m scripts.score_batch --profile dev --model-version <version> --confirm-business-db datamind_business [--limit N]`. `--dry-run` writes nothing.
   - The upsert is idempotent per `(customer_id, model_version)`; output is counts only. Nothing is deleted.
5. **Verify**: the Quality_Gate; the destructive suite (`tests/integration`, including `test_it_ml_features.py` and `test_it_score_batch.py`); the development smoke (`DATAMIND_DEV_SMOKE=1`, with `CHURN_MODEL_VERSION` for model mode); and `npm run contract:verify -- --url http://localhost:8000/mcp` from `host/`.

## 4. Results recorded in this cycle (2026-12-24 and 2026-12-25)

- `datamind_business_test` (200-customer test dataset): 165 rows inserted; a rerun left 165 unchanged.
- `datamind_business` development smoke batch (`--limit 50`): 50 rows inserted (high 7, medium 11, low 32); a rerun left 50 unchanged. The other scorable development customers have no stored prediction, so `get_customer_metrics` shows Rule_V1 bands for them.
- `contract:verify` with the model active: 26 passed, 0 failed (P4-08).
