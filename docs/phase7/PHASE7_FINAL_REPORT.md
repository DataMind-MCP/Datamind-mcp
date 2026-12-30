# Phase 7 final report: integration, security and evaluation

Branch `feat/phase7-integration-evaluation`, based on `develop` at `39ba491`. `main` was not touched. REST 1.2.0 and MCP 1.3.0 are unchanged. No product source file changed in this phase: the work adds test code, evaluation tooling, scripts and reports. All figures below come from saved harness output in `docs/evaluation/` and `docs/evaluation/data/`.

## 1. Tasks

| Task | Result | Evidence |
|---|---|---|
| P7-01 Full local stack smoke run | Completed earlier (merged into `develop`) | `docs/evaluation/p7-01-full-stack-smoke-2026-12-29.md`, 18 of 18 steps |
| P7-02 Authentication and RBAC matrix | 229 of 229 live role x operation checks as expected; frontend route spec 3 of 3 | `p7-02-auth-rbac-matrix.md`, `client/e2e/rbac.spec.ts` |
| P7-03 Injection and privacy | 104 of 104 live checks over 322 payloads; 104-case jest matrix | `p7-03-injection-privacy.md`, `p7-03-prompt-injection.md`, `host/tests/security.injectionMatrix.test.ts` |
| P7-04 Timeout and failure | 25 of 25 Host fault cases; Python suites 267 passed | `p7-04-timeout-failure.md`, `host/tests/faults.matrix.test.ts` |
| P7-05 Tool-selection set and harness | 56 questions, 14 categories, harness, 17 scoring tests, baseline run | `data/tool-selection-dataset-v1.1.json`, `host/tools/evaluation/toolSelection.ts` |
| P7-06 Run the evaluations | Hosted 88.7% (168 executions) vs baseline 55.4% (56); ML artifact and metrics verified | `p7-06-ai-ml-evaluation.md` |
| P7-07 Browser end-to-end | 10 of 10 live scenarios | `client/e2e/scenarios.spec.ts`, `p7-07-browser-e2e.md` |
| P7-08 Performance and index | Read-only plans and latency; one finding | `p7-08-performance-index-review.md` |
| P7-09 Final documentation | This report, the PRD matrix, the user guide | see section 8 |

## 2. Security

- Authentication and authorization: every role was tried against every Host REST route, every Python internal route and every MCP tool and resource. 229 of 229 results matched the specification, including forged, expired and wrong-audience tokens, refresh rotation, reuse after the 5 s grace window, role elevation attempts and owner-only sessions.
- Injection: SQL, NoSQL operator, prototype-key, identifier and path payloads were sent to the MCP tools and the REST surface (322 payloads). All were rejected or treated as text. Row counts before and after the battery were identical (customers, events, support tickets).
- Privacy: contact e-mails are masked in tool results, REST responses and activity events; names are shortened; a question containing an e-mail and a phone number produced no raw value in the SSE frames, history, session detail or trace.
- Errors and logs: error bodies from Host and Python contain no stack, path, driver text or connection string. The Host log, Python log and client log contain no seed password, JWT secret or provider key. The Host writes the database URL with a masked password.
- Prompt injection through data: the always-obedient model double (worst case) cannot call a tool its role lacks or break out of the per-request random data envelope. A live run in which a hosted model reads planted text from the database was not executed (it needs temporary test-database writes). This is the one security item left open.

## 3. AI evaluation

Hosted Anthropic `claude-sonnet-5-5` through FableAI, three runs over 56 questions:

| Metric | Local-rule baseline | Hosted model |
|---|---|---|
| Tool-selection accuracy | 55.4% | 88.7% |
| Correct tool-sequence rate | 55.4% | 88.7% |
| Invalid tool-call rate | 0.0% | 4.5% |
| Unsupported-claim rate | 45.5% | 18.2% |
| Workflow completion | 100% | 98.2% |
| Role-violation attempts | 0 | 0 |

Ten of the 56 questions changed outcome between the three runs. Provider and infrastructure failures are reported apart and never counted as selection errors (none occurred in the reported runs). Groq was not evaluated. Dataset v1.0 to v1.1 and two harness fixes were made after the first hosted run; they are disclosed in `p7-06-ai-ml-evaluation.md`.

