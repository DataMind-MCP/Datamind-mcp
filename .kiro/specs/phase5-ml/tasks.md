# Implementation Plan

## Overview

This plan implements the spec `phase5-ml` on the local branch `feat/phase5-ml` (from `9486ccb`). It covers P5-01 to P5-10, three checkpoints, P4-08, the final gate and the final documentation. The Project Owner approved OD-P5-1 to OD-P5-16 and authorised the whole cycle in one run (Phase 5 master implementation prompt); there is no approval pause between tasks. Work stops after task 14. No Phase 6 work.

W-08 applies to every step: local commits only; no fetch, pull, push, sync, pull request, merge or GitHub Actions run; no change to `main`, `feat/phase3-data` or `feat/phase4-mcp-tools`; no history rewrite.

Working rules:

- **Gate.** Every code task runs the Quality_Gate from `server/` (`black --check .`, `flake8 .`, `mypy`, `pytest`); all four exit 0.
- **Evidence.** Every figure in a document comes from a command run in this cycle.
- **Commits.** One commit per task (message names the task id), staged by file name, after the staged-diff review, secret scan (0 hits), contract SHA-256 check and a check that no `.env`, dataset file, artifact or unrelated file is staged.
- **Invariants at each checkpoint:** contract SHA-256 `df6b40b0...4fdf0`; `status.ps1 -Verify` 31 passed; no Host source change; business and activity data unchanged except `churn_predictions`.

## Tasks

- [x] 1. Start (OD-P5-16)
  - [x] 1.1 Branch `feat/phase5-ml` from `9486ccb`; baseline recorded.
    - Baseline: black 146 files unchanged, flake8 0, mypy 0 (146 files), pytest `900 passed, 287 skipped`; `status.ps1 -Verify` 31 passed; Host fingerprint `b7336738...5d47d41` (users 3, refresh_tokens 5, query_sessions 5, audit 9, migrations 2); contract SHA-256 `df6b40b0...4fdf0`.
  - [x] 1.2 Commit the readiness report: `8e20f1f`.
  - [x] 1.3 Pin and install the dependencies (OD-P5-1); spec, `.gitignore` entry for `server/.artifacts/`; Checkpoint A commit.
    - PyPI check (release at least 14 days old, `cp311` and `cp312` `win_amd64` wheels): numpy 2.4.6, scipy 1.17.1, scikit-learn 1.9.1, joblib 1.6.0 (runtime); pandas 3.1.2, matplotlib 3.11.2 (training only). Skipped: numpy 2.5.x, scipy 1.18.x, scikit-learn 1.10.x (no qualifying release). Installed in `server/.venv` only; `pip check` clean.
  - _Requirements: 1, 2.1 to 2.3_

- [x] 2. P5-01 Snapshot, label, EDA and leakage report
  - [x] 2.1 `app/ml/facts.py`, `app/repositories/features.py` (Facts_Reader with the cut-off filters and hiding rule).
  - [x] 2.2 `ml/dataset.py`: snapshot from `dataset_metadata`, eligibility, labels; `ml/eda.py` writes `docs/ml/eda_leakage.md`; candidate allowlist `docs/ml/features.md`.
  - [x] 2.3 Unit tests for eligibility, labels, the reader's SQL and MongoDB filter; import rules 9 and 10. `python -m ml.eda --profile dev`: eligible 1,198, positives 94 (7.85%), excluded 219 churned by `T`, 441 signed up after `T`, 142 in `(T - 30, T]`; post-`T` rows excluded: 972 subscriptions, 3,374 transactions (after the end of `T`; the readiness figure 3,409 also counted day `T`), 92,280 events.
  - _Requirements: 4, 5_

- [x] 3. P5-02 Shared Feature_Builder and preprocessing
  - [x] 3.1 `app/ml/features.py` (Feature_Schema `fs-1`, 22 features, `build_row`, `matrix`), `app/ml/pipeline.py`.
  - [x] 3.2 `docs/ml/features.md` allowlist; test that it equals the code.
  - [x] 3.3 Unit tests: every feature, short history, missing values, encoding, determinism; AST rule 9 and a subprocess check that imports, fits and predicts with `pandas`, `matplotlib` and `ml` blocked. Finding: scikit-learn 1.9.1 imports pandas by itself when pandas is installed (optional, not our import); the blocked-import check and the clean venv of Checkpoint C prove the runtime does not need it.
  - EDA section 3 (single-feature ROC-AUC at `T`, from the shared builder): strongest `days_to_renewal` 0.206 (cancellations happen only at renewal points), `contract_months` 0.354, `seats` 0.379, `history_days` 0.659; behavioural features 0.46 to 0.56.
  - _Requirements: 3, 6, 7_

