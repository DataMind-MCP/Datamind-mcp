# Phase 7 execution checklist and dependency graph

Authority: `TASK_BREAKDOWN.md` (tasks, weights, dependencies) and `prd.md` sections 13 and 15. This file is the running progress record of the Phase 7 branch `feat/phase7-integration-evaluation`; `TASK_BREAKDOWN.md`, `IMPLEMENTATION_PLAN.md`, `PROGRESS_LOG.md` and `README.md` are updated once, in the P7-09 commit, after the evidence below exists.

Acceptance (`TASK_BREAKDOWN.md`, P7-01 to P7-09): PRD section 15 criteria 1 to 14 each have a test or a recorded run. Evaluation numbers come from saved harness output, with set size, LLM model, number of runs and the baseline comparison stated.

```mermaid
flowchart LR
    P401[P4-08, P4-09 done] --> P701[P7-01 done]
    P509[P5-09, P6-05 done] --> P702[P7-02 auth and RBAC]
    P408[P4-08 done] --> P703[P7-03 injection and privacy]
    P509 --> P704[P7-04 failure tests]
    P601[P6-01 done] --> P704
    P601 --> P705[P7-05 tool-selection harness]
    P705 --> P706[P7-06 run evaluations]
    P505[P5-05 done] --> P706
    P618[P6-18 done] --> P707[P7-07 browser tests]
    P701 --> P707
    P701 --> P708[P7-08 index check]
    P706 --> P709[P7-09 final documentation]
```

| Task | Points | Depends on | Dependencies met | Status | Evidence |
|---|---:|---|---|---|---|
| P7-01 | 3 | P4-09, P6-12 | yes | Completed (earlier) | `docs/evaluation/p7-01-full-stack-smoke-2026-12-29.md` |
| P7-02 | 3 | P5-09, P6-05 | yes | Evidence complete | `docs/evaluation/p7-02-auth-rbac-matrix.md` (229 of 229 live checks), `client/e2e/rbac.spec.ts` (3 of 3) |
| P7-03 | 3 | P4-08 | yes | Evidence complete | `docs/evaluation/p7-03-injection-privacy.md` (104 of 104 live checks, 322 payloads), `host/tests/security.injectionMatrix.test.ts` (104 cases), `docs/evaluation/p7-03-prompt-injection.md` (live model-reads-hostile-data run not executed, disclosed) |
| P7-04 | 3 | P5-09, P6-01 | yes | Evidence complete | `host/tests/faults.matrix.test.ts` (25 of 25), `docs/evaluation/p7-04-timeout-failure.md`, Python suites 267 passed |
| P7-05 | 5 | P6-01 | yes | Evidence complete | dataset `docs/evaluation/data/tool-selection-dataset-v1.json` (56 questions, 14 categories), harness `host/tools/evaluation/toolSelection.ts` (`npm run eval:tools`), scoring tests (16), offline baseline run `docs/evaluation/tool-selection-baseline-local-rule.md`; live runner smoke-tested on 3 questions, outputs discarded |
| P7-06 | 3 | P5-05, P7-05 | after P7-05 | Evidence complete | `docs/evaluation/p7-06-ai-ml-evaluation.md`; hosted 3 runs x 56 = 168 executions (88.7 percent selection) vs baseline 55.4 percent; ML artifact and metadata verified, no retraining |
| P7-07 | 5 | P6-18, P7-01 | yes | Evidence complete | `client/e2e/scenarios.spec.ts` (10 of 10 live scenarios, 0 flaky), `docs/evaluation/p7-07-browser-e2e.md` |
| P7-08 | 1 | P7-01 | yes | Evidence complete | `docs/evaluation/p7-08-performance-index-review.md`; scripts `perf_explain.py`, `perf_index_trial.py`, `perfHost.ts`; finding: full collection scan in the dashboard daily activity aggregation (index recommended, trial 26.5 to 11.7 ms on the test DB, not applied) |
| P7-09 | 3 | P7-06 | after P7-06 | Evidence complete | `docs/phase7/PHASE7_FINAL_REPORT.md`, `docs/evaluation/p7-prd-acceptance-matrix.md`, `docs/guides/user-guide.md`; README, TASK_BREAKDOWN, IMPLEMENTATION_PLAN and PROGRESS_LOG updated (370 of 396 points) |

Points are awarded only in `TASK_BREAKDOWN.md` by the P7-09 commit, and only for tasks whose evidence is listed here.
