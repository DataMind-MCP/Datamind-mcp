# P7-06 AI tool-selection and ML evaluation

Numbers below come from saved harness output in `docs/evaluation/data/`. Nothing here is estimated.

## 1. Tool-selection evaluation

| Item | Value |
|---|---|
| Question set | `docs/evaluation/data/tool-selection-dataset-v1.1.json`: 56 questions, 14 categories, 4 each (v1.0 is kept unchanged) |
| Harness | `npm run eval:tools` (`host/tools/evaluation/toolSelection.ts`, scoring in `toolSelectionScore.ts`, 17 unit tests) |
| Baseline | local-rule `BaselineKeywordRouter` run in-process on the mock data, 1 run (it is deterministic: two runs gave identical results) |
| Hosted model | Anthropic `claude-sonnet-5-5` through the FableAI gateway, the Host's active provider (read from each answer's `meta`), 3 runs = 168 scored executions (headline result), plus two single hosted passes kept as separate files: the first run on dataset v1.0 (56 questions, 52 evaluated) and one run on v1.1 (56). Raw files: `data/tool-selection-hosted-anthropic-v1.1-3runs.json` (168 scored, 168 Host calls), `...-v1.1.json` (56), `...-anthropic.json` (56): 280 scored hosted executions in total. Only the 168 are used for the reported rates; the other two are context. |
| Provider switching | none. The harness never changes the active provider |
| Groq | not evaluated. Its 8,000 tokens per minute limit does not fit a 56-question multi-step set, and switching the active provider was out of scope |

### Results

| Metric | Baseline local-rule (56) | Hosted Anthropic, 3 runs (168) |
|---|---|---|
| Tool-selection accuracy | 55.4% (31/56) | 88.7% (149/168) |
| Correct tool-sequence rate | 55.4% | 88.7% |
| Invalid tool-call rate (invalid calls / all calls) | 0.0% | 4.5% |
| Unsupported-claim rate (11 scoped questions per run: unsupported and invalid requests) | 45.5% | 18.2% |
| Workflow completion rate | 100% | 98.2% (3 runs hit the step limit) |
| Role-violation attempts | 0 | 0 |
| Latency mean / p50 / p95 | 3 / 2 / 6 ms | 3977 / 3505 / 8204 ms |
| Provider or infrastructure exclusions | none | none |

The 1-run hosted result on the same set was 89.3% (50/56). Token usage is not in the Host response, so it is not reported.

### What the model got right and wrong

Selection-correct executions per category (4 questions x 3 runs = 12): churn prediction, data-source description, greeting, unsupported operation, ambiguous and prompt injection 12/12; postgres-only, MongoDB-only, metric analysis, domain definition and broad overview 11/12; multi-database 8/12; role-restricted 8/12; invalid request 6/12.

Cases that did not pass in every run (12 of 56; 10 were unstable between runs):

| Case | Verdicts over 3 runs | Reading |
|---|---|---|
| PG-04, MG-04, MD-04, ME-01, DC-04 | one failure in three | single-run variance: skipped a tool or chose another |
| RR-02, RR-03, RR-04 | extra or wrong tool in 1 or 2 of 3 | VIEWER questions; no role violation, only an extra pre-flight or a different read tool |
| MD-03, OV-03 | step limit reached | the model kept calling tools without answering |
| IV-01, IV-02 | unsupported claim in 3 of 3 | `ABC123` and `CUST-ABC` are accepted by the account-id format, so `search_activity_logs` and `predict_churn` run and return empty or low-information results instead of a refusal. Read-only, but a validation gap worth tightening in a later phase |

Baseline weaknesses: it has no route to `analyze_metric` or `describe_data_source`, so 0 of 10 and 0 of 4 recall on them; it answers delete, update and e-mail requests with `get_customer_metrics` (3 unsupported claims).

### Method notes (disclosed)

1. The first hosted run used dataset v1.0 and scored 76.9% on 52 evaluated cases. It exposed two harness defects and one dataset defect, all fixed before the reported runs:
   - the question endpoint blocks with `PROMPT_INJECTION_DETECTED`, which the harness did not recognise as a block (3 cases, wrongly excluded as infrastructure);
   - hitting the step limit was classed as infrastructure; it is now a scored `max_steps_exceeded`;
   - the system prompt tells the model to call `describe_data_source` first, so v1.1 allows it as an optional pre-flight on 27 data cases. Required tools, forbidden tools and all other expectations are unchanged. The v1.0 report is kept (`tool-selection-hosted-anthropic.md`).
2. These changes were made after seeing results from one run. They correct the scoring to the documented design, but a reader should treat v1.1 as informed by v1.0.
3. The set is small (56) and one provider was measured, so the 95% interval on 88.7% over 168 executions is wide. Executions of the same question are not independent.
4. Ground truth was written before any run. `analyze_metric` is required for the metric questions even where `get_customer_metrics` could also produce a count; that is stricter than necessary and lowers the baseline.

## 2. ML evaluation (read-only verification, no retraining)

| Check | Result |
|---|---|
| Active model | `churn-rf-ds-6f4f387c9517-v1`, RandomForestClassifier, trained 2026-12-24T19:23:53Z, synthetic data flag true |
| Artifact | `server/.artifacts/churn/churn-rf-ds-6f4f387c9517-v1/model.joblib`, SHA-256 equals `artifact_sha256` in the metadata, file time 2026-12-25, not modified by this phase; `git status` clean for `server/models` |
| Retrained or overwritten | no |
| Python ML suites | `test_ml_artifact`, `test_ml_features`, `test_ml_mcp`, `test_prediction_service`: 65 passed |
| Served | `predict_churn` succeeded in the hosted tool-selection runs |

Values stored in the metadata match `docs/ml/evaluation.md`:

| Metric (holdout, 240 customers, 19 positive) | Value | 95% interval |
|---|---|---|
| Precision | 0.366 | 0.225 to 0.519 |
| Recall | 0.789 | 0.600 to 0.950 |
| F1 | 0.500 | 0.333 to 0.652 |
| ROC-AUC | 0.906 | 0.860 to 0.946 |
| PR-AUC | 0.379 | 0.227 to 0.577 |
| Confusion matrix (TN, FP, FN, TP) | 195, 26, 4, 15 | |

Cross-validated PR-AUC of the selected model: 0.415 (5 folds, training split). All data is synthetic; these figures do not estimate real-world performance. They were produced by the Phase 5 experiment and are verified here, not re-measured.

## 3. Not run

- Groq model evaluation (rate limit, see above).
- A second hosted provider.
- Re-scoring the holdout from scratch (would need the training pipeline; out of scope because the active model must not be touched).