- [x] 4. P5-03 to P5-07 Training, evaluation, importance, artifact
  - [x] 4.1 `ml/candidates.py` (P5-03, `568688d`), `ml/threshold.py` and `app/ml/scoring.py` (P5-04, `2f59aef`), orchestrated by `ml/train.py`: split, CV of every candidate, selection, threshold and bands, final fit, holdout, bootstrap, permutation importance.
  - [x] 4.2 Reports: `ml/evaluate.py` (`docs/ml/evaluation.md`, SVG figures) and `ml/importance.py` (`docs/ml/feature_importance.md`). (Design named one `ml/report.py`; the renderers sit beside the code they report on.)
  - [x] 4.3 `app/ml/artifact.py` (Model_Metadata, Model_Loader). Artifact `server/.artifacts/churn/churn-rf-ds-6f4f387c9517-v1/model.joblib` (430,666 bytes, SHA-256 `5321837c...5b783a`), metadata `server/models/churn/churn-rf-ds-6f4f387c9517-v1.json`. Two further runs into temporary directories reproduced the artifact SHA-256, both reports and the three figures byte for byte.
  - [x] 4.4 Tests: loader refusals and success on a model trained per session on synthetic facts; scoring edges; orchestrator outputs and reproducibility.
  - P5-05, P5-06 and P5-07 share one commit: the report renderers read the Model_Metadata model, so they cannot be committed before it.
  - _Requirements: 8, 9, 10_

- [x] 5. P5-08 Serving feature extraction at `A`
  - [x] 5.1 `FeatureFactsRepository` on the runtime pool; serving builds rows at `A` with the same builder.
  - [x] 5.2 Destructive tests `tests/integration/test_it_ml_features.py`: serving equals training features at `T` and `A`; rows at `A` equal `customer_metrics`; post-`T` changes and deletions leave features at `T` unchanged while rows at `A` move. `5 passed in 13.16s`.
  - _Requirements: 14.1, 14.2_

- [x] 6. Checkpoint B: parity and leakage audit
  - Parity and mutation tests passed (task 5.2). Excluded sources by name: only docstrings in `app/ml/`, the Facts_Reader and the model code; `ml/eda.py` (evidence) and `ml/dataset.py` (labels) are the only readers of `status`, `customer_metrics` and `churned_at`.

- [x] 7. P5-09 Prediction service, `predict_churn` and batch scoring
  - [x] 7.1 Settings, Model_Loader wiring in `build_tool_services`, `PredictionService`, `app/tools/predict_churn.py`, conditional registration.
  - [x] 7.2 Metadata resource, schema resource and domain-context model variants (`churn_model.json`, entries 01, 02, 04, 05).
  - [x] 7.3 `scripts/score_batch.py`; `datamind_business_test`: 165 inserted, rerun 165 unchanged; development smoke batch `--limit 50`: 50 inserted, rerun 50 unchanged (high 7, medium 11, low 32).
  - _Requirements: 11, 12, 13_

- [x] 8. P5-10 ML and prediction tests
  - Both modes for tools list, schemas, RBAC matrix and boundary; service, determinism, unknown and churned ids; batch idempotency (destructive).
  - `tests/test_ml_mcp.py`, `tests/test_prediction_service.py`, `tests/integration/test_it_score_batch.py` (`5 passed`), mode-aware `tests/test_dev_smoke.py` (model mode 8 passed; no-model mode 7 passed, 1 skipped).
  - _Requirements: 14.3, 14.4_

- [x] 9. Checkpoint C
  - Clean runtime venv from `requirements.txt` only (no pandas, no matplotlib): model loaded, 4 tools, `predict_churn` 9 predictions and 2 `not_found` for 11 ids. Host SDK accepted every output including `predict_churn`. Live Host question "Predict churn for our starter customers": analyst `get_customer_metrics` then `predict_churn` (8 scored, 2 not found); viewer refused the prediction. Consoles captured to files; 0 secret hits in 13 files.

- [x] 10. P4-08 `contract:verify` exit 0 with the model active (26 passed, 0 failed, CONFORMS); records updated.
  - _Requirements: 15_

- [x] 11. Final gate (Requirement 16.1).
  - Quality_Gate: black 180 files unchanged; flake8 0; mypy 0 (180 files); pytest `1028 passed, 298 skipped`.
  - Destructive suite with `DATAMIND_FINAL_GATE=1`: `290 passed in 489.46s`, 0 masked secret hits.
  - Development smoke: model mode 8 passed; no-model mode 7 passed, 1 skipped.
  - `verify_dataset --profile dev` exit 0 (5 PASS); `check_consistency --profile dev` exit 0 (all seven 0); `status.ps1 -Verify` 31 passed, 0 failed.
  - Python `/health` ok, `/health/ready` ready (postgres up, mongodb up), model active.
  - Contract SHA-256 `df6b40b0...4fdf0`, diff against `d981059` exit 0; no Host file changed since `9486ccb`; Host database structure unchanged (rows only, see Checkpoint C).

- [x] 12. Final documentation (Requirement 16.2) and commit.
  - This file, `TASK_BREAKDOWN.md`, `IMPLEMENTATION_PLAN.md`, `PROGRESS_LOG.md`, `ARCHITECTURE.md` (component table, MCP surface, ML pipeline as built), `docs/data/dataset.md` (OD-P5-7 clarification only), `docs/ml/README.md` (model card and runbook), `server/README.md`, `server/.env.example`, readiness report section 10.

- [x] 13. Final report, then stop. No Phase 6 work.