The churn model was verified, not re-measured: the artifact checksum equals the metadata, holdout PR-AUC 0.379, ROC-AUC 0.906, precision 0.366, recall 0.789, F1 0.500, confusion matrix 195/26/4/15, 19 positives in the holdout, synthetic data. It was not retrained or overwritten.

## 4. Browser and performance

- Ten live browser scenarios passed (greeting, customer, MongoDB activity, multi-tool, churn, metric, external source with provenance, unsupported operation, prompt injection, restricted role), each with console and failed-request recording.
- Read latency on 2,000 customers and 395,311 events (single user, warm, local): customer page p50 95 ms, customer detail 10 ms, churn overview 37 ms, sessions 5 ms, dashboard overview p50 387 ms. The overview is slow because one MongoDB aggregation scans the whole collection (no index starts with `timestamp`): 281 ms of the 387 ms. A candidate index cut that aggregation from 26.5 ms to 11.7 ms on the test database. It is recommended, not applied.

## 5. Testing

| Suite | Result |
|---|---|
| Host jest | 1498 passed, 1 skipped (57 suites); 146 more than the pre-phase 1352 |
| Host typecheck (strict, includes `tools/**`) | clean |
| Client vitest, lint (`--max-warnings=0`), prettier, typecheck | 523 passed; clean |
| Python unit (`pytest`, local) | 1566 passed, 18 skipped (unchanged: no Python product code changed); the 355 integration tests run in CI against PostgreSQL 16 and MongoDB 8.0 |
| Playwright live | `rbac` 3, `scenarios` 10 |

## 6. Findings and limitations

1. **Index gap (performance).** The dashboard daily activity aggregation scans every event. Recommended index: `{timestamp: -1}` on `activity_events`, added in the Mongo provisioning script and its tests.
2. **Entity-id validation is permissive.** Ids such as `ABC123` and `CUST-ABC` pass argument validation, so `search_activity_logs` and `predict_churn` ran and succeeded for them in 3 of 3 runs (2 of 56 questions, counted as unsupported claims). The calls are read-only; the better answer is a clear "no such customer".
3. **Tool lists.** The Python server advertises all six tools to any authenticated Host identity and enforces the role at call time; the Host filters the list the model sees. Documented behaviour, not a defect.
4. **Free-text REST search.** `' OR 1=1 --` in `/customers?search=` is stopped by the prompt firewall (400 `INJECTION_DETECTED`) rather than searched as text. Safe, but it blocks legitimate searches containing SQL-like words.
5. **Model variance.** One provider, one dataset, 56 questions, three runs. Treat 88.7% as an estimate with a wide interval.
6. **Not run:** live model-reads-hostile-data test; Groq evaluation; concurrent load; fresh-machine install; other browsers; induced database or Python outages against the running stack.
7. **Redis** is down by design in local runs; the Host falls back to per-instance rate limits.

## 7. Phase 8 readiness

Phase 7 leaves no failing test and no unrecorded gap that blocks deployment work. Phase 8 (26 points, not started) begins with P8-01, the production Dockerfiles for client, Host and Python. Inputs the next phase can use from this one:

- the full local stack is verified end to end (P7-01) and can serve as the smoke target for P8-07;
- `scripts/smoke/full-stack.ps1` and the Playwright live specs are the post-deploy checks;
- the production Compose and Nginx work (P8-02) must keep SSE unbuffered, which the browser scenarios exercise;
- the MongoDB timestamp index should be added to the provisioning script before the production database is built (P8-05);
- provider keys stay out of CI; CI uses mocks, as it did in this phase.

Criterion 15 (Docker deployment) of PRD section 15 is not met until Phase 8. Criteria 1 to 14 are mapped in `docs/evaluation/p7-prd-acceptance-matrix.md`.

## 8. Documentation delivered

- This report; `docs/evaluation/p7-prd-acceptance-matrix.md`; `docs/guides/user-guide.md`.
- Updated `README.md`, `TASK_BREAKDOWN.md`, `IMPLEMENTATION_PLAN.md`, `PROGRESS_LOG.md`.
- `docs/evaluation/phase7-checklist.md`: per-task status with the dependency graph.
